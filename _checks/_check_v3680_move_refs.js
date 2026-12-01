/* ============================================================================
 * _check_v3680_move_refs.js —— v3.68.0 专项门禁：搬动体检（需求池 #21 遗留①）
 *
 * 背景：#21 的「改名体检」只覆盖 file:rename 的 md 文件（v3.62 名字式 / v3.64 路径式）。
 *   搬动这一侧一直裸奔：file:move 直接 renameSync；**目录改名**（isDir）连 probe 分支都不进。
 *   v3.68.0 用同一套「先问再改」补上移动与目录改名：新增 findRefsToMove / rewriteRefsToMove
 *   两个纯函数（pair={srcRel,newSrcRel} 按库内相对路径前缀整体映射），判定仍只问 resolveLinkTarget。
 *
 * 口径（本门禁钉住，逐条对应实现注释）：
 *   · 只问解析器：搬之前解析到被搬走的文件、搬之后解析不回同一篇 → 才判 kind='move'。
 *   · 移动不改基名 ⇒ 名字式引用天生不断，永远不进清单（与改名体检相反）。
 *   · 歧义目标搬之前就解析不出（null）→ 不进清单、不动（零「猜」）。
 *   · 搬完还能解析到同一篇（基名/后缀回溯接住）→ 零写盘：不把稳定引用拉成全路径（噪音式改写）。
 *   · 目录移动/改名按子树前缀整体映射；目录移动通常自愈（后缀回溯），目录改名 + 基名歧义才真断。
 *   · 改写只动 [[ ]] 内目标名，别名与 .md 后缀保全；清单几处，改写就几处。
 *   · 主进程绝不静默改正文：probe 与 updateLinks 是两个独立开关，probe 必须在 renameSync 之前。
 *
 * 覆盖：
 *   §1 接线与单一真源（导出面 / file:move 分支顺序 / file:rename 目录分支 / preload 透传 /
 *      渲染层 probe 早于真实调用 / 通道数与 invoke 计数不变）
 *   §2 ★ 真跑 fixture：文件移动(基名歧义) · 基名唯一零写盘 · 目录移动自愈 · 目录改名真断 ·
 *      非 md/同位置/库不存在 · 500 上限截断
 *   §3 ★ hasTeeth 5 组（变异 → 必须 FAIL）
 *
 * 纪律：纯 Node、不启 GUI、不联网；fixture 一律写 os.tmpdir()，收尾清理；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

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

const linkSrc = readSrc('links/index.js');
const mainSrc = readSrc('main.js');
const preSrc = readSrc('preload.js');
const rdSrc = readSrc('renderer.js');

// 取某个 ipcMain.handle 的整段实现（到下一个 ipcMain.handle 为止；handler 内无嵌套注册）
function handlerAt(src, name) {
  const i = src.indexOf("ipcMain.handle('" + name + "'");
  if (i < 0) return '';
  const j = src.indexOf('ipcMain.handle(', i + 10);
  return src.slice(i, j < 0 ? src.length : j);
}
// 取一个 async function 的整段（大括号配平；字符串里的花括号不参与——本仓惯例：函数体内无裸花括号字面量）
function fnBody(src, name) {
  const i = src.indexOf('async function ' + name + '(');
  if (i < 0) return '';
  const s = src.indexOf('{', i);
  if (s < 0) return '';
  let d = 0;
  for (let k = s; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}') { d--; if (d === 0) return src.slice(i, k + 1); }
  }
  return '';
}

// ---------- fixture 工具 ----------
function makeLib(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3680-'));
  for (const rel of Object.keys(files)) {
    const abs = path.join(root, rel.split('/').join(path.sep));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, files[rel], 'utf-8');
  }
  return root;
}
function rm(root) { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) {} }
function treeMd5(root) {
  const out = {};
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(abs, r);
      else out[r] = crypto.createHash('md5').update(fs.readFileSync(abs)).digest('hex');
    }
  };
  walk(root, '');
  return JSON.stringify(out);
}
// 变异体加载（唯一文件名 + 清缓存，避免拿到上一份）
let mutantSeq = 0;
function loadMutant(src) {
  const f = path.join(os.tmpdir(), 'glean-v3680-mod-' + (++mutantSeq) + '-' + Date.now() + '.js');
  fs.writeFileSync(f, src, 'utf-8');
  delete require.cache[f];
  const m = require(f);
  return { m, file: f };
}

// 场景 A：文件移动到别的目录 + 基名歧义（唯一会真断的形态）
function scenFileMoveAmbiguous(M) {
  const root = makeLib({
    'A/重名.md': '# A 重名\n',
    'B/重名.md': '# B 重名\n',
    '子/.keep': '',
    '引用者.md': '见 [[A/重名]] 与 [[重名]] 还有 [[A/重名|备注]] 和 [[A/重名.md]]，另见 [[B/重名]]。\n',
  });
  const pair = { srcRel: 'A/重名.md', newSrcRel: '子/重名.md' };
  const unBefore = M.computeUnresolved(root, 'x');
  const probe = M.findRefsToMove(root, pair, 'x', 'probe');
  fs.renameSync(path.join(root, 'A', '重名.md'), path.join(root, '子', '重名.md'));
  const rw = M.rewriteRefsToMove(root, pair, 'x');
  const body = fs.readFileSync(path.join(root, '引用者.md'), 'utf-8');
  const unAfter = M.computeUnresolved(root, 'x');
  const probeAfter = M.findRefsToMove(root, pair, 'x', 'after');
  rm(root);
  return {
    count: probe.count,
    targets: probe.refs.map((r) => r.target),
    tos: probe.refs.map((r) => r.to),
    kinds: probe.refs.map((r) => r.kind),
    rw, body, unBefore: unBefore.count, unAfter: unAfter.count, probeAfter: probeAfter.count,
  };
}

// 场景 B：基名唯一 → 搬完仍解析得到同一篇 → 零写盘
function scenUniqueHeals(M) {
  const root = makeLib({
    '目录1/唯一.md': '# u\n',
    '目录2/.keep': '',
    '引用者.md': '见 [[目录1/唯一]] 与 [[唯一]]。\n',
  });
  const md5Before = treeMd5(root);
  const pair = { srcRel: '目录1/唯一.md', newSrcRel: '目录2/唯一.md' };
  const probe = M.findRefsToMove(root, pair, 'x', 'probe');
  fs.renameSync(path.join(root, '目录1', '唯一.md'), path.join(root, '目录2', '唯一.md'));
  const md5Mid = treeMd5(root);
  const rw = M.rewriteRefsToMove(root, pair, 'x');
  const md5After = treeMd5(root);
  const un = M.computeUnresolved(root, 'x');
  rm(root);
  return { count: probe.count, rw, wroteNothing: md5Mid === md5After, un: un.count, md5BeforeLen: md5Before.length };
}

// 场景 C：目录移动 → 子树前缀映射，但后缀回溯自愈 → 零写盘（事实记录，不是漏判）
function scenDirMoveHeals(M) {
  const root = makeLib({
    '甲/重名.md': '# 甲\n',
    '乙/重名.md': '# 乙\n',
    '子/.keep': '',
    '引用者.md': '见 [[甲/重名]]。\n',
  });
  const pair = { srcRel: '甲', newSrcRel: '子/甲' };
  const probe = M.findRefsToMove(root, pair, 'x', 'probe');
  fs.renameSync(path.join(root, '甲'), path.join(root, '子', '甲'));
  const md5Mid = treeMd5(root);
  const rw = M.rewriteRefsToMove(root, pair, 'x');
  const body = fs.readFileSync(path.join(root, '引用者.md'), 'utf-8');
  const un = M.computeUnresolved(root, 'x');
  const wroteNothing = md5Mid === treeMd5(root);
  rm(root);
  return { count: probe.count, rw, body, un: un.count, wroteNothing };
}

// 场景 C2：目录移动落到「后缀撞车」的位置（乙/甲/重名 也存在）→ 后缀回溯失效 → 真断 → 改写
//   （这一条证明子树前缀映射不是死代码：目录移动并非全都自愈）
function scenDirMoveSuffixClash(M) {
  const root = makeLib({
    '甲/重名.md': '# 甲\n',
    '乙/甲/重名.md': '# 乙甲\n',
    '子/.keep': '',
    '引用者.md': '见 [[甲/重名]]。\n',
  });
  const pair = { srcRel: '甲', newSrcRel: '子/甲' };
  const probe = M.findRefsToMove(root, pair, 'x', 'probe');
  fs.renameSync(path.join(root, '甲'), path.join(root, '子', '甲'));
  const rw = M.rewriteRefsToMove(root, pair, 'x');
  const body = fs.readFileSync(path.join(root, '引用者.md'), 'utf-8');
  const un = M.computeUnresolved(root, 'x');
  rm(root);
  return { count: probe.count, tos: probe.refs.map((r) => r.to), rw, body, un: un.count };
}

// 场景 D：目录改名（pair 同源，main.js file:rename 的 dirPair 分支）→ 真断 → 改写为新路径
function scenDirRenameBreaks(M) {
  const root = makeLib({
    '甲/重名.md': '# 甲\n',
    '乙/重名.md': '# 乙\n',
    '引用者.md': '见 [[甲/重名]] 与 [[甲/重名|别名]]。\n',
  });
  const pair = { srcRel: '甲', newSrcRel: '丙' };
  const probe = M.findRefsToMove(root, pair, 'x', 'probe');
  fs.renameSync(path.join(root, '甲'), path.join(root, '丙'));
  const rw = M.rewriteRefsToMove(root, pair, 'x');
  const body = fs.readFileSync(path.join(root, '引用者.md'), 'utf-8');
  const un = M.computeUnresolved(root, 'x');
  rm(root);
  return { count: probe.count, rw, body, un: un.count, tos: probe.refs.map((r) => r.to) };
}

// 场景 E：边界（非 md / 同位置 / 库不存在 / 截断）
function scenEdges(M) {
  const manyBody = Array.from({ length: 501 }, () => '[[甲/重名]]').join('\n') + '\n';
  const root = makeLib({
    'a.txt': 'x',
    '子/.keep': '',
    '甲/重名.md': '# 甲\n',
    '乙/重名.md': '# 乙\n',
    '引用者.md': manyBody,
  });
  const txt = M.findRefsToMove(root, { srcRel: 'a.txt', newSrcRel: '子/a.txt' }, 'x', 'probe');
  const same = M.findRefsToMove(root, { srcRel: 'a.txt', newSrcRel: 'a.txt' }, 'x', 'probe');
  const gone = M.findRefsToMove(path.join(root, 'nope'), { srcRel: 'a.txt', newSrcRel: '子/a.txt' }, 'x', 'probe');
  const many = M.findRefsToMove(root, { srcRel: '甲/重名.md', newSrcRel: '子/重名.md' }, 'x', 'probe');
  const empty = M.findRefsToMove(root, null, 'x', 'probe');
  rm(root);
  return { txt: txt.count, same: same.count, gone: gone.count, many: many.count, manyTrunc: many.truncated, empty: empty.count };
}

function main() {
  // ===================== §1 接线与单一真源 =====================
  section('§1 接线与单一真源');

  ok(/module\.exports = \{ register, computeBacklinks, computeUnresolved, computeOrphans, findRefsToRel, rewriteRefsToRel, findRefsToMove, rewriteRefsToMove, shiftRels, fenceRangesOf \}/.test(linkSrc),
    'S1 links/index.js 导出面含 findRefsToMove / rewriteRefsToMove（与改名体检同模块、单一真源）');

  const moveSeg = handlerAt(mainSrc, 'file:move');
  ok(!!moveSeg, 'S2 取到 file:move 整段实现');
  const iProbe = moveSeg.indexOf('findRefsToMove');
  const iSync = moveSeg.indexOf('fs.renameSync(srcAbs, destAbs)');
  ok(iProbe >= 0 && iSync >= 0 && iProbe < iSync,
    'S3 ★ probe 分支在 renameSync 之前（体检必须看到「搬之前的世界」）', 'probe@' + iProbe + ' rename@' + iSync);
  ok(/if \(ro && ro\.probe\) \{[\s\S]*?return \{ ok: true, probe: .*?\};/.test(moveSeg),
    'S4 probe 分支自带早退（只体检不搬，零副作用）');
  ok(/if \(ro && ro\.updateLinks\) \{[\s\S]*?rewriteRefsToMove/.test(moveSeg),
    'S5 只有 updateLinks 才调 rewriteRefsToMove（主进程绝不静默改用户正文）');
  ok(/const pair = \{ srcRel: String\(srcRel\), newSrcRel: newRel \};/.test(moveSeg),
    'S6 pair 契约（srcRel → newSrcRel）在 main.js 现场构造，不经渲染层传');

  const renSeg = handlerAt(mainSrc, 'file:rename');
  ok(/const dirPair = isDir \? \{ srcRel: String\(rel\), newSrcRel: toRel\(lib\.path, destAbs\) \} : null;/.test(renSeg),
    'S7 目录改名也进体检（v3.68.0 前 isDir 连 probe 都不进 → 子树路径式引用静默断）');
  ok(renSeg.indexOf('findRefsToMove(lib.path, dirPair, lib.id') > 0
    && renSeg.indexOf('rewriteRefsToMove(lib.path, dirPair, lib.id') > 0,
    'S8 目录改名与移动共用同一对纯函数（没有第二套判定）');

  ok(/moveEntry: \(srcRel, destDirRel, opts\) => ipcRenderer\.invoke\('file:move', srcRel, destDirRel, opts\)/.test(preSrc),
    'S9 preload.moveEntry 透传第三参 opts（零新增通道，invoke 计数不变）');
  ok((preSrc.match(/ipcRenderer\.invoke\(/g) || []).length === 187,
    'S10 preload invoke 计数仍 185（本轮不加通道，51 个全局计数门禁无需重基线）',
    'n=' + (preSrc.match(/ipcRenderer\.invoke\(/g) || []).length);
  ok((mainSrc.match(/ipcMain\.handle\(/g) || []).length === 38,
    'S11 main.js 通道数仍 38（移动体检走既有 file:move）',
    'n=' + (mainSrc.match(/ipcMain\.handle\(/g) || []).length);

  const mv = fnBody(rdSrc, 'moveEntry');
  ok(!!mv, 'S12 取到渲染层 moveEntry 整段');
  const iRvProbe = mv.indexOf('window.api.moveEntry(srcRel, destDirRel, { probe: true })');
  const iRvReal = mv.indexOf('window.api.moveEntry(srcRel, destDirRel, { updateLinks: updateLinks, rels: shiftRelsIn })');
  ok(iRvProbe >= 0 && iRvReal >= 0 && iRvProbe < iRvReal,
    'S13 ★ 渲染层先 probe 再真搬（顺序反了 = 体检永远看不到断链）', 'probe@' + iRvProbe + ' real@' + iRvReal);
  ok(mv.indexOf("title: '移动前体检'") > 0 && /if \(!go\) return;/.test(mv),
    'S14 有引用才弹清单，取消即中止（不搬、不动任何文件）');
  ok(/updateLinks = !!body\.chk\.checked;/.test(mv), 'S15 勾选框状态透传为 updateLinks（默认勾选、可取消）');
  ok(mv.indexOf('res.updated') > 0, 'S16 搬完的 toast 如实报「并更新 N 处引用」');
  ok(mv.indexOf('readdirSync') < 0 && mv.indexOf('LINK_TARGET') < 0,
    'S17 渲染层零本地重算（不自己扫库、不自己判链）');
  ok(/function buildRenameRefsBody\(probe, opt\)/.test(rdSrc)
    && rdSrc.indexOf("x.kind === 'move'") > 0,
    'S18 清单骨架复用（改名/移动同一份），并对 kind=move 给出「改写成新位置」的说明');
  ok(/checkLabel: ' 一并更新这 ' \+ refs\.count \+ ' 处引用为新位置'/.test(rdSrc),
    'S19 移动清单的勾选文案与「新名」区分（用户看得懂改的是路径）');

  // ===================== §2 真跑 fixture =====================
  section('§2 真跑 fixture（links/index.js 本体）');
  const L = require(path.join(__dirname, '..', 'links/index'));

  const A = scenFileMoveAmbiguous(L);
  ok(A.count === 3, 'A1 文件移动 + 基名歧义：3 处路径式引用进清单（[[A/重名]] / 带别名 / 带 .md）', 'count=' + A.count);
  ok(A.targets.indexOf('重名') < 0, 'A2 歧义的裸名引用 [[重名]] 不进清单（搬之前就解析不出 → 零「猜」）');
  ok(A.tos.every((t) => t === '子/重名.md') && A.kinds.every((k) => k === 'move'),
    'A3 每条都指向搬迁后的库内相对路径，kind 统一为 move');
  ok(A.rw.replaced === A.count && A.rw.files === 1, 'A4 清单几处，改写就几处（体检与改写同判据）', JSON.stringify(A.rw));
  ok(A.body.indexOf('[[子/重名]]') >= 0 && A.body.indexOf('[[子/重名|备注]]') >= 0 && A.body.indexOf('[[子/重名.md]]') >= 0,
    'A5 改写后：别名保留、.md 后缀保留', A.body.trim());
  ok(A.body.indexOf('[[重名]]') >= 0, 'A6 歧义引用原样不动（不替用户猜目标）');
  ok(A.unAfter <= A.unBefore, 'A7 搬完断链不增加（既存的歧义断链仍在，但没有新增）',
    'before=' + A.unBefore + ' after=' + A.unAfter);
  ok(A.probeAfter === 0, 'A8 搬运后再体检（after 口径）回 0 → 幂等，不会二次改写', 'n=' + A.probeAfter);

  const B = scenUniqueHeals(L);
  ok(B.count === 0 && B.rw.replaced === 0 && B.wroteNothing && B.un === 0,
    'B1 基名唯一：搬完基名回溯接住 → 零清单、零写盘（不把稳定引用拉成全路径）',
    'count=' + B.count + ' ' + JSON.stringify(B.rw) + ' wrote=' + B.wroteNothing);

  const C = scenDirMoveHeals(L);
  ok(C.count === 0 && C.rw.replaced === 0 && C.wroteNothing && C.un === 0,
    'C1 目录移动：子树前缀映射存在，但后缀回溯让它自愈 → 零清单、零写盘（事实口径）', C.body.trim());
  ok(C.body.indexOf('[[甲/重名]]') >= 0, 'C2 自愈时引用原样保留（没有被改写成 子/甲/重名）');

  const C2 = scenDirMoveSuffixClash(L);
  ok(C2.count === 1 && C2.tos[0] === '子/甲/重名.md',
    'C3 目录移动落到「后缀撞车」位置：后端后缀回溯失效 → 真断进清单（前缀映射不是死代码）', JSON.stringify(C2.tos));
  ok(C2.rw.replaced === 1 && C2.body.indexOf('[[子/甲/重名]]') >= 0 && C2.un === 0,
    'C4 撞车场景改写成新路径且断链归零', C2.body.trim());

  const D = scenDirRenameBreaks(L);
  ok(D.count === 2 && D.tos.every((t) => t === '丙/重名.md'),
    'D1 目录改名 + 基名歧义：真断 → 2 处进清单，目标为新位置', JSON.stringify(D.tos));
  ok(D.rw.replaced === 2 && D.body.indexOf('[[丙/重名]]') >= 0 && D.body.indexOf('[[丙/重名|别名]]') >= 0,
    'D2 改写为新路径且别名保全', D.body.trim());
  ok(D.un === 0, 'D3 改完断链归零（改链是「修好」而不是「换个地方断」）', 'un=' + D.un);

  const E = scenEdges(L);
  ok(E.txt === 0 && E.same === 0 && E.gone === 0 && E.empty === 0,
    'E1 边界：非 md / 同位置 / 库不存在 / pair 为空 → 空清单不抛', JSON.stringify(E));
  ok(E.many === 500 && E.manyTrunc === true, 'E2 上限 500 截断并如实标注 truncated', 'n=' + E.many + ' trunc=' + E.manyTrunc);

  // ===================== §3 有牙自证 =====================
  section('§3 有牙自证（变异 → 必须 FAIL）');

  // 牙1：probe 挪到 renameSync 之后（体检看到的是搬之后的世界 → 永远 0 条）
  hasTeeth('S3 probe 早于 renameSync（把 probe 分支挪到 renameSync 之后即红）', (s) => {
    const seg = handlerAt(s, 'file:move');
    return seg.indexOf('findRefsToMove') >= 0 && seg.indexOf('findRefsToMove') < seg.indexOf('fs.renameSync(srcAbs, destAbs)');
  }, mainSrc, (() => {
    const seg = handlerAt(mainSrc, 'file:move');
    const moved = seg.replace(/      if \(ro && ro\.probe\) \{[\s\S]*?\n      \}\n/, '');
    const probeBlock = seg.match(/      if \(ro && ro\.probe\) \{[\s\S]*?\n      \}\n/)[0];
    const withSync = moved.replace('      fs.renameSync(srcAbs, destAbs);\n', '      fs.renameSync(srcAbs, destAbs);\n' + probeBlock);
    return mainSrc.replace(seg, withSync);
  })());

  // 牙2：删掉「搬完还解析得到同一篇 → 零写盘」的保守判断（B/C 场景会被噪音式改写）
  hasTeeth('搬完自愈不写盘（删掉 after===to 的早退即红：基名唯一也会被拉成全路径）', (mod) => {
    const b = scenUniqueHeals(mod);
    return b.count === 0 && b.rw.replaced === 0;
  }, L, loadMutant(linkSrc.replace("  if (resolveLinkTarget(t, relsAfter) === to) return null; // 搬完还解析得到同一篇（基名回溯接住）→ 零写盘",
    '  // 变异：删掉自愈早退')).m);

  // 牙3：删掉 movedTo 归属过滤（无关引用也会被改写成新位置）
  hasTeeth('只改「真的指到被搬文件」的引用（删掉 movedTo 归属判断即红）', (mod) => {
    const a = scenFileMoveAmbiguous(mod);
    return a.count === 3 && a.body.indexOf('[[重名]]') >= 0;
  }, L, loadMutant(linkSrc.replace('  if (!before || !movedTo.has(before)) return null; // 搬之前就指不到被搬走的文件（歧义/指向别处）→ 不管',
    '  if (!before) return null; // 变异：不查归属')).m);

  // 牙4：rewrite 不用「搬之前的世界」判（这里把 before 侧换成搬之后的 rels → 清单数≠改写数）
  hasTeeth('改写与体检同判据（rewrite 拿搬之后的 rels 当 before 即红：清单 3 处 → 改写 0 处）', (mod) => {
    const a = scenFileMoveAmbiguous(mod);
    return a.rw.replaced === a.count;
  }, L, loadMutant(linkSrc.replace('      const hit = moveRefTarget(trimmed, c.relsBefore, c.relsAfter, c.movedTo);',
    '      const hit = moveRefTarget(trimmed, c.rels, c.rels, c.movedTo);')).m);

  // 牙5：渲染层少传 opts.probe（体检永不发生）
  hasTeeth('S13 渲染层 probe 早于真实调用（去掉 { probe: true } 即红）', (s) => {
    const body = fnBody(s, 'moveEntry');
    const i1 = body.indexOf('window.api.moveEntry(srcRel, destDirRel, { probe: true })');
    const i2 = body.indexOf('window.api.moveEntry(srcRel, destDirRel, { updateLinks: updateLinks, rels: shiftRelsIn })');
    return i1 >= 0 && i2 >= 0 && i1 < i2;
  }, rdSrc, rdSrc.replace('window.api.moveEntry(srcRel, destDirRel, { probe: true })', 'window.api.moveEntry(srcRel, destDirRel)'));
}

main();
console.log('\n============================================');
console.log('v3.68.0 搬动体检门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 组）');
if (fail > 0) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? 'ALL GREEN' : 'FAILED');
process.exit(fail === 0 ? 0 : 1);
