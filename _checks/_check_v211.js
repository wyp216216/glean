/* ============================================================================
 * v2.16 M5-b1 专项核验 —— #ai-pane 浮层 → flex 一等栏（三态骨架）
 *
 * v2.16 M5-b1 留痕：本文件原为 v2.11 R-B4a/R-B8「AI 悬浮窗几何 + 贴边停靠」专项门禁。
 *   用户已拍板 #ai-pane 改「三态一等栏」（设计规范 docs/v2.16/v2.16 M5-b AI 一等栏设计规范（小张）.md），
 *   浮层/停靠/自由落位/右下角手把整套退役 → 原几何断言整组删除，本文件改为保护新三态。
 *   仍成立的部分（#ai-pane 子树完整性 / closeAiPane 中止 / 零新依赖）原样保留。
 *   原静态 ok() 调用点 143（本版 121、运行时 133，含 M5-b1 补修 L 段）；删除项不得以「恒真」形式留桩。
 *
 * 权威规格：docs/v2.16/v2.16 M5-b AI 一等栏设计规范（小张）.md §1 / §3 / §5 / §6
 *   单一真源 settings.aiPaneState ∈ {'expanded','rail','hidden'}；DOM 载体 body[data-ai-state]；
 *   #ai-pane 非 hidden 态携带 .open 镜像类；.ai-rail 48px 图标条；.ai-dock-divider 拖宽 300–560。
 *
 * 手法（沿用项目既有探针纪律）：
 *   · 静态段＝源码锚（否定断言先过 stripC/stripJs 剥注释；「零残留」断言按逐字 grep 口径吃原始文本）
 *   · F 段＝行为级真执行（抽三态函数源码 + 忠实桩跑真函数，不是复刻实现）
 *   · J 段＝「有牙自证」hasTeeth：源文本 / 变异文本同跑一谓词，须 pristine=true 且 mutated=false
 *   · 收尾显式 process.exit
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const stripC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');
const stripJs = (s) => stripC(s).replace(/\/\/[^\n]*/g, '');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function sliceBetween(src, a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = src.indexOf(b, i + a.length);
  return j < 0 ? '' : src.slice(i, j);
}
// 按大括号配平抽函数体（用于三态函数 / aiScope / renderAiScope；这些函数体内无含大括号的字符串）
function extractFn(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  let d = 0, started = false;
  for (let j = i; j < src.length; j++) {
    const ch = src[j];
    if (ch === '{') { d++; started = true; }
    else if (ch === '}') { d--; if (started && d === 0) return src.slice(i, j + 1); }
  }
  return '';
}
// 有牙自证：同一谓词分别吃「原样 / 变异」两份源码，须 pristine=true 且 mutated=false（防恒真假绿）
function hasTeeth(name, pred, pristine, mutated) {
  const a = pred(pristine) === true, b = pred(mutated) === true;
  ok(a && !b, name, 'pristine=' + a + ' mutated=' + b);
}
// DOM/环境忠实桩（本段只用到极小子集）
function mkClassList() {
  const s = new Set();
  return {
    _s: s,
    add(...c) { c.forEach((x) => s.add(x)); },
    remove(c) { s.delete(c); },
    toggle(c, f) { if (f === undefined) { s.has(c) ? s.delete(c) : s.add(c); } else if (f) s.add(c); else s.delete(c); },
    contains(c) { return s.has(c); },
    toString() { return [...s].join(' '); },
  };
}
function mkEl(id) {
  const e = {
    id, style: {}, classList: mkClassList(), _h: {}, __q: null, _attrs: {},
    addEventListener(ev, fn) { (e._h[ev] = e._h[ev] || []).push(fn); },
    querySelector(sel) { return (e.__q && e.__q[sel]) || null; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }; },
    closest() { return null; },
    setAttribute(k, v) { e._attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(e._attrs, k) ? e._attrs[k] : null; },
    removeAttribute(k) { delete e._attrs[k]; },
  };
  return e;
}

