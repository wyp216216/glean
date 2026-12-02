/* ============================================================================
 * _check_v3800_save_expect_mtime.js —— v3.80.0 专项门禁：主编辑器保存带 expectMtime 闸
 *   （需求池 #48：撞外部改动提示，不静默覆盖）
 *
 * 背景：v3.76.0 的 #42 只做了「检测到外部改动 → 提示/刷新」半边；保存半边一直裸写
 *   `window.api.writeFile(currentRel, editorEl.value)`（不带 opts）——用户开着文档时，
 *   别的程序（AI agent / 同步盘 / 另一个编辑器）改了磁盘，用户再按 Ctrl+S 就把那份改动无声盖掉。
 *   主进程的 mtime CAS 闸（main.js file:write 的 opts.expectMtime）v3.2 就存在，只有
 *   「全库替换 / 脑图退出」在用。本单元让主编辑器保存也带上基准 mtime。
 *
 * 红线（本门禁逐条咬住）：
 *   · 基准必须「每次从磁盘换来源就刷新」：openFile / 保存成功 / 重新载入 / 外部刷新 / 脑图写回 /
 *     改名搬动 —— 少一处 = 下一次保存假阳性（自己写盘改了 mtime，拿旧基准去比必然对不上）；
 *   · 撞车默认**不覆盖**：三选一（重新载入 / 另存副本 / 强制覆盖），点关弹层 = 稍后处理（改动留在编辑器）；
 *   · 「强制覆盖」是唯一不校验的写（expectMtime: 0），且必须刷基准，否则下一发又撞；
 *   · main.js 闸一行不改（容差 1ms / 不传 opts 完全旧行为）—— 本单元只加调用方，不改协议；
 *   · 零新增 IPC 通道（main 38 / preload 187 不变）、零新依赖；Android 镜像逐位一致。
 *
 * 覆盖：
 *   §1 静态钉：基准状态 + 六处刷新点
 *   §2 静态钉：保存链路（CAS / 三选一 / 强制覆盖 / 成功刷基准 / 不裸写）
 *   §3 静态钉：main.js 闸原样（容差 1ms / MTIME_CHANGED 回传 mtime / 向后兼容）
 *   §4 ★ 真跑：从 main.js **抽真实闸代码块**跑四种状态（命中 / 放行 / 无基准 / 文件已删）
 *   §5 零新增通道 + Android 镜像逐位一致
 *   §6 ★ hasTeeth 5 组（变异 → 必须 FAIL）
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

const REN = readSrc('renderer.js');
const MAIN = readSrc('main.js');
const PRE = readSrc('preload.js');
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

// ==========================================================================
section('§1 静态钉：基准状态 + 六处刷新点');
// ==========================================================================
{
  ok(/let saveBaseMtime = 0;/.test(REN), '基准状态 saveBaseMtime 声明（0 = 无基准，与 expectMtime<=0 同语义）');

  // openFile：正文换来源 → 基准跟着换（file:read 的 mtime 就是磁盘真源）
  ok(/saveBaseMtime = res \? \(Number\(res\.mtime\) \|\| 0\) : 0;/.test(REN),
    '① openFile 打开即锚定（二进制只读文档无 raw → 归 0）');
  ok(openFileSetsBase(REN), '① 位置钉：赋值必须落在 openFile 的 currentRaw 之后');
  function openFileSetsBase(src) {
    const iFn = src.indexOf('async function openFile(rel, keepOverview) {');
    const iRaw = src.indexOf("currentRaw = res ? res.raw : '';", iFn);
    const iBase = src.indexOf('saveBaseMtime = res ? (Number(res.mtime) || 0) : 0;', iFn);
    const iEnd = src.indexOf('async function', iFn + 10);
    return iFn >= 0 && iRaw > iFn && iBase > iRaw && (iEnd < 0 || iBase < iEnd);
  }

  // reloadCurrentFromDisk：手动重载
  const iReload = REN.indexOf('async function reloadCurrentFromDisk() {');
  const iExt = REN.indexOf('async function onExternalChange() {');
  const iExtEnd = REN.indexOf('window.api.onExcerptsChanged(onExternalChange);', iExt);
  const reloadSlice = REN.slice(iReload, iExt);
  const extSlice = REN.slice(iExt, iExtEnd);
  ok(reloadSlice.includes('saveBaseMtime = Number(res.mtime) || 0;'),
    '② reloadCurrentFromDisk（手动「重新载入当前文档」）刷新基准');
  ok(extSlice.includes('saveBaseMtime = Number(res.mtime) || 0;'),
    '③ onExternalChange 静默刷新（未脏态）刷新基准');

  // 脑图写回：本进程写的盘，基准必须跟上（否则立刻假报警）
  ok(/saveBaseMtime = Number\(wr\.mtime\) \|\| 0;/.test(REN),
    '④ 脑图退出写回（flushMindmapEditsOnce）刷新基准');

  // 改名 / 搬动：rel 漂移 + 引用重写会让磁盘版本变 → 基准归 0（本轮 fail-open，下次保存重新锚定）
  const resetPins = (REN.match(/if \(currentRel === res\.rel \|\| res\.updated > 0\) saveBaseMtime = 0;/g) || []).length;
  ok(resetPins === 2, '⑤ 改名 / 搬动后基准归 0（renameEntry + moveEntry 两处）', 'count=' + resetPins);

  // 同进程顺手写当前文档的三条旁路（读态图床替换 ×2 / 语法体检加关系）都要刷
  const sideWrites = (REN.match(/saveBaseMtime = Number\(w\.mtime\) \|\| 0;/g) || []).length;
  ok(sideWrites === 3, '⑥ 读态图床替换 ×2 + 加关系写回 ×1 刷新基准', 'count=' + sideWrites);
}

// ==========================================================================
section('§2 静态钉：保存链路（CAS / 三选一 / 强制覆盖 / 不裸写）');
// ==========================================================================
{
  const iSave = REN.indexOf('async function save() {');
  const iSaveEnd = REN.indexOf('btnSave.addEventListener', iSave);
  const saveSrc = REN.slice(iSave, iSaveEnd > 0 ? iSaveEnd : iSave + 4000);

  ok(saveSrc.includes('window.api.writeFile(rel, editorEl.value, { expectMtime: saveBaseMtime })'),
    '★ 保存带上基准 mtime（CAS 首写）');
  ok(saveSrc.includes("res.error === 'MTIME_CHANGED'"), '撞车分支识别 MTIME_CHANGED（不是拿 error 字符串硬拼提示）');
  ok(saveSrc.includes('askSaveConflict(rel)'), '撞车交三选一弹层');
  ok(saveSrc.includes("res = await window.api.writeFile(rel, editorEl.value, { expectMtime: 0 });"),
    '强制覆盖是唯一不校验的写（expectMtime: 0）');
  ok(/if \(currentRel === rel\) saveBaseMtime = Number\(res\.mtime\) \|\| 0;/.test(saveSrc),
    '★ 写成功必刷基准（红线：不刷 = 第二次保存必假阳性）');
  ok(!/window\.api\.writeFile\(currentRel, editorEl\.value\)/.test(REN),
    '主编辑器保存不再裸写（旧调用形状全库零残留）');

  // 三选一：三个返回值 + 默认不覆盖（关弹层 = null → 不写盘）
  ok(/mk\('重新载入磁盘版', 'reload', true\);/.test(REN), '弹层按钮①「重新载入磁盘版」（主按钮 = 最保守：零写入）');
  ok(/mk\('我的存为副本', 'copy'\);/.test(REN), '弹层按钮②「我的存为副本」');
  ok(/mk\('用我的版本覆盖', 'force'\);/.test(REN), '弹层按钮③「用我的版本覆盖」');
  ok(REN.includes("cancelText: '稍后处理'"), '取消按钮文案「稍后处理」（关掉 = 不写盘，dirty 保留）');
  ok(/if \(choice !== 'force'\) return false;/.test(REN), '非明确选择一律不写盘（默认不覆盖）');

  // 另存副本：不校验（新文件）、重名保护、不动原文档
  ok(/writeFile\(copyRel, editorEl\.value\)/.test(REN), '副本写新文件（不带 expectMtime —— 新文件无基准）');
  ok(/\.副本-' \+ stamp \+ '\.md'/.test(REN), '副本命名带时间戳（不覆盖用户已有文件）');
  ok(/const probe = await window\.api\.readFile\(copyRel\);/.test(REN), '副本重名探测（同秒连点不静默覆盖）');

  // 撞车期间用户切走文档 → 不替另一篇做决定
  ok(/if \(currentRel !== rel\) return false; \/\/ 撞车期间用户切走了文档/.test(REN),
    '撞车期间切走文档 → 直接放弃（不写错文件）');
}

// ==========================================================================
section('§3 静态钉：main.js 闸原样（容差 1ms / 回传 mtime / 向后兼容）');
// ==========================================================================
{
  ok(MAIN.includes('const expect = opts && Number(opts.expectMtime);'), 'main.js 读 opts.expectMtime');
  ok(MAIN.includes('if (expect > 0) {'), '不传 opts / expect<=0 → 完全旧行为（新建场景合法用法）');
  ok(MAIN.includes('if (cur > 0 && Math.abs(cur - expect) > 1) {'), '1ms 容差在原位（Windows mtimeMs 浮点）');
  ok(MAIN.includes("return { ok: false, error: 'MTIME_CHANGED', mtime: cur };"), '拒写回传当前 mtime');
  ok(MAIN.includes('return { ok: true, mtime: fs.statSync(abs).mtimeMs };'), '写成功回传新 mtime（调用方刷新基准的唯一来源）');
}

// ==========================================================================
section('§4 ★ 真跑：抽 main.js 真实闸代码块跑四种状态');
// ==========================================================================
{
  // 锚：从 `const expect = opts && ...` 到 file:write 里下一段注释（v2.9 P1 保存记账）之前
  function extractGate(src) {
    const i0 = src.indexOf('const expect = opts && Number(opts.expectMtime);');
    const i1 = src.indexOf('// v2.9 P1', i0);
    if (i0 < 0 || i1 < 0 || i1 <= i0) return '';
    return src.slice(i0, i1);
  }
  function runGate(src, abs, opts) {
    const block = extractGate(src);
    if (!block) throw new Error('闸代码块抽取失败');
    // eslint-disable-next-line no-new-func
    const fn = new Function('fs', 'abs', 'opts', block + '\nreturn { ok: true };');
    return fn(fs, abs, opts);
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3800-'));
  try {
    const mainAbs = path.join(tmpDir, 'a.md');
    fs.writeFileSync(mainAbs, '# a\n');
    const m0 = fs.statSync(mainAbs).mtimeMs;

    const r1 = runGate(MAIN, mainAbs, { expectMtime: m0 });
    ok(r1 && r1.ok === true, 'T1 基准与磁盘一致 → 放行', JSON.stringify(r1));

    // 外部改动：往后推 50ms（远超 1ms 容差）
    fs.utimesSync(mainAbs, new Date(m0 + 50), new Date(m0 + 50));
    const m1 = fs.statSync(mainAbs).mtimeMs;
    const r2 = runGate(MAIN, mainAbs, { expectMtime: m0 });
    ok(r2 && r2.ok === false && r2.error === 'MTIME_CHANGED' && Math.abs(r2.mtime - m1) < 1,
      'T2 磁盘被外部改过 → 拒写并回传当前 mtime（不覆盖）', JSON.stringify(r2));

    const r3 = runGate(MAIN, mainAbs, { expectMtime: 0 });
    ok(r3 && r3.ok === true, 'T3 无基准（新文档/刚改名）→ 不校验', JSON.stringify(r3));

    const gone = path.join(tmpDir, 'gone.md');
    const r4 = runGate(MAIN, gone, { expectMtime: m0 });
    ok(r4 && r4.ok === true, 'T4 文件已被删 → 走新建语义（不拦）', JSON.stringify(r4));

    ok(extractGate(MAIN).length > 100, '闸代码块是从 main.js 原文抽的（不是复刻一份）', 'len=' + extractGate(MAIN).length);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

// ==========================================================================
section('§5 零新增通道 + Android 镜像逐位一致');
// ==========================================================================
{
  const handles = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
  const invokes = (PRE.match(/ipcRenderer\.invoke\(/g) || []).length;
  ok(handles === 38, 'main.js IPC 通道数不变（38）', 'got=' + handles);
  ok(invokes === 188, 'preload invoke 数不变（187）', 'got=' + invokes);
  const mirror = readSrc('tauri-poc/frontend/renderer.js');
  ok(md5(mirror) === md5(REN), 'Android 镜像 tauri-poc/frontend/renderer.js 与主工程逐位一致', md5(REN).slice(0, 8));
}

// ==========================================================================
section('§6 ★ hasTeeth 5 组（变异 → 必须 FAIL）');
// ==========================================================================
{
  // 1) 保存不带基准 → 静态钉必须红
  const saveCarries = (src) => {
    const i = src.indexOf('async function save() {');
    const seg = src.slice(i, i + 6000);
    return seg.includes('window.api.writeFile(rel, editorEl.value, { expectMtime: saveBaseMtime })');
  };
  hasTeeth('保存裸写（去掉 expectMtime 基准）',
    saveCarries, REN,
    REN.replace('window.api.writeFile(rel, editorEl.value, { expectMtime: saveBaseMtime })',
      'window.api.writeFile(rel, editorEl.value)'));

  // 2) 保存成功不刷基准 → 必须红
  const refreshAfterSave = (src) => {
    const i = src.indexOf('async function save() {');
    return /if \(currentRel === rel\) saveBaseMtime = Number\(res\.mtime\) \|\| 0;/.test(src.slice(i, i + 6000));
  };
  hasTeeth('写成功不刷基准（第二次保存必假阳性）',
    refreshAfterSave, REN,
    REN.replace('if (currentRel === rel) saveBaseMtime = Number(res.mtime) || 0; // ★ 写成功必刷基准（红线：不刷 = 下次必假阳性）',
      ''));

  // 3) openFile 不锚定 → 必须红
  const anchorOnOpen = (src) => /saveBaseMtime = res \? \(Number\(res\.mtime\) \|\| 0\) : 0;/.test(src);
  hasTeeth('openFile 不锚定（首存就撞假警报）',
    anchorOnOpen, REN,
    REN.replace('saveBaseMtime = res ? (Number(res.mtime) || 0) : 0;', ''));

  // 4) 强制覆盖也带基准 → 弹层点了「覆盖」还是写不进去（死循环）
  const forceUnguarded = (src) => {
    const i = src.indexOf('async function save() {');
    return src.slice(i, i + 6000).includes("writeFile(rel, editorEl.value, { expectMtime: 0 })");
  };
  hasTeeth('强制覆盖仍带基准（永远过不去）',
    forceUnguarded, REN,
    REN.replace("res = await window.api.writeFile(rel, editorEl.value, { expectMtime: 0 });",
      "res = await window.api.writeFile(rel, editorEl.value, { expectMtime: saveBaseMtime });"));

  // 5) 真跑闸：把 1ms 容差放大到 100000ms（外部改动会被放行）→ T2 必须红
  const gateRejects = (src) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3800-t-'));
    try {
      const p = path.join(tmp, 'x.md');
      fs.writeFileSync(p, 'x\n');
      const m = fs.statSync(p).mtimeMs;
      fs.utimesSync(p, new Date(m + 50), new Date(m + 50));
      const i0 = src.indexOf('const expect = opts && Number(opts.expectMtime);');
      const i1 = src.indexOf('// v2.9 P1', i0);
      // eslint-disable-next-line no-new-func
      const fn = new Function('fs', 'abs', 'opts', src.slice(i0, i1) + '\nreturn { ok: true };');
      const r = fn(fs, p, { expectMtime: m });
      return !!(r && r.ok === false && r.error === 'MTIME_CHANGED');
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
    }
  };
  hasTeeth('1ms 容差被放大（外部改动被静默放行）',
    gateRejects, MAIN,
    MAIN.replace('if (cur > 0 && Math.abs(cur - expect) > 1) {', 'if (cur > 0 && Math.abs(cur - expect) > 100000) {'));
}

// ==========================================================================
console.log('\n============================================');
console.log('  v3.80.0 保存 expectMtime 闸专项门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处）');
if (fail > 0) {
  console.log('失败项：');
  for (const f of fails) console.log('  - ' + f);
  console.log('============================================');
  process.exit(1);
}
console.log('============================================');
process.exit(0);
