/* ============================================================================
 * _check_v3640_rename_path_refs.js —— v3.64.0 专项门禁：改名改链补路径式口径（需求池 #21 遗留①）
 *
 * 背景：v3.62.0 的改名体检只认「名字式」引用（[[旧名]] / [[旧名|别名]] / [[旧名.md]]），路径式
 *   （[[子/旧名]]）既不计数也不改写。v3.63.0 落地断链清单时现场确认：这类引用**本来能解析**，
 *   只在改名后才断——于是改名后它们会静默出现在断链清单里，要用户手工一条条修。本轮把口径补上：
 *   体检清单与改写都按「问解析器」的两条问句判定（renameRefKind），不再靠后缀猜归属。
 *
 * 判定（links/index.js::renameRefKind，唯一真源）：
 *   ① stripMdSuffix(target) === 旧基名            → kind='name'（v3.62 口径逐字不变）
 *   ② 未给 renameCtx                              → 不认路径式（v3.62 三参调用向后兼容）
 *   ③ resolveLinkTarget(target, 改名前清单) === 旧 rel → 才算「它指的是这篇」
 *   ④ resolveLinkTarget(target, 改名后清单) === 新 rel → 零写盘（还能解析，别把稳定引用拉成全路径）
 *   ③ ④ 都过 → kind='path'，改写目标 = 新文件的库内相对路径（原目标带 .md 就保 .md）
 *   歧义目标（同名多份 / 后缀多份）解析器返回 null → 天然不进清单，零「猜」。
 *
 * 覆盖：
 *   §1  接线：两函数吃 renameCtx / renameRefKind 单一判定 / 五元导出不变 / handle 恒 38 /
 *       main.js probe 与 updateLinks 都传同一份 ctx / txt 与目录不给 ctx
 *   §2  ★ 真跑 findRefsToRel：三参 = v3.62 口径（只名字式）/ 带 ctx 收路径式 / 无关词不计 /
 *       指向他文件的路径式不误伤 / 歧义不计数 / 空参不抛
 *   §3  ★ 真跑 rewriteRefsToRel：四形态改写保真（别名·空白·.md 后缀）/ 路径式改成新相对路径 /
 *       CRLF 保全 / 无命中不动盘 / 旧=新防呆 / 三参仍只改名字式
 *   §4  ★ 真跑「probe → renameSync → rewrite」时序 + 断链反证（v3.62 改完仍剩 5 条，本轮清零）
 *   §5  渲染层：清单标注路径式处数（只读 probe，不改判定）
 *   §6  hasTeeth 5 组：path 分支在场 / 改写取新相对路径 / 不误伤他文件 / main 传 ctx / 别名保全
 *
 * 纪律：纯 Node、不启 GUI、不联网；fixture 一律写 os.tmpdir()，收尾清理；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const mod = readSrc('links/index.js');
const main = readSrc('main.js');
const ren = readSrc('renderer.js');

const OLD_REL = '子/旧名.md';
const NEW_REL = '子/新名.md';
const CTX = { oldRel: OLD_REL, newRel: NEW_REL };

// ---------- fixture（每次真跑新建，收尾清理） ----------
// 形态：名字式 2（含被改名文件自身）/ 路径式 5（同目录 / 别名 / .md 后缀 / 基名回落 / 自引用）/
//       指向他文件的路径式 1（不许误伤）/ 无关词 / CRLF 文件 / 无引用文件
function makeLib(tag) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3640-' + (tag || '') + '-'));
  fs.mkdirSync(path.join(tmp, '子'));
  fs.mkdirSync(path.join(tmp, '他'));
  fs.writeFileSync(path.join(tmp, '子', '旧名.md'),
    '# 旧名\n自引用 [[旧名]]\n同目录路径 [[子/旧名]]\n', 'utf8');
  fs.writeFileSync(path.join(tmp, '笔记.md'),
    '# 笔记\n名字 [[旧名]]\n路径 [[子/旧名]]\n别名 [[子/旧名|备注]]\n后缀 [[子/旧名.md]]\n无关「旧名库」\n', 'utf8');
  fs.writeFileSync(path.join(tmp, '旁引.md'), '基名回落 [[其他/旧名]]\n指向他文件 [[他/别的]]\n', 'utf8');
  fs.writeFileSync(path.join(tmp, '他', '别的.md'), '# 别的\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'crlf.md'), 'CRLF\r\n路径 [[子/旧名]]\r\n结尾\r\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'plain.md'), '没有引用的文件。\n', 'utf8');
  return tmp;
}

section('§1 接线（renameCtx 注入 + 单一判定 + 通道/计数不动）');
ok(/function findRefsToRel\(libPath, oldBase, libId, renameCtx\)/.test(mod),
  'findRefsToRel 吃可选 renameCtx（三参调用保持 v3.62 口径）');
ok(/function rewriteRefsToRel\(libPath, oldBase, newBase, libId, renameCtx\)/.test(mod),
  'rewriteRefsToRel 吃同一份 renameCtx');
ok(/function renameRefKind\(target, base, relsBefore, relsAfter, oldRel, newRel\)/.test(mod),
  'renameRefKind 单一判定助手在场（体检与改链不各写一套）');
ok((mod.match(/renameRefKind\(/g) || []).length === 3,
  'renameRefKind 定义 1 处 + 调用 2 处（find / rewrite 各一），无第三套判定',
  String((mod.match(/renameRefKind\(/g) || []).length));
ok(/module\.exports = \{ register, computeBacklinks, computeUnresolved, computeOrphans, findRefsToRel, rewriteRefsToRel, findRefsToMove, rewriteRefsToMove, shiftRels, fenceRangesOf \}/.test(mod),
  '五元导出不变（v3.64.0 只扩参数，不加导出面）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38, 'main.js ipcMain.handle 恒 38（零新增通道）');
ok(/const renameCtx = isMdFile \? \{ oldRel: rel, newRel: toRel\(lib\.path, destAbs\) \} : null;/.test(main),
  'renameCtx = { oldRel: rel, newRel: toRel(destAbs) }（改名前的世界自己推）');
ok(/findRefsToRel\(lib\.path, oldBase, lib\.id, renameCtx\)/.test(main),
  'probe 分支传 ctx（清单与改写同一口径，不会「清单报 5 处、改写只动 2 处」）');
ok(/rewriteRefsToRel\(lib\.path, oldBase, newBase, lib\.id, renameCtx\)/.test(main),
  'updateLinks 分支传同一份 ctx（仍只认弹窗勾选，主进程绝不静默改正文）');
ok(/if \(ro && ro\.updateLinks\) \{/.test(main) && /if \(ro && ro\.probe\) \{/.test(main),
  '两个分支仍在 fs.renameSync 前后原位（probe 早退语义未变；v3.68.0 外层条件改 ro.updateLinks、md 判据进内层）');

section('§2 真跑 findRefsToRel（临时库）');
let libPath = '';
try { libPath = makeLib('main'); } catch (e) { ok(false, 'fixture 建库失败：' + (e && e.message)); }
if (libPath) {
  const links = require(path.join(__dirname, '..', 'links/index.js'));
  const r3 = links.findRefsToRel(libPath, '旧名', 'v3640a');
  ok(r3.count === 2 && r3.refs.every((x) => x.kind === 'name'),
    '★ 三参调用 = v3.62 口径（只 2 处名字式，路径式不进清单）',
    JSON.stringify(r3.refs.map((x) => x.from + ':' + x.line + ':' + x.kind)));
  const r = links.findRefsToRel(libPath, '旧名', 'v3640b', CTX);
  ok(r.count === 8, '带 ctx 收 8 处（名字式 2 + 路径式 6）',
    JSON.stringify(r.refs.map((x) => x.from + ':' + x.line + ':' + x.kind)));
  ok(r.refs.filter((x) => x.kind === 'name').length === 2, 'name 2 处（笔记.md:2 + 被改名文件自引用）');
  ok(r.refs.filter((x) => x.kind === 'path').length === 6, 'path 6 处（笔记 3 形态 + 自引用 + 基名回落 + CRLF 文件）');
  ok(r.refs.some((x) => x.from === '笔记.md' && x.line === 3 && x.kind === 'path' && x.target === '子/旧名'),
    '路径式 [[子/旧名]] 计入，kind=path，target 保留原文');
  ok(r.refs.some((x) => x.from === '笔记.md' && x.line === 4 && x.kind === 'path' && x.target === '子/旧名'), '路径式带别名形态也计入（m[1] 不含 |别名，别名在改写时从 m[0] 反推）');
  ok(r.refs.some((x) => x.from === '笔记.md' && x.line === 5 && x.target === '子/旧名.md'), '路径式带 .md 后缀形态也计入');
  ok(r.refs.some((x) => x.from === '旁引.md' && x.target === '其他/旧名'),
    '★ 基名回落形态（[[其他/旧名]] 靠唯一基名解析到本文件）也计入——应用怎么解析就怎么改，不做第二套判定');
  ok(!r.refs.some((x) => x.target === '他/别的'), '★ 指向他文件的路径式不误伤（解析得到但不是被改名文件）');
  ok(!r.refs.some((x) => /旧名库/.test(x.target)), '正文无关词「旧名库」不计（只认 [[ ]] 内目标）');
  ok(r.refs.every((x) => typeof x.line === 'number' && x.line > 0 && !!x.fromName && !!x.kind), 'refs 字段齐 from/fromName/target/kind/line');
  ok(r.truncated === false, '未触上限 truncated=false');
  ok(links.findRefsToRel('', '旧名', '', CTX).count === 0 && links.findRefsToRel(libPath, '', '', CTX).count === 0,
    '空 libPath / 空 oldBase → 空表不抛');
  // 歧义：另建一个同名文件 → 路径式归属不清，解析器返回 null，清单不许「猜」
  const amb = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3640-amb-'));
  try {
    fs.mkdirSync(path.join(amb, '一'));
    fs.mkdirSync(path.join(amb, '二'));
    fs.writeFileSync(path.join(amb, '一', '同名.md'), '# 一\n', 'utf8');
    fs.writeFileSync(path.join(amb, '二', '同名.md'), '# 二\n', 'utf8');
    fs.writeFileSync(path.join(amb, 'x.md'), '歧义 [[其他/同名]]\n直指 [[一/同名]]\n', 'utf8');
    const ra = links.findRefsToRel(amb, '同名', 'v3640amb', { oldRel: '一/同名.md', newRel: '一/改名.md' });
    ok(ra.count === 1 && ra.refs[0].target === '一/同名', '★ 同名歧义的目标不进清单（不猜），精确路径仍计入',
      JSON.stringify(ra.refs.map((x) => x.target + ':' + x.kind)));
  } finally { try { fs.rmSync(amb, { recursive: true, force: true }); } catch (_) {} }
}

section('§3 真跑 rewriteRefsToRel（改写保真）');
if (libPath) {
  const links = require(path.join(__dirname, '..', 'links/index.js'));
  const plainAbs = path.join(libPath, 'plain.md');
  const plainMtime = fs.statSync(plainAbs).mtimeMs;
  fs.renameSync(path.join(libPath, OLD_REL), path.join(libPath, NEW_REL));
  const rr = links.rewriteRefsToRel(libPath, '旧名', '新名', 'v3640b', CTX);
  ok(rr.replaced === 8 && rr.files === 4, '改写 8 处 / 4 个文件（笔记 + 旁引 + crlf + 改名后文件自身）', JSON.stringify(rr));
  const note = fs.readFileSync(path.join(libPath, '笔记.md'), 'utf8');
  ok(note.indexOf('名字 [[新名]]') >= 0, '名字式只换基名：[[旧名]] → [[新名]]');
  ok(note.indexOf('路径 [[子/新名]]') >= 0, '★ 路径式换库内相对路径：[[子/旧名]] → [[子/新名]]');
  ok(note.indexOf('别名 [[子/新名|备注]]') >= 0, '★ 路径式 + 别名保全：|备注 一个字符不少');
  ok(note.indexOf('后缀 [[子/新名.md]]') >= 0, '路径式 + .md 后缀保全');
  ok(note.indexOf('无关「旧名库」') >= 0, '正文其余字符零改动（无关词照旧）');
  const side = fs.readFileSync(path.join(libPath, '旁引.md'), 'utf8');
  ok(side.indexOf('基名回落 [[子/新名]]') >= 0, '基名回落形态改写为新文件的相对路径（不漏成裸基名）');
  ok(side.indexOf('指向他文件 [[他/别的]]') >= 0, '★ 指向他文件的引用原样不动');
  const self = fs.readFileSync(path.join(libPath, NEW_REL), 'utf8');
  ok(self.indexOf('自引用 [[新名]]') >= 0 && self.indexOf('同目录路径 [[子/新名]]') >= 0,
    '被改名文件自身的自引用（名字式 + 路径式）一并改写');
  const crlf = fs.readFileSync(path.join(libPath, 'crlf.md'), 'utf8');
  ok(crlf.indexOf('\r\n') >= 0 && crlf.indexOf('路径 [[子/新名]]') >= 0 && crlf.split('\r\n').length === 4,
    'CRLF 文件 EOL 保全（行数不变 + 目标名已换）');
  ok(fs.statSync(plainAbs).mtimeMs === plainMtime, '无命中文件不写盘（mtime 不变）');
  ok(links.rewriteRefsToRel(libPath, '新名', '新名', 'v3640b', CTX).replaced === 0, '旧=新 → 拒绝执行（防呆）');
  ok(links.rewriteRefsToRel(libPath, '新名', '新名', 'v3640b').replaced === 0, '旧=新 + 无 ctx → 同样拒绝');
}

section('§4 真跑「probe → renameSync → rewrite」时序 + 断链反证');
{
  const links = require(path.join(__dirname, '..', 'links/index.js'));
  // 4a 主进程同款姿势（带 ctx）：改名后全库零断链
  const a = makeLib('seq');
  try {
    const probe = links.findRefsToRel(a, '旧名', 'v3640seq', CTX);
    ok(probe.count === 8, '改名前体检 8 处（清单就是将要改写的那 8 处）');
    fs.renameSync(path.join(a, OLD_REL), path.join(a, NEW_REL));
    const rr = links.rewriteRefsToRel(a, '旧名', '新名', 'v3640seq', CTX);
    ok(rr.replaced === probe.count, '★ 清单几处、改写就几处（8 = 8，不存在「报了没改」）', probe.count + ' / ' + rr.replaced);
    const un = links.computeUnresolved(a, 'v3640seq');
    ok(un.count === 0, '★ 改链后 computeUnresolved = 0（改名不再制造断链）', JSON.stringify(un.items));
  } finally { try { fs.rmSync(a, { recursive: true, force: true }); } catch (_) {} }
  // 4b 反证：v3.62 口径（不带 ctx）改完还剩 5 条断链 —— 本轮补的就是这 5 条
  const b = makeLib('seq2');
  try {
    fs.renameSync(path.join(b, OLD_REL), path.join(b, NEW_REL));
    const rr0 = links.rewriteRefsToRel(b, '旧名', '新名', 'v3640seq2');
    ok(rr0.replaced === 2, 'v3.62 口径只改 2 处名字式（路径式 5 处未动）', JSON.stringify(rr0));
    const un0 = links.computeUnresolved(b, 'v3640seq2');
    ok(un0.count === 6, '★ 反证：旧口径改完仍剩 6 条断链（正是本轮补掉的路径式引用）',
      JSON.stringify(un0.items.map((x) => x.from + ':' + x.line + ':' + x.target)));
  } finally { try { fs.rmSync(b, { recursive: true, force: true }); } catch (_) {} }
}

section('§5 渲染层（清单标注路径式处数）');
ok(/const pathCount = probe\.refs\.filter\(\(x\) => x\.kind === 'path'\)\.length;/.test(ren),
  '清单按 kind 统路径式处数（只读 probe，判定仍在主进程真源）');
ok(/其中 ' \+ pathCount \+ ' 处为路径式引用/.test(ren), '确有路径式时如实显示处数（不静默换口径）');
ok(/将改写成新文件的库内路径/.test(ren), '文案交代改写目标形态（路径式会带目录，与名字式不同）');
ok(/if \(pathCount > 0\) \{/.test(ren), '无路径式时零打扰（不新增一行噪音）');
ok(/var\(--text-dim\)/.test(ren.split('const pathCount')[1].split('wrap.appendChild(list)')[0]),
  '标注样式走内联 CSS 变量（18 套主题跟随，零字面色值）');

section('§6 hasTeeth（变异自证，5 组）');
// T1 path 分支在场：变异 = renameRefKind 在 ctx 分支直接 return ''（回到 v3.62 只认名字式）
hasTeeth('T1 路径式纳入清单有牙（砍掉 path 分支 → 带 ctx 只剩 2 处 → 探针 FAIL）',
  (s) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3640-t1-'));
    try {
      fs.mkdirSync(path.join(tmp, '子'));
      fs.writeFileSync(path.join(tmp, '子', '旧名.md'), '# 旧名\n', 'utf8');
      fs.writeFileSync(path.join(tmp, 'a.md'), '[[旧名]] 与 [[子/旧名]]\n', 'utf8');
      const links = loadMutated(s, tmp, 1);
      return links.findRefsToRel(tmp, '旧名', 't1', CTX).count === 2;
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  },
  mod, mod.replace("if (!oldRel || !newRel) return '';", "return '';"));
// T2 改写目标取新相对路径：变异 = path 也用 nb（裸基名）→ [[子/新名]] 变 [[新名]] → 探针 FAIL
hasTeeth('T2 路径式改写取新相对路径有牙（改用裸基名 → [[子/新名]] 塌成 [[新名]] → 探针 FAIL）',
  (s) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3640-t2-'));
    try {
      fs.mkdirSync(path.join(tmp, '子'));
      fs.writeFileSync(path.join(tmp, '子', '旧名.md'), '# 旧名\n', 'utf8');
      fs.writeFileSync(path.join(tmp, 'a.md'), '[[子/旧名]]\n', 'utf8');
      const links = loadMutated(s, tmp, 2);
      fs.renameSync(path.join(tmp, '子', '旧名.md'), path.join(tmp, '子', '新名.md'));
      links.rewriteRefsToRel(tmp, '旧名', '新名', 't2', CTX);
      return fs.readFileSync(path.join(tmp, 'a.md'), 'utf8') === '[[子/新名]]\n';
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  },
  mod, mod.replace("? (hadMd ? newRel : stripMdSuffix(newRel))", "? (hadMd ? nb + '.md' : nb)"));
// T3 不误伤他文件：变异 = 只要解析得到就算（不比对 oldRel）→ [[他/别的]] 被误改 → 探针 FAIL
hasTeeth('T3 只认「解析到本文件」有牙（放宽为能解析就算 → 指向他文件的引用被误改 → 探针 FAIL）',
  (s) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3640-t3-'));
    try {
      fs.mkdirSync(path.join(tmp, '子'));
      fs.mkdirSync(path.join(tmp, '他'));
      fs.writeFileSync(path.join(tmp, '子', '旧名.md'), '# 旧名\n', 'utf8');
      fs.writeFileSync(path.join(tmp, '他', '别的.md'), '# 别的\n', 'utf8');
      fs.writeFileSync(path.join(tmp, 'a.md'), '[[他/别的]]\n', 'utf8');
      const links = loadMutated(s, tmp, 3);
      fs.renameSync(path.join(tmp, '子', '旧名.md'), path.join(tmp, '子', '新名.md'));
      links.rewriteRefsToRel(tmp, '旧名', '新名', 't3', CTX);
      return fs.readFileSync(path.join(tmp, 'a.md'), 'utf8') === '[[他/别的]]\n';
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  },
  mod, mod.replace("if (before !== oldRel) return '';", "if (!before) return '';"));
// T4 main.js 两分支传 ctx 在场：变异 = probe 调用退回三参（清单与改写口径分裂）
hasTeeth('T4 probe 传 ctx 有牙（退回三参 → 清单 2 处而改写 8 处 → 探针 FAIL）',
  (s) => /findRefsToRel\(lib\.path, oldBase, lib\.id, renameCtx\)/.test(s) && /rewriteRefsToRel\(lib\.path, oldBase, newBase, lib\.id, renameCtx\)/.test(s),
  main, main.replace("findRefsToRel(lib.path, oldBase, lib.id, renameCtx)", "findRefsToRel(lib.path, oldBase, lib.id)"));
// T5 路径式别名保全：变异 = tail 恒空（丢 |备注）
hasTeeth('T5 路径式别名保全有牙（tail 恒空 → [[子/新名|备注]] 丢别名 → 探针 FAIL）',
  (s) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3640-t5-'));
    try {
      fs.mkdirSync(path.join(tmp, '子'));
      fs.writeFileSync(path.join(tmp, '子', '旧名.md'), '# 旧名\n', 'utf8');
      fs.writeFileSync(path.join(tmp, 'a.md'), '[[子/旧名|备注]]\n', 'utf8');
      const links = loadMutated(s, tmp, 5);
      fs.renameSync(path.join(tmp, '子', '旧名.md'), path.join(tmp, '子', '新名.md'));
      links.rewriteRefsToRel(tmp, '旧名', '新名', 't5', CTX);
      return fs.readFileSync(path.join(tmp, 'a.md'), 'utf8') === '[[子/新名|备注]]\n';
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  },
  mod, mod.replace("const tail = m[0].slice(2 + m[1].length, m[0].length - 2);", "const tail = '';"));

// 变异体加载助手：唯一文件名 + 清 require.cache（v3.59 T1 先例，防缓存命中假牙）
function loadMutated(src, tmpDir, n) {
  const p = path.join(tmpDir, 'links-mutated-' + n + '.js');
  fs.writeFileSync(p, src, 'utf8');
  try {
    delete require.cache[require.resolve(p)];
    return require(p);
  } finally { try { fs.unlinkSync(p); } catch (_) {} }
}

// ---------- 收尾 ----------
if (libPath) { try { fs.rmSync(libPath, { recursive: true, force: true }); } catch (_) {} }
{
  const junk = [];
  try { for (const f of fs.readdirSync(ROOT)) if (/^glean-v3640-/.test(f)) junk.push(f); } catch (_) {}
  ok(junk.length === 0, '仓库根无门禁残留（fixture 只写 os.tmpdir）', junk.join(',') || 'none');
}

console.log('\n============================================');
console.log('  _check_v3640_rename_path_refs：' + pass + ' 通过 / ' + fail + ' 失败（hasTeeth ' + teeth + ' 组）');
if (fails.length) { console.log('  失败清单：\n    - ' + fails.join('\n    - ')); process.exit(1); }
console.log('  ALL GREEN');
process.exit(0);
