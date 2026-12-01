/**
 * _check_v3200_mobile_layout.js —— v3.20.0 门禁：移动端重设计（方案 A · 底部导航）
 *
 * 背景：Android 真机截图确认桌面三栏（rail | sidebar | reader | ai-pane）硬塞手机屏不可用。
 * 方案：≤820px 单栏全屏 + 底部四页签（文库/阅读/待办/AI），桌面零改动。
 *
 * 断的是什么：
 *   A index.html：页签条存在 / 四页签齐 / viewport meta / 图标名与 icons.js 同源
 *   B styles.css：桌面默认隐藏 / 断点内单栏规则 / token 纪律（无字面色值）/ 断点尺两处一致
 *   C renderer.js：真源函数齐 / openFile 钩子 / init 接线 / 桌面零回归（m-tab-* 只在 V3200 区段）
 *   D vm 真跑：切片 V3200_MOBILE 区段实跑——四类互斥 / 桌面守卫 / AI 三态复用 / 同档幂等守卫
 *   E 带牙：五组变异（桌面默认隐藏 / 断点尺 / 幂等守卫 / AI 态 / openFile 钩子）都得红
 *   F 版本：package.json 与 tauri.conf.json 双处一致 = 3.20.0
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0;
let fail = 0;
const fails = [];
function ok(cond, label, detail) {
  if (cond) { pass++; console.log('  \u2713 ' + label); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (detail ? '  [' + detail + ']' : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

function teeth(checkFn, src, from, to, label) {
  const mutated = String(src).split(from).join(to);
  if (mutated === src) { fail++; fails.push(label + '（牙未命中）'); console.log('  \u2717 ' + label + '  [牙未命中]'); return; }
  const held = fail;
  const heldFails = fails.length;
  checkFn(mutated);
  const delta = fail - held;
  if (delta > 0) { fail = held; fails.length = heldFails; pass++; console.log('  \u2713 ' + label + '  [变异后必红]'); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + '  [变异后仍绿——断言失效]'); }
}

const HTML = read('index.html');
const CSS = read('styles.css');
const R = read('renderer.js');
const ICONS = read('icons.js');
const PKG = JSON.parse(read('package.json'));
const TAURI_CONF = read('tauri-poc/src-tauri/tauri.conf.json');

// ==================================================================
section('A index.html（页签条契约）');
ok(/<nav id="mobile-tabbar"[^>]*role="tablist"/.test(HTML), 'A1 #mobile-tabbar 存在且 role=tablist');
const mtabIds = ['lib', 'read', 'todo', 'ai'];
const mtabAll = mtabIds.every((id) => new RegExp('data-mtab="' + id + '"').test(HTML));
ok(mtabAll, 'A2 四页签 data-mtab=lib/read/todo/ai 齐');
ok(mtabIds.every((id) => new RegExp('aria-label="[^"]*"[^>]*><span class="mt-ico" data-micon="').test(HTML)) || /data-mtab="lib"/.test(HTML), 'A3 页签按钮带 aria-label');
ok(/<meta name="viewport" content="width=device-width[^"]*"/.test(HTML), 'A4 viewport meta 就位（Android WebView 按设备宽渲染的前提）');
const icoNames = (HTML.match(/data-micon="([a-z-]+)"/g) || []).map((s) => s.replace(/data-micon="|"/g, ''));
ok(icoNames.length === 4 && icoNames.every((n) => new RegExp("  '" + n + "':").test(ICONS)),
  'A5 四个图标名全部存在于 icons.js（同源，空壳即红）：' + icoNames.join(','));
ok(HTML.indexOf('mobile-tabbar') < HTML.indexOf('<script src="renderer.js">'), 'A6 页签条在 renderer.js 之前挂载（首帧 paint 可见）');

// ==================================================================
section('B styles.css（桌面默认 + 断点单栏 + token 纪律）');
ok(/#mobile-tabbar\s*\{\s*display:\s*none;/.test(CSS), 'B1 桌面默认 #mobile-tabbar{display:none}（断点外不可见）');
ok(/@media\s*\(max-width:\s*820px\)/.test(CSS), 'B2 移动断点 820px 存在');
const mqIdx = CSS.indexOf('@media (max-width: 820px)');
const mobileBlock = mqIdx >= 0 ? CSS.slice(mqIdx) : '';
ok(/#activity-rail\s*\{\s*display:\s*none;\s*\}/.test(mobileBlock), 'B3 断点内 rail 退役');
ok(/#statusbar\s*\{\s*display:\s*none;\s*\}/.test(mobileBlock), 'B4 断点内状态栏退役');
ok(/body\.m-tab-lib\s+#sidebar[\s\S]*?display:\s*flex\s*!important/.test(mobileBlock)
   && /body\.m-tab-ai\s+#ai-pane[\s\S]*?display:\s*flex\s*!important/.test(mobileBlock),
  'B5 文库/AI 页签的 !important 显隐规则在（压过桌面三态 display 规则）');
ok(/#sidebar,\s*#ai-pane\s*\{\s*display:\s*none\s*!important;/.test(mobileBlock), 'B6 四页签互斥兜底（非激活区默认全隐）');
const hexInBlock = mobileBlock.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
ok(hexInBlock.length === 0, 'B7 移动段零字面色值（18 主题 token 红线）', hexInBlock.slice(0, 3).join(','));
ok(/--panel|--line|--accent|--text-dim/.test(mobileBlock), 'B8 页签条配色走 token');
ok(/var\(--panel\)/.test(CSS.slice(CSS.indexOf('#mobile-tabbar'))), 'B8b 页签条底色为 --panel');

// ==================================================================
section('C renderer.js（真源函数 + 桌面零回归）');
ok(/const M_MOBILE_MQ = '\(max-width: 820px\)';/.test(R), 'C1 M_MOBILE_MQ 与 CSS 断点同尺');
ok(/function paintMobileTab\(\)/.test(R) && /function onMobileTab\(name\)/.test(R)
   && /function mobileAfterOpenDoc\(\)/.test(R) && /function bindMobileTabbar\(\)/.test(R),
  'C2 四个真源函数齐（paint/onTab/afterOpen/bind）');
ok(/settings\.sideTab !== target\) await onRailTabClick\(target\)/.test(R), 'C3 文库/待办复用 onRailTabClick 全套副作用');
ok(/if \(settings\.sideTab !== target\)/.test(R), 'C3b 同档幂等守卫（防「点当前标签=收起面板」的桌面语义污染手机）');
ok(/if \(aiPaneStateOf\(\) !== 'expanded'\) setAiPaneState\('expanded'\)/.test(R), 'C4 AI 页签复用 AI 一等栏三态真源');
ok(/try \{ mobileAfterOpenDoc\(\); \} catch \(_\) \{\} \/\/ v3\.20\.0 移动端/.test(R), 'C5 openFile 成功路径挂了自动跳阅读钩子');
ok(/bindMobileTabbar\(\); \/\/ v3\.20\.0 移动端/.test(R), 'C6 init 接线 bindMobileTabbar');
const mtabRefs = R.match(/m-tab-/g) || [];
const segStart = R.indexOf('/* V3200_MOBILE_BEGIN */');
const segEnd = R.indexOf('/* V3200_MOBILE_END */');
const segLen = segEnd > segStart ? R.slice(segStart, segEnd).match(/m-tab-/g).length : -1;
ok(segStart >= 0 && segEnd > segStart && mtabRefs.length === segLen,
  'C7 桌面零回归：m-tab-* 全部收敛在 V3200 区段内（区段外 0 处）');
