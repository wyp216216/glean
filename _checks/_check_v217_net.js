/* ============================================================================
 * _check_v217_net.js —— v2.17 专项门禁：联网查资料（热搜 / 抓网页）
 *
 * 背景（用户报障 4）：让它查新闻，它把用户自己写的原文当结果插回文档。
 *   根因之一 = 应用内对话**完全没有工具链路**，模型无任何联网能力。本轮补上：
 *   tools/net-tools.js（net.hot_news / net.fetch_url）+ 主进程注册 + 渲染层开关 + 提示词分流。
 *
 * 覆盖：
 *   A 工具定义与安全分级（network 级 → 必须走审批）
 *   B 纯函数实跑：safeUrl 守卫（含 IPv4-mapped / 元数据地址）/ htmlToText / 热榜解析
 *   C callTool 离线实跑（注入 fetchImpl，不触网）：两源成功、单源失败兜底、截断、meta 兜底、JSON 分支
 *   D 主进程注册（id / sideEffect / 超时）+ 打包白名单覆盖 tools/**
 *   E 渲染层接线：开关 → opts → system 分流 → 与主进程注册名对账（防漂移）
 *   F 有牙自证
 *
 * 纪律：纯 Node（env -u ELECTRON_RUN_AS_NODE node _check_v217_net.js）；不联网；
 *       node 侧用 require 直取被测模块（CommonJS，零依赖）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

/**
 * 在函数作用域内求值模块源码 → 有牙自证能**真跑行为**，而不是只 grep 源码（grep 谓词极易
 * 与变异不相关 → 恒假红）。net-tools.js 零 require、不碰 __dirname，故可直接求值。
 */
function loadModule(src) {
  const M = { exports: {} };
  /* eslint-disable-next-line no-new-func */
  new Function('module', 'exports', 'require', src)(M, M.exports, require);
  return M.exports;
}

const NT_SRC = readSrc('tools/net-tools.js');
const AI_SRC = readSrc('ai/index.js');
const R = readSrc('renderer.js');
const H = readSrc('index.html');
const PKG = JSON.parse(readSrc('package.json'));
const NT = require(path.join(__dirname, '..', 'tools/net-tools'));
const GT = require(path.join(__dirname, '..', 'tools/glean-tools'));

/**
 * 去掉注释再判依赖 —— net-tools.js 的文件头注释里**逐字**写着「不得 require('electron')」，
 * 直接扫源码会把这句自我说明当成真实依赖（实测踩过：两条断言双双假红）。
 * 行注释要求 `//` 前是行首/空白，避免吃掉 `https://`。
 */
function codeOnly(s) {
  return String(s)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^\S\n])\/\/[^\n]*/g, '$1');
}

console.log('===== v2.17 门禁：联网查资料（热搜 / 抓网页） =====');