(async () => {
  const R = readSrc('renderer.js');
  const CSS = readSrc('styles.css');
  const HTML = readSrc('index.html');
  const M = readSrc('main.js');
  const PKG = JSON.parse(readSrc('package.json'));
  const Rs = stripJs(R);
  const Ms = stripJs(M);
  const Cs = stripC(CSS);

  // ==========================================================================
  section('A. 三态真源与 DOM 载体（settings.aiPaneState / body[data-ai-state] / .open 镜像）');
  ok(/const AI_STATE_SET = \['expanded', 'rail', 'hidden'\];/.test(Rs),
    'M5-b1/真源：三态取值闭集 AI_STATE_SET = expanded|rail|hidden');
  ok(/function aiPaneStateOf\(\) \{/.test(Rs) && /AI_STATE_SET\.indexOf\(s\) >= 0 \? s : 'expanded';/.test(Rs),
    'M5-b1/真源：aiPaneStateOf 取 settings.aiPaneState，缺省/非法一律回落 expanded');
  ok(/document\.body\.setAttribute\('data-ai-state', st\)/.test(Rs),
    'M5-b1/载体：paintAiPaneState 写 body[data-ai-state]');
  ok(/aiPaneEl\.classList\.toggle\('open', st !== 'hidden'\)/.test(Rs),
    'M5-b1/镜像：#ai-pane 非 hidden 态挂 .open（保住三处 aiPaneEl.classList.contains(\'open\') 运行时守卫）');
  ok(/aiPaneEl\.setAttribute\('aria-hidden', st === 'hidden' \? 'true' : 'false'\)/.test(Rs),
    'M5-b1/载体：hidden 态同步 aria-hidden（收起不出现在可访问性树）');
  ok(/function setAiPaneState\(state\) \{/.test(Rs) && /settings\.aiPaneState = st;/.test(Rs)
    && /persist\(\{ aiPaneState: st \}\);/.test(Rs),
    'M5-b1/入口：setAiPaneState 真源 → DOM → 落盘（persist 单键 aiPaneState）');
  ok(/if \(st === 'hidden'\) closeAiPane\(\);/.test(Rs) && /else openAiPane\(\);/.test(Rs),
    'M5-b1/入口：hidden 走 closeAiPane（摘 .open + clearAiRefs + 中止在途）/ 其余走 openAiPane');
  ok(/function applyAiPaneState\(\) \{/.test(Rs) && /^  applyAiPaneState\(\);/m.test(Rs),
    'M5-b1/启动：applyAiPaneState 在启动链恢复（缺省回落 expanded）');
  ok(/function closeAiPane\(\) \{[\s\S]{0,400}?aiAbort/.test(Rs),
    'M5-b1/行为：closeAiPane 关面板时中止在途请求（v2.8 #2 护栏原样保留）');

  // ==========================================================================
  section('B. settings 键换代（aiPaneState/aiPaneW）与旧浮层/停靠几何零残留');
  ok(/aiPaneState: 'expanded',/.test(R) && /aiPaneW: 380,/.test(R),
    'M5-b1/默认值：renderer.js init 前默认值兜底（aiPaneState=expanded + aiPaneW=380）');
  ok(/aiPaneState: 'expanded',/.test(Ms) && /aiPaneW: 380,/.test(Ms),
    'M5-b1/默认值：main.js 默认值表加 aiPaneState/aiPaneW（Object.assign 兜底即兼容旧配置，无需迁移）');
  ok(!/aiPaneRect|aiPaneDock|aiDock|aiGesture|AI_PANE_|AI_DOCK_/.test(R),
    'M5-b1 ★ renderer.js 无旧浮层/停靠几何残留（含注释：逐字 grep 口径）');
  ok(!/aiPaneRect|aiPaneDock/.test(M),
    'M5-b1 ★ main.js 无旧两键残留（含注释）');
  ok(!/ai-resize-handle|ai-docked|ai-dock-preview|ai-dock-left|ai-dock-w/.test(CSS),
    'M5-b1 ★ styles.css 无手把/停靠/正文让位残留');
  ok(!/ai-resize-handle/.test(HTML) && HTML.indexOf('id="ai-collapse"') >= 0,
    'M5-b1 ★ index.html 手把已删、折叠钮已加');
  ok(HTML.indexOf('id="ai-close"') < 0, 'M5-b1 ★ #ai-close 已退役（槽位让给 #ai-collapse）');
  ok(!/aiDock|aiPaneDock|ovResizeCharts/.test(readSrc('package.json')),
    'M5-b1/零新依赖：package.json 未因本批变动（不引用已删标识符）');
  ok(HTML.indexOf('id="sidebar-hotzone"') >= 0 && HTML.indexOf('id="topbar-hotzone"') >= 0,
    'M5-b1 误删护栏：.edge-hotzone 两条仍在（M5-a 同款）');
  ok(/class="ai-input-row"/.test(HTML) && HTML.indexOf('id="syntax-img-hint"') >= 0,
    'M5-b1 ★ 误删护栏：#syntax-img-hint 与 .ai-input-row 仍在（§0.3 硬约束）');

  // ==========================================================================
  section('C. #ai-pane 结构完整性 + 三态 CSS（非浮层 / rail / hidden / 跟手 / 段级零裸值）');
  {
    const paneTag = sliceBetween(HTML, 'id="ai-pane"', '</aside>');
    ok(paneTag.length > 500, 'M5-b1/结构：#ai-pane 子树仍完整（id="ai-pane" → </aside> 切片长度下限 500）', 'len=' + paneTag.length);
    ok(paneTag.indexOf('ai-dock-divider') >= 0, 'M5-b1/结构：左缘分隔条长在 #ai-pane 内');
    ok(paneTag.indexOf('ai-rail') >= 0, 'M5-b1/结构：图标条容器长在 #ai-pane 内');
    ok(paneTag.indexOf('syntax-img-hint') >= 0, 'M5-b1/结构：#syntax-img-hint 仍在 #ai-pane 内（§0.3 硬约束 2）');
  }
  ok(/\.ai-pane \{[\s\S]{0,400}?position: relative;/.test(Cs) && /\.ai-pane \{[\s\S]{0,400}?flex: none;/.test(Cs)
    && /\.ai-pane \{[\s\S]{0,400}?width: var\(--aiw\);/.test(Cs),
    'M5-b1/CSS：.ai-pane 改 flex 第三栏（position:relative 作分隔条锚 + flex:none + width:var(--aiw)）');
  ok(!/\.ai-pane \{[\s\S]{0,600}?position: fixed;/.test(Cs) && !/\.ai-pane \{[\s\S]{0,600}?visibility: hidden;/.test(Cs),
    'M5-b1/CSS：浮层语义（position:fixed / visibility:hidden）已退役');
  ok(/body\[data-ai-state='rail'\] #ai-pane \{ width: var\(--rail\); \}/.test(Cs),
    'M5-b1/CSS：rail 态 #ai-pane 收成 var(--rail)（48px 图标条）');
  ok(/body\[data-ai-state='hidden'\] #ai-pane \{ display: none; \}/.test(Cs),
    'M5-b1/CSS：hidden 态 #ai-pane display:none（不占位、不入焦点序）');
  ok(/#ai-pane\.ai-dragging \{ transition: none; \}/.test(Cs),
    'M5-b1/CSS：拖动期 #ai-pane.ai-dragging 禁过渡（跟手不迟滞）');
  ok(/body\[data-zen\] #ai-pane/.test(Cs), 'M5-b1/护栏：禅模式隐藏清单未动（_check_v216_m44 D2）');
  // ★ 反向钉口径收紧（v2.18 M9）：原谓词 `!/cursor:\s*grab/.test(Cs)` 扫**整个 styles.css**，
  //   属于「谓词范围过大」—— v2.18 M9 的悬浮球拖拽（.bubble-ball）合法使用 grab/grabbing 后即假红。
  //   退役的对象是「**AI 面板**头部那套拖拽光标」，故反向钉只钉 AI 面板作用域（含 .ai-head / #ai-pane）。
  {
    const aiCursorSlice = sliceBetween(CSS, 'v2.16 M5-b1：AI 一等栏（body flex 第三栏', '.ai-title {');
    ok(/\.ai-head \{[\s\S]{0,300}?height: 44px;/.test(Cs) && !/cursor:\s*grab/.test(aiCursorSlice),
      'M5-b1/CSS：头部改 44px 标题栏，**AI 面板段内** grab/grabbing 拖拽光标整组退役（v2.18 M9 起限定作用域）',
      'aiSlice=' + aiCursorSlice.length);
  }
  {
    const slice = sliceBetween(CSS, 'v2.16 M5-b1：AI 一等栏（body flex 第三栏', '.ai-title {');
    ok(slice.length > 1000, 'M5-b1/样式：新 AI 一等栏样式段切到实文（长度下限 1000，防空壳恒真）', 'len=' + slice.length);
    ok(slice.length > 1000 && !/#[0-9A-Fa-f]{3,8}\b/.test(slice) && !/\brgba?\(|\bhsla?\(/.test(slice),
      'M5-b1/样式：新增样式零硬编码色值（全走 var(--…) 主题变量）');
    const noTok = slice.replace(/var\(--[a-z0-9-]+\)/g, 'TOK');
    ok(slice.length > 1000 && !/\b\d+(\.\d+)?m?s\b/.test(noTok), 'M5-b1/样式：零裸时长（时长全走 --motion-* 令牌）');
    ok(slice.length > 1000 && !/\bease(-in|-out)?\b|cubic-bezier/.test(noTok), 'M5-b1/样式：零裸缓动（缓动全走 --ease-* 令牌）');
  }

  // ==========================================================================
  section('D. 图标条 .ai-rail（容器 / 入口 / 绑定）与左缘分隔条');
  ok(/\.ai-rail \{[\s\S]{0,300}?display: none;/.test(Cs)
    && /body\[data-ai-state='rail'\] #ai-pane \.ai-rail,[\s\S]{0,160}?display: flex; \}/.test(Cs),
    'M5-b1/rail：.ai-rail 默认隐藏、仅 rail 态（/窄窗降级）display:flex');
  ok(/body\[data-ai-state='rail'\] #ai-pane \.ai-head,/.test(Cs)
    && /body\[data-ai-state='rail'\] #ai-pane #ai-log,/.test(Cs),
    'M5-b1/rail：rail 态隐藏头部/会话行/引用行/快捷行/日志/底栏（只留图标条）');
  for (const id of ['ai-rail-ai', 'ai-expand', 'ai-rail-qa', 'ai-rail-quick']) {
    ok(HTML.indexOf('id="' + id + '"') >= 0, 'M5-b1/rail：index.html 有图标条入口 #' + id);
  }
  ok(/id="ai-dock-divider"/.test(HTML)
    && /body\[data-ai-state='expanded'\] #ai-pane \.ai-dock-divider \{ display: block; \}/.test(Cs),
    'M5-b1/分隔条：#ai-dock-divider 仅展开态显示（拖宽 300–560）');
  // v3.1 #13 收紧：箭头体里新增 closeAiPlusMenu()（折叠时收起调用菜单），不再以 `))` 收尾。
  // 判据从「整句一字不差」改为「箭头体以 setAiPaneState('rail') 收口」——比原来更强。
  ok(/el\('ai-collapse'\)\.addEventListener\('click', \(\) => \{?[^}]{0,80}?setAiPaneState\('rail'\);\s*\}?\)/.test(Rs),
    'M5-b1/绑定：#ai-collapse → setAiPaneState(rail)（折叠成图标条）');
  ok(/el\('ai-expand'\)[\s\S]{0,80}?addEventListener\('click', \(\) => setAiPaneState\('expanded'\)\)/.test(Rs),
    'M5-b1/绑定：#ai-expand → setAiPaneState(expanded)');
  // v3.2 REQ #13（C05）重基线：rail ✦ 由「单向展开」升为真 toggle（expanded ↔ rail），目标态仍落
  //   setAiPaneState 且必须走 aiPaneStateOf() 状态判断 —— 判据从「固定 expanded」改判「状态驱动的两向终态」（更强）。
  ok(/if \(railAi\) railAi\.addEventListener\('click',[\s\S]{0,160}?setAiPaneState\(aiPaneStateOf\(\) === 'expanded' \? 'rail' : 'expanded'\)/.test(Rs),
    'M5-b1/绑定：#ai-rail-ai → setAiPaneState(expanded ↔ rail toggle)（v3.2 REQ #13：rail ✦ 真 toggle）');
  ok(/el\('ai-rail-qa'\)[\s\S]{0,80}?addEventListener\('click', \(\) => setAiPaneState\('expanded'\)\)/.test(Rs)
    && /el\('ai-rail-quick'\)[\s\S]{0,80}?addEventListener\('click', \(\) => setAiPaneState\('expanded'\)\)/.test(Rs),
    'M5-b1/绑定：#ai-rail-qa / #ai-rail-quick → setAiPaneState(expanded)（页签选择属 M5-b2）');

  // ==========================================================================
  section('E. toggleAiPane 三态语义（hidden?expanded:hidden）与三条全隐藏入口');
  ok(/if \(aiPaneStateOf\(\) === 'hidden'\) setAiPaneState\('expanded'\);\s*\n\s*else setAiPaneState\('hidden'\);/.test(Rs),
    'M5-b1/语义：toggleAiPane —— expanded/rail 都算「已开」，再次触发即 hidden');
  // v2.19 B-批1 B4：顶栏 ✦ #btn-ai-topbar 退役 → 原正向绑钉转反向钉（能力替身见下两条）。
  ok(!/btnAiTopbar/.test(Rs),
    'v2.19-B4/退役：顶栏 ✦ #btn-ai-topbar（btnAiTopbar）引用已清零；入口转由下列三重承接');
  ok(/e\.shiftKey && e\.key\.toLowerCase\(\) === 'a'[\s\S]{0,300}?toggleAiPane\(\)/.test(Rs),
    'M5-b1/入口：Ctrl+Shift+A → 同一 toggleAiPane');
  ok(/\{ id: 'ai',[\s\S]{0,220}?run: \(\) => toggleAiPane\(\) \}/.test(Rs),
    'M5-b1/入口：命令面板 CMD_ITEMS \'ai\' 项 → toggleAiPane');

  // ==========================================================================
  section('F. 行为级：真跑三态函数（aiPaneStateOf / paintAiPaneState / setAiPaneState / applyAiPaneState）');
  {
    const setDecl = (R.match(/const AI_STATE_SET = \[[^\]]*\];/) || [''])[0];
    // v3.2 REQ #8（C02）：setAiPaneState 的落 DOM 动作抽成了 applyAiPaneStateNow(st)（含置位守卫 + try/finally），
    //   切片清单必须同步收编该函数，否则 eval 到 set() 就 ReferenceError。闭集由 4 函数扩到 5 函数（更严）。
    const parts = [setDecl, extractFn(R, 'aiPaneStateOf'), extractFn(R, 'paintAiPaneState'),
      extractFn(R, 'applyAiPaneStateNow'), extractFn(R, 'setAiPaneState'), extractFn(R, 'applyAiPaneState')];
    ok(parts.every((p) => p && p.length > 20), 'M5-b1/行为：三态函数源码切片齐全（闭集 + 5 函数）',
      parts.map((p) => p.length).join('/'));
    let B = null;
    try {
      // v3.2 REQ #8（C02）：aiPaneStateOf 读侧新增会话级临时态 previewAiFold（预览态自动折叠）。
      //   它是 renderer 顶层 let 绑定，源码切片里不会自带声明 → 沙箱必须显式注入同名绑定，
      //   否则整段 eval 直接 ReferenceError（曾红：previewAiFold is not defined）。
      //   注入方式保持"测试侧补外层作用域"，不改被测函数结构；同时通过 foldSet 暴露写入口，
      //   让「临时态优先 / 临时态不落盘 / 退出回落 settings」三条语义可在同一沙箱里真跑。
      B = new Function('settings', 'document', 'aiPaneEl', 'persist', 'openAiPane', 'closeAiPane', 'applyAiNarrow',
        'let aiPaneStateApplying = false;\nlet previewAiFold = null;\n' + parts.join('\n')
        + '\n;return { of: aiPaneStateOf, paint: paintAiPaneState, set: setAiPaneState, apply: applyAiPaneState,'
        + ' foldSet: (v) => { previewAiFold = v; } };');
    } catch (e) {
      ok(false, 'M5-b1/行为：三态函数拼装失败: ' + e.message);
    }
    if (B) {
      const stSettings = {};
      const stBody = mkEl('body');
      const stDoc = { body: stBody };
      const stPane = mkEl('ai-pane');
      const persists = [];
      let openN = 0, closeN = 0;
      const box = B(stSettings, stDoc, stPane, (p) => persists.push(p), () => openN++, () => closeN++, () => {});
      ok(box.of() === 'expanded', 'M5-b1/行为：settings 空 → 缺省回落 expanded', box.of());
      box.apply();
      ok(stBody.getAttribute('data-ai-state') === 'expanded' && stPane.classList.contains('open') === true,
        'M5-b1/行为：applyAiPaneState → body 镜像 expanded + #ai-pane 挂 .open',
        'state=' + stBody.getAttribute('data-ai-state'));
      ok(stPane.getAttribute('aria-hidden') === 'false', 'M5-b1/行为：expanded 态 aria-hidden=false');
      persists.length = 0; openN = 0; closeN = 0;
      box.set('rail');
      ok(stBody.getAttribute('data-ai-state') === 'rail' && stPane.classList.contains('open') === true
        && openN === 1 && closeN === 0,
        'M5-b1/行为：set(rail) → 镜像 rail + 仍 .open + 走 openAiPane（不中止在途）');
      ok(persists.length === 1 && persists[0].aiPaneState === 'rail',
        'M5-b1/行为：set(rail) 落盘 { aiPaneState: rail }', JSON.stringify(persists[0]));
      box.set('hidden');
      ok(stBody.getAttribute('data-ai-state') === 'hidden' && stPane.classList.contains('open') === false
        && closeN === 1,
        'M5-b1/行为：set(hidden) → 镜像 hidden + 摘 .open + 走 closeAiPane（中止在途）');
      ok(stPane.getAttribute('aria-hidden') === 'true', 'M5-b1/行为：hidden 态 aria-hidden=true');
      box.set('bogus');
      ok(stBody.getAttribute('data-ai-state') === 'expanded' && stSettings.aiPaneState === 'expanded',
        'M5-b1/行为：set(非法值) → 规范化回落 expanded');
      stSettings.aiPaneState = 'nonsense';
      ok(box.of() === 'expanded', 'M5-b1/行为：aiPaneStateOf 对未知态回落 expanded', box.of());

      // ---- v3.2 REQ #8（C02）会话级临时态：进预览自动折叠，退出精确恢复 ----
      //   真源仍是 settings.aiPaneState；预览期间只读 previewAiFold.cur，且写操作**不落盘**。
      stSettings.aiPaneState = 'expanded';
      const fold = { saved: 'expanded', cur: 'rail' };
      box.foldSet(fold);
      ok(box.of() === 'rail',
        'v3.2 C02/行为：临时态优先于 settings（预览自动折叠不被 settings 覆盖）', box.of());
      persists.length = 0;
      box.set('expanded');
      ok(box.of() === 'expanded' && fold.cur === 'expanded' && persists.length === 0,
        'v3.2 C02/行为：临时态激活时 set() 只改内存不落盘（会话级，禁 persist）',
        'persists=' + persists.length + ' cur=' + fold.cur);
      ok(stSettings.aiPaneState === 'expanded',
        'v3.2 C02/行为：临时态期间 settings.aiPaneState 原值未被污染（退出能精确恢复）',
        stSettings.aiPaneState);
      box.foldSet(null);
      ok(box.of() === 'expanded' && stBody.getAttribute('data-ai-state') === 'expanded',
        'v3.2 C02/行为：退出预览（临时态清空）→ 读回 settings 真源', box.of());
    }
  }

  // ==========================================================================
  section('G. 行为级：真跑 renderAiScope / aiScope（文本随状态即时更新 = R-B5 的地基）');
  {
    const fnSrc = extractFn(R, 'aiScope');
    const rsSrc = extractFn(R, 'renderAiScope');
    ok(fnSrc.length > 200 && rsSrc.length > 100, 'R-B5/行为：aiScope / renderAiScope 源码切片非空壳',
      'aiScope=' + fnSrc.length + ' renderAiScope=' + rsSrc.length);
    const mkScope = new Function('view', 'mode', 'currentRel', 'currentRaw', 'editorEl', 'todoItems', 'aiScopeEl',
      "const isWritable = () => mode !== 'preview';\n" + fnSrc + '\n' + rsSrc + '\nreturn { a: aiScope, r: renderAiScope };');
    const scopeEl = mkEl('ai-scope');
    const editorEl = { value: '', selectionStart: 0, selectionEnd: 0 };
    const st = { view: 'tree', mode: 'preview', currentRel: 'a.md', currentRaw: 'AAAA', editorEl, todoItems: [], aiScopeEl: scopeEl };
    const draw = () => { const box = mkScope(st.view, st.mode, st.currentRel, st.currentRaw, st.editorEl, st.todoItems, st.aiScopeEl); box.r(); };

    draw();
    ok(scopeEl.textContent === '作用域：整篇 · 4 字', 'R-B5/行为：阅读态整篇 → 字数随当前文档（4 字）', scopeEl.textContent);
    st.currentRel = 'b.md'; st.currentRaw = 'BBBBBBBB';
    draw();
    ok(scopeEl.textContent === '作用域：整篇 · 8 字', 'R-B5/行为：切文档后文本立即更新（4→8 字）', scopeEl.textContent);
    st.mode = 'edit'; st.editorEl.value = 'XYZ'; st.editorEl.selectionStart = 0; st.editorEl.selectionEnd = 2;
    draw();
    ok(scopeEl.textContent === '作用域：选中文本 · 2 字', 'R-B5/行为：切编辑模式有选区 → 选中文本', scopeEl.textContent);
    st.view = 'todo'; st.todoItems = [{ done: false, text: '甲' }, { done: true, text: '乙' }];
    const todoText = ['- [ ] 甲', '- [x] 乙'].join('\n');
    draw();
    // v3.3 批二（V3.2 遗留 #15 / B1-2）重基线：待办视图改造成「任务工作台」（数据源 tasks:list），
    //   作用域标签从「待办清单」改为「任务清单」；断言强度不变（仍是「清单文本 + 🔒 只读 + 字数」）。
    ok(scopeEl.textContent === '作用域：🔒 任务清单（只读） · ' + todoText.length + ' 字',
      'R-B5/行为：切任务工作台视图 → 清单文本（只读，v2.19 B8 §5.3 加 🔒）', scopeEl.textContent);
    st.view = 'tree'; st.currentRel = '';
    draw();
    ok(scopeEl.textContent === '作用域：🔒 通用问答（无文档上下文） · 0 字', 'R-B5/行为：无文档 → 通用问答（v2.19 B8 §5.3 加 🔒）', scopeEl.textContent);
  }

  // ==========================================================================
  section('H. R-B5 静态：三处切换链尾（切视图 / 切模式 / 切文档）都刷新作用域');
  {
    const GUARD_RE = /if \(aiPaneEl && aiPaneEl\.classList\.contains\('open'\)\) renderAiScope\(\);/;
    const cases = [
      ['setView（切视图）', /function setView\(v, opts\) \{/.test(R) ? 'function setView(v, opts) {' : 'function setView(v) {', 'function enterTypeView(key) {', 800],
      ['setMode（切模式）', 'async function setMode(m) {', 'btnModeEdit.addEventListener', 800],
      ['openFile（切文档）', 'async function openFile(rel, keepOverview) {', 'let lastDocEnterAt', 800],
    ];
    for (const [who, a, b, floor] of cases) {
      const raw = sliceBetween(R, a, b);
      const code = stripJs(raw); // 剥注释 → 命中必须来自真代码（防注释里 renderAiScope 字样毒化成假绿）
      ok(raw.length > floor, 'R-B5/' + who + '：函数体切片非空壳（长度下限 ' + floor + '）', 'len=' + raw.length);
      ok(raw.length > floor && GUARD_RE.test(code),
        'R-B5/' + who + '：链尾在面板打开时刷新 renderAiScope（code-only 匹配，防注释毒化）');
    }
    const rsBody = extractFn(R, 'renderAiScope');
    ok(rsBody.length > 100 && /aiScopeEl\.textContent/.test(rsBody)
      && !rsBody.replace(/^function renderAiScope\(\)\s*\{/, '').includes('renderAiScope('),
      'R-B5/反向对照：renderAiScope 自身不递归调用（防自刷死循环）');
    // ★ 有牙：把 setView 的链尾删掉 → 定向断言必须翻假（防「函数体在、语义丢」）
    //   ★ v2.19 B1：锚改为注释无关 —— 原锚尾部含紧随 setView `}` 的文档注释文本
    //   （`/**\n * v2.9 P2：进入内容类型视图`），B1 改写该注释后锚失效（静默丢牙）。
    //   新锚 `renderAiScope();\n}\n` 在渲染层唯一（仅 setView 的守卫后紧接函数收尾 `}`）。
    const poisoned = R.replace(
      "if (aiPaneEl && aiPaneEl.classList.contains('open')) renderAiScope();\n}\n",
      "}\n");
    ok(poisoned !== R
      && !GUARD_RE.test(stripJs(sliceBetween(poisoned, /function setView\(v, opts\) \{/.test(poisoned) ? 'function setView(v, opts) {' : 'function setView(v) {', 'function enterTypeView(key) {'))),
      '有牙（R-B5）：摘掉 setView 的刷新调用 → R-B5 断言翻假');
  }

  // ==========================================================================
  section('I. 横切红线：渲染层零 fs / CSP 不放宽 / 零新依赖');
  ok(!/require\('fs'\)/.test(Rs) && !/require\("fs"\)/.test(Rs), '渲染层零 require fs');
  ok(!/\bfs\.(readFileSync|writeFileSync|readdirSync|statSync|existsSync|mkdirSync|unlinkSync)/.test(Rs),
    '渲染层零 fs.* 直调（三态只在内存 + IPC 持久化）');
  ok(/default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:/.test(HTML),
    'CSP 未放宽（与 v2.9 / v2.10 基线逐字一致）');
  {
    // v2.15 批2 留痕（老陈）：dependencies 基线由 5 项 → 6 项 —— 经《v2.15 批2 KaTeX 派单稿》§1.2 授权
    //   新增 katex（本批唯一新增依赖）。本断言原意「本批零新依赖」不变，仅同步钉现值。
    // v3.1 留痕：基线 6 → 7 项 —— REQ #7 WYSIWYG 授权新增 turndown（HTML→md 保存链，UMD 单文件
    //   已拷入 lib/turndown/ 随包；dependencies 条目仅为溯源，运行时零 require）。
    const deps = Object.keys(PKG.dependencies || {}).sort().join(',');
    ok(deps === 'echarts,highlight.js,isomorphic-git,katex,marked,node-sqlite3-wasm,turndown',
      'M5-b1/零新依赖：dependencies 仍为基线 7 项（v3.1 追加 turndown）', deps);
  }
  ok(!/hammer|use-gesture|interact\.?js|interactjs|sortablejs|dragabilly/i.test(readSrc('package.json')),
    'M5-b1/零新依赖：package.json 未出现手势/拖拽库（反向对照——拖宽为纯原生 pointer 事件）');

  // ==========================================================================
  section('J. 有牙自证（hasTeeth：pristine=true / mutated=false）');
  hasTeeth('有牙①：三态载体 CSS（rail 宽 / hidden 不占位）',
    (s) => /body\[data-ai-state='rail'\] #ai-pane \{ width: var\(--rail\); \}/.test(s)
      && /body\[data-ai-state='hidden'\] #ai-pane \{ display: none; \}/.test(s),
    Cs,
    Cs.replace("body[data-ai-state='hidden'] #ai-pane { display: none; }",
      "body[data-ai-state='hidden'] #ai-pane { display: block; }"));
  hasTeeth('有牙②：DOM 载体写入（body[data-ai-state]）',
    (s) => /document\.body\.setAttribute\('data-ai-state', st\)/.test(s),
    Rs,
    Rs.replace("document.body.setAttribute('data-ai-state', st);", ""));
  hasTeeth('有牙③：.open 镜像（非 hidden 才挂）',
    (s) => /aiPaneEl\.classList\.toggle\('open', st !== 'hidden'\)/.test(s),
    Rs,
    Rs.replace("aiPaneEl.classList.toggle('open', st !== 'hidden');", "aiPaneEl.classList.toggle('open', true);"));
  hasTeeth('有牙④：旧浮层/停靠几何残留反向钉（塞回 aiDock 立即翻红）',
    (s) => !/aiPaneRect|aiPaneDock|aiDock|aiGesture|AI_PANE_|AI_DOCK_/.test(s),
    R,
    R + '\nconst aiDock = null;\n');

  // ==========================================================================
  section('K. C3：左缘拖宽（300–560）与窄窗保护（480/512 回滞；只改表现不写真源）');
  ok(/const AI_W_MIN = 300;/.test(Rs) && /const AI_W_MAX = 560;/.test(Rs) && /const AI_W_DEFAULT = 380;/.test(Rs),
    'C3/常量：拖宽上下限 / 缺省与 :root 令牌同源（300 / 560 / 380）');
  ok(/function clampAiPaneW\(w\) \{/.test(Rs) && /Math\.min\(AI_W_MAX, Math\.max\(AI_W_MIN, Math\.round\(n\)\)\);/.test(Rs),
    'C3/拖宽：clampAiPaneW 夹取 [300, 560]');
  ok(/function paintAiPaneW\(w\) \{/.test(Rs) && /setProperty\('--aiw', v \+ 'px'\)/.test(Rs),
    'C3/写法：宽度写 #ai-pane 内联 --aiw（CSS 三态选择器仍能在 width 上胜出，rail/hidden 不被内联压死）');
  ok(/function applyAiPaneW\(\) \{/.test(Rs), 'C3/启动：applyAiPaneW 读 settings.aiPaneW 恢复展开宽');
  ok(/el\('ai-dock-divider'\)/.test(Rs) && /divider\.addEventListener\('pointerdown', onAiDividerDown\)/.test(Rs),
    'C3/绑定：#ai-dock-divider pointerdown → 拖宽手势');
  ok(/window\.addEventListener\('pointermove', onAiDividerMove\)/.test(Rs)
    && /window\.addEventListener\('pointerup', onAiDividerUp\)/.test(Rs)
    && /window\.addEventListener\('pointercancel', onAiDividerUp\)/.test(Rs),
    'C3/绑定：pointermove/up/cancel 挂 window（指针移出分隔条不丢手势）');
  // ★ v3.1 REQ #14② 改判（过期断言改「更强」，不是放宽数字）：
  //   原判据是「onAiDividerMove 起 300 字符内出现 paintAiPaneW(」—— 它钉的其实是**字符距离**，
  //   而非要钉的性质。换位逻辑插进来后这条路径被推远，字符距离自然变长，但性质一字没变。
  //   性质 = 「拖动期只写内联宽（不落盘）」→ 直接钉它本身：①Move 体内**必须**调 paintAiPaneW；
  //   ②Move 体内**不得**出现 persist / settings.aiPaneW = （落盘只许在 pointerup）。
  //   这样即便日后换位分支再怎么长，判据也不会误红；而一旦有人把落盘塞进跟手期，立刻翻红（比原判据更严）。
  const _mvSeg = (() => {
    const i = Rs.indexOf('function onAiDividerMove(e) {');
    if (i < 0) return '';
    const j = Rs.indexOf('\n}\n', i);
    return j < 0 ? '' : Rs.slice(i, j + 3);
  })();
  ok(_mvSeg.length > 100 && _mvSeg.indexOf('paintAiPaneW(') >= 0,
    'C3/跟手：拖动期写内联宽（onAiDividerMove 体内调用 paintAiPaneW）');
  ok(_mvSeg.indexOf('persist(') < 0 && _mvSeg.indexOf('settings.aiPaneW =') < 0,
    'C3/跟手：拖动期不落盘（Move 体内零 persist / 零 settings.aiPaneW 赋值）');
  ok(/aiPaneEl\.classList\.add\('ai-dragging'\)/.test(Rs) && /aiPaneEl\.classList\.remove\('ai-dragging'\)/.test(Rs),
    'C3/跟手：拖动期挂/摘 #ai-pane.ai-dragging（transition:none）');
  ok(/function onAiDividerUp\(\) \{[\s\S]{0,700}?persist\(side === 'left' \? \{ aiPaneWLeft: w \} : \{ aiPaneW: w \}\)/.test(Rs),
    'C3/落盘：只在 pointerup 时落一次宽（v3.15.1 起按当前侧写真源：左 aiPaneWLeft / 右 aiPaneW；拖动期不逐帧写 settings）');
  ok(/function onAiDividerUp\(\) \{[\s\S]{0,500}?ovResizeCharts\(\)/.test(Rs),
    'C3/重排：拖宽落定后补触发 ovResizeCharts（容器宽变了 window resize 挂不住）');
  ok(/const AI_NARROW_DOWN = 480;/.test(Rs) && /const AI_NARROW_UP = 512;/.test(Rs),
    'C3/窄窗：阈值 480 降级 / 512 恢复（回滞 32px）');
  ok(/function aiNarrowWidth\(\) \{/.test(Rs) && /isWritable\(\) \? editorEl : contentEl;/.test(Rs),
    'C3/窄窗：判定量 = 单个可见正文栏（编辑态 #editor / 阅读态 #content）');
  ok(/function aiNarrowEvalWidth\(\) \{/.test(Rs) && /\(wrapW - delta\) \* \(colW \/ wrapW\)/.test(Rs),
    'C3/窄窗：判定值折算回展开态（防「降级撑宽→恢复」自反馈抖动；与设计规范 §7.4 逐行一致）');
  ok(/const w = aiNarrowEvalWidth\(\);/.test(Rs),
    'C3/窄窗：applyAiNarrow 用折算值比阈值（不用原始单栏宽）');
  ok(/function applyAiNarrow\(\) \{/.test(Rs) && /document\.body\.classList\.toggle\('ai-narrow', next\)/.test(Rs),
    'C3/窄窗：只挂/摘 body.ai-narrow（表现等同 rail）');
  ok(/if \(aiPaneStateOf\(\) !== 'expanded'\)/.test(Rs),
    'C3/窄窗：只对 expanded 生效（rail / hidden 不参与保护）');
  ok(/const next = on \? \(w < AI_NARROW_UP\) : \(w < AI_NARROW_DOWN\);/.test(Rs),
    'C3/窄窗：回滞实现（已降级看 512；未降级看 480）');
  ok(/window\.addEventListener\('resize', applyAiNarrow\)/.test(Rs),
    'C3/窄窗：window resize 触发重判');
  ok(/applyMindmapDual\(\);\s*\n\s*applyAiNarrow\(\);/.test(Rs),
    'C3/窄窗：预览分栏开关（applyPreview 尾）后重判');
  ok(/syncSlash\(\);[\s\S]{0,200}?applyAiNarrow\(\);/.test(Rs),
    'C3/窄窗：setMode 尾重判（阅读/编辑判定量切换）');
  ok(/function applyAiNarrow\(\) \{[\s\S]{0,700}?ovResizeCharts\(\)/.test(Rs),
    'C3/窄窗：降级/恢复实际变化时补触发 ovResizeCharts');
  ok(/^  applyAiPaneW\(\);/m.test(Rs) && /^  applyAiNarrow\(\);/m.test(Rs),
    'C3/启动链：applyAiPaneW / applyAiNarrow 在启动恢复链调用');
  ok(/body\.ai-narrow #ai-pane \{ width: var\(--rail\); \}/.test(Cs),
    'C3/CSS：body.ai-narrow #ai-pane 收成图标条宽（临时覆盖，不改真源）');
  ok(/body\.ai-narrow #ai-pane \.ai-rail \{ display: flex; \}/.test(Cs),
    'C3/CSS：body.ai-narrow 下图标条容器显示（表现等同 rail）');
  {
    const fnClamp = extractFn(R, 'clampAiPaneW');
    const fnWidth = extractFn(R, 'aiNarrowWidth');
    const fnEval = extractFn(R, 'aiNarrowEvalWidth');
    const fnNarrow = extractFn(R, 'applyAiNarrow');
    ok(fnClamp.length > 60 && fnWidth.length > 40 && fnEval.length > 150 && fnNarrow.length > 120,
      'C3/行为：clampAiPaneW / aiNarrowWidth / aiNarrowEvalWidth / applyAiNarrow 切片非空壳',
      [fnClamp.length, fnWidth.length, fnEval.length, fnNarrow.length].join('/'));
    let W = null;
    try {
      W = new Function('aiPaneStateOf', 'document', 'contentEl', 'editorEl', 'readerEl', 'aiPaneEl', 'settings', 'ovResizeCharts',
        "let mode = \"preview\";\nconst isWritable = () => mode !== 'preview';\nconst AI_W_MIN = 300, AI_W_MAX = 560, AI_W_DEFAULT = 380,"
        + ' AI_NARROW_DOWN = 480, AI_NARROW_UP = 512;\n'
        + fnClamp + '\n' + fnWidth + '\n' + fnEval + '\n' + fnNarrow
        + '\nreturn { clamp: clampAiPaneW, evalW: aiNarrowEvalWidth, narrow: applyAiNarrow, setMode: (m) => { mode = m; } };');
    } catch (e) {
      ok(false, 'C3/行为：拖宽/窄窗函数拼装失败: ' + e.message);
    }
    if (W) {
      const mkScene = (o) => {
        const body = mkEl('body');
        if (o.narrow) body.classList.add('ai-narrow');
        const content = { clientWidth: o.col };
        const editor = { clientWidth: o.col };
        const reader = { clientWidth: o.wrap };
        const pane = { clientWidth: o.pane };
        const st = { aiPaneW: o.aiw };
        let resizeN = 0;
        const api = W(o.state || (() => 'expanded'), { body }, content, editor, reader, pane, st, () => resizeN++);
        api.body = body; api.resize = () => resizeN; api.content = content; api.reader = reader; api.pane = pane; api.st = st;
        return api;
      };
      const s1 = mkScene({ col: 600, wrap: 600, pane: 380, aiw: 380, narrow: false });
      ok(s1.clamp(100) === 300 && s1.clamp(9999) === 560 && s1.clamp(420) === 420
        && s1.clamp('x') === 380 && s1.clamp(300.4) === 300,
        'C3/行为：clampAiPaneW —— 100→300 / 9999→560 / 420→420 / 非法→380 / 300.4→300');
      s1.narrow();
      ok(s1.body.classList.contains('ai-narrow') === false, 'C3/行为：阅读态单栏 600 → 不降级');
      const s2 = mkScene({ col: 470, wrap: 470, pane: 380, aiw: 380, narrow: false });
      s2.narrow();
      ok(s2.body.classList.contains('ai-narrow') === true && s2.resize() === 1,
        'C3/行为：展开态单栏 470 (<480) → 挂 body.ai-narrow + 补触发重排');
      const s3 = mkScene({ col: 588, wrap: 588, pane: 48, aiw: 380, narrow: true });
      ok(s3.evalW() === 256, 'C3/行为：降级态折算回展开态 = 588-(380-48) = 256', 'evalW=' + s3.evalW());
      s3.narrow();
      ok(s3.body.classList.contains('ai-narrow') === true && s3.resize() === 0,
        'C3/行为 ★ 防抖：降级后 reader 撑到 588 仍判 256 (<512) → 保持降级，不反复翻');
      const s4 = mkScene({ col: 1128, wrap: 1128, pane: 48, aiw: 380, narrow: true });
      s4.narrow();
      ok(s4.body.classList.contains('ai-narrow') === false && s4.resize() === 1,
        'C3/行为：降级态折算 796 (≥512) → 撤销降级（可恢复）');
      const s5 = mkScene({ col: 564, wrap: 1128, pane: 48, aiw: 380, narrow: true });
      ok(s5.evalW() === 398, 'C3/行为：预览分栏降级态折算 = (1128-332)*0.5 = 398', 'evalW=' + s5.evalW());
      s5.narrow();
      ok(s5.body.classList.contains('ai-narrow') === true,
        'C3/行为：预览分栏降级态折算 398 (<512) → 保持降级（与设计规范 §7.4 行 3 一致）');
      const s6 = mkScene({ col: 300, wrap: 300, pane: 380, aiw: 380, narrow: false });
      s6.setMode('edit'); s6.content.clientWidth = 600; s6.narrow();
      ok(s6.body.classList.contains('ai-narrow') === true,
        'C3/行为：编辑态判定量取 #editor（300 <480）→ 降级');
      const s7 = mkScene({ col: 300, wrap: 300, pane: 380, aiw: 380, narrow: false, state: () => 'rail' });
      s7.narrow();
      ok(s7.body.classList.contains('ai-narrow') === false, 'C3/行为：rail 态不参与窄窗保护（已是最省宽）');
      const s8 = mkScene({ col: 0, wrap: 0, pane: 380, aiw: 380, narrow: false });
      s8.narrow();
      ok(s8.body.classList.contains('ai-narrow') === false, 'C3/行为：量不到宽度（0）→ 不误降级');
    }
  }
  ok(!/\baiPaneState\b\s*=/.test(extractFn(R, 'applyAiNarrow')),
    'C3/窄窗 ★ 函数体零 aiPaneState 赋值（降级绝不写三态真源）');
  hasTeeth('有牙⑤：窄窗阈值（480/512 回滞）',
    (s) => /const AI_NARROW_DOWN = 480;/.test(s) && /const AI_NARROW_UP = 512;/.test(s),
    Rs, Rs.replace('const AI_NARROW_DOWN = 480;', 'const AI_NARROW_DOWN = 0;'));
  hasTeeth('有牙⑥：拖宽钳制（clamp 300–560）',
    (s) => /Math\.min\(AI_W_MAX, Math\.max\(AI_W_MIN, Math\.round\(n\)\)\);/.test(s),
    Rs, Rs.replace('Math.min(AI_W_MAX, Math.max(AI_W_MIN, Math.round(n)));', 'Math.round(n);'));

  // ==========================================================================
  section('L. M5-b1 补修：openAiPane 拉回三态真源 / 窄窗分隔条禁拖 / 切态状态卫生');
  // 缺陷根因：.open 自 M5-b1 起已无任何 CSS 效果（可见性真源 = body[data-ai-state]），
  //   但 5 处业务入口（askAiAboutDoc / 顶栏未配置分支 / /img / 右键 AI / 选区浮条）直接调
  //   openAiPane()（非 setAiPaneState）→ rail/hidden 态点了没反应。修法＝本体收口拉回真源，调用点不动。
  ok(/function openAiPane\(\) \{[\s\S]{0,600}?if \(!aiPaneStateApplying && aiPaneStateOf\(\) !== 'expanded'\) setAiPaneState\('expanded'\);/.test(Rs),
    'L/修复：openAiPane 本体拉回三态真源（rail/hidden → expanded；aiPaneStateApplying 守卫防误拉刻意折叠）');
  // v3.2 REQ #8（C02）重基线：setAiPaneState 的落 DOM 动作已抽成 applyAiPaneStateNow(st)（守卫 + 窄窗都在里面），
  //   两条判据从「setAiPaneState 函数体内 400/600 字符窗口命中」改判为「setAiPaneState → applyAiPaneStateNow 收口
  //   且该函数内确有守卫/重判」—— 覆盖范围从单函数扩到调用链，比原判据更强。
  ok(/function setAiPaneState\(state\) \{[\s\S]{0,400}?applyAiPaneStateNow\(st\);/.test(Rs)
    && /function applyAiPaneStateNow\(st\) \{[\s\S]{0,900}?aiPaneStateApplying = true;[\s\S]{0,400}?aiPaneStateApplying = prevApplying;/.test(Rs),
    'L/修复：setAiPaneState 经 applyAiPaneStateNow 置守卫（保 #ai-collapse 的 rail 折叠落得住）');
  ok(/function setAiPaneState\(state\) \{[\s\S]{0,400}?applyAiPaneStateNow\(st\);/.test(Rs)
    && /function applyAiPaneStateNow\(st\) \{[\s\S]{0,900}?applyAiNarrow\(\);/.test(Rs),
    'L/修复：setAiPaneState 落 DOM 后经 applyAiPaneStateNow 重判窄窗（切 hidden 时摘掉 body.ai-narrow，状态不残留）');
  ok(/body\.ai-narrow #ai-pane \.ai-dock-divider \{ display: none; \}/.test(Cs),
    'L/修复：窄窗降级态隐藏 .ai-dock-divider（48px 下禁拖，防静默改写 settings.aiPaneW）');
  {
    const fnOpen = extractFn(R, 'openAiPane');
    const stDecl2 = (R.match(/const AI_STATE_SET = \[[^\]]*\];/) || [''])[0];
    let O = null;
    try {
      O = new Function('settings', 'document', 'aiPaneEl', 'persist', 'closeAiPane', 'applyAiNarrow',
        'aiLogEl', 'aiLogEmpty', 'renderAiScope', 'renderAiModel', 'aiReady', 'aiInputEl', 'setTimeout',
        stDecl2 + '\nlet aiPaneStateApplying = false;\nlet previewAiFold = null;\n'
        + extractFn(R, 'aiPaneStateOf') + '\n' + extractFn(R, 'paintAiPaneState')
        + '\n' + extractFn(R, 'applyAiPaneStateNow') + '\n' + extractFn(R, 'setAiPaneState') + '\n' + fnOpen
        + '\nreturn { open: openAiPane, set: setAiPaneState, of: aiPaneStateOf };');
    } catch (e) { ok(false, 'L/行为：openAiPane 拼装失败: ' + e.message); }
    if (O) {
      const mkPane = (state) => {
        const body = mkEl('body'), pane = mkEl('ai-pane');
        const st = { aiPaneState: state };
        const api = O(st, { body }, pane, () => {}, () => {}, () => {},
          mkEl('ai-log'), () => {}, () => {}, () => {}, () => false, { focus() {} }, () => {});
        api.body = body; api.pane = pane; api.st = st;
        return api;
      };
      const h = mkPane('hidden'); h.open();
      ok(h.body.getAttribute('data-ai-state') === 'expanded' && h.pane.classList.contains('open') === true
        && h.st.aiPaneState === 'expanded',
        'L/行为 ★ hidden → openAiPane() → expanded（body 镜像 + .open + 真源 三同步）',
        'state=' + h.body.getAttribute('data-ai-state'));
      const rn = mkPane('rail'); rn.open();
      ok(rn.body.getAttribute('data-ai-state') === 'expanded' && rn.pane.classList.contains('open') === true,
        'L/行为 ★ rail → openAiPane() → expanded（5 处业务入口收口生效）');
      const ex = mkPane('expanded');
      ex.body.setAttribute('data-ai-state', 'expanded'); // 模拟启动链 paintAiPaneState 后的稳态
      ex.open();
      ok(ex.body.getAttribute('data-ai-state') === 'expanded' && ex.pane.classList.contains('open') === true
        && ex.st.aiPaneState === 'expanded',
        'L/行为：expanded 稳态 → openAiPane() 幂等（不翻态、不递归、.open 保持）');
      const rr = mkPane('expanded'); rr.set('rail');
      ok(rr.st.aiPaneState === 'rail' && rr.body.getAttribute('data-ai-state') === 'rail',
        'L/行为 ★ setAiPaneState(rail) 落得住（守卫生效：#ai-collapse 折叠不被 openAiPane 拉回）',
        'state=' + rr.body.getAttribute('data-ai-state'));
      const hh = mkPane('expanded'); hh.set('hidden');
      ok(hh.st.aiPaneState === 'hidden' && hh.body.getAttribute('data-ai-state') === 'hidden',
        'L/行为：setAiPaneState(hidden) 落得住（闭合三态互不干扰）');
    }
  }
  hasTeeth('有牙⑦：openAiPane 拉回三态真源',
    (s) => /function openAiPane\(\) \{[\s\S]{0,600}?if \(!aiPaneStateApplying && aiPaneStateOf\(\) !== 'expanded'\) setAiPaneState\('expanded'\);/.test(s),
    Rs, Rs.replace("if (!aiPaneStateApplying && aiPaneStateOf() !== 'expanded') setAiPaneState('expanded');", ''));
  hasTeeth('有牙⑧：setAiPaneState 经 applyAiPaneStateNow 收口（含 applyAiNarrow 切态卫生）',
    (s) => /function setAiPaneState\(state\) \{[\s\S]{0,400}?applyAiPaneStateNow\(st\);/.test(s)
      && /function applyAiPaneStateNow\(st\) \{[\s\S]{0,900}?applyAiNarrow\(\);/.test(s),
    Rs, Rs.replace('  paintAiPaneState();\n  applyAiNarrow();', '  paintAiPaneState();'));
  hasTeeth('有牙⑨：窄窗降级隐藏分隔条（禁拖）',
    (s) => /body\.ai-narrow #ai-pane \.ai-dock-divider \{ display: none; \}/.test(s),
    Cs, Cs.replace('body.ai-narrow #ai-pane .ai-dock-divider { display: none; }',
      'body.ai-narrow #ai-pane .ai-dock-divider { display: block; }'));

  // ==========================================================================
  section('M6 R0：setAiPaneState 守卫 try/finally 收口（异常时守卫不得永久卡 true）');
  ok(sliceBetween(R, 'aiPaneStateApplying = true;', 'aiPaneStateApplying = prevApplying;').indexOf('} finally {') >= 0,
    'R0/收口：setAiPaneState 的守卫用 try/finally 复位（openAiPane/closeAiPane 抛异常也会复位）');
  hasTeeth('有牙⑩：守卫 try/finally（finally 退化为顺序执行立即翻红）',
    (s) => sliceBetween(s, 'aiPaneStateApplying = true;', 'aiPaneStateApplying = prevApplying;').indexOf('} finally {') >= 0,
    R, R.replace('} finally { aiPaneStateApplying = prevApplying; }', '} aiPaneStateApplying = prevApplying; }'));

  console.log('\n========== RESULT ==========');
  console.log('PASS=' + pass + ' FAIL=' + fail);
  if (fails.length) { console.log('FAILED:'); fails.forEach((f) => console.log('  - ' + f)); }
  else console.log('ALL PASS');
  process.exit(fail ? 1 : 0);
})().catch((err) => {
  console.error('RUNNER ERROR: ' + (err && err.stack || err));
  process.exit(2);
});
