/* ============================================================================
 * _check_v3_office_off.js —— v3.0.0 批 6a 裁决 1「officeOn 关 = 能力关闭」门禁
 *
 * 背景：批 5 的 officeOn 门控只在渲染层（入口不显示），主进程通道没拦 ——
 *   主理人裁决 1：**不接受现状**。语义是「关就是关」不是「藏起来」；只藏 UI 等于能力还在。
 *
 * 覆盖：
 *   A  门控真源：主进程 SCENE_OFFICE_ON 与 renderer SCENE_DEFS[].officeOn **逐场景相等**（漂移钉）
 *      + sceneOverrides 优先 + officeCtx 注入 officeOnOf
 *   B  模块入口守卫（形状）：import / convert / export 三条写读通道入口先拒，
 *      且**在弹文件选择器之前**；拒绝码 OFFICE_OFF；导入实现体内不重复判（单点）
 *   C  沙箱实跑（真 fs + 伪 ipcMain）：officeOn=false → 三条通道返回 OFFICE_OFF，
 *      对话框零调用（不弹框）、库目录零文件产出；officeOn=true → 正向对照能真导入/真导出
 *   D  有牙自证（≥3，变异锚全为本批新增字符串）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v3_office_off.js）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const M = readSrc('main.js');
const OFF = readSrc(path.join('office', 'index.js'));
const R = readSrc('renderer.js');
const MNC = codeOnly(M);
const OFFNC = codeOnly(OFF);

const OFFMOD = require(path.join(ROOT, 'office', 'index.js'));

// ==========================================================================
section('A. 门控真源（主进程表 × 渲染层 SCENE_DEFS 逐场景相等）');
// ==========================================================================
let OFFICE_ON_MAP = {};
{
  const m = /const SCENE_OFFICE_ON = \{([\s\S]*?)\};/.exec(MNC);
  const body = m ? m[1] : '';
  const pairs = [...body.matchAll(/([a-z]+)\s*:\s*(true|false)/g)];
  for (const p of pairs) OFFICE_ON_MAP[p[1]] = p[2] === 'true';
  // v3.12.6（BUG-13/14）：场景 6→4（office/project 退役），键数随事实重基线。
  ok(pairs.length === 4, 'A1 主进程 SCENE_OFFICE_ON 四场景俱全（v3.12.6 前 6）', JSON.stringify(OFFICE_ON_MAP));

  // 渲染层 SCENE_DEFS 的 officeOn 列（同一份值的另一侧）
  // ★ 必须先切 SCENE_DEFS 区间再逐块匹配：全文件直接匹配会把 TYPE_DEFS 的 key 与
  //   SCENE_DEFS 的 officeOn 错配成 6 条假相等（自造门禁的经典坑，批 4/5 都踩过同类）。
  const iDefs = R.indexOf('const SCENE_DEFS = [');
  const iEnd = R.indexOf('];', iDefs);
  const defsRegion = iDefs >= 0 && iEnd > iDefs ? R.slice(iDefs, iEnd) : '';
  const rows = {};
  for (const b of (defsRegion.match(/\{ key: '[a-z]+',[\s\S]*?collapse: null \}/g) || [])) {
    const k = /key: '([a-z]+)'/.exec(b);
    const o = /officeOn: (true|false)/.exec(b);
    if (k && o) rows[k[1]] = o[1] === 'true';   // ★ exec 只有一个捕获组，取值是 o[1] 不是 o[2]
  }
  ok(Object.keys(rows).length === 4, 'A2 渲染层 SCENE_DEFS 四场景 officeOn 可解析（v3.12.6 前 6）', JSON.stringify(rows));
  // v3.12.6：键数 6→4（office/project 退役）
  const same = Object.keys(rows).every((k) => OFFICE_ON_MAP[k] === rows[k]) && Object.keys(OFFICE_ON_MAP).length === 4;
  ok(same, 'A3 ★ 两侧逐场景相等（主进程表与 SCENE_DEFS 不许漂移）',
    JSON.stringify({ main: OFFICE_ON_MAP, renderer: rows }));

  ok(/settings\.sceneOverrides\[lib\.id\]|sceneOverrides/.test(MNC) && /officeOn/.test(MNC),
    'A4 主进程门控读 sceneOverrides（用户手改优先于场景默认，与渲染层三层回退同口径）');
  ok(/officeOnOf:/.test(MNC), 'A5 officeCtx 注入 officeOnOf（模块不自己摸 settings / 不 require renderer）');
}

// ==========================================================================
section('B. 模块入口守卫（三条通道入口先拒，且在弹框之前）');
// ==========================================================================
{
  ok(/OFFICE_OFF/.test(OFFNC), 'B1 office/index.js 用 OFFICE_OFF 作为拒绝码（不混用 400/403/500）');
  const helper = /const officeOff = \(lib\) =>[\s\S]*?;/.exec(OFFNC);
  ok(!!helper, 'B2 单点判据 officeOff(lib)（三条通道共用一处，不各写一遍）');

  const seg = (name) => {
    const i = OFFNC.indexOf("ipcMain.handle('" + name + "'");
    if (i < 0) return '';
    const j = OFFNC.indexOf('ipcMain.handle(', i + 10);
    return OFFNC.slice(i, j < 0 ? OFFNC.length : j);
  };
  const segImport = seg('office:import');
  const segConvert = seg('office:convert');
  const segExport = seg('office:export');

  ok(/officeOff\(lib\)/.test(segImport), 'B3 office:import 入口判 officeOff');
  ok(/officeOff\(lib\)/.test(segConvert), 'B4 office:convert 入口判 officeOff');
  ok(/officeOff\(lib\)/.test(segExport), 'B5 office:export 入口判 officeOff');

  // 位置：守卫必须在 showOpenDialog 之前（先弹框再拒是「藏起来」不是「关掉」）
  const iGuard = segImport.indexOf('officeOff(lib)');
  const iDialog = segImport.indexOf('showOpenDialog');
  ok(iGuard >= 0 && iDialog > iGuard, 'B6 ★ import 的守卫在 showOpenDialog **之前**（不弹框才叫关闭）');

  // 单点：importFiles 内部不重复判（判据只在 handler 入口，实现体保持纯粹可复用）
  const iImpl = OFFNC.indexOf('async function importFiles(');
  const bodyImpl = iImpl < 0 ? '' : OFFNC.slice(iImpl, OFFNC.indexOf('register._importFiles', iImpl));
  ok(bodyImpl.length > 200 && !/officeOff\(/.test(bodyImpl),
    'B7 反向钉：importFiles 实现体内不重复判门控（判据单点在 handler 入口）');
  ok(/exportDoc/.test(segExport) && !/officeOff\(/.test(OFFNC.slice(OFFNC.indexOf('async function exportDoc'), OFFNC.indexOf('register._exportDoc'))),
    'B8 反向钉：exportDoc 实现体内不重复判（同 B7 口径）');
}

// ==========================================================================
section('C. 沙箱实跑（真 fs）：officeOn=false 三通道全拒且零产出；true 正向对照');
// ==========================================================================
let TMP = '';
async function main() {
  let handlers = {};
  const mkCtx = (on) => ({
    activeLib: () => lib,
    findLib: () => lib,
    officeOnOf: () => on,
    safeJoin: (root, rel) => {
      const b = path.resolve(root);
      const f = path.resolve(b, rel || '');
      if (f !== b && !f.startsWith(b + path.sep)) throw new Error('路径越界，已拒绝');
      return f;
    },
    dialog: {
      calls: 0,
      showOpenDialog: async () => { mkCtx.dialogCalls.push(1); return { canceled: true, filePaths: [] }; },
    },
    shell: { openPath: async () => '' },
    clipboard: { readHTML: () => '', readText: () => '' },
    getWindow: () => null,
    scheduleIndex: () => {},
    diag: () => {},
  });
  mkCtx.dialogCalls = [];

  const lib = { id: 'lib-off', name: '关办公的库', path: '' };
  {
    TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-off-'));
    lib.path = path.join(TMP, 'lib');
    fs.mkdirSync(lib.path, { recursive: true });
    fs.writeFileSync(path.join(lib.path, '笔记.md'), '# 笔记\n', 'utf8');
    fs.copyFileSync(path.join(ROOT, 'tests', 'fixtures', 'min.docx'), path.join(TMP, '源.docx'));

    // ---- officeOn = false ----
    OFFMOD.register({ handle: (c, f) => { handlers[c] = f; } }, mkCtx(false));
    const filesBefore = fs.readdirSync(lib.path).sort().join(',');

    const rImp = await handlers['office:import'](null, { relDir: '' });
    ok(rImp && rImp.ok === false && rImp.code === 'OFFICE_OFF',
      'C1 ★ officeOn=false：office:import → code=OFFICE_OFF', JSON.stringify({ code: rImp && rImp.code, msg: rImp && rImp.message }));
    ok(mkCtx.dialogCalls.length === 0, 'C2 ★ 对话框零调用（先拒再谈弹框，关闭态不打扰用户）', 'calls=' + mkCtx.dialogCalls.length);

    const rConv = await handlers['office:convert'](null, { filePaths: [path.join(TMP, '源.docx')], relDir: '' });
    ok(rConv && rConv.ok === false && rConv.code === 'OFFICE_OFF', 'C3 officeOn=false：office:convert → OFFICE_OFF');

    const rExp = await handlers['office:export'](null, { rel: '笔记.md', format: 'docx' });
    ok(rExp && rExp.ok === false && rExp.code === 'OFFICE_OFF', 'C4 officeOn=false：office:export → OFFICE_OFF');

    const filesAfter = fs.readdirSync(lib.path).sort().join(',');
    ok(filesAfter === filesBefore && filesAfter === '笔记.md',
      'C5 ★★ 零文件产出（库目录前后一致：没解析、没落盘、没建目录）', filesAfter);

    // ---- officeOn = true（正向对照：防「一律拦死」也变绿）----
    mkCtx.dialogCalls.length = 0;
    handlers = {};
    OFFMOD.register({ handle: (c, f) => { handlers[c] = f; } }, mkCtx(true));
    const rImpOn = await handlers['office:convert'](null, { filePaths: [path.join(TMP, '源.docx')], relDir: '' });
    ok(rImpOn && rImpOn.ok === true && rImpOn.data.files.length === 1,
      'C6 ★ 正向对照 officeOn=true：convert 真导入成功（门控不是「一律拦死」）',
      JSON.stringify(rImpOn && rImpOn.data && rImpOn.data.files && rImpOn.data.files[0] && rImpOn.data.files[0].docPath));
    ok(fs.existsSync(path.join(lib.path, '源.md')), 'C7 正向对照：产物真落盘');
    const rExpOn = await handlers['office:export'](null, { rel: '笔记.md', format: 'docx' });
    ok(rExpOn && rExpOn.ok === true && /\.docx$/.test(rExpOn.data.rel), 'C8 正向对照：export 真导出成功',
      JSON.stringify(rExpOn && rExpOn.data));
  }
}

// ==========================================================================
section('D. 有牙自证（变异必须翻红）');
// ==========================================================================
{
  hasTeeth('A3 主进程表把 write 改成 true（与 SCENE_DEFS 漂移）',
    (s) => {
      const m = /const SCENE_OFFICE_ON = \{([\s\S]*?)\};/.exec(codeOnly(s));
      const t = {};
      for (const p of [...((m ? m[1] : '')).matchAll(/([a-z]+)\s*:\s*(true|false)/g)]) t[p[1]] = p[2] === 'true';
      return t.write === false;
    },
    M, repAll(M, 'write: false };', 'write: true };'));

  // office/index.js 是 CRLF 文件；变异锚统一在归一化文本上做（否则 \n 锚恒不命中 → 无牙假绿）
  const OFF_N = OFF.replace(/\r\n/g, '\n');

  hasTeeth('B6 import 守卫被挪到弹框之后（先弹框再拒）',
    (s) => {
      const c = codeOnly(s);
      const i = c.indexOf("ipcMain.handle('office:import'");
      const j = c.indexOf('ipcMain.handle(', i + 10);
      const seg = c.slice(i, j < 0 ? c.length : j);
      const ig = seg.indexOf('officeOff(lib)');
      const id = seg.indexOf('showOpenDialog');
      return ig >= 0 && id > ig;
    },
    OFF_N, (() => {
      // 把 import 的守卫从「弹框前」挪到「importFiles 调用前」（= 弹框之后）
      let m2 = repAll(OFF_N, "    if (officeOff(lib)) return fail(E.OFFICE_OFF, OFF_MSG);\n    let picked;", "    let picked;");
      m2 = repAll(m2, "    const r = await importFiles(lib, picked.filePaths, args.relDir);",
        "    if (officeOff(lib)) return fail(E.OFFICE_OFF, OFF_MSG);\n    const r = await importFiles(lib, picked.filePaths, args.relDir);");
      return m2;
    })());

  hasTeeth('B5 export 通道不判门控（关着的库也能导出）',
    (s) => {
      const c = codeOnly(s);
      const i = c.indexOf("ipcMain.handle('office:export'");
      const j = c.indexOf('ipcMain.handle(', i + 10);
      return /officeOff\(lib\)/.test(c.slice(i, j < 0 ? c.length : j));
    },
    OFF_N, repAll(OFF_N, "    if (officeOff(lib)) return fail(E.OFFICE_OFF, OFF_MSG);\n    if (!args.rel)", '    if (!args.rel)'));
}

// ==========================================================================
function finish() {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { }
  console.log('\n----------------------------------------');
  if (fail) console.log('FAILED(' + fail + '):\n  - ' + fails.join('\n  - '));
  console.log('TOTAL pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
}
main().then(finish).catch((e) => {
  fail++;
  fails.push('运行期异常：' + ((e && e.message) || String(e)));
  finish();
});
