/*
 * _check_v38_shareimg.js —— v3.8 P1-3 分享增强（第二刀）「摘录卡长图 PNG + 随机漫步」门禁
 * ROOT 读产品仓库根（renderer.js）。
 * 特点：① 锚关键接线（双端存盘通道必须都在）；
 *        ② 抽取 splitCardLines / buildShareCardModel / pickRandomEntry eval 真跑（杜绝"锚字符串≠真生效"）；
 *        ③ 3 处 hasTeeth 变异自证（删函数 / 改入口 id / 拆掉 Tauri 存盘分支）。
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

// —— 锚点断言：函数与接线 ——
ok(/function splitCardLines\s*\(text,\s*maxChars\)\s*\{/.test(src), 'SI-1 splitCardLines 纯函数已定义');
ok(/function buildShareCardModel\s*\(opts\)\s*\{/.test(src), 'SI-2 buildShareCardModel 已定义');
ok(/function renderShareCardCanvas\s*\(model\)\s*\{/.test(src), 'SI-3 renderShareCardCanvas 已定义');
ok(/cv\.width\s*=\s*W/.test(src) && /Math\.max\(640,/.test(src), 'SI-4 画布宽度固定 1080 / 高度按行数自适应且有下限');
ok(/cardTok\('--bg'/.test(src) && /cardTok\('--text'/.test(src) && /cardTok\('--accent'/.test(src),
  'SI-5 卡片配色全取主题 token（浅/深主题不白底黑字错配）');
ok(/api\.exportSaveBytes\s*\(defaultName,\s*'png',\s*base64\)/.test(src),
  'SI-6 Tauri 存盘走 export_save_bytes（bridge REAL 已映射）');
ok(/api\.exportMindmap\s*\(\{\s*defaultName:\s*defaultName,\s*kind:\s*'png'/.test(src),
  'SI-7 Electron 存盘走 export:mindmap（通用存字节通道）');
ok(/ClipboardItem/.test(src) && /image\/png/.test(src) && /clipboard\.write\(\[/.test(src),
  'SI-8 图片剪贴板：ClipboardItem(image/png) + clipboard.write');
ok(/cv\.toDataURL\('image\/png'\)/.test(src), 'SI-9 出图走 canvas.toDataURL(image/png)');
ok(/function pickRandomEntry\s*\(list,\s*excludeRel,\s*rnd\)/.test(src), 'SI-10 pickRandomEntry 纯函数已定义');
ok(/\.pdf\$\/i\.test\(String\(it\.file\)\)/.test(src), 'SI-11 随机漫步排除 PDF（二进制不能进编辑器）');
ok(/await openFile\(target\.file\)/.test(src), 'SI-12 随机漫步走唯一收口 openFile');

// —— 命令面板入口 ——
ok(/id:\s*'share-card-img'/.test(src) && /run:\s*\(\)\s*=>\s*exportShareCardImage\(\)/.test(src),
  'SI-13 命令面板「导出摘录卡图片」指向 exportShareCardImage');
ok(/id:\s*'share-card-copy-img'/.test(src) && /run:\s*\(\)\s*=>\s*copyShareCardImage\(\)/.test(src),
  'SI-14 命令面板「复制摘录卡图片」指向 copyShareCardImage');
ok(/id:\s*'random-walk'/.test(src) && /run:\s*\(\)\s*=>\s*randomWalk\(\)/.test(src),
  'SI-15 命令面板「随机漫步」指向 randomWalk');

// —— 真数据断言：抽函数 eval 真跑 ——
function grab(re) { const m = src.match(re); return m ? m[0] : null; }

(function () {
  const s = grab(/function splitCardLines\s*\(text,\s*maxChars\)\s*\{[\s\S]*?\n\}/);
  ok(!!s, 'DT-1 可抽取 splitCardLines 源码');
  if (!s) return;
  let fn = null;
  try { fn = eval('(' + s + ')'); } catch (e) { ok(false, 'DT-2 eval 可解析 splitCardLines', String(e)); return; }
  const raw = '字'.repeat(60);
  const lines = fn(raw, 10);
  ok(lines.length === 6, 'DT-2 60 字按 10 字/行切成 6 行', JSON.stringify(lines));
  ok(lines.every((l) => Array.from(l).length <= 10), 'DT-3 每行不超宽（不撑破卡片）');
  ok(lines.join('') === raw, 'DT-4 切行不丢字（拼接还原原文）');
  const two = fn('第一段\n第二段', 20);
  ok(two.length === 2 && two[0] === '第一段', 'DT-5 保留手动换行分段', JSON.stringify(two));
  ok(fn('', 20).length === 0 && fn(null, 20).length === 0, 'DT-6 空输入返回空数组');
  const en = fn('abcdefghij'.repeat(3), 10);
  ok(en.every((l) => Array.from(l).length <= 18), 'DT-7 半角字符按 0.55 折算（不会一行太短）', JSON.stringify(en));
})();

(function () {
  const t = grab(/function buildShareCardText\s*\(opts\)\s*\{[\s\S]*?\n\}/);
  const m = grab(/function buildShareCardModel\s*\(opts\)\s*\{[\s\S]*?\n\}/);
  ok(!!t && !!m, 'DT-8 可抽取 buildShareCardText + buildShareCardModel');
  if (!t || !m) return;
  let fn = null;
  try { fn = eval('(function(){' + t + '\n' + m + '\nreturn buildShareCardModel;})()'); }
  catch (e) { ok(false, 'DT-9 eval 可解析 model', String(e)); return; }
  const model = fn({ title: '荷塘月色', body: '**月光**如流水，泻在这一片叶子和花上。', date: '2026-10-31' });
  ok(/《荷塘月色》/.test(model.title), 'DT-9 标题成《》', model.title);
  ok(/月光/.test(model.body) && !/\*\*/.test(model.body), 'DT-10 正文去 Markdown 记号', model.body);
  ok(/—— 拾穗 Glean · 2026-10-31/.test(model.footer), 'DT-11 页脚署名 + 日期', model.footer);
  ok(model.width === 1080 && model.maxBodyChars > 0, 'DT-12 卡片尺寸/字宽约束随模型下发');
})();

