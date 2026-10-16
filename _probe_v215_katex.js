/* ============================================================================
 * _probe_v215_katex.js —— v2.15 批2「P3 KaTeX 数学公式」真机 UI + 行为断言探针
 *
 * 目的：证明公式在**真实启动的应用**里四条链路真的能用，且**KaTeX 的 CSS 与字体真的加载成功**
 *      （这是本批最大的运行时风险：index.html 引的是 `node_modules/katex/dist/katex.min.css`，
 *        而该 CSS 内的 `@font-face` 用相对 `fonts/…` —— 打包/asar 与 CSP 都可能让它静默失效）。
 *
 * 断言分组：
 *   A 阅读链路（`file:read` → renderMarkdown 产出）：行内/块级公式成节点、代码块与行内代码内不渲染、
 *     货币 `$5…$6` 不成公式、`\$` 转义、坏公式不连累整篇（不得退化成 <pre>）
 *   B 预览链路（`file:preview`）与阅读链路产物**逐字节一致**（同一 renderMarkdown）
 *   C 真·UI 链路：`document.body.dataset.preview='on'` + `renderPreview()` → `#preview-pane` 内出现 .katex
 *   D ★ KaTeX CSS/字体真机可用：样式表已加载且规则可读 / @font-face 被解析出 KaTeX 字族 /
 *     `document.fonts.ready` 后确有 KaTeX 字体 status==='loaded' / .katex 计算 font-family 命中 KaTeX
 *   E ★ 四套主题可读性：在**真实 DOM**里量 .katex 颜色 vs 页面底色，颜色不同且对比度 > 3
 *   F 性能闸：>200 个行内公式时按闸截断（原样输出），不拖死渲染
 *   G 清理（可校验）：临时文档删净、库根不变、主题/减动效/预览开关/mode 复原
 *
 * ── 运行配方（同 _probe_v215.js）──────────────────────────────────────────────
 *   env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE 起 app 与探针；过滤 file:// target；
 *   reducedMotion='on'；后台跑 + 输出重定向；清理可校验（删不掉即抛错）。
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 9333;
let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function httpGetJson(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(new Error('bad json: ' + d.slice(0, 200))); } }); }).on('error', rej);
    req.setTimeout(6000, () => req.destroy(new Error('CDP /json/list 超时（app 未起稳？先 taskkill 再重起后重跑）')));
  });
}
const J = (v) => JSON.stringify(v);

// 探针用的 Markdown（刻意覆盖 §2.2 全部守卫与本批四条链路）
const MD = [
  '# 公式验证',
  '',
  '行内：$a^2+b^2=c^2$ 结束。',
  '',
  '中文紧邻：中文$x$中文。',
  '',
  '块级：',
  '',
  '$$',
  '\\int_0^1 x^2 \\, dx = \\frac{1}{3}',
  '$$',
  '',
  '围栏代码块内不渲染：',
  '',
  '```',
  '$notmath$',
  '```',
  '',
  '行内代码内不渲染：`$alsonotmath$`。',
  '',
  '货币守卫：价格 $5 到 $6 元。',
  '',
  '转义守卫：\\$5 元。',
  '',
  // ★ v2.15 批2 修：行内 `$$`（$$ 不独占一段）不得被误判为块级、不得静默插软换行。
  //   `a$$x$$` 会让 marked 块扩展 start 收到 slice(1) 后的串、`$$` 落到下标 0 被 `^` 误判为行首（off-by-one）。
  '行内 $$ 守卫A：a$$x$$',
  '',
  '行内 $$ 守卫B：设$$E=mc^2$$为。',
  '',
  '守卫1 开$后紧空白：x $ 5$ y',
  '',
  '守卫2 闭$前是空白：x $5 $ y',
  '',
  '未闭合：a $b 到这里',
  '',
  '坏公式：$\\frac{1}{$ 之后仍有正常文字。',
  '',
  '结尾正常段落（证明整篇没被坏公式吞掉）。',
].join('\n');

(async () => {
  const list = await httpGetJson('http://127.0.0.1:' + PORT + '/json/list');
  const pages = (list || []).filter((t) => t.type === 'page');
  const page = pages.find((t) => /^file:\/\//.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target（可能连到 about:blank）：' + JSON.stringify(pages.map((p) => p.url)));
  console.log('page url =', page.url);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('WebSocket 连接超时（6s）')), 6000);
    ws.addEventListener('open', () => { clearTimeout(t); res(); });
    ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); });
  });
  const send = (method, params) => new Promise((res, rej) => {
    const mid = ++id;
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 命令超时（20s）：' + method)); }, 20000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr, awaitP) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: awaitP !== false, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + expr.slice(0, 200));
    }
    if (!r.result) throw new Error('CDP 无 result：' + JSON.stringify(r).slice(0, 300));
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function poll(expr, want, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 6000)) {
      let v; try { v = await ev(expr); } catch (_) { v = undefined; }
      if (v === want) return true;
      await sleep(150);
    }
    return false;
  }
  /** v2.15 批2：KaTeX 相关断言一律用**精确根节点口径** `class="katex"`（见 A1 注释），
   *  不再保留子串版 helper，避免后来者复用到假绿口径。 */

  await send('Runtime.enable', {});
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:\/\//.test(href0), '前置0 ★ location.href 以 file:// 开头（防连 about:blank 造成假红）', href0);
    if (!/^file:\/\//.test(href0)) throw new Error('page 非 file:// → 中止：' + href0);
  }
  const ready = await poll("!!window.api && typeof window.api.readFile === 'function' && typeof window.api.previewFile === 'function'", true, 30000);
  if (!ready) throw new Error('页面未就绪：window.api.readFile / previewFile 不可达');
  const uiReady = await poll("typeof renderPreview === 'function' && !!document.getElementById('preview-pane')", true, 15000);
  if (!uiReady) throw new Error('渲染层未就绪：renderPreview / #preview-pane 不可达');
  console.log('renderer 就绪（readFile / previewFile / renderPreview / #preview-pane 全部可达）');

  // ---------- 0. 准备 ----------
  console.log('\n===== 0. 准备（减动效 / 活动库 / 临时文档）=====');
  const snap = JSON.parse(await ev(`JSON.stringify({
    reduced: document.body.dataset.reducedMotion || '',
    theme: document.body.dataset.theme || '',
    mode: mode, rel: currentRel, raw: currentRaw, dirty: dirty,
    previewOn: !!settings.previewOn, sheetMode: settings.mode,
    syntaxHelp: !!settings.syntaxHelp, preview: document.body.dataset.preview || ''
  })`));
  console.log('  [diag] 现场快照 = ' + JSON.stringify({ theme: snap.theme, mode: snap.mode, previewOn: snap.previewOn }));
  await ev("document.body.dataset.reducedMotion = 'on'; 1");
  ok(await ev("document.body.dataset.reducedMotion === 'on'"), '前置：减动效总闸已开');

  const libs = await ev('window.api.listLibraries()');
  const activeId = libs && libs.activeId;
  const activeLib = libs && (libs.libraries || []).find((l) => l.id === activeId);
  ok(!!activeId && !!activeLib && activeLib.exists, '前置：有活动文档库', activeLib ? activeLib.name : '(none)');
  if (!activeId || !activeLib) throw new Error('无活动文档库，探针无法继续');

  const SUB = '_v215katexprobe';
  const REL = SUB + '/t.md';
  const ABSDIR = path.join(activeLib.path, SUB);
  fs.rmSync(ABSDIR, { recursive: true, force: true });
  if (fs.existsSync(ABSDIR)) throw new Error('自愈失败：临时目录删不掉 → ' + ABSDIR);
  fs.mkdirSync(ABSDIR, { recursive: true });
  fs.writeFileSync(path.join(activeLib.path, REL), MD, 'utf8');
  const rootBefore = fs.readdirSync(activeLib.path).filter((n) => n !== SUB).slice().sort();
  ok(fs.existsSync(path.join(activeLib.path, REL)), '前置：临时 Markdown 已落盘', REL);

  // ---------- A. 阅读链路 ----------
  console.log('\n===== A. 阅读链路（file:read → renderMarkdown）=====');
  const rd = await ev('window.api.readFile(' + J(REL) + ')');
  ok(!!(rd && rd.ok && typeof rd.html === 'string' && rd.html.length > 200), 'A0 file:read 返回 html', 'len=' + (rd && rd.html ? rd.html.length : 0));
  const H = String((rd && rd.html) || '');
  // ★ 计数口径：只数 KaTeX 根节点 `class="katex"`（精确带闭合引号）。
  //   `/class="katex/g` 会把嵌套的 katex-html / katex-mathml / katex-display / katex-error 一起算进来
  //   （本篇实测：精确根 3 个，子串命中 26 个 —— 用子串会让「≥4」白过，是假绿的经典来源）。
  const nRoot = (s) => (String(s).match(/class="katex"/g) || []).length;
  const nK = nRoot(H);
  ok(nK === 3, 'A1 ★ 行内公式渲染成 .katex 根节点（精确 3 个：2 个行内 + 块级内的 1 个）', 'n=' + nK);
  ok(/katex-display/.test(H), 'A2 ★ 块级 $$…$$ 渲染成 .katex-display');
  // 代码块保护：剥掉 <pre> 与 <code> 段落，全篇就不该再出现 notmath
  //   （★ 必须连 <code> 一起剥：行内代码 `$alsonotmath$` 里的 "notmath" 是**子串**，只剥 <pre> 会误判）
  const stripCode = (h) => String(h).replace(/<pre[\s\S]*?<\/pre>/gi, '').replace(/<code[\s\S]*?<\/code>/gi, '');
  ok(!/notmath/.test(stripCode(H)), 'A3 ★★ 围栏代码块内的 $notmath$ 未渲染（剥掉 <pre> 与 <code> 后全文不再出现 notmath）');
  const codeSegs = H.match(/<pre[\s\S]*?<\/pre>/gi) || [];
  ok(codeSegs.length >= 1 && codeSegs.every((s) => !/class="katex"/.test(s)), 'A4 ★ 所有 <pre> 段内均无 katex 根节点（代码块内不渲染，端到端）', 'pre 段数=' + codeSegs.length);
  ok(/<pre><code>\$notmath\$<\/code><\/pre>/.test(H), 'A4b ★ 正向证据：代码块内确实是**原文** `$notmath$`（不是仅「不存在」）');
  ok(/<code>\$alsonotmath\$<\/code>/.test(H) || (!/alsonotmath/.test(stripCode(H))), 'A5 ★ 行内代码 `$alsonotmath$` 原样保留、未渲染');
  // 货币守卫：`价格 $5 到 $6 元` 所在段落不得有 katex
  const mCur = /<p>([^<]*价格[^<]*)<\/p>/.exec(H);
  ok(!!mCur && /价格 \$5 到 \$6 元/.test(mCur[1]) && !/katex/.test(mCur[1]), 'A6 ★★ 货币 `价格 $5 到 $6 元` 原样输出、不成公式', mCur ? J(mCur[1]) : '(未匹配到该段落)');
  // 转义：\$5 输出字面 $5
  const mEsc = /<p>([^<]*转义守卫[^<]*)<\/p>/.exec(H);
  ok(!!mEsc && /转义守卫：\$5 元/.test(mEsc[1]), 'A7 ★ `\\$5` 转义为字面 $5、不成公式', mEsc ? J(mEsc[1]) : '(未匹配)');
  // 守卫 1/2
  const mG1 = /<p>([^<]*守卫1[^<]*)<\/p>/.exec(H);
  const mG2 = /<p>([^<]*守卫2[^<]*)<\/p>/.exec(H);
  ok(!!mG1 && /x \$ 5\$ y/.test(mG1[1]) && !/katex/.test(mG1[1]), 'A8 ★ 守卫1（开 $ 后紧空白）不成公式', mG1 ? J(mG1[1]) : '(未匹配)');
  ok(!!mG2 && /x \$5 \$ y/.test(mG2[1]) && !/katex/.test(mG2[1]), 'A9 ★ 守卫2（闭 $ 前是空白）不成公式', mG2 ? J(mG2[1]) : '(未匹配)');
  // 未闭合
  const mUn = /<p>([^<]*未闭合[^<]*)<\/p>/.exec(H);
  ok(!!mUn && !/katex/.test(mUn[1]), 'A10 ★ 未闭合 `a $b` 不成公式（不吞到文末）', mUn ? J(mUn[1]) : '(未匹配)');
  // 坏公式不连累整篇
  ok(!/^<pre>/.test(H.trim()) && /<h1/.test(H), 'A11 ★★ 含坏公式 `$\\frac{1}{$` 时**整篇未退化为 <pre>**（<h1> 仍在）', 'head=' + J(H.slice(0, 24)));
  ok(/结尾正常段落/.test(H), 'A12 ★ 坏公式之后的正常内容仍渲染（结尾段落存在）');
  // ★ v2.15 批2 修（marked 块扩展 start 的 slice(1) off-by-one）：行内 `$$` 必须原样保留
  const mIA = /<p>([^<]*守卫A[^<]*)<\/p>/.exec(H);
  ok(!!mIA && mIA[1] === '行内 $$ 守卫A：a$$x$$',
    'A13 ★★ 行内 `a$$x$$` 原样输出（未被升为块级公式、无软换行）', mIA ? J(mIA[1]) : '(未匹配)');
  const mIB = /<p>([^<]*守卫B[^<]*)<\/p>/.exec(H);
  ok(!!mIB && mIB[1] === '行内 $$ 守卫B：设$$E=mc^2$$为。',
    'A14 ★★ `设$$E=mc^2$$为。` 原样输出（不再静默插软换行）', mIB ? J(mIB[1]) : '(未匹配)');
  ok((H.match(/class="katex"/g) || []).length === 3, 'A15 ★ 行内 `$$` 未增加 .katex 根节点（仍恰为 3，与 A1 互证）', 'n=' + (H.match(/class="katex"/g) || []).length);
  const nBad = (H.match(/katex-error/g) || []).length;
  console.log('  [diag] katex-error 节点数 = ' + nBad + '（throwOnError:false 时坏公式以红字原样呈现，不抛异常）');

  // ---------- B. 预览链路一致性 ----------
  console.log('\n===== B. 预览链路（file:preview）与阅读链路同源 =====');
  const pv = await ev('window.api.previewFile(' + J(MD) + ', ' + J(REL) + ')');
  ok(!!(pv && pv.ok && typeof pv.html === 'string'), 'B0 file:preview 返回 html');
  ok(String(pv && pv.html) === H, 'B1 ★ 预览产物与阅读产物**逐字节一致**（同一 renderMarkdown）', 'peer=' + (String(pv && pv.html).length) + ' read=' + H.length);

  // ---------- C. 真·UI 预览链路 ----------
  console.log('\n===== C. 真·UI 预览链路（renderPreview → #preview-pane）=====');
  await ev("currentRel = " + J(REL) + "; currentRaw = " + J(MD) + "; dirty = false; 1");
  await ev("setMode('edit')");
  await ev("document.body.dataset.preview = 'on'; document.getElementById('preview-pane').classList.remove('hidden'); 1");
  await ev('renderPreview()');
  const uiK = await ev("document.querySelectorAll('#preview-pane .katex').length");
  ok(uiK === 3, 'C1 ★★ 真 UI 链路：编辑分屏预览区 #preview-pane 内出现 3 个 .katex 根节点（与阅读链路产物一致）', 'n=' + uiK);
  ok((await ev("document.querySelectorAll('#preview-pane .katex-display').length")) >= 1, 'C2 块级公式在预览区渲染为 .katex-display');
  ok((await ev("(function(){var p=document.querySelectorAll('#preview-pane pre'); for(var i=0;i<p.length;i++){ if(/notmath/.test(p[i].textContent)) return true; } return false; })()")) === true, 'C3 ★ 预览区代码块内仍是原文 `$notmath$`');

  // ---------- D. ★ KaTeX CSS 与字体真机可用 ----------
  console.log('\n===== D. ★ KaTeX CSS / 字体真机可用（本批最大运行时风险）=====');
  const sheets = JSON.parse(await ev(`(function(){
    var out = [];
    for (var i = 0; i < document.styleSheets.length; i++) {
      var s = document.styleSheets[i];
      var href = s.href || '';
      var n = -1;
      try { n = s.cssRules ? s.cssRules.length : -1; } catch (e) { n = 'BLOCKED'; }
      out.push({ href: href, rules: n });
    }
    return JSON.stringify(out);
  })()`));
  const kSheet = sheets.filter((s) => /katex/.test(String(s.href)));
  console.log('  [diag] 样式表 = ' + JSON.stringify(sheets));
  ok(kSheet.length === 1, 'D1 ★ index.html 引入了恰好一个 katex 样式表', J(kSheet.map((s) => String(s.href).split('/').slice(-1)[0])));
  ok(kSheet.length === 1 && String(kSheet[0].href).indexOf('node_modules/katex/dist/katex.min.css') >= 0,
    'D2 ★ 路径正是 node_modules/katex/dist/katex.min.css（与 build.files 白名单一致）', String(kSheet[0] && kSheet[0].href).slice(-48));
  ok(kSheet.length === 1 && typeof kSheet[0].rules === 'number' && kSheet[0].rules > 100,
    'D3 ★★ 该样式表规则**真的可读且已解析**（cssRules > 100，非空壳/404）', 'rules=' + (kSheet[0] && kSheet[0].rules));
  const fontInfo = JSON.parse(await ev(`(function(){
    var k = [], all = [];
    document.fonts.forEach(function (f) { all.push(f.family + ':' + f.status); if (/KaTeX/i.test(f.family)) k.push(f.family + ':' + f.status); });
    return JSON.stringify({ katexFaces: k.length, loadedKaTeX: k.filter(function(s){ return /:loaded$/.test(s); }).length, sample: k.slice(0, 3), total: all.length });
  })()`));
  console.log('  [diag] document.fonts 里 KaTeX 字族 = ' + JSON.stringify(fontInfo));
  ok(fontInfo.katexFaces >= 8, 'D4 ★★ @font-face 被解析出 ≥8 个 KaTeX 字族（证明 CSS 内的相对 fonts/ 规则已进入字体表）', 'faces=' + fontInfo.katexFaces);
  await ev('document.fonts.ready.then(function(){ return 1; })');
  await sleep(400);
  const loadedNow = await ev("(function(){ var n=0; document.fonts.forEach(function(f){ if(/KaTeX/i.test(f.family) && f.status==='loaded') n++; }); return n; })()");
  ok(loadedNow >= 1, 'D5 ★★ 至少 1 个 KaTeX 字体真的 **loaded**（不是仅声明 —— 证明文件可读、CSP 放行）', 'loaded=' + loadedNow);
  const kfam = await ev("(function(){ var e=document.querySelector('#preview-pane .katex'); return e ? getComputedStyle(e).fontFamily : ''; })()");
  ok(/KaTeX/i.test(String(kfam)), 'D6 ★ .katex 计算 font-family 命中 KaTeX 字族（样式真的作用到了节点上）', String(kfam).slice(0, 60));
  const kItalic = await ev("(function(){ var e=document.querySelector('#preview-pane .katex .mord'); return e ? getComputedStyle(e).fontFamily : ''; })()");
  ok(/KaTeX/i.test(String(kItalic)) || kItalic === '', '.katex 内部字形也用 KaTeX 字族（.mord 命中或该节点不存在）', String(kItalic).slice(0, 40));

  // ---------- E. 四套主题可读性（真实 DOM） ----------
  console.log('\n===== E. ★ 四套主题可读性（真实 DOM 量色 + 算对比度）=====');
  const themes = ['paper', 'dark', 'songyan', 'ink'];
  const lum = (r, g, b) => {
    const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  let allDiff = true, minCR = 99, measurable = 0;
  const notMeasured = [];
  for (const t of themes) {
    const st = JSON.parse(await ev(`(function(){ document.body.dataset.theme = ${J(t)};
      var e = document.querySelector('#preview-pane .katex');
      var fmt = function(c){ var m=/rgba?\\(([\\d.]+),\\s*([\\d.]+),\\s*([\\d.]+)/.exec(c); return m ? [ +m[1], +m[2], +m[3] ] : null; };
      var fg = fmt(getComputedStyle(e).color);
      var bgv = getComputedStyle(document.body).getPropertyValue('--bg').trim();
      return JSON.stringify({ color: getComputedStyle(e).color, bgVar: bgv, fg: fg, kle: getComputedStyle(e).fontSize }); })()`));
    const hex = /^#([0-9a-f]{6})$/i.exec(String(st.bgVar).trim());
    let cr = null;
    if (st.fg && hex) {
      const b = [parseInt(hex[1].slice(0, 2), 16), parseInt(hex[1].slice(2, 4), 16), parseInt(hex[1].slice(4, 6), 16)];
      const l1 = lum(st.fg[0], st.fg[1], st.fg[2]), l2 = lum(b[0], b[1], b[2]);
      cr = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      minCR = Math.min(minCR, cr);
      measurable++;
    } else {
      notMeasured.push(t + '(fg=' + JSON.stringify(st.fg) + ',bg=' + st.bgVar + ')');
    }
    const same = st.fg && hex && st.fg.join(',') === [parseInt(hex[1].slice(0, 2), 16), parseInt(hex[1].slice(2, 4), 16), parseInt(hex[1].slice(4, 6), 16)].join(',');
    if (same) allDiff = false;
    console.log('  [diag] theme=' + t + ' .katex color=' + st.color + ' --bg=' + st.bgVar + ' 对比度=' + (cr === null ? '?' : cr.toFixed(2)) + ' fontSize=' + st.kle);
  }
  ok(allDiff, 'E1 ★ 四套主题下 .katex 颜色均 != 页面底色（无「黑字压暗底/白字压亮底」）');
  ok(measurable === themes.length, 'E2a ★★ 四套主题的颜色/底色**全部可量化**（防「解析失败→对比度留 99→白过」的假绿）', 'measurable=' + measurable + '/' + themes.length + (notMeasured.length ? ' 未量化=' + notMeasured.join(',') : ''));
  ok(measurable === themes.length && minCR > 3, 'E2b ★ 四套主题下最低对比度 > 3（WCAG AA 大字级；实测最低 ' + (measurable ? minCR.toFixed(2) : '?') + ':1）');

  // ---------- C′. 真·阅读态 UI 链路（#content）----------
  //   目的：给 main.js:927 注释「阅读态 …（共用本 renderMarkdown）同时生效」**做实测反证**，
  //   而不是靠读代码推断（renderPreview/applyPreview 只管**编辑态分屏预览面板**，与阅读态正文无关）。
  console.log('\n===== C′. ★ 真·阅读态 UI 链路（setMode(\'read\') → renderCurrent → #content）=====');
  await ev("setMode('preview')");
  await ev("currentRel = " + J(REL) + "; currentRaw = " + J(MD) + "; dirty = false; 1");
  await ev('renderCurrent()');
  const readK = await ev("document.querySelectorAll('#content .katex').length");
  ok(readK === 3, 'C4 ★★ 阅读态正文 #content 内出现 3 个 .katex 根节点（注释「阅读态生效」端到端实测为真）', 'n=' + readK);
  ok((await ev("document.querySelectorAll('#content .katex-display').length")) >= 1, 'C5 阅读态正文块级公式渲染为 .katex-display');
  ok((await ev("(function(){ var p=document.querySelectorAll('#content pre'); for(var i=0;i<p.length;i++){ if(/\\$notmath\\$/.test(p[i].textContent)) return true; } return false; })()")) === true, 'C6 ★ 阅读态代码块内仍是原文 `$notmath$`');
  await ev("setMode('edit')");

  // ---------- F. 性能闸 ----------
  console.log('\n===== F. 性能闸（mathCount > 200）=====');
  const many = Array.from({ length: 250 }, (_, i) => '$x_' + i + '$').join(' ');
  const rf = await ev('window.api.previewFile(' + J(many) + ', "t.md")');
  const Hf = String((rf && rf.html) || '');
  // ★ 口径同 A1：数根节点 `class="katex"`，不数嵌套子串
  const nF = (Hf.match(/class="katex"/g) || []).length;
  const nRaw = (Hf.match(/katex-raw/g) || []).length;
  console.log('  [diag] 250 个公式的产物长度 = ' + Hf.length + '，.katex 根节点 = ' + nF + '，katex-raw = ' + nRaw);
  ok(!!(rf && rf.ok), 'F1 超大公式量不抛异常（仍返回 ok）');
  ok(nF === 200, 'F2 ★★ 性能闸精确生效：渲染 **恰好 200** 个（>200 条回落原样输出）', 'n=' + nF);
  ok(nRaw === 50, 'F3 ★★ 超出闸门的 50 条公式回落为 `katex-raw` 原文（总数 250 = 200 渲染 + 50 原文，账目对齐）', 'raw=' + nRaw);
  const rawSegs = Hf.match(/<span class="katex-raw">[\s\S]*?<\/span>/g) || [];
  ok(rawSegs.length === 50 && rawSegs.every((s) => /\$/.test(s)), 'F4 ★★ 回落文本**保留 `$` 定界符**（不是丢掉定界符的裸内容）', '首条=' + JSON.stringify((rawSegs[0] || '').slice(0, 60)));
  await ev("currentRel = " + J(REL) + "; currentRaw = " + J(MD) + "; dirty = false; 1");

  // ---------- G. 清理 ----------
  console.log('\n===== G. 清理（可校验，不静默吞）=====');
  await ev("document.body.dataset.theme = " + J(snap.theme) + "; 1");
  await ev("(function(){ var o=" + J(snap.reduced) + "; if(o){document.body.dataset.reducedMotion=o;}else{delete document.body.dataset.reducedMotion;} return 1; })()");
  await ev("(function(){ var o=" + J(snap.preview) + "; if(o){document.body.dataset.preview=o;}else{delete document.body.dataset.preview;} return 1; })()");
  await ev("settings.previewOn = " + J(snap.previewOn) + "; if (typeof applyPreview === 'function') applyPreview(); 1");
  await ev("settings.syntaxHelp = " + J(!!snap.syntaxHelp) + "; 1");
  await ev("dirty = false; currentRel = " + J(snap.rel) + "; currentRaw = " + J(snap.raw) + "; 1");
  await ev("setMode(" + J(snap.mode) + ")");
  await ev("1");

  fs.rmSync(ABSDIR, { recursive: true, force: true });
  if (fs.existsSync(ABSDIR)) throw new Error('清理失败（删不掉，不静默吞）→ ' + ABSDIR);
  ok(!fs.existsSync(ABSDIR), 'G1 临时文档目录已删除（复核存在性）', ABSDIR);
  const rootAfter = fs.readdirSync(activeLib.path).filter((n) => n !== SUB).slice().sort();
  ok(JSON.stringify(rootBefore) === JSON.stringify(rootAfter), 'G2 ★ 库根原有文件集与探针前一致', 'before=' + rootBefore.length + ' after=' + rootAfter.length);
  ok((await ev("document.body.dataset.reducedMotion || ''")) === snap.reduced, 'G3 减动效开关已复原');
  ok((await ev("document.body.dataset.theme || ''")) === snap.theme, 'G4 主题已复原', snap.theme);
  ok((await ev('mode')) === snap.mode, 'G5 模式已复原', String(snap.mode));
  ok((await ev('!!settings.syntaxHelp')) === !!snap.syntaxHelp, 'G6 syntaxHelp 已复原（未被探针强写）', 'snap=' + snap.syntaxHelp);
  ok((await ev("document.body.dataset.preview || ''")) === snap.preview, 'G7 预览面板开关已复原', J(snap.preview));

  console.log('\n=======================================');
  console.log('v2.15 批2 KaTeX 真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log(fail === 0 ? '结果：UI ALL PASS' : '结果：UI HAS FAILURES');
  ws.close();
  process.exitCode = fail === 0 ? 0 : 1;
})().catch((e) => { console.error('探针异常：', e); process.exitCode = 2; });
