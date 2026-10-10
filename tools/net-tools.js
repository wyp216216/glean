'use strict';
/* ==================================================================
   v2.17：联网工具（tools/net-tools.js）—— 查新闻 / 抓网页

   为什么需要它：应用内 AI 对话此前**完全没有工具链路**，模型手里只有当前文档 +
   自身记忆 → 用户说「查一下昨天有什么新闻」，模型只能把文档原文复述回来或编造。
   本模块提供两只真实联网工具，由主进程执行（渲染层零网络权限的既有边界不变）。

   硬约束（与 tools/glean-tools.js / tools/registry.js 同款）：
   - CommonJS；零第三方依赖（用 Node/Electron 内置 fetch）；不得 require('electron')
   - 不写 stdout（mcp-server.js 的 stdout 是协议通道），日志走可注入的 diag
   - 纯函数（safeUrl / hostBlocked / htmlToText / parseHot）与 IO 分离，便于门禁直跑

   安全（SSRF 守卫）：
   - 只允许 http / https；禁本机与私网/保留地址（含 IPv4-mapped IPv6）
   - **手动跟重定向**（最多 3 跳），每一跳的落点都要重新过守卫
   - 单跳超时 10s；响应体硬上限 512KB（流式截断，不整包读进内存）
   已知局限（写在此处，勿当已解决）：不做 DNS 解析后的二次校验，
   因此「公网域名解析到内网 IP」这类 DNS rebinding 不在守卫范围内。
   ================================================================== */

const DEFAULT_HOP_TIMEOUT_MS = 10000;
const MAX_REDIRECTS = 3;
const MAX_BYTES = 512 * 1024;          // 单次抓取响应体上限
const DEFAULT_MAX_CHARS = 8000;        // 回填给模型的文本上限（主进程 clampText 再兜一层）
const MAX_MAX_CHARS = 40000;
const UA = 'Glean/2.17 (+desktop; markdown notes app)';

// --------------------------- 纯函数：URL 守卫 ---------------------------

function ipv4Blocked(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;                       // 不是点分十进制 → 交给调用方
  const o = m.slice(1).map(Number);
  if (o.some((n) => n > 255)) return true;
  const [a, b] = o;
  if (a === 0 || a === 10 || a === 127) return true;             // 0/8 本机 10/8 私网 127/8 环回
  if (a === 192 && b === 168) return true;                        // 192.168/16
  if (a === 172 && b >= 16 && b <= 31) return true;               // 172.16/12
  if (a === 169 && b === 254) return true;                        // 169.254/16 链路本地（云元数据）
  if (a === 100 && b >= 64 && b <= 127) return true;              // 100.64/10 CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true;           // 198.18/15 基准测试段
  if (a >= 224) return true;                                      // 组播 / 保留（含 255.255.255.255）
  return false;
}

/** 展开 IPv6 字面量为 8 组（'::' 补零）；非法返回 null */
function expandV6(h) {
  const parts = String(h).split('::');
  if (parts.length > 2) return null;
  const toG = (seg) => (seg ? seg.split(':') : []);
  if (parts.length === 1) {
    const g = toG(parts[0]);
    return g.length === 8 ? g : null;
  }
  const head = toG(parts[0]);
  const tail = toG(parts[1]);
  const miss = 8 - head.length - tail.length;
  if (miss < 0) return null;
  const out = head.concat(new Array(miss).fill('0')).concat(tail);
  return out.length === 8 ? out : null;
}

/**
 * 取 IPv6 里嵌入的 IPv4（IPv4-mapped ::ffff:a.b.c.d / IPv4-compatible ::a.b.c.d），无则 null。
 * ★ 必须同时支持「十六进制形态」：Node 的 URL 会把 http://[::ffff:127.0.0.1] 规范化成
 *   [::ffff:7f00:1] 交给 hostname → 只按点分形式匹配会漏判（实测踩过）。
 */