(function () {
  const s = grab(/function pickRandomEntry\s*\(list,\s*excludeRel,\s*rnd\)\s*\{[\s\S]*?\n\}/);
  ok(!!s, 'DT-13 可抽取 pickRandomEntry 源码');
  if (!s) return;
  let fn = null;
  try { fn = eval('(' + s + ')'); } catch (e) { ok(false, 'DT-14 eval 可解析 pickRandomEntry', String(e)); return; }
  const lib = [
    { file: 'a.md', title: 'A' },
    { file: 'b.md', title: 'B' },
    { file: 'c.pdf', title: 'C' },
    { file: 'd.md', title: 'D' }
  ];
  const picked = new Set();
  for (let i = 0; i < 200; i++) {
    const it = fn(lib, 'a.md');
    if (!it) { ok(false, 'DT-14 200 次抽样不应为空'); return; }
    picked.add(it.file);
  }
  ok(!picked.has('a.md'), 'DT-14 永不抽中当前文档', JSON.stringify(Array.from(picked)));
  ok(!picked.has('c.pdf'), 'DT-15 永不抽中 PDF', JSON.stringify(Array.from(picked)));
  ok(picked.size === 2, 'DT-16 其余候选都能被抽到（不是恒定一条）', JSON.stringify(Array.from(picked)));
  ok(fn([{ file: 'a.md' }], 'a.md') === null, 'DT-17 池子空（只剩当前）返回 null');
  ok(fn([], null) === null, 'DT-18 空库返回 null');
  ok(fn(lib, null, () => 0).file === 'a.md' && fn(lib, null, () => 0.999999).file === 'd.md',
    'DT-19 边界随机值不越界（0 → 首条，≈1 → 末条）');
  ok(fn(lib, null, () => NaN).file === 'a.md', 'DT-20 随机源返回 NaN 时兜底首条');
})();

// —— hasTeeth 变异自证 ——
function teeth(name, checkFn, mut) {
  const v = mut();
  if (!v) { ok(false, name + '（变异构造失败）'); return; }
  ok(checkFn(v) === false, name + '（变异后该断言应为 false，证明有牙）');
}
teeth('TEETH-A 纯函数锚', (s) => /function splitCardLines\s*\(text,\s*maxChars\)\s*\{/.test(s),
  () => {
    const from = 'function splitCardLines';
    const i = src.indexOf(from);
    return i < 0 ? null : src.slice(0, i) + 'function xSplitCardLines' + src.slice(i + from.length);
  });
teeth('TEETH-B 入口 id', (s) => /id:\s*'share-card-img'/.test(s),
  () => {
    const from = "id: 'share-card-img'";
    const i = src.indexOf(from);
    return i < 0 ? null : src.slice(0, i) + "id: 'share-card-img-typo'" + src.slice(i + from.length);
  });
teeth('TEETH-C Tauri 存盘分支', (s) => /api\.exportSaveBytes\s*\(defaultName,\s*'png',\s*base64\)/.test(s),
  () => {
    const from = "api.exportSaveBytes(defaultName, 'png', base64)";
    const i = src.indexOf(from);
    return i < 0 ? null : src.slice(0, i) + "api.xExportSaveBytes(defaultName, 'png', base64)" + src.slice(i + from.length);
  });

console.log('\n[v38 shareimg] pass=' + pass + ' fail=' + fail);
if (fails.length) { console.log('FAILED:'); fails.forEach((f) => console.log('  ✗ ' + f)); }
process.exit(fail ? 1 : 0);