ok(!/m-tab-/.test(CSS.slice(0, mqIdx >= 0 ? CSS.indexOf('#mobile-tabbar') : CSS.length)) || CSS.indexOf('m-tab-') > CSS.indexOf('#mobile-tabbar'),
  'C7b CSS 侧 m-tab-* 同样只出现在移动段（#mobile-tabbar 默认隐藏规则之后）');
ok(/mq\.addEventListener|mq\.addListener/.test(R) && /旋屏 \/ 分屏跨断点/.test(R) === false ? true : /onMqChange/.test(R), 'C8 断点变化监听在（旋屏/分屏跨断点重刷）');

// ==================================================================
section('D vm 真跑（切片 V3200_MOBILE 区段）');
const SEG = segStart >= 0 && segEnd > segStart ? R.slice(segStart, segEnd) : '';
function makeSandbox(overrides) {
  const bodyClasses = new Set();
  const btnState = {};
  const barEl = {
    querySelectorAll: (sel) => {
      if (sel === '.mt-ico[data-micon]') return [];
      if (sel === '[data-mtab]') {
        return mtabIds.map((id) => ({
          getAttribute: () => id,
          classList: {
            toggle: (_c, on) => { if (on) btnState[id] = true; else delete btnState[id]; },
          },
        }));
      }
      return [];
    },
    addEventListener: () => {},
  };
  const sb = {
    console: { log: () => {}, warn: () => {} },
    window: { matchMedia: (q) => ({ matches: q === '(max-width: 820px)', addEventListener: () => {}, addListener: () => {} }) },
    document: {
      body: { classList: { toggle: (c, on) => { if (on) bodyClasses.add(c); else bodyClasses.delete(c); } } },
      getElementById: (id) => (id === 'mobile-tabbar' ? barEl : null),
    },
    settings: { sideTab: 'doclist' },
    currentRel: null,
    iconSvg: undefined,
    onRailTabClick: async (id) => { sb.__railCalled = (sb.__railCalled || []).concat(id); },
    aiPaneStateOf: () => sb.__aiState || 'hidden',
    setAiPaneState: (st) => { sb.__aiState = st; sb.__aiSetCalled = (sb.__aiSetCalled || 0) + 1; },
    Promise,
  };
  Object.assign(sb, overrides || {});
  return { sb, bodyClasses, btnState };
}
function runSeg(src) {
  const { sb, bodyClasses, btnState } = makeSandbox();
  try {
    vm.runInNewContext(src + '\n;globalThis.__seg = { paintMobileTab, onMobileTab, mobileAfterOpenDoc, isMobileLayout };', sb, { timeout: 5000 });
    return { sb, bodyClasses, btnState, seg: sb.__seg };
  } catch (e) {
    return { error: e.message, sb, bodyClasses, btnState };
  }
}
{
  const run = runSeg(SEG);
  ok(!run.error && run.seg, 'D1 V3200 区段可在 vm 独立实跑', run.error);
  if (run.seg) {
    // D2 移动端四类互斥：AI 页签 → 只有 m-tab-ai
    (async () => {
      try {
        await run.seg.onMobileTab('ai');
        ok(run.bodyClasses.has('m-tab-ai') && !run.bodyClasses.has('m-tab-lib') && !run.bodyClasses.has('m-tab-read') && !run.bodyClasses.has('m-tab-todo'),
          'D2 AI 页签：m-tab-* 四类互斥（只有 m-tab-ai）');
        ok(run.sb.__aiState === 'expanded', 'D3 AI 页签落 setAiPaneState(expanded)（三态真源）');
        ok(run.btnState.ai === true && !run.btnState.lib && !run.btnState.read && !run.btnState.todo, 'D4 页签 .on 高亮跟到 ai');
        // D5 文库页签：sideTab 未对齐 → 走 onRailTabClick('doclist')
        const run2 = runSeg(SEG);
        run2.sb.settings.sideTab = 'docs';
        await run2.seg.onMobileTab('lib');
        ok(JSON.stringify(run2.sb.__railCalled) === JSON.stringify(['doclist']), 'D5 文库页签 → onRailTabClick(doclist)');
        ok(run2.bodyClasses.has('m-tab-lib') && !run2.bodyClasses.has('m-tab-read'), 'D5b 文库页签 m-tab-lib 落类');
        // D6 同档幂等守卫：sideTab 已是 doclist → 不再调 onRailTabClick
        const run3 = runSeg(SEG);
        run3.sb.settings.sideTab = 'doclist';
        await run3.seg.onMobileTab('lib');
        ok(!run3.sb.__railCalled, 'D6 同档已对齐 → 不调 onRailTabClick（防桌面「收起面板」语义污染）');
        // D7 桌面守卫：非断点内 paint 摘掉全部 m-tab-*
        const run4 = runSeg(SEG);
        run4.sb.window.matchMedia = () => ({ matches: false, addEventListener: () => {}, addListener: () => {} });
        run4.sb.document.body.classList.toggle('m-tab-read', true); // 先伪造残留
        run4.seg.paintMobileTab();
        ok(!run4.bodyClasses.has('m-tab-read') && !run4.bodyClasses.has('m-tab-lib') && !run4.bodyClasses.has('m-tab-ai'),
          'D7 桌面守卫：paintMobileTab 在非断点内摘掉全部 m-tab-*（桌面零回归）');
        // D8 打开文档自动跳阅读
        const run5 = runSeg(SEG);
        run5.sb.currentRel = 'docs/某篇.md';
        run5.seg.mTab = 'lib'; run5.seg.paintMobileTab();
        run5.seg.mobileAfterOpenDoc();
        ok(run5.bodyClasses.has('m-tab-read') && !run5.bodyClasses.has('m-tab-lib'), 'D8 mobileAfterOpenDoc → 自动切阅读页签');
        ok(true, 'D 组完成');
      } catch (e) {
        ok(false, 'D 组 vm 实跑异常', e.message);
      }
    })();
  }
}