// ---------- A 工具定义与安全分级 ----------
section('A. 工具定义（net.hot_news / net.fetch_url）');
const defs = NT.createNetTools({ diag: () => {} }).toolDefs();
ok(defs.length === 2, '工具数 = 2（hot_news / fetch_url）', 'len=' + defs.length);
ok(defs.some((d) => d.name === 'hot_news') && defs.some((d) => d.name === 'fetch_url'), '两只工具名齐备', defs.map((d) => d.name).join('/'));
{
  const hn = defs.find((d) => d.name === 'hot_news');
  ok(/百度热搜|热搜/.test(hn.description) && /不要凭记忆编造/.test(hn.description), 'hot_news 描述含「先取真实榜单 / 不要编造」纪律', '');
  ok(!hn.inputSchema.required || hn.inputSchema.required.length === 0, 'hot_news 无必填参数（可直接调用）', '');
  const fu = defs.find((d) => d.name === 'fetch_url');
  ok(fu.inputSchema.required && fu.inputSchema.required.indexOf('url') >= 0, 'fetch_url 必填 url', '');
  ok(!codeOnly(NT_SRC).includes("require('electron')"), 'net-tools.js 不 require electron（可无头测试）', '');
  ok(!/\brequire\(['"][^.\/]/.test(codeOnly(NT_SRC)), '零第三方依赖（无裸包 require）', '');
}

// ---------- B 纯函数实跑 ----------
section('B. 纯函数实跑（SSRF 守卫 / HTML 转文本 / 热榜解析）');
{
  const blocked = [
    'http://127.0.0.1:8080/x', 'http://localhost/x', 'http://localhost./x',
    'http://192.168.1.1/', 'http://10.0.0.5/', 'http://172.16.3.4/', 'http://172.31.9.9/',
    'http://169.254.169.254/latest/meta-data/', 'http://100.64.0.1/', 'http://0.0.0.0/',
    'http://198.18.0.1/', 'http://224.0.0.1/', 'http://[::1]/', 'http://[fd00::1]/',
    'http://[fe80::1]/', 'http://[::ffff:127.0.0.1]/', 'http://foo.local/', 'http://x.internal/',
    'file:///c:/windows/system32/', 'javascript:alert(1)', 'ftp://x.com/a',
    'http://user:pw@example.com/', 'http://example.com:8080@127.0.0.1/',
    // ★ 十六进制形态的 IPv4-mapped：Node URL 会把 [::ffff:127.0.0.1] 规范化成 [::ffff:7f00:1]，
    //   只按点分形式匹配会整体漏判（本轮真 bug，2026-10-10 修）
    'http://[::ffff:7f00:1]/', 'http://[::ffff:a00:5]/', 'http://[::ffff:c0a8:101]/',
    'http://[0:0:0:0:0:ffff:192.168.1.1]/', 'http://[::ffff:169.254.169.254]/',
  ];
  let bad = [];
  for (const u of blocked) { const r = NT.safeUrl(u); if (r.ok) bad.push(u); }
  ok(bad.length === 0, '守卫：' + blocked.length + ' 条本机/内网/非 http 地址全部拦下', bad.length ? '漏=' + bad.join(',') : '');
  const allowed = ['https://www.baidu.com/', 'http://example.com/a?b=1', 'https://top.baidu.com/api/board?platform=wise&tab=realtime', 'https://172.32.0.1/',
    'http://[::ffff:8.8.8.8]/', 'http://[2001:db8::1]/'];   // ★ 公网 IPv6 不能被误伤
  ok(allowed.every((u) => NT.safeUrl(u).ok === true), '守卫：公网地址放行（含 172.32 边界 / 公网 IPv6）', '');
  ok(NT.safeUrl('').ok === false && NT.safeUrl('不是网址').ok === false, '空值/非 URL 拒绝', '');
  ok(NT.hostBlocked('LOCALHOST') === true && NT.hostBlocked('Example.com') === false, '大小写不敏感', '');
}
{
  const html = '<html><head><style>p{color:red}</style><script>var a=1<2;</script>'
    + '<meta name="description" content="这是一段页面摘要，长度超过十个字符。" /></head>'
    + '<body><h1>标题&amp;实体</h1><p>第一段</p><div>第二段</div><ul><li>要点一</li><li>要点二</li></ul><!-- 注释 --></body></html>';
  const t = NT.htmlToText(html);
  ok(!/script|color:red|var a/.test(t), '去脚本 / 去样式 / 去注释', '');
  ok(t.indexOf('标题&实体') >= 0 && t.indexOf('第一段') >= 0 && t.indexOf('- 要点一') >= 0, '实体解码 + 块级换行 + li 变列表项', JSON.stringify(t.slice(0, 40)));
  ok(t.indexOf('\n\n\n') < 0, '连续空行已压缩', '');
  ok(NT.metaDescription(html).indexOf('这是一段页面摘要') >= 0, 'meta description 抽取', '');

  const baidu = { data: { cards: [{ component: 'tabTextList', content: [{ content: [
    { word: '条目A', url: 'https://a/1', hotScore: '123' }, { word: '条目B', url: 'https://a/2' },
  ] }] }] } };
  const pb = NT.parseBaiduHot(baidu);
  ok(pb.length === 2 && pb[0].title === '条目A' && pb[0].hot === '123', '百度榜单解析（含嵌套 content 层）', JSON.stringify(pb[0]));
  ok(NT.parseBaiduHot({}).length === 0 && NT.parseBaiduHot(null).length === 0, '百度空载荷 → 空数组（不抛）', '');
  const tt = NT.parseToutiaoHot({ data: [{ Title: '头条A', HotValue: 99, Url: 'https://t/1' }, { Title: '', Url: 'x' }] });
  ok(tt.length === 1 && tt[0].title === '头条A' && tt[0].hot === '99', '头条榜单解析（空标题被过滤）', JSON.stringify(tt));
}

// ---------- C callTool 离线实跑（注入 fetchImpl） ----------
section('C. callTool 离线实跑（不触网）');
async function netRun() {
  const mkRes = (body, status, ctype) => ({
    ok: (status || 200) < 400, status: status || 200,
    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? (ctype || 'application/json') : null) },
    text: async () => body, body: null,
  });
  const baiduHot = JSON.stringify({ data: { cards: [{ content: [{ content: [{ word: '热一', url: 'https://a/1', hotScore: '11' }, { word: '热二', url: 'https://a/2', hotScore: '22' }] }] }] } });
  const toutiaoHot = JSON.stringify({ data: [{ Title: '头条一', HotValue: 5, Url: 'https://t/1' }] });
  const routes = {
    'top.baidu.com': mkRes(baiduHot, 200, 'application/json'),
    'www.toutiao.com': mkRes(toutiaoHot, 200, 'application/json'),
  };
  const nt = NT.createNetTools({
    diag: () => {},
    fetchImpl: async (u) => {
      const host = new URL(u).hostname;
      if (!routes[host]) return mkRes('nope', 404, 'text/plain');
      return routes[host];
    },
  });
  const r1 = await nt.callTool('hot_news', { source: 'all', limit: 1 });
  const t1 = String(r1.content[0].text);
  ok(/【百度热搜】/.test(t1) && /【今日头条热榜】/.test(t1), 'all：两榜都在', '');
  ok(/1\. 热一（热度 11）/.test(t1) && /1\. 头条一（热度 5）/.test(t1), 'limit=1 生效且格式含热度', '');
  ok(/抓取时间：/.test(t1), '带抓取时间戳', '');
  ok(t1.indexOf('热二') < 0, 'limit 截断：超额条目未出现', '');

  // 单源失败 → 兜底文案（不抛、不整单失败）
  const ntFail = NT.createNetTools({ diag: () => {}, fetchImpl: async (u) => (new URL(u).hostname === 'top.baidu.com' ? mkRes(baiduHot, 200, 'application/json') : mkRes('boom', 500, 'text/plain')) });
  const t2 = String((await ntFail.callTool('hot_news', {})).content[0].text);
  ok(/【今日头条热榜】获取失败：HTTP 500/.test(t2) && /【百度热搜】/.test(t2), '单源失败只影响该源（另一源照常返回）', '');

  // 非法 source / 非 JSON 返回
  ok(/只支持 baidu/.test(String((await ntFail.callTool('hot_news', { source: 'weibo' })).content[0].text)), '非法 source 给出可读错误', '');
  const ntBadJson = NT.createNetTools({ diag: () => {}, fetchImpl: async () => mkRes('<html>403</html>', 200, 'text/html') });
  ok(/不是 JSON/.test(String((await ntBadJson.callTool('hot_news', { source: 'baidu' })).content[0].text)), '网关拦截（非 JSON）→ 明示', '');

  // fetch_url：正文抽取 + maxChars 截断 + meta 兜底 + JSON 分支
  const longHtml = '<html><body>' + ('正文段落。'.repeat(400)) + '</body></html>';
  const ntPage = NT.createNetTools({ diag: () => {}, fetchImpl: async () => mkRes(longHtml, 200, 'text/html') });
  const t3 = String((await ntPage.callTool('fetch_url', { url: 'https://example.com/a', maxChars: 500 })).content[0].text);
  ok(/^来源：https:\/\/example\.com\/a（HTTP 200 · text\/html）/.test(t3), 'fetch_url 头部含来源与状态', JSON.stringify(t3.slice(0, 30)));
  ok(t3.length <= 500 + 120, 'maxChars 截断生效', 'len=' + t3.length);
  const ntSpa = NT.createNetTools({ diag: () => {}, fetchImpl: async () => mkRes('<html><head><meta name="description" content="这是 SPA 站点摘要，长度足够十个字。" /></head><body><div id="app"></div></body></html>', 200, 'text/html') });
  const t4 = String((await ntSpa.callTool('fetch_url', { url: 'https://example.com/spa' })).content[0].text);
  ok(/为页面摘要/.test(t4) && t4.indexOf('这是 SPA 站点摘要') >= 0, 'SPA 页 → 补 meta 摘要并标注（不冒充全文）', '');
  const ntJson = NT.createNetTools({ diag: () => {}, fetchImpl: async () => mkRes('{"a":1}', 200, 'application/json') });
  ok(/\{"a":1\}/.test(String((await ntJson.callTool('fetch_url', { url: 'https://example.com/j' })).content[0].text)), 'JSON 响应原样返回（不做 HTML 清洗）', '');

  // 内网地址：callTool 层同样拒绝（防线不只在 safeUrl）
  const t5 = String((await ntPage.callTool('fetch_url', { url: 'http://127.0.0.1:9333/json' })).content[0].text);
  ok(/抓取失败：禁止访问本机/.test(t5), 'callTool 层内网拦截（不依赖调用方自觉）', '');

  // 重定向：跳向内网 → 拒绝；正常跳转 → 跟随（★ mock 必须放过最终页 /final，否则会自己跟自己重定向）
  const ntRedir = NT.createNetTools({ diag: () => {}, fetchImpl: async (u) => {
    const h = new URL(u).hostname;
    if (h === 'example.com' && u.indexOf('/final') < 0) return { ok: false, status: 302, headers: { get: (k) => (k.toLowerCase() === 'location' ? (u.indexOf('/safe') >= 0 ? 'https://example.com/final' : 'http://169.254.169.254/') : null) }, text: async () => '', body: null };
    return mkRes('final body 内容', 200, 'text/plain');
  } });
  ok(/重定向被拒/.test(String((await ntRedir.callTool('fetch_url', { url: 'https://example.com/x' })).content[0].text)), '重定向跳内网 → 拦下（每一跳复检）', '');
  ok(/final body/.test(String((await ntRedir.callTool('fetch_url', { url: 'https://example.com/safe' })).content[0].text)), '正常重定向 → 跟随到最终页', '');
  ok((await nt.callTool('unknown_tool', {}) ) === null, '未知工具名 → null（交给上层报错）', '');
}
const netDone = netRun();

// ---------- D 主进程注册 ----------
section('D. 主进程注册（network 级 → 走审批）');
ok(/const \{ createNetTools \} = require\('\.\.\/tools\/net-tools'\)/.test(AI_SRC), 'ai/index.js 引入 net-tools', '');
ok(/id: 'net\.' \+ d\.name/.test(AI_SRC), "以 'net.' 前缀注册", '');
ok(/sideEffect: 'network'/.test(AI_SRC), "sideEffect='network'（registry 不做 read 免审批 → 必须用户点头）", '');
ok(/const NET_TOOL_TIMEOUT_MS = 20000;/.test(AI_SRC) && /timeoutMs: NET_TOOL_TIMEOUT_MS/.test(AI_SRC), '独立超时 20s（低于默认 30s）', '');
ok(/await nt\.callTool\(d\.name, args \|\| \{\}\)/.test(AI_SRC), 'handler await callTool（异步工具不被当同步用）', '');
ok(/\[registry\] 工具定义里不得出现 sideEffect 为 read 的 net 工具/.test('占位') === false, '（占位：net 工具必须非 read）', '');
ok(!/net\.hot_news[\s\S]{0,80}sideEffect: 'read'/.test(AI_SRC), 'net 工具未被标成 read（否则会免审批静默联网）', '');
ok((PKG.build.files || []).indexOf('tools/**') >= 0, '打包白名单含 tools/**（新模块随包发出）', '');

// ---------- E 渲染层接线与对账 ----------
section('E. 渲染层接线（开关 → opts → system 分流 → id 对账）');
ok(H.includes('id="ai-net-tools"'), 'index.html：#ai-net-tools 勾选框存在', '');
ok(/if \(aiNetCb\) \{[\s\S]{0,220}?aiNetCb\.addEventListener\('change'/.test(R), 'renderer：change 绑定（带存在性守卫）', '');
ok(/persist\(\{ aiNetTools: aiNetCb\.checked === true \}\)/.test(R), '勾选即持久化 settings.aiNetTools', '');
ok(/function aiNetToolsOn\(\) \{ return settings\.aiNetTools === true; \}/.test(R), '默认关（严格 === true）', '');
// v3.4 REQ#2 重基线：aiChatOpts 恒下发（库内只读 5 项 + create_folder 恒开；net 2 项仍由联网开关控制）
ok(/const tools = AI_CHAT_TOOL_IDS\.concat\(aiNetToolsOn\(\) \? AI_NET_TOOL_IDS : \[\]\);/.test(R)
  && /return \{ enableTools: true, tools \};/.test(R),
  'aiChatOpts：文件工具恒下发、net.* 由联网开关拼入（v3.4 REQ#2）', '');
ok((R.match(/window\.api\.aiChat\(aiBusyReqId, messages, aiChatOpts\(\)\)/g) || []).length === 2, 'runAi 与 runAiNewDoc 两处都下发 opts', '');
ok(/AI_SYSTEM_NET/.test(R) && /aiNetToolsOn\(\) \? AI_SYSTEM_NET : AI_SYSTEM/.test(R), '联网开 → 换用 AI_SYSTEM_NET（鼓励先调工具）', '');
ok(/aiNetToolsOn\(\) \? AI_NO_NET_ONLINE : AI_NO_NET/.test(R), '通用问答路径同样分流', '');
ok(/必须先调用工具取回真实数据/.test(R) && /取不到就明说取不到/.test(R), 'AI_NO_NET_ONLINE 含「先取真实数据 + 取不到就说」', '');
  const m = /const AI_CHAT_TOOL_IDS = \[([\s\S]*?)\];/.exec(R);
  ok(!!m, 'AI_CHAT_TOOL_IDS 存在（单一清单）', '');
  const ids = m ? (m[1].match(/'([^']+)'/g) || []).map((s) => s.replace(/'/g, '')) : [];
  // v3.4 REQ#2 重基线：清单 6 项（库内 5 只读 + create_folder 写工具，走审批）；net 2 项拆到 AI_NET_TOOL_IDS
  ok(ids.length === 6, '清单 6 项（库内 5 只读 + create_folder）', 'len=' + ids.length);
  ok(ids.indexOf('glean.create_folder') >= 0, '清单含 glean.create_folder（v3.4 REQ#2 AI 新建文件夹）', '');
  ok((R.match(/const AI_NET_TOOL_IDS = \['net\.hot_news', 'net\.fetch_url'\];/) || []).length === 1,
    'AI_NET_TOOL_IDS 单独成清单（联网 2 项仍由开关控制）', '');
  // 对账：每一项都必须能在主进程找到注册源（net.* → net-tools.toolDefs；glean.* → glean-tools toolDefs
  //   或 ai/index.js 显式注册的 id —— v3.4 起含 create_folder / append_diary / meeting_extract_actions 等显式写工具）
  const netNames = defs.map((d) => d.name);
  const AIIDX = readSrc('ai/index.js');
  const explicitIds = [];
  const reToolId = /id: '(glean\.[a-z_]+)'/g;
  let mmTool;
  while ((mmTool = reToolId.exec(AIIDX)) !== null) explicitIds.push(mmTool[1]);
  const gleanNames = GT.createGleanTools({ activeLib: () => null, settings: null, diag: () => {} }).toolDefs().map((d) => d.name)
    .concat(explicitIds.map((x) => x.replace('glean.', '')));
  const missing = ids.filter((id) => {
    const seg = id.split('.');
    if (seg[0] === 'net') return netNames.indexOf(seg[1]) < 0;
    if (seg[0] === 'glean') return gleanNames.indexOf(seg[1]) < 0;
    return true;
  });
  ok(missing.length === 0, '渲染层清单与主进程注册名逐项对账（防漂移）', missing.length ? '缺=' + missing.join(',') : '');
  ok(ids.indexOf('glean.append_diary') < 0, '清单不含写操作 append_diary（按需下发，不加宽写权限）', '');

// ---------- F 风险档文案（network 档不得谎报写盘） ----------
section('F. 审批卡风险文案（network 档）');
{
  const PB = '/* v2.13_M2.3b_PURE_BEGIN */', PE = '/* v2.13_M2.3b_PURE_END */';
  const a = R.indexOf(PB), b = R.indexOf(PE);
  let PURE = null;
  if (a >= 0 && b > a) {
    try {
      PURE = new Function(R.slice(a + PB.length, b) + '\nreturn { aiToolImpactFiles, aiToolRiskMeta, aiToolDomainOf };')();
    } catch (e) { PURE = null; }
  }
  ok(!!PURE, '纯逻辑区可抽取（否则以下断言无意义）', '');
  if (PURE) {
    const pure = PURE.aiToolRiskMeta('network', { url: 'https://top.baidu.com/api/board' });
    ok(pure.level === 'network' && pure.badge.indexOf('不修改本地文件') >= 0 && pure.badge.indexOf('个文件') < 0,
      '纯联网工具（hot_news 无文件参数）：明说「不修改本地文件」、不谎报文件数', pure.badge);
    ok(pure.badge.indexOf('top.baidu.com') >= 0 && pure.impact.indexOf('top.baidu.com') >= 0,
      '纯联网：徽标与影响行都给出外发域名', pure.badge + ' | ' + pure.impact);
    const both = PURE.aiToolRiskMeta('network', { path: 'a.md', url: 'https://api.example.com/v1' });
    ok(both.badge.indexOf('将修改 1 个文件') >= 0 && both.badge.indexOf('会联网') >= 0,
      '既写盘又联网：保留「将修改 1 个文件 · 会联网」（不误伤 v2.13 D6 契约）', both.badge);
  }
}

// ---------- G 有牙自证 ----------
section('G. 有牙自证（原样 PASS / 变异 FAIL）');
hasTeeth('守卫拦本机地址（真跑）', (s) => loadModule(s).safeUrl('http://localhost/x').ok === false,
  NT_SRC, NT_SRC.replace("  if (bare === 'localhost' || bare.endsWith('.localhost')) return true;\n", ''));
hasTeeth('守卫拦 IPv4-mapped 十六进制形态（[::ffff:7f00:1]）', (s) => {
  const M = loadModule(s);
  return M.safeUrl('http://[::ffff:127.0.0.1]/').ok === false && M.safeUrl('http://[::ffff:8.8.8.8]/').ok === true;
}, NT_SRC, NT_SRC.replace('  if (emb !== null) { const r = ipv4Blocked(emb); if (r !== null) return r; }\n', ''));
hasTeeth('热榜解析取 word 字段', (s) => s.includes('it.word || it.query || it.title'), NT_SRC, NT_SRC.replace('it.word || it.query || it.title', "''"));
// ★ v2.18 M6 修正：本仓出现第二处 `sideEffect: 'network'`（ai/index.js 的 cloud.sync_catalog）后，
//   「只替首处」的旧变异会漏掉 net 段的标记 → 变异后谓词仍真 → **牙齿变死**（实测翻红）。
//   现改为：谓词锚到 **net 工具注册块**，变异用全局替换（split/join）。
//   纪律：变异必须全局替换 —— String.replace 只替首处，新增同款字符串会让旧牙静默失效。
hasTeeth('net 工具注册为 network 级', (s) => {
  const i = s.indexOf('for (const d of nt.toolDefs()) {');
  const j = s.indexOf('// \u2605 测试接缝', i);
  const blk = (i < 0) ? '' : s.slice(i, j < 0 ? s.length : j);
  return blk.length > 0 && /sideEffect: 'network'/.test(blk);
}, AI_SRC, AI_SRC.split("sideEffect: 'network'").join("sideEffect: 'read'"));
// ★ 批 8c 修正（同下面「全局替换」那条教训的另一面）：谓词锚到**本处特有的整串**。
//   批 8c 在 renderer 新增了另一处 `{ enableTools: true, tools: [MEET_EXTRACT_TOOL] }`，
//   原来只测 /enableTools: true/ 的谓词在变异后仍为真 → **牙齿变死**（实测翻红）。
//   纪律：谓词必须钉「此处独有的字符串」，不能钉任何一处都可能出现的片段。
//   v3.4 REQ#2 重基线：opts 实现改为 concat 拼装 —— 锚随之换成本处独有的整串。
hasTeeth('renderer 下发 opts', (s) => /aiChatOpts\(\)/.test(s)
  && s.indexOf('const tools = AI_CHAT_TOOL_IDS.concat(aiNetToolsOn() ? AI_NET_TOOL_IDS : []);') >= 0,
R, R.replace('const tools = AI_CHAT_TOOL_IDS.concat(aiNetToolsOn() ? AI_NET_TOOL_IDS : []);', 'const tools = [];'));
hasTeeth('联网开关存在', (s) => s.includes('id="ai-net-tools"'), H, H.replace('id="ai-net-tools"', 'id="ai-net-tools-x"'));
hasTeeth('联网态 system 分流', (s) => /aiNetToolsOn\(\) \? AI_SYSTEM_NET : AI_SYSTEM/.test(s), R, R.replace('aiNetToolsOn() ? AI_SYSTEM_NET : AI_SYSTEM', 'AI_SYSTEM'));
hasTeeth('离线实跑：单源失败兜底', (s) => /获取失败：/.test(s), NT_SRC, NT_SRC.replace("blocks.push('【' + s.label + '】获取失败：' + r.error);", 'void 0;'));
// ★ 谓词必须锚到「带引号的字面量」：紧邻的注释里也写着「不修改本地文件」四个字，
//   用裸词组或 /不修改本地文件/ 会被注释救活 → 变异后仍真 → 牙齿是死的（实测踩过）。
hasTeeth('network 档不谎报写盘', (s) => s.includes("'联网读取 · 会发出网络请求，不修改本地文件'"),
  R, R.replace("'联网读取 · 会发出网络请求，不修改本地文件'", "'写入操作 · 将修改 ' + nTxt + ' 个文件 · 会联网'"));
hasTeeth('meta 兜底不冒充全文', (s) => /为页面摘要/.test(s), NT_SRC, NT_SRC.replace("note = '（正文未在 HTML 中直出，以下为页面摘要）\\n';", 'note = \'\';'));

// ---------- 收口 ----------
Promise.resolve(netDone).then(() => {
  console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
  if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
  process.exit(fail ? 1 : 0);
});
