/*
 * _check_v355_bubble_click.js —— v3.5.5 悬浮球「点击不收环」修复 门禁
 * ROOT 读产品仓库根（renderer.js）。
 * 背景：桌面端 mouseenter 已展开动作环后，紧随的 click 走 toggleBubbleRing 会把环关掉
 *      （= 用户感知的「悬浮球按钮不起作用」）。修复：悬停展开的环，点球只确认不收环；再点才收。
 * 特点：① 锚 4 处真实代码；② 3 处 hasTeeth 变异自证（守卫 / 悬停置位 / 收环重置）。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
function readSrc(f) { return fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n'); }

let pass = 0, fail = 0; const fails = [];
function ok(cond, name, extra) {
  if (cond) { pass++; }
  else { fail++; fails.push(name + (extra ? ' :: ' + extra : '')); }
}

const src = readSrc('renderer.js');

// —— 锚点断言（均为 v3.5.5 新增/改动代码）——
ok(/let bubbleHoverOpened = false;/.test(src), 'RT-1 bubbleHoverOpened 标志声明（悬停展开标记）');
ok(/if \(bubbleHoverOpened\) \{\s*bubbleHoverOpened = false; return; \}/.test(src),
   'RT-2 onBubbleClick 守卫：悬停展开的环点球只确认不收环');
ok(/bubbleHoverOpened = true;/.test(src), 'RT-3 mouseenter 展开环后置位 bubbleHoverOpened');
ok(/bubbleHoverOpened = false; \/\/ 环被任何途径收起/.test(src),
   'RT-4 hideBubbleRing 收环时重置 bubbleHoverOpened（与 onBubbleClick 判定一致）');

// —— hasTeeth 变异自证 ——
function teeth(name, checkFn, mut) {
  const v = mut();
  if (!v) { ok(false, name + '（变异构造失败）'); return; }
  const res = checkFn(v.s);
  ok(res === false, name + '（变异后该断言应为 false，证明有牙）');
}
const GUARD = "  if (bubbleHoverOpened) { bubbleHoverOpened = false; return; }";
const SETTRUE = "  bubbleHoverOpened = true;";
const RESET = "  bubbleHoverOpened = false; // 环被任何途径收起 → 重置悬停标志（与 onBubbleClick 的判定保持一致）";

// 牙A：删掉 onBubbleClick 守卫块 → RT-2 应失败（回到「点球即收环」旧 bug）
teeth('TEETH-A 守卫块', (s) => /if \(bubbleHoverOpened\) \{\s*bubbleHoverOpened = false; return; \}/.test(s),
  () => { const i = src.indexOf(GUARD); return i < 0 ? null : { s: src.slice(0, i) + src.slice(i + GUARD.length) }; });
// 牙B：删掉 mouseenter 置位 → RT-3 应失败（悬停不置位 → 点球仍走 toggle 收环）
teeth('TEETH-B 悬停置位', (s) => /bubbleHoverOpened = true;/.test(s),
  () => { const i = src.indexOf(SETTRUE); return i < 0 ? null : { s: src.slice(0, i) + src.slice(i + SETTRUE.length) }; });
// 牙C：删掉收环重置 → RT-4 应失败
teeth('TEETH-C 收环重置', (s) => /bubbleHoverOpened = false; \/\/ 环被任何途径收起/.test(s),
  () => { const i = src.indexOf(RESET); return i < 0 ? null : { s: src.slice(0, i) + src.slice(i + RESET.length) }; });

console.log(`\n[v355 bubble-click] pass=${pass} fail=${fail}`);
if (fails.length) { console.log('FAILED:'); fails.forEach(f => console.log('  ✗ ' + f)); }
process.exit(fail ? 1 : 0);
