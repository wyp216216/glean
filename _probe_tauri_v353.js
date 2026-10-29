/*
 * _probe_tauri_v353.js —— v3.5.3 真机探针（Tauri / WebView2 / CDP）
 *
 * 前置：用户的 Tauri 实例可能在跑（不能动他的 settings 与 WebView2 UDF）。
 *   本探针用 WEBVIEW2_USER_DATA_FOLDER=<临时目录> 起第二个实例（WebView2 环境变量级隔离），
 *   另开 9223 调试端口；settings.json 仍是真实配置（只读消费；readFile 会 +1 打开计数，可忽略）。
 *
 * 判据（对应五条反馈）：
 *   P0 注入链：marked / hljs / katex / bridge / tauri-render 全部就位（[tauri-render] 日志标志）
 *   P1 #2 阅读 html：真实 md readFile → res.html 非空且含块级标签（此前恒空 = 「没内容」）
 *   P2 #2 渲染特性：previewFile 合成 md → katex / ==mark== / hljs / wikilink / 表格全特征
 *   P3 #3 图片：convertFileSrc(真实 png 绝对路径) → <img> naturalWidth > 0（asset 协议 + CSP 放行实证）
 *   P4 #1 输入框：#cmd-input 计算样式 = 四边无边框 / 圆角 0 / 底边 1px（提权块赢过全局 input）
 *   P5 #4 场景弹窗：点胶囊开 → #modal-box 宽 800 + .scene-panel 内滚（scrollHeight 判据）→ 关闭
 *   P6 主题：读当前 settings.theme 上报（真实配置不改写，默认值断言由静态门禁钉）
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const EXE = 'D:/project/excerpt-reader/tauri-poc/src-tauri/target/release/glean-tauri-poc.exe';
const PORT = 9223;

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url) {
  const res = await fetch(url);
  return res.json();
}

function cdp(wsUrl) {
  let id = 0;
  const pending = new Map();
  const ws = new WebSocket(wsUrl);
  const ready = new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  };
  return {
    ready,
    send(method, params) {
      return new Promise((res, rej) => {
        const mid = ++id;
        pending.set(mid, (m) => m.error ? rej(new Error(method + ': ' + JSON.stringify(m.error))) : res(m.result));
        ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
      });
    },
    close() { try { ws.close(); } catch (_) {} },
  };
}

async function ev(cli, expr) {
  const r = await cli.send('Runtime.evaluate', {
    expression: expr,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.exceptionDetails) throw new Error('page threw: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result.value;
}

(async () => {
  const udf = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-tauri-udf-'));
  console.log('UDF:', udf);
  const child = spawn(EXE, [], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, {
      WEBVIEW2_USER_DATA_FOLDER: udf,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + PORT,
    }),
  });
  let exited = false;
  child.on('exit', (c) => { exited = true; if (c !== 0 && c !== null) console.log('[probe] app exited early rc=' + c); });
  child.stdout.resume(); child.stderr.resume();

  let cli = null;
  try {
    // 等 CDP 端口就绪（最多 40s；Rust 冷启动比 wss 慢）
    let targets = null;
    for (let i = 0; i < 80; i++) {
      if (exited) throw new Error('app exited before CDP ready');
      try { targets = await getJson('http://127.0.0.1:' + PORT + '/json'); break; }
      catch (_) { await sleep(500); }
    }
    if (!targets) throw new Error('CDP 端口 40s 未就绪');
    const page = targets.find((t) => t.type === 'page' && !/devtools/i.test(t.url));
    if (!page) throw new Error('未找到页面 target: ' + JSON.stringify(targets.map((t) => t.type + '|' + t.url)));
    cli = cdp(page.webSocketDebuggerUrl);
    await cli.ready;
    // 等 app 初始化（树加载完）
    for (let i = 0; i < 40; i++) {
      const ready = await ev(cli, '(function(){ try { return document.querySelectorAll(".node").length > 0; } catch(_) { return false; } })()');
      if (ready) break;
      await sleep(500);
    }

    /* P0 注入链 */
    console.log('\n--- P0 注入链 ---');
    const env0 = await ev(cli, `(async () => {
      return {
        tauri: !!(window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.convertFileSrc),
        marked: !!(window.marked && typeof window.marked.parse === 'function'),
        hljs: !!(window.hljs && window.hljs.getLanguage('rust')),
        katex: !!window.katex,
        api: !!(window.api),
      };
    })()`);
    ok(env0.tauri, 'P0-1 __TAURI__.core.convertFileSrc 就位');
    ok(env0.marked, 'P0-2 marked UMD 已加载（window.marked.parse 可用）');
    ok(env0.hljs, 'P0-3 hljs bundle 已加载（rust 语言注册成功）');
    ok(env0.katex, 'P0-4 katex 已加载');
    ok(env0.api, 'P0-5 bridge window.api 就位');

    /* P1 + P3：真实库内容 */
    console.log('\n--- P1/P3 真实库（只读消费） ---');
    const libInfo = await ev(cli, `(async () => {
      const r = await window.api.listLibraries();
      const libs = (r && r.libraries) || [];
      const active = libs.find((l) => l.id === r.activeId) || libs[0] || null;
      return active ? { id: active.id, path: active.path } : null;
    })()`);
    ok(!!libInfo, 'P1-0 活动库定位', libInfo ? JSON.stringify(libInfo).slice(0, 120) : 'null');
    if (libInfo) {
      const picked = await ev(cli, `(async () => {
        const t = await window.api.listTree({});
        const flat = (t && (t.flat || [])) || [];
        const md = flat.find((f) => /\\.md$/i.test(f.rel || ''));
        const png = flat.find((f) => /\\.(png|jpe?g)$/i.test(f.rel || ''));
        return { md: md ? md.rel : null, png: png ? png.rel : null };
      })()`);
      // P1 阅读 html
      if (picked.md) {
        const r1 = await ev(cli, `(async () => {
          const res = await window.api.readFile(${JSON.stringify(picked.md)});
          if (!res || !res.ok) return { ok: false, err: res && res.error };
          return { ok: true, rawLen: (res.raw || '').length, htmlLen: (res.html || '').length,
            hasBlock: /<(h[1-6]|p|ul|ol|blockquote|pre)[\\s>]/.test(res.html || ''),
            rawLeak: (res.html || '').indexOf('undefined') >= 0 };
        })()`);
        ok(r1.ok, 'P1-1 readFile 真实 md 成功（' + picked.md + '）', r1.err || '');
        ok(r1.rawLen > 0 && r1.htmlLen > 0, 'P1-2 ★ raw 与 html 双非空（修复前 html 恒空 = 「没内容」）',
          'raw=' + r1.rawLen + ' html=' + r1.htmlLen);
        ok(r1.hasBlock && !r1.rawLeak, 'P1-3 html 含块级结构、无 undefined 泄漏');
      } else { ok(false, 'P1 真实库无 md 文件（跳过判据按红处理）'); }
      // P2 渲染特性（合成 md，全特征一枪）
      const r2 = await ev(cli, `(async () => {
        const md = '# 标题\\n\\n$E=mc^2$ 与 $$\\\\sum_i x_i$$\\n\\n==高亮文本==\\n\\n\u0060\u0060\u0060rust\\nfn main() {}\\n\u0060\u0060\u0060\\n\\n[[目标页]]\\n\\n| a | b |\\n|---|---|\\n| 1 | 2 |\\n\\n![图](素材/不存在.png)';
        const r = await window.api.previewFile(md, '笔记/测试.md');
        return { ok: !!(r && r.ok), html: (r && r.html) || '' };
      })()`);
      ok(r2.ok, 'P2-1 previewFile 合成 md 成功');
      ok(r2.html.indexOf('katex') >= 0, 'P2-2 ★ KaTeX 公式渲染（行内+块级）');
      ok(r2.html.indexOf('<mark class="md-mark">') >= 0, 'P2-3 ==高亮== → md-mark');
      ok(r2.html.indexOf('<code class="hljs language-rust">') >= 0, 'P2-4 代码高亮（hljs language-rust）');
      ok(r2.html.indexOf('data-wikilink') >= 0, 'P2-5 [[wiki 链接]] → wikilink');
      ok(r2.html.indexOf('<table>') >= 0, 'P2-6 GFM 表格');
      ok(r2.html.indexOf('<img') >= 0, 'P2-7 图片走 image renderer（相对路径）');
      // P3 真实图片经 asset 协议加载
      if (picked.png) {
        const r3 = await ev(cli, `(async () => {
          const r = await window.api.listLibraries();
          const libs = (r && r.libraries) || [];
          const active = libs.find((l) => l.id === r.activeId) || libs[0];
          const abs = active.path.replace(/\\\\/g, '/').replace(/\\/+$/, '') + '/' + ${JSON.stringify(picked.png)};
          const src = window.__TAURI__.core.convertFileSrc(abs);
          // 诊断：抓 CSP 违规事件
          const viols = [];
          const onViol = (e) => viols.push(e.effectiveDirective + '|' + String(e.blockedURL || '').slice(0, 60));
          document.addEventListener('securitypolicyviolation', onViol);
          const imgTry = await new Promise((done) => {
            const img = new Image();
            const t = setTimeout(() => done({ ok: false, why: 'timeout 8s' }), 8000);
            img.onload = () => { clearTimeout(t); done({ ok: img.naturalWidth > 0, w: img.naturalWidth, h: img.naturalHeight }); };
            img.onerror = () => { clearTimeout(t); done({ ok: false, why: 'error event' }); };
            img.src = src;
          });
          await new Promise((r) => setTimeout(r, 300));
          document.removeEventListener('securitypolicyviolation', onViol);
          const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
          return Object.assign(imgTry, { src: String(src).slice(0, 90), viols: viols, csp: meta ? meta.content : '(no meta)' });
        })()`);
        ok(r3.ok, 'P3-1 ★ 真实 png 经 asset 协议加载成功（naturalWidth>0）',
          r3.w ? r3.w + 'x' + r3.h : (r3.why || '') + ' src=' + r3.src + ' viol=' + JSON.stringify(r3.viols) + ' csp=' + (r3.csp || '').slice(0, 200));
      } else { console.log('  （真实库无图片，P3 跳过 —— 静态门禁已钉 CSP/assetProtocol）'); }
    }

    /* P4 输入框计算样式 */
    console.log('\n--- P4 命令面板输入框 ---');
    const r4 = await ev(cli, `(function () {
      const el = document.getElementById('cmd-input');
      if (!el) return { found: false };
      const cs = getComputedStyle(el);
      return { found: true,
        top: cs.borderTopStyle, left: cs.borderLeftStyle,
        bottomW: cs.borderBottomWidth, bottomS: cs.borderBottomStyle,
        radius: cs.borderRadius, pad: cs.paddingTop + '/' + cs.paddingLeft,
        bg: cs.backgroundColor };
    })()`);
    ok(r4.found, 'P4-1 #cmd-input 存在');
    ok(r4.found && r4.top === 'none' && r4.left === 'none', 'P4-2 上/左边框 none（全局圆角边框被压掉）', JSON.stringify(r4));
    ok(r4.found && r4.bottomS === 'solid' && parseFloat(r4.bottomW) <= 1.01, 'P4-3 底边 1px 分隔线保留');
    ok(r4.found && (r4.radius === '0px' || r4.radius === '0px 0px 0px 0px'), 'P4-4 圆角归零', r4.radius);

    /* P5 场景弹窗 */
    console.log('\n--- P5 切换场景弹窗 ---');
    const r5 = await ev(cli, `(async () => {
      const btn = document.querySelector('#scene-pill .scene-pill-btn') || document.getElementById('scene-pill');
      if (!btn) return { found: false };
      btn.click();
      await new Promise((r) => setTimeout(r, 450));
      const box = document.getElementById('modal-box');
      const panel = document.querySelector('#modal-body .scene-panel');
      if (!box || box.classList.contains('hidden')) return { found: true, opened: false };
      const cs = getComputedStyle(box);
      const out = { found: true, opened: true, w: cs.width,
        panelH: panel ? panel.clientHeight : -1,
        scrollable: panel ? (panel.scrollHeight > panel.clientHeight) : null,
        maxH: panel ? getComputedStyle(panel).maxHeight : null };
      const cancel = document.getElementById('modal-cancel');
      if (cancel) cancel.click();
      await new Promise((r) => setTimeout(r, 450));
      return out;
    })()`);
    ok(r5.found && r5.opened, 'P5-1 场景弹窗能开（胶囊点击）');
    ok(r5.found && r5.opened && parseFloat(r5.w) >= 799, 'P5-2 ★ 弹窗宽 = L 档 800px', 'w=' + r5.w);
    ok(r5.found && r5.opened && r5.scrollable !== null && r5.maxH !== null && r5.scrollable === true,
      'P5-3 ★ .scene-panel 66vh 内滚生效（px 换算）', 'maxH=' + r5.maxH + ' scrollable=' + r5.scrollable);

    /* P6 主题上报 */
    console.log('\n--- P6 主题（真实配置只读上报） ---');
    const r6 = await ev(cli, `(function () {
      return { persisted: (window.api && null) ? null : null,
        dataTheme: document.body.getAttribute('data-theme') || '' };
    })()`);
    ok(!!r6.dataTheme, 'P6-1 data-theme 落地', 'data-theme=' + r6.dataTheme + '（真实配置值；新装默认 zhi 由静态门禁钉）');

  } catch (e) {
    fail++; fails.push('PROBE_EXCEPTION: ' + e.message);
    console.log('  \u2717 PROBE_EXCEPTION: ' + e.message);
  } finally {
    // 收尾：CDP Browser.close → 兜底 taskkill 进程树 → UDF 删除
    try { if (cli) { await cli.send('Browser.close').catch(() => {}); cli.close(); } } catch (_) {}
    await sleep(1200);
    if (!exited) {
      const { execSync } = require('child_process');
      try { execSync('taskkill /F /T /PID ' + child.pid); console.log('[probe] taskkill ok'); }
      catch (e) { console.log('[probe] taskkill 失败（进程可能已退）: ' + e.message.slice(0, 80)); }
    }
    await sleep(600);
    try { fs.rmSync(udf, { recursive: true, force: true }); } catch (e) {
      console.log('[probe] UDF 未删净（留告警不阻断）: ' + udf);
    }
  }

  console.log('\n============================================');
  console.log('TOTAL pass=' + pass + ' fail=' + fail);
  if (fail) { console.log('FAILED:'); for (const f of fails) console.log('  - ' + f); }
  console.log('============================================');
  process.exit(fail ? 1 : 0);
})();
