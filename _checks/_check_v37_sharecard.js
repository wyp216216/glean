/*
 * _check_v37_sharecard.js —— v3.7 P1-3 分享增强（第一刀）「摘录卡 · 复制分享文案」门禁
 * ROOT 读产品仓库根（renderer.js）。
 * 特点：① 锚关键接线；② 抽取 buildShareCardText eval 真跑格式（杜绝"锚字符串≠真生效"）；
 *        ③ 2 处 hasTeeth 变异自证（删函数 / 改入口 id）。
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

// —— 锚点断言 ——
ok(/function buildShareCardText\s*\(opts\)\s*\{/.test(src), 'SC-1 buildShareCardText 纯函数已定义');
ok(/function copyShareCard\s*\(\s*\)\s*\{/.test(src), 'SC-2 copyShareCard 已定义');
ok(/navigator\.clipboard\.writeText/.test(src), 'SC-3 走剪贴板写');
ok(/id:\s*'share-card'/.test(src) && /run:\s*\(\)\s*=>\s*copyShareCard\(\)/.test(src),
   'SC-4 命令面板「复制摘录卡」入口指向 copyShareCard');
ok(/execCommand\('copy'\)/.test(src), 'SC-5 剪贴板失败有 execCommand 兜底');

// —— 真数据断言：抽取 buildShareCardText eval 跑格式 ——
(function () {
  const m = src.match(/function buildShareCardText\s*\(opts\)\s*\{[\s\S]*?\n\}/);
  ok(!!m, 'DT-1 可抽取 buildShareCardText 源码');
  if (!m) return;
  let fn = null;
  try { fn = eval('(' + m[0] + ')'); } catch (e) { ok(false, 'DT-2 eval 可解析', String(e)); return; }
  ok(typeof fn === 'function', 'DT-2 eval 得到函数');
  if (typeof fn !== 'function') return;
  const out = fn({ title: '荷塘月色', body: '# 标题\n\n**月光**如流水，[静](x)泻在这一片叶子和花上。', date: '2026-10-31' });
  ok(/《荷塘月色》/.test(out), 'DT-3 标题成《》', out);
  ok(/月光/.test(out), 'DT-4a 正文保留文字（月光）', out);
  ok(!/\*\*|\[静\]|\(x\)/.test(out), 'DT-4b 正文去掉 Markdown 记号', out);
  ok(/—— 拾穗 Glean · 2026-10-31/.test(out), 'DT-5 署名 + 日期', out);
  const long = fn({ title: 'T', body: '字'.repeat(500) });
  ok(long.indexOf('…') >= 0, 'DT-6 超长正文截断加省略号');
})();

// —— hasTeeth 变异自证 ——
function teeth(name, checkFn, mut) {
  const v = mut();
  if (!v) { ok(false, name + '（变异构造失败）'); return; }
  ok(checkFn(v) === false, name + '（变异后该断言应为 false，证明有牙）');
}
teeth('TEETH-A 函数锚', (s) => /function buildShareCardText\s*\(opts\)\s*\{/.test(s),
  () => { const from = 'function buildShareCardText'; const i = src.indexOf(from); return i < 0 ? null : src.slice(0, i) + 'function xShareCardText' + src.slice(i + from.length); });
teeth('TEETH-B 入口 id', (s) => /id:\s*'share-card'/.test(s),
  () => { const i = src.indexOf("id: 'share-card'"); return i < 0 ? null : src.slice(0, i) + "id: 'share-card-typo'" + src.slice(i + "id: 'share-card'".length); });

console.log(`\n[v37 sharecard] pass=${pass} fail=${fail}`);
if (fails.length) { console.log('FAILED:'); fails.forEach(f => console.log('  ✗ ' + f)); }
process.exit(fail ? 1 : 0);
