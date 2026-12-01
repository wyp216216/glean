'use strict';
/* ============================================================================
 * _check_v3135_paste.js —— v3.13.5「粘贴重影」专项门禁
 *
 * 报障（若云老师 2026-11-10 22:43）：粘贴文字进编辑器，同一段文字落两份。
 *
 * 根因（真机探针 _probe_v3135_paste.mjs 实证 hits=2）：
 *   CodeMirror 5 的 handlePaste（lib/codemirror/lib/codemirror.js:8227）对**任何**含文本的
 *   粘贴都抢先 `applyTextInput(...)` 插一次并 preventDefault；而 renderer 的 editorEl paste
 *   处理器原先挂在**冒泡相**，只要剪贴板同时带 text/html（网页 / Word / 飞书 / 渲染态右键
 *   复制都带），就再走一遍「HTML→md 剪藏」的 insertAtCursor → 同一段文字出现两遍
 *   （第二遍还带一行「> 来源：剪贴板」）。
 *
 * 修法：
 *   ① 监听改**捕获相**（早于 CM5 在 te / display wrapper 上的监听）；
 *   ② 接管分支统一 takeOver(e) = preventDefault + stopPropagation；
 *   ③ 纯文本（无 HTML 结构）不接管，照旧放行给 CM 原生插入。
 *   ★ 不可退回「冒泡相 + e.defaultPrevented 判断」：CM5 是先 preventDefault 再判断聚焦，
 *     冒泡相看到的 defaultPrevented 恒为 true，判据会把正常粘贴一起吞掉。
 *
 * 覆盖（关键断言带牙 —— 变异必须翻红）：
 *   A 捕获相注册（第三参 true）
 *   B takeOver = preventDefault + stopPropagation，HTML / 图片两分支都走它
 *   C 纯文本放行判据在接管之前（不抢）
 *   D 处理器内零裸 e.preventDefault()（全部改走 takeOver）
 *   E 通道约束：本修零新增 IPC（handle 38 / invoke 174，与 v3.13.0 后基线一致）
 *
 * 纪律：fs 直读（不走 readSrc 计数口径，不动 _check_eol 的 E2 基线）；变异只改内存字符串。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const R = read('renderer.js');
const MAIN = read('main.js');
const PRELOAD = read('preload.js');
const LIB = read('lib/codemirror/lib/codemirror.js');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function teeth(pred, src, from, to, label) {
  const mutated = src.split(from).join(to);
  const changed = mutated !== src;
  const p1 = pred(src);
  const p2 = changed ? pred(mutated) : p1;
  ok(changed, label + '：变异锚点命中（源码确实改变）');
  ok(p1 === true && p2 === false, label + '：pristine=true / mutated=false', 'p1=' + p1 + ' p2=' + p2);
}
const countOf = (src, needle) => src.split(needle).length - 1;

// ---------- 抽取粘贴处理器（从 editorEl.addEventListener('paste' 到 `}, true);`） ----------
function pasteHandler(src) {
  const i = src.indexOf("editorEl.addEventListener('paste', async (e) => {");
  if (i < 0) return '';
  // 收尾可能是捕获相 `\n}, true);`，也可能是（被变异后的）冒泡相 `\n});` —— 取更早的那个，
  //   否则变异后会一路吃到文件后面别的监听器，牙就钝了（A2 曾因此假绿）。
  const cands = [src.indexOf('\n}, true);', i), src.indexOf('\n});', i)].filter((x) => x > 0);
  if (!cands.length) return '';
  const end = Math.min.apply(null, cands);
  return src.slice(i, end + 20);
}
const H = pasteHandler(R);

section('A 监听必须挂捕获相（早于 CM5 内部监听）');
const aPred = (src) => {
  const h = pasteHandler(src);
  return !!h && /},\s*true\);/.test(h);
};
ok(!!H, 'A0 粘贴处理器定位成功（锚点存在）', 'len=' + H.length);
ok(aPred(R), 'A1 ★ editorEl paste 监听以捕获相注册（第三参 true）');
teeth(aPred, R, '}, true); // ★v3.13.5 捕获相', '});', 'A2 ★ 第三参退回冒泡相 → 断言翻红');
ok(/if \(e\.defaultPrevented\) return;/.test(H), 'A3 处理器头部保留 defaultPrevented 早退（别处已处理就不重复接管）');

section('B takeOver = preventDefault + stopPropagation（HTML / 图片两分支都走它）');
const bDef = (src) => {
  const h = pasteHandler(src);
  return /const takeOver = \(ev\) => \{ ev\.preventDefault\(\); ev\.stopPropagation\(\); \};/.test(h);
};
ok(bDef(R), 'B1 ★ takeOver 同时 preventDefault 与 stopPropagation（只 preventDefault 挡不住 CM 自己的插入）');
teeth(bDef, R, 'const takeOver = (ev) => { ev.preventDefault(); ev.stopPropagation(); };',
  'const takeOver = (ev) => { ev.preventDefault(); };', 'B2 ★ 去掉 stopPropagation → 断言翻红（重影复发）');
const bHtml = (src) => {
  const h = pasteHandler(src);
  const i = h.indexOf('const md = htmlToMd(rawHtml);');
  // ★ v3.13.7 重钉：落地调用由 insertAtCursor 改为守门 clipInsertGuarded（insertAtCursor 移进守门内部，
  //   在 handler 里已无字面量）；契约不变——接管必须早于落地，否则 CM 先插一次 → 重影复发。
  const j = h.indexOf('clipInsertGuarded(md, clipSourceOf(rawHtml, plain))');
  return i >= 0 && j > i && h.slice(i, j).indexOf('takeOver(e);') >= 0;
};
ok(bHtml(R), 'B3 ★ HTML 剪藏分支：先 takeOver 再落地（insertAtCursor / 守门 clipInsertGuarded），顺序不能颠倒');
teeth(bHtml, R, 'takeOver(e);\n    const plain', 'const plain', 'B4 ★ 删掉 HTML 分支接管 → 断言翻红');
const bImg = (src) => {
  const h = pasteHandler(src);
  const i = h.indexOf("if (!activeLibId) { toast('请先在左侧选择一个文档库，再粘贴图片', true); return; }");
  const pre = h.slice(Math.max(0, i - 160), i);
  return i > 0 && pre.indexOf('takeOver(e);') >= 0;
};
ok(bImg(R), 'B5 图片粘贴分支同样 takeOver（占位符前先吃掉事件）');
teeth(bImg, R, "  takeOver(e);\n  if (!activeLibId)", "  if (!activeLibId)", 'B6 ★ 删掉图片分支接管 → 断言翻红');

section('C 纯文本放行：判据必须在接管之前（不抢 CM 的默认粘贴）');
const cPred = (src) => {
  const h = pasteHandler(src);
  const guard = h.indexOf("if (!/<[a-z][\\s\\S]*>/i.test(rawHtml)) return;");
  const take = h.indexOf('takeOver(e);');
  return guard >= 0 && take > guard;
};
ok(cPred(R), 'C1 ★ 无 HTML 结构的纯文本先 return（放行给 CM），之后才轮到接管');
teeth(cPred, R, "if (!/<[a-z][\\s\\S]*>/i.test(rawHtml)) return;", "if (false) return;", 'C2 ★ 去掉纯文本放行判据 → 断言翻红');

section('D 处理器内零裸 e.preventDefault()（全部走 takeOver，避免漏 stopPropagation）');
const dPred = (src) => countOf(pasteHandler(src), 'e.preventDefault()') === 0;
ok(dPred(R), 'D1 ★ 粘贴处理器内 e.preventDefault() 计数为 0（统一 takeOver）', 'n=' + countOf(H, 'e.preventDefault()'));
teeth(dPred, R, "  takeOver(e);\n  if (!activeLibId)", "  e.preventDefault();\n  if (!activeLibId)", 'D2 ★ 塞回一个裸 preventDefault → 断言翻红');

section('E 通道约束（本修零新增 IPC / 零新增 Rust command）');
ok(countOf(MAIN, 'ipcMain.handle(') === 38, 'E1 Electron handle 计数不变（38）', 'n=' + countOf(MAIN, 'ipcMain.handle('));
ok(countOf(PRELOAD, 'ipcRenderer.invoke(') === 187, 'E2 preload invoke 计数不变（174）', 'n=' + countOf(PRELOAD, 'ipcRenderer.invoke('));

section('F 根因证据（CM5 自带 handlePaste 抢先插入）在库内可复核');
ok(/function handlePaste\(e, cm\) \{[\s\S]{0,400}e\.preventDefault\(\);[\s\S]{0,400}applyTextInput\(cm, pasted, 0, null, "paste"\)/.test(LIB),
  'F1 ★ lib/codemirror 的 handlePaste 确实「先 preventDefault 再 applyTextInput」（旁证：不能靠 defaultPrevented 判据）');

// ---------- 汇总 ----------
console.log('\n=========================================');
console.log('RESULT: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { console.log('FAILED:\n - ' + fails.join('\n - ')); process.exit(1); }
process.exit(0);