function v6EmbeddedV4(bare) {
  let s = String(bare).toLowerCase();
  const dotted = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (dotted) {
    const o = dotted[1].split('.').map(Number);
    if (o.some((n) => n > 255)) return dotted[1];              // 非法点分：原样交回（ipv4Blocked 会拦）
    const g6 = ((o[0] << 8) | o[1]).toString(16);
    const g7 = ((o[2] << 8) | o[3]).toString(16);
    s = s.slice(0, dotted.index).replace(/:$/, '') + ':' + g6 + ':' + g7;   // 统一转成十六进制形态
  }
  const g = expandV6(s);
  if (!g) return null;
  const isZero = (x) => /^0+$/.test(x);
  const mapped = g.slice(0, 5).every(isZero) && /^ffff$/i.test(g[5]);
  const compat = g.slice(0, 6).every(isZero);
  if (!mapped && !compat) return null;
  const hi = parseInt(g[6], 16), lo = parseInt(g[7], 16);
  if (!isFinite(hi) || !isFinite(lo)) return null;
  return [(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255].join('.');
}

function hostBlocked(hostname) {
  let h = String(hostname == null ? '' : hostname).trim().toLowerCase();
  if (!h) return true;
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);   // IPv6 字面量去括号
  const bare = h.replace(/\.$/, '');
  if (bare === 'localhost' || bare.endsWith('.localhost')) return true;
  if (bare.endsWith('.local') || bare.endsWith('.internal') || bare.endsWith('.lan')) return true;
  const emb = v6EmbeddedV4(bare);                                // IPv4-mapped / IPv4-compatible
  if (emb !== null) { const r = ipv4Blocked(emb); if (r !== null) return r; }
  const v4 = ipv4Blocked(bare);
  if (v4 !== null) return v4;
  const v6 = bare.replace(/^\[|\]$/g, '');
  if (v6 === '::' || v6 === '::1') return true;
  if (/^f[cd][0-9a-f]{2}:/.test(v6)) return true;                 // fc00::/7 唯一本地
  if (/^fe[89ab][0-9a-f]:/.test(v6)) return true;                 // fe80::/10 链路本地
  return false;                                                   // 其余按域名放行（DNS 解析后不复查：见文件头已知局限）
}

/** safeUrl(raw) -> { ok:true, url } | { ok:false, reason } */
function safeUrl(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return { ok: false, reason: 'url 不能为空' };
  if (s.length > 2048) return { ok: false, reason: 'url 过长' };
  let u;
  try { u = new URL(s); } catch { return { ok: false, reason: '不是合法 URL：' + s.slice(0, 80) }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { ok: false, reason: '只允许 http / https（收到 ' + u.protocol + '）' };
  }
  if (u.username || u.password) return { ok: false, reason: '不允许 URL 内嵌账号密码' };
  if (hostBlocked(u.hostname)) return { ok: false, reason: '禁止访问本机 / 内网地址：' + u.hostname };
  return { ok: true, url: u.toString() };
}

// --------------------------- 纯函数：HTML → 文本 ---------------------------

function decodeEntities(s) {
  return String(s)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, d) => { try { return String.fromCodePoint(Number(d)); } catch { return ''; } })
    .replace(/&amp;/gi, '&');
}

