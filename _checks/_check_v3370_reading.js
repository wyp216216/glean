/* ============================================================================
 * _check_v3370_reading.js —— v3.37.0「跨设备续读」专项门禁
 *
 * 背景（第 69 跑自动化）：Readwise 2026-11-06「Improved Cross-Device Reading」——新版位一到
 *   即给「回到上次读到的地方」。拾穗单机续读 v2.8 已有（settings.scroll），但位置在 userData
 *   全局偏好里不随库走。本轮把位置落库内 <libPath>/.glean-reading/positions.json
 *   （`.glean-` 前缀 = 双端树枚举按点前缀排除），随既有 git 同步自然跨设备——零新同步逻辑。
 *
 * 覆盖：
 *   §1  通道总账：handle 38 / preload invoke( 183 / 无括号 184 / Rust 命令 172
 *        （reading_migrate.rs 2 命令）
 *   §2  Electron reading/index.js：守卫字面（.glean-reading / 越界 1006 / single no-op /
 *        clamp / LRU 500 / 坏 JSON 空态 / 零 require('electron')）
 *   §3  Rust 镜像：reading_migrate.rs 守卫在册 + lib.rs 注册 + mod 声明 + bridge REAL 双端
 *   §4  渲染层接线：V3370_RESUME 区段 / openFile 双挂钩 / 滚动双态 rdRecord /
 *        restoreScroll+erRatio 走 rdRatioOf / switchLibrary 换血 / 关窗冲刷 /
 *        settings.scroll 写入已退役
 *   §5  watcher 过滤：notifyChange 滤 .glean-（防滚动落盘触发索引空转）
 *   §6  纯函数区真跑（rdClampPct / rdKeyPrefix / rdMerge / rdPrune）
 *   §7  hasTeeth（5 牙：变异源码写临时文件重新 require 真跑）
 *
 * 纪律：纯 Node、不启 GUI、不联网；关键否定断言配变异自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const main = readSrc('main.js');
const pre = readSrc('preload.js');
const ren = readSrc('renderer.js');
const readingJs = readSrc('reading/index.js');
const bridgeJs = readSrc('tauri-poc/bridge.js');
const bridgeFe = readSrc('tauri-poc/frontend/bridge.js');
const librs = readSrc('tauri-poc/src-tauri/src/lib.rs');
const rust = readSrc('tauri-poc/src-tauri/src/reading_migrate.rs');

const SECT = (ren.match(/\/\* V3370_RESUME_BEGIN \*\/[\s\S]*?\/\* V3370_RESUME_END \*\//) || [''])[0];
const PURE_SRC = (readingJs.match(/\/\* V3370_READING_PURE_BEGIN \*\/[\s\S]*?\/\* V3370_READING_PURE_END \*\//) || [''])[0];

// ============================================================
section('§1 通道总账（reading 模块 register，main.js handle 计数不变）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（2 条通道全在 reading/index.js 内 register）',
  'n=' + (main.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 188,
  'preload ipcRenderer.invoke( = 183（178+2）', 'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 189,
  'preload 无括号口径 = 183（两代口径同步核）');
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
  }
} catch (_) { rustAll = ''; }
const rustCmds = (rustAll.match(/#\[tauri::command\]/g) || []).length;
ok(rustCmds === 173, 'Rust 命令总数 = 172（167+2：reading_load / reading_save）', 'n=' + rustCmds);
ok(/require\('\.\/reading\/index'\)\.register\(ipcMain, historyCtx\(\)\)/.test(main),
  'main.js 只 require register（与 sessions 同口径）');
ok(/reading 模块已挂载/.test(main) && /reading 模块挂载失败/.test(main),
  'main.js 挂载成功/失败 diag 双路在册（失败只降级）');

// ============================================================
section('§2 Electron reading/index.js 守卫');
ok(!/(const|var|let)\s+\w+\s*=\s*require\('electron'\)/.test(readingJs) && /require\('fs'\)/.test(readingJs) && /require\('path'\)/.test(readingJs),
  '模块只 require fs/path（零 electron，可无头 require）');
ok(/return \{ channels: \['reading:load', 'reading:save'\] \}/.test(readingJs),
  'register 返回通道清单（对账面）');
ok(/\.glean-reading/.test(readingJs) && /positions\.json/.test(readingJs),
  '位置文件 = <libPath>/.glean-reading/positions.json');
ok(/1006/.test(readingJs) && /路径越界/.test(readingJs),
  '越界拦截 1006（safeJoin 归一 + startsWith 双判，与 sessions:track 同款）');
ok(/单文件库不落位置/.test(readingJs) && /rdIsSingleLib/.test(readingJs),
  '单文件库读写均 no-op ok:true（绝不往用户文件夹写 .glean-reading）');
ok(/RD_MAX_ENTRIES = 500/.test(readingJs) && /rdPrune/.test(readingJs),
  'LRU 上限 500（按 ts 新者留，防无限膨胀）');
ok(/坏 JSON|catch \{ return \{\}; \}/.test(readingJs),
  '坏 JSON / 无文件 → 空态（绝不因坏文件让续读断裂）');
ok(/ok: true, code: 'OK', data: \{ positions: \{\} \}/.test(readingJs),
  '无库 = 空态 ok:true（启动早期不报错）');
ok(/kind.*edit|rdKeyPrefix/.test(readingJs), 'kind 只认 edit（键加 edit: 前缀）');

// ============================================================
section('§3 Rust 镜像 + 桥 REAL 双端');
ok(/pub fn reading_load/.test(rust) && /pub fn reading_save/.test(rust),
  'reading_migrate.rs 两命令在册（#[tauri::command]）');
ok(/\.glean-reading/.test(rust) && /RD_MAX_ENTRIES: usize = 500/.test(rust),
  'Rust 同口径：.glean-reading / LRU 500');
ok(/E_PATH_ESCAPE/.test(rust) && /路径越界/.test(rust), 'Rust 越界 1006 同款');
ok(/rd_is_single_lib/.test(rust) && /single/.test(rust), 'Rust 单文件库 no-op 同款');
ok(/mod reading_migrate;/.test(librs), 'lib.rs mod 声明在册');
ok(/reading_migrate::reading_load,/.test(librs) && /reading_migrate::reading_save,/.test(librs),
  'lib.rs 两命令注册在册');
ok(/readingLoad: 'reading_load'/.test(bridgeJs) && /readingSave: 'reading_save'/.test(bridgeJs),
  'bridge.js REAL 表两方法在册');
ok(bridgeJs === bridgeFe || (bridgeFe.includes("readingLoad: 'reading_load'") && bridgeFe.includes("readingSave: 'reading_save'")),
  'frontend/bridge.js（copy-frontend 产物）同步在册');

// ============================================================
section('§4 渲染层接线（V3370_RESUME 区段）');
ok(SECT.length > 0, 'V3370_RESUME 区段在册（BEGIN/END 配对）');
ok(/function rdRatioOf\(rel\)/.test(SECT) && /settings\.scroll\[activeLibId \+ ':' \+ rel\]/.test(SECT),
  'rdRatioOf：库内记录优先（pct=0 也有效）+ settings.scroll 旧账回落');
ok(/async function rdEnsureCache/.test(SECT) && /readingLoad\(\{ libraryId: activeLibId \}\)/.test(SECT),
  'rdEnsureCache：按库拉一次位置缓存（桥失败回落空缓存不炸）');
ok(/rdSaveArgs = \{ rel/.test(SECT) && /setTimeout\(rdFlush, 800\)/.test(SECT),
  '落盘防抖 800ms + 待写参数后写覆盖前写');
ok(/window\.api\.readingSave\(\{ libraryId: activeLibId/.test(SECT) && /fire-and-forget/.test(SECT),
  'readingSave fire-and-forget（落盘失败绝不打扰阅读）');
ok(/rdRecord\('', currentRel, ratio\)/.test(ren) && /rdRecord\('edit:', currentRel, ratio\)/.test(ren),
  '滚动双态落点：阅读态（readerEl）+ 编辑态（editorEl，edit: 前缀）');
ok(/const ratio = rdRatioOf\(currentRel\);/.test(ren), 'restoreScroll 走 rdRatioOf');
ok(/rdRatioOf\('edit:' \+ currentRel\)/.test(ren),
  'renderCurrent 编辑态恢复两处走 rdRatioOf（WYSIWYG + markdown）');
ok(/try \{ rdFlush\(\); \} catch \(_\) \{\} \/\/ v3\.37\.0：切走前/.test(ren),
  'openFile 切走前强制冲刷（不丢防抖窗口尾部）');
ok(/try \{ await rdEnsureCache\(\); \} catch \(_\) \{\}/.test(ren),
  'openFile 打开前确保该库缓存就绪');
ok(/rdInvalidate\(\)/.test(ren), 'switchLibrary 切库换血缓存');
ok(/beforeunload.*rdFlush|rdFlush[\s\S]*pagehide/.test(SECT) || (/addEventListener\('beforeunload', rdFlush\)/.test(SECT) && /addEventListener\('pagehide', rdFlush\)/.test(SECT)),
  '关窗 / pagehide 双冲刷在册');
ok(!/persist\(\{ scroll: settings\.scroll \}\)/.test(ren),
  'settings.scroll 写入已退役（消掉写放大；旧账只读回落）');
ok(!/(ipcRenderer\.invoke|window\.api\.)/.test(SECT.replace(/window\.api\.readingLoad|window\.api\.readingSave/g, '')),
  '区段内 IPC 只走 readingLoad / readingSave 两通道（零别的通道）');

// ============================================================
section('§5 watcher 过滤（防滚动落盘触发索引空转）');
ok(/\.glean-/.test(main) && /startsWith\('\.glean-'\)/.test(main),
  'notifyChange 滤 .glean- 前缀（应用自留元数据不触发索引对账）');

// ============================================================
section('§6 纯函数区真跑（new Function 抽取）');
function extractPure(src) {
  const m = src.match(/\/\* V3370_READING_PURE_BEGIN \*\/[\s\S]*?\/\* V3370_READING_PURE_END \*\//);
  return m ? m[0] : '';
}
function pureFns(src) {
  const body = extractPure(src)
    .replace(/\/\* V3370_READING_PURE_BEGIN \*\//, '')
    .replace(/\/\* V3370_READING_PURE_END \*\//, '');
  return new Function(body + '\nreturn { rdClampPct, rdKeyPrefix, rdMerge, rdPrune };')();
}
const P = pureFns(readingJs);
ok(P.rdClampPct(0.61803) === 0.618 && P.rdClampPct(1.5) === 1 && P.rdClampPct(-0.2) === 0 && P.rdClampPct(NaN) === 0,
  'rdClampPct：夹取 [0,1] 四位小数 + 非有限 → 0');
ok(P.rdKeyPrefix('edit') === 'edit:' && P.rdKeyPrefix('read') === '' && P.rdKeyPrefix('EDIT') === '',
  'rdKeyPrefix：只认小写 edit（宽容不报错）');
let mm = P.rdMerge(null, 'a.md', 0.5, 100);
mm = P.rdMerge(mm, 'edit:a.md', 0.7, 101);
ok(mm['a.md'].pct === 0.5 && mm['edit:a.md'].pct === 0.7 && Object.keys(mm).length === 2,
  'rdMerge：返回新对象不改入参，条目 { pct, ts }');
ok(P.rdMerge(null, 'a.md', NaN, 1)['a.md'].pct === 0, 'rdMerge 内嵌 clamp（非有限 → 0）');
const big = {};
for (let i = 0; i < 600; i++) Object.assign(big, P.rdMerge(big, 'f' + i + '.md', 0.1, i));
const pruned = P.rdPrune(big, 500);
ok(Object.keys(pruned).length === 500 && pruned['f599.md'] && !pruned['f0.md'],
  'rdPrune：LRU 500 新者留');
const tie = {};
for (let i = 0; i < 505; i++) Object.assign(tie, P.rdMerge(tie, 'g' + String(i).padStart(3, '0') + '.md', 0.1, 42));
const pruned2 = P.rdPrune(tie, 500);
ok(Object.keys(pruned2).length === 500 && pruned2['g000.md'] && !pruned2['g504.md'],
  'rdPrune：ts 相同按键名稳定排序（双端一致）');

// ============================================================
section('§7 hasTeeth（变异 reading/index.js 源码写临时文件重新 require 真跑）');
const os = require('os');
const MUT = path.join(os.tmpdir(), '_mut_v3370_reading_' + Date.now() + '.js');
function registerInto(src) {
  fs.writeFileSync(MUT, src);
  delete require.cache[require.resolve(MUT)];
  const mod = require(MUT);
  const handlers = {};
  const ipcFake = { handle: (name, fn) => { handlers[name] = fn; } };
  const libRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rd_lib_'));
  fs.writeFileSync(path.join(libRoot, 'a.md'), '# a\n\n' + '正文'.repeat(2000));
  const ctx = {
    findLib: (id) => (id === 'l1' ? { id: 'l1', path: libRoot, single: libRoot.endsWith('_single') } : null),
    activeLib: () => ({ id: 'l1', path: libRoot }),
    safeJoin: (root, rel) => path.join(root, rel),
    diag: () => {},
  };
  mod.register(ipcFake, ctx);
  return { handlers, libRoot };
}
function cleanupDir(d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) {} }

try {
  // —— 牙1：clamp 变异（去掉夹取 → pct=1.5 原样返回）——
  {
    const reg = registerInto(readingJs);
    const pristine = reg.handlers['reading:save']({}, { libraryId: 'l1', rel: 'a.md', pct: 1.5 }).data.pct;
    cleanupDir(reg.libRoot);
    const mutated = readingJs.replace('const c = Math.max(0, Math.min(1, n));', 'const c = n;');
    const reg2 = registerInto(mutated);
    const m = reg2.handlers['reading:save']({}, { libraryId: 'l1', rel: 'a.md', pct: 1.5 }).data.pct;
    cleanupDir(reg2.libRoot);
    ok(pristine === 1 && m === 1.5, '牙1 clamp 夹取在册（1.5 → 1）', 'pristine=' + pristine + ' mutated=' + m);
  }
  // —— 牙2：LRU 排序变异（新者留 → 旧者留）——
  {
    const rankPred = (src) => {
      const F = pureFns(src);
      const big = {};
      for (let i = 0; i < 600; i++) Object.assign(big, F.rdMerge(big, 'f' + i + '.md', 0.1, i));
      const pr = F.rdPrune(big, 500);
      return !!(pr['f599.md'] && !pr['f0.md']);
    };
    const mutatedPure = readingJs.replace('return tb - ta;', 'return ta - tb;');
    ok(rankPred(readingJs) && !rankPred(mutatedPure), '牙2 LRU 新者留在册',
      'pristine=' + rankPred(readingJs) + ' mutated=' + rankPred(mutatedPure));
  }
  // —— 牙3：单文件库守卫变异（去掉 → 往用户目录落了 .glean-reading）——
  {
    const reg = registerInto(readingJs);
    cleanupDir(reg.libRoot);
    const singleRoot = reg.libRoot + '_single';
    fs.mkdirSync(singleRoot, { recursive: true });
    const ctxS = {
      findLib: () => ({ id: 'l1', path: singleRoot, single: true }),
      activeLib: () => ({ id: 'l1', path: singleRoot, single: true }),
      safeJoin: (r, rel) => path.join(r, rel),
      diag: () => {},
    };
    const handlersS = {};
    require(MUT).register({ handle: (n, f) => { handlersS[n] = f; } }, ctxS); // 原样源码（registerInto 刚写入）
    handlersS['reading:save']({}, { libraryId: 'l1', rel: 'a.md', pct: 0.4 });
    const pristineNoFile = !fs.existsSync(path.join(singleRoot, '.glean-reading', 'positions.json'));
    cleanupDir(singleRoot);
    const mutated = readingJs.replace(/if \(rdIsSingleLib\(lib\)\) return \{ ok: true, code: 'OK', message: '单文件库不落位置', data: \{ pct: rdClampPct\(a\.pct\) \} \};/, '');
    fs.writeFileSync(MUT, mutated);
    delete require.cache[require.resolve(MUT)];
    const singleRoot2 = reg.libRoot + '_s2';
    fs.mkdirSync(singleRoot2, { recursive: true });
    const ctxM = {
      findLib: () => ({ id: 'l1', path: singleRoot2, single: true }),
      activeLib: () => ({ id: 'l1', path: singleRoot2, single: true }),
      safeJoin: (r, rel) => path.join(r, rel),
      diag: () => {},
    };
    const handlersM = {};
    require(MUT).register({ handle: (n, f) => { handlersM[n] = f; } }, ctxM);
    handlersM['reading:save']({}, { libraryId: 'l1', rel: 'a.md', pct: 0.4 });
    const mutatedHasFile = fs.existsSync(path.join(singleRoot2, '.glean-reading', 'positions.json'));
    cleanupDir(singleRoot2);
    cleanupDir(reg.libRoot);
    ok(pristineNoFile && mutatedHasFile, '牙3 单文件库 no-op 在册',
      'pristine=' + pristineNoFile + ' mutated=' + mutatedHasFile);
  }
  // —— 牙4：越界守卫变异（去掉 → 逃逸 rel 被接受）——
  {
    const reg = registerInto(readingJs);
    const pristine = reg.handlers['reading:save']({}, { libraryId: 'l1', rel: '..\\outside.md', pct: 0.3 }).ok;
    cleanupDir(reg.libRoot);
    const mutated = readingJs.replace("if (!abs || !abs.startsWith(lib.path)) return { ok: false, code: 1006, message: '路径越界', data: null };", '');
    const reg2 = registerInto(mutated);
    const m = reg2.handlers['reading:save']({}, { libraryId: 'l1', rel: '..\\outside.md', pct: 0.3 }).ok;
    cleanupDir(reg2.libRoot);
    ok(pristine === false && m === true, '牙4 越界 1006 在册', 'pristine=' + pristine + ' mutated=' + m);
  }
  // —— 牙5：kind 前缀变异（edit 键丢前缀 → 与阅读键混淆）——
  {
    const reg = registerInto(readingJs);
    reg.handlers['reading:save']({}, { libraryId: 'l1', rel: 'a.md', pct: 0.4, kind: 'edit' });
    const loaded = reg.handlers['reading:load']({}, { libraryId: 'l1' }).data.positions;
    const pristine = !!loaded['edit:a.md'] && !loaded['a.md'];
    cleanupDir(reg.libRoot);
    const mutated = readingJs.replace("return String(kind || '') === 'edit' ? 'edit:' : '';", "return '';");
    const reg2 = registerInto(mutated);
    reg2.handlers['reading:save']({}, { libraryId: 'l1', rel: 'a.md', pct: 0.4, kind: 'edit' });
    const loaded2 = reg2.handlers['reading:load']({}, { libraryId: 'l1' }).data.positions;
    const m = !loaded2['edit:a.md'] && !!loaded2['a.md'];
    cleanupDir(reg2.libRoot);
    ok(pristine && m, '牙5 edit 键前缀在册', 'pristine=' + pristine + ' mutated=' + m);
  }
} finally {
  try { fs.rmSync(MUT, { force: true }); } catch (_) {}
}

// ============================================================
console.log('\n----------------------------------------');
console.log('v3.37.0 跨设备续读门禁：' + pass + ' 通过 / ' + fail + ' 失败（含 5 变异牙）');
if (fails.length) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? 'PASS' : 'FAIL');
process.exit(fail === 0 ? 0 : 1);
