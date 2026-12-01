/*
 * _check_v355_onboarding.js —— v3.5.5 首启动引导动画 门禁
 * ROOT 读产品仓库根（renderer.js / styles.css）。
 * 特点：① 锚关键锚点；② 真实抽取 ONBOARDING_STEPS eval 跑数据断言（杜绝"锚字符串≠真生效"）；
 *        ③ 3 处 hasTeeth 变异自证（默认 false / 触发注入 / 样式类）。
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
const css = readSrc('styles.css');

// —— 锚点断言 ——
ok(/onboarded:\s*false/.test(src), 'RT-1 SETTINGS_DEFAULTS.onboarded 默认 false（首次触发前提）');
ok(/function openOnboarding\s*\(/.test(src), 'RT-2 openOnboarding 函数已定义');
ok(/const ONBOARDING_STEPS\s*=\s*\[/.test(src), 'RT-3 ONBOARDING_STEPS 字面量已定义');
ok(/!settings\.onboarded\)\s*setTimeout\(\s*\(\)\s*=>\s*openOnboarding\(false\)/.test(src),
   'RT-4 init 末尾注入首次触发（onboarded 未置位才弹）');
ok(/id:\s*'onboarding'/.test(src) && /openOnboarding\(true\)/.test(src),
   'RT-5 命令面板「引导·重新查看」入口（强制重看）');
ok(/persist\(\{\s*onboarded:\s*true\s*\}\)/.test(src), 'RT-6 关闭时写盘 onboarded=true（防重弹）');
ok(/if \(!force && settings\.onboarded\) return/.test(src) && /getElementById\('ob-overlay'\)/.test(src),
   'RT-7 防重入 + 防重弹双重守卫');
ok(/\.ob-overlay\s*\{/.test(css) && /\.ob-card\s*\{/.test(css) && /\.ob-next\s*\{/.test(css),
   'CS-1 引导浮层核心样式类存在');
ok(/@keyframes ob-card-in/.test(css) && /@keyframes ob-overlay-in/.test(css),
   'CS-2 进场/出场关键帧存在');
ok(/\.ob-overlay\s*\{[^}]*animation:/.test(css), 'CS-3 浮层用 animation（减弱动效全局闸可自动压制）');

// —— 真数据断言：抽取 ONBOARDING_STEPS eval ——
(function () {
  const m = src.match(/const ONBOARDING_STEPS\s*=\s*(\[[\s\S]*?\]);/);
  ok(!!m, 'DT-1 可抽取 ONBOARDING_STEPS 字面量');
  if (!m) return;
  let steps = null;
  try { steps = eval(m[1]); } catch (e) { ok(false, 'DT-2 eval 可解析', String(e)); return; }
  ok(Array.isArray(steps) && steps.length >= 5, 'DT-2 步骤数 >= 5（实际 ' + (steps ? steps.length : '?') + '）');
  if (!Array.isArray(steps)) return;
  const allFields = steps.every(s => s && typeof s.icon === 'string' && s.icon &&
    typeof s.title === 'string' && s.title && typeof s.desc === 'string' && s.desc);
  ok(allFields, 'DT-3 每步含非空 icon/title/desc');
  ok(steps[steps.length - 1].title.indexOf('开始使用') >= 0, 'DT-4 末步为「开始使用」（按钮文案逻辑依赖）');
})();

// —— hasTeeth 变异自证 ——
function teeth(name, checkFn, mut) {
  const v = mut();
  if (!v) { ok(false, name + '（变异构造失败）'); return; }
  const res = checkFn(v.s, v.c);
  ok(res === false, name + '（变异后该断言应为 false，证明有牙）');
}
// 牙A：onboarded 默认 false → 改成 true，RT-1 应失败
teeth('TEETH-A 默认false', (s) => /onboarded:\s*false/.test(s),
  () => { const i = src.indexOf('onboarded: false'); return i < 0 ? null : { s: src.slice(0, i) + 'onboarded: true' + src.slice(i + 15), c: css }; });
// 牙B：删除 init 触发行
teeth('TEETH-B 触发注入', (s) => /!settings\.onboarded\)\s*setTimeout\(\s*\(\)\s*=>\s*openOnboarding\(false\)/.test(s),
  () => { const from = "!settings.onboarded) setTimeout(() => openOnboarding(false), 600);"; const i = src.indexOf(from); return i < 0 ? null : { s: src.slice(0, i) + src.slice(i + from.length), c: css }; });
// 牙C：删除 .ob-card 样式类
teeth('TEETH-C 样式类', (s, c) => /\.ob-card\s*\{/.test(c),
  () => { const from = '.ob-card {'; const i = css.indexOf(from); return i < 0 ? null : { s: src, c: css.slice(0, i) + css.slice(i + from.length) }; });

console.log(`\n[v355 onboarding] pass=${pass} fail=${fail}`);
if (fails.length) { console.log('FAILED:'); fails.forEach(f => console.log('  ✗ ' + f)); }
process.exit(fail ? 1 : 0);