/** 兜底摘要：<meta name="description"> / og:description（SPA 站点正文全在 JS 里，正文抽取只剩标题） */
function metaDescription(html) {
  const s = String(html == null ? '' : html);
  const re1 = /<meta[^>]+(?:name|property)=["'](?:description|og:description|twitter:description)["'][^>]*content=["']([^"']{10,600})["']/i;
  const re2 = /<meta[^>]+content=["']([^"']{10,600})["'][^>]*(?:name|property)=["'](?:description|og:description|twitter:description)["']/i;
  const m = re1.exec(s) || re2.exec(s);
  return m ? decodeEntities(m[1]).replace(/\s+/g, ' ').trim() : '';
}

/** 粗粒度但稳定的正文提取：去脚本样式 → 块级标签换行 → 剥标签 → 压空行 */
function htmlToText(html) {
  let s = String(html == null ? '' : html);
  s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(br|hr)\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|header|footer|blockquote)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  s = s.replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

// --------------------------- 纯函数：热榜解析 ---------------------------

function clampInt(v, min, max, dflt) {
  const n = Number(v);
  if (!isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

/** 百度热搜 board JSON：data.cards[].content[]（其中可能再嵌一层 content[]） */
function parseBaiduHot(json) {
  const out = [];
  const cards = (json && json.data && Array.isArray(json.data.cards)) ? json.data.cards : [];
  const pushItems = (arr) => {
    for (const it of (Array.isArray(arr) ? arr : [])) {
      if (!it || typeof it !== 'object') continue;
      if (Array.isArray(it.content)) { pushItems(it.content); continue; }   // 多一层嵌套
      const title = String(it.word || it.query || it.title || '').trim();
      if (!title) continue;
      out.push({ title: title, url: String(it.url || it.rawUrl || '').trim(), hot: it.hotScore != null ? String(it.hotScore) : '' });
    }
  };
  for (const c of cards) pushItems(c && c.content);
  return out;
}

/** 今日头条热榜 JSON：data[] { Title, HotValue, Url } */
function parseToutiaoHot(json) {
  const arr = (json && Array.isArray(json.data)) ? json.data : [];
  return arr.map((it) => ({
    title: String((it && it.Title) || '').trim(),
    url: String((it && it.Url) || '').trim(),
    hot: (it && it.HotValue != null) ? String(it.HotValue) : '',
  })).filter((x) => x.title);
}

// --------------------------- IO ---------------------------

const HOT_SOURCES = {
  baidu: {
    label: '百度热搜',
    url: 'https://top.baidu.com/api/board?platform=wise&tab=realtime',
    parse: parseBaiduHot,
  },
  toutiao: {
    label: '今日头条热榜',
    url: 'https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc',
    parse: parseToutiaoHot,
  },
};

function createNetTools(opts) {
  opts = opts || {};
  const diag = (typeof opts.diag === 'function') ? opts.diag : function () {};
  const doFetch = (typeof opts.fetchImpl === 'function') ? opts.fetchImpl : fetch;
  const hopTimeoutMs = clampInt(opts.timeoutMs, 1000, 60000, DEFAULT_HOP_TIMEOUT_MS);

  /** 读响应体，硬上限 MAX_BYTES（流式，避免整包进内存） */
  async function readCapped(res) {
    const len = Number(res.headers && res.headers.get ? res.headers.get('content-length') : 0);
    if (len && len > MAX_BYTES) return { text: '', tooBig: true };
    if (!res.body || typeof res.body.getReader !== 'function') {
      const t = await res.text();
      return { text: t.slice(0, MAX_BYTES), tooBig: t.length > MAX_BYTES };
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let out = '';
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      out += dec.decode(value, { stream: true });
      if (n >= MAX_BYTES) { try { await reader.cancel(); } catch { /* 已结束/不可取消：忽略 */ } return { text: out, tooBig: true }; }
    }
    return { text: out, tooBig: false };
  }

  /** 手动跟重定向：每一跳落点都重新过 SSRF 守卫 */
  async function fetchText(rawUrl) {
    let cur = safeUrl(rawUrl);
    if (!cur.ok) return { ok: false, error: cur.reason };
    let url = cur.url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const ac = new AbortController();
      const timer = setTimeout(() => { try { ac.abort(); } catch { /* 已结束 */ } }, hopTimeoutMs);
      let res;
      try {
        res = await doFetch(url, { method: 'GET', redirect: 'manual', signal: ac.signal, headers: { 'User-Agent': UA, Accept: 'text/html,application/json;q=0.9,*/*;q=0.5' } });
      } catch (err) {
        clearTimeout(timer);
        return { ok: false, error: '请求失败：' + ((err && err.message) || String(err)) };
      }
      clearTimeout(timer);
      const status = res.status;
      if (status >= 300 && status < 400) {
        const loc = res.headers && res.headers.get ? res.headers.get('location') : null;
        if (!loc) return { ok: false, error: 'HTTP ' + status + '（重定向缺 location）' };
        let next;
        try { next = new URL(loc, url).toString(); } catch { return { ok: false, error: '重定向地址非法：' + String(loc).slice(0, 60) }; }
        const chk = safeUrl(next);
        if (!chk.ok) return { ok: false, error: '重定向被拒：' + chk.reason };
        url = chk.url;
        continue;
      }
      if (!res.ok) return { ok: false, error: 'HTTP ' + status };
      const ctype = String((res.headers && res.headers.get ? res.headers.get('content-type') : '') || '');
      let body;
      try { body = await readCapped(res); } catch (err) { return { ok: false, error: '读取响应失败：' + ((err && err.message) || String(err)) }; }
      if (body.tooBig && !body.text) return { ok: false, error: '响应体超过上限（' + Math.round(MAX_BYTES / 1024) + 'KB）' };
      return { ok: true, url: url, status: status, contentType: ctype, text: body.text, truncated: body.tooBig };
    }
    return { ok: false, error: '重定向次数超过上限（' + MAX_REDIRECTS + '）' };
  }

  function textResult(t) { return { content: [{ type: 'text', text: String(t) }] }; }

  function toolDefs() {
    return [
      {
        name: 'hot_news',
        description: '读取当前全网热搜榜（真实联网）：百度热搜 / 今日头条热榜。返回标题、链接与热度。用户要「今天的新闻 / 热搜 / 大事」时先用它取回真实榜单，再据此整理，不要凭记忆编造。',
        inputSchema: {
          type: 'object',
          properties: {
            source: { type: 'string', description: 'baidu（百度热搜）/ toutiao（今日头条热榜）/ all（两榜合并，默认）' },
            limit: { type: 'number', description: '每榜返回条数，默认 15，上限 30' },
          },
        },
      },
      {
        name: 'fetch_url',
        description: '抓取一个 http/https 网页并转成纯文本（去脚本与标签）。用于把热搜里的某条打开看详情，或读取用户给的链接。禁本机与内网地址。',
        inputSchema: {
          type: 'object',
          properties: {
            url: { type: 'string', description: '要抓取的完整网址（http/https）' },
            maxChars: { type: 'number', description: '返回文本上限，默认 8000 字' },
          },
          required: ['url'],
        },
      },
    ];
  }

  async function callTool(name, args) {
    args = args || {};
    if (name === 'hot_news') {
      const src = String(args.source || 'all').toLowerCase();
      const limit = clampInt(args.limit, 1, 30, 15);
      const keys = (src === 'all') ? ['baidu', 'toutiao'] : (HOT_SOURCES[src] ? [src] : null);
      if (!keys) return textResult('source 只支持 baidu / toutiao / all');
      const blocks = [];
      for (const k of keys) {
        const s = HOT_SOURCES[k];
        const r = await fetchText(s.url);
        if (!r.ok) { blocks.push('【' + s.label + '】获取失败：' + r.error); continue; }
        let json = null;
        try { json = JSON.parse(r.text); } catch { blocks.push('【' + s.label + '】返回内容不是 JSON（可能被网关拦截）'); continue; }
        const list = s.parse(json).slice(0, limit);
        if (!list.length) { blocks.push('【' + s.label + '】榜单为空'); continue; }
        blocks.push('【' + s.label + '】(共 ' + list.length + ' 条)\n' + list.map((it, i) => (i + 1) + '. ' + it.title
          + (it.hot ? '（热度 ' + it.hot + '）' : '') + (it.url ? '\n   ' + it.url : '')).join('\n'));
      }
      const stamp = new Date().toLocaleString('zh-CN', { hour12: false });
      return textResult('抓取时间：' + stamp + '\n\n' + blocks.join('\n\n'));
    }
    if (name === 'fetch_url') {
      const r = await fetchText(args.url);
      if (!r.ok) return textResult('抓取失败：' + r.error);
      const maxChars = clampInt(args.maxChars, 500, MAX_MAX_CHARS, DEFAULT_MAX_CHARS);
      const isJson = /json/i.test(r.contentType || '');
      let text = isJson ? r.text : htmlToText(r.text);
      // SPA / 反爬页常常「正文全在 JS」→ 抽出来只剩标题。此时补 <meta description> 作摘要，
      // 并明说这是摘要而非全文（不许让模型误以为拿到的就是全文）。
      let note = '';
      if (!isJson && text.length < 200) {
        const desc = metaDescription(r.text);
        if (desc) { note = '（正文未在 HTML 中直出，以下为页面摘要）\n'; text = text + '\n\n' + desc; }
      }
      if (text.length > maxChars) text = text.slice(0, maxChars);
      const head = '来源：' + r.url + '（HTTP ' + r.status + (r.contentType ? ' · ' + r.contentType.split(';')[0] : '') + '）'
        + (r.truncated ? '（响应体超大，已截断）' : '');
      diag('[net-tools] fetch_url ' + r.url + ' → ' + text.length + ' 字');
      return textResult(head + '\n\n' + note + text);
    }
    return null;
  }

  return { toolDefs, callTool, fetchText };
}

module.exports = {
  createNetTools,
  safeUrl,
  hostBlocked,
  expandV6,
  v6EmbeddedV4,
  htmlToText,
  metaDescription,
  parseBaiduHot,
  parseToutiaoHot,
  decodeEntities,
  HOT_SOURCES,
  MAX_BYTES,
};