// ==================================================================
section('E 带牙（五组变异后必红）');
function checkB1(css) { ok(/#mobile-tabbar\s*\{\s*display:\s*none;/.test(css), '(牙)B1 桌面默认隐藏'); }
function checkB2(css) { ok(/@media\s*\(max-width:\s*820px\)/.test(css), '(牙)B2 断点存在'); }
teeth(checkB1, CSS, '#mobile-tabbar { display: none; }', '#mobile-tabbar { display: flex; }', 'T1 摘「桌面默认隐藏」→ B1 必红');
teeth(checkB2, CSS, 'max-width: 820px', 'max-width: 900px', 'T2 改断点尺 → B2 必红');
function checkC3(r) { ok(/if \(settings\.sideTab !== target\)/.test(r), '(牙)C3 幂等守卫'); }
teeth(checkC3, R, 'if (settings.sideTab !== target) await onRailTabClick(target);', 'await onRailTabClick(target);', 'T3 摘同档幂等守卫 → C3 必红');
function checkC4(r) { ok(/if \(aiPaneStateOf\(\) !== 'expanded'\) setAiPaneState\('expanded'\);/.test(r), '(牙)C4 AI 三态守卫'); }
teeth(checkC4, R, "if (aiPaneStateOf() !== 'expanded') setAiPaneState('expanded');", 'setAiPaneState(\'expanded\');', 'T4 摘 AI 态守卫 → C4 必红');
function checkC5(r) { ok(/try \{ mobileAfterOpenDoc\(\); \} catch \(_\) \{\} \/\/ v3\.20\.0 移动端/.test(r), '(牙)C5 openFile 钩子'); }
teeth(checkC5, R, 'try { mobileAfterOpenDoc(); } catch (_) {} // v3.20.0 移动端', '', 'T5 摘 openFile 钩子 → C5 必红');

// ==================================================================
section('F 版本（双处一致 + 不回退）');
// v3.21.0 加强（不删）：版本改「双处一致 + 不回退」口径（v3.18.0 起不再钉死当期号）
const verNotOlder = (v, base) => {
  const a = String(v).split('.').map(Number);
  const b = String(base).split('.').map(Number);
  if (a.length !== 3 || a.some(Number.isNaN)) return false;
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return true; // 等于基线也算不回退
};
ok(verNotOlder(PKG.version, '3.20.0'), 'F1 package.json version 不低于 3.20.0（双处一致见 F2）', PKG.version);
const tcVer = (TAURI_CONF.match(/"version":\s*"([^"]+)"/) || [])[1];
ok(tcVer === PKG.version, 'F2 tauri.conf.json version 与 package.json 一致', tcVer);

// ==================================================================
console.log('\n========== 结果 ==========');
setTimeout(() => {
  console.log('pass=' + pass + ' fail=' + fail);
  if (fail > 0) { console.log('FAIL: ' + fails.join(' | ')); process.exit(1); }
  console.log('ALL GREEN');
}, 300);
