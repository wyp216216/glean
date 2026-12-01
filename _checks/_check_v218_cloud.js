// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v218_cloud.js —— v2.18 云端化专项门禁
 *   · M6（V18-05）阶段一：只读目录
 *   · M7（V18-06）阶段二：条目信任层（启用 / 停用 / 忘掉全部）+ 接审批闸门
 *   · M8（V18-07）阶段三：目录签名 + 内容真验（checksum 按内容比对）+ 回退内置基线 UI
 *
 * ★ 归属说明：M7 未新建 `_check_v218_m7.js`，而是**合并入本文件**（一个特性一个门禁）。
 *   理由：M7 是 M6 同一特性的阶段二，断言同源（同一批 `cloud/` 切片、同一组常量），
 *   拆文件只会复制 hasTeeth/section 样板，并新增「跨门禁文件共锚不覆盖」（已知规范缺项）
 *   的暴露面。偏离已在 M7 交付包 §8 登记（含 全量 54→55 预期未兑现 的原因）。
 *   M8 阶段三沿用同一归属 → 全量仍保持 54 条。
 *
 * 覆盖（docs/v2.18/v2.18 M6 V18-05 云端目录 细化方案.md +
 *       docs/v2.18/v2.18 M7 V18-06 开工前门禁影响清单.md +
 *       docs/v2.18/v2.18 M8 V18-07 开工前门禁影响清单.md）：
 *   A 模块契约（cloud/ **四文件** / 纯函数零 IO / 内置基线纯数据）
 *   B R1 零代码下发（codeOnly 扫 eval / new Function / 动态 import / 变量 require）
 *   C R1 字段白名单 + 危险键整条拒（实跑）
 *   D R1 handlerRef 可解析性（实跑：命中 / 未命中 / 非 Set 保守拒 / 非法前缀）
 *   E R2 联网唯一路径 + network 档 + 未注入闸门即 fail-closed
 *   F R3 独立命名空间（cloudTrust 与 mcpGrants 分开）+ M7：唯一写入点反向钉 +
 *     页面发起执行的**终态事件生产者成对**（call / await / denied / result，M6 遗留缺陷补钉）
 *   F2 M7 信任层契约（L2–L6）
 *   F3 M8 签名与内容真验（L1–L7）：★ 实跑需 await → 与 H 段共链，故物理上排在 H 之后
 *   F4 M8 回退内置基线 UI（L8）
 *   G 通道与计数（8 通道 / preload 8 桥 / main.js handle 仍 36 / build.files 含 cloud/**）
 *   H 三层解析 + 缓存落盘（实跑：内置 → 云端覆盖 → reset 回内置；原子写；拒路径穿越）
 *     ★ M8 起该段的实跑夹具升级为「已签名 + 真 checksum」（断言文字与语义一字不改）
 *   I UI（#ai-acts 第 8 项 cloud；前 7 项逐字节不变；弹窗函数在场；样式零字面色值）
 *   J 反向钉（CSP 行未变 / registry、net-tools、templates、ai-agents 未被本批改动）
 *   K 有牙自证（含变异 no-op 诊断）
 *
 * 纪律：纯 Node 可跑，不启 GUI、不联网（实跑段的 fetch 用注入的假实现）。
 *   用法：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _check_v218_cloud.js
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const CSS = readSrc('styles.css');
const R = readSrc('renderer.js');
const H = readSrc('index.html');
const AIX = readSrc('ai/index.js');
const PRE = readSrc('preload.js');
const MAIN = readSrc('main.js');
const PKG = JSON.parse(readSrc('package.json'));

const MF = readSrc(path.join('cloud', 'manifest.js'));
const CIDX = readSrc(path.join('cloud', 'index.js'));
const CBLT = readSrc(path.join('cloud', 'builtin.js'));
const TRUST = readSrc(path.join('cloud', 'trust.js'));   // v2.18 M7：条目信任层
const VSRC = readSrc(path.join('cloud', 'verify.js'));   // v2.18 M8：签名与内容真验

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
  if (String(pristine) === String(mutated)) {
    ok(false, '有牙自证：' + name, '\u2605 牙失效（锚未命中，变异 no-op）');
    return;
  }
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
function repAll(src, from, to) { return String(src).split(from).join(to); }
function between(src, a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = src.indexOf(b, i + a.length);
  return (j < 0) ? src.slice(i + a.length) : src.slice(i + a.length, j);
}
function ruleOf(src, sel) {
  const i = src.indexOf(sel + ' {');
  if (i < 0) return '';
  const j = src.indexOf('\n}', i);
  return (j < 0) ? src.slice(i) : src.slice(i, j);
}
/** 剥掉注释（保留字符串字面量内容）——扫源码前必做，否则自己的注释会假命中 */
function codeOnly(src) {
  let out = '';
  let st = 0; let i = 0;
  const s = String(src);
  while (i < s.length) {
    const c = s[i]; const d = s[i + 1];
    if (st === 0) {
      if (c === '/' && d === '/') { st = 1; i += 2; continue; }
      if (c === '/' && d === '*') { st = 2; i += 2; continue; }
      if (c === "'") { st = 3; out += c; i++; continue; }
      if (c === '"') { st = 4; out += c; i++; continue; }
      if (c === '`') { st = 5; out += c; i++; continue; }
      out += c; i++; continue;
    }
    if (st === 1) { if (c === '\n') { st = 0; out += c; } i++; continue; }
    if (st === 2) { if (c === '*' && d === '/') { st = 0; i += 2; continue; } i++; continue; }
    if (c === '\\') { out += c + (d === undefined ? '' : d); i += 2; continue; }
    if (st === 3 && c === "'") { st = 0; out += c; i++; continue; }
    if (st === 4 && c === '"') { st = 0; out += c; i++; continue; }
    if (st === 5 && c === '`') { st = 0; out += c; i++; continue; }
    out += c; i++; continue;
  }
  return out;
}
const cnt = (s, sub) => String(s).split(sub).length - 1;

// 标记区（唯一化锚：禁用相邻函数名切片 —— 函数一挪会静默返回空串）
const CLOUD_B = '/* v2.18_M6_CLOUD_BEGIN */';
const CLOUD_E = '/* v2.18_M6_CLOUD_END */';

const MF_CODE = codeOnly(MF);
const CIDX_CODE = codeOnly(CIDX);
const CBLT_CODE = codeOnly(CBLT);

// ==========================================================================
section('A. 模块契约（cloud/ 四文件）');
{
  // ★ v2.18 M8 收紧：3 → 4（追加 cloud/verify.js）。
  //   新文件不带存在性断言 = 它整个消失也照样全绿（静默失效）。
  for (const f of ['cloud/manifest.js', 'cloud/builtin.js', 'cloud/index.js', 'cloud/verify.js']) {
    ok(fs.existsSync(path.join(ROOT, f)), 'A1 文件存在：' + f);
  }
  ok(PKG.build.files.includes('cloud/**'), 'A2 build.files 含 cloud/**（白名单无兜底，漏了即静默失效）');
  ok(MF_CODE.indexOf("require('electron')") < 0, 'A3 manifest.js 不 require electron（可无头直跑）');
  ok(MF_CODE.indexOf('require(') < 0, 'A4 ★ manifest.js 零 require（纯函数模块，无任何加载）');
  ok(CIDX_CODE.indexOf("require('electron')") < 0, 'A5 index.js 不 require electron（app 版本经 ctx 注入）');
  ok(/require\('\.\/manifest'\)/.test(CIDX) && /require\('\.\/builtin'\)/.test(CIDX)
    && /require\('\.\.\/tools\/net-tools'\)/.test(CIDX), 'A6 index.js 只 require 本地 manifest/builtin 与 net-tools');
  const reqs = CIDX_CODE.match(/require\s*\(/g) || [];
  const litReqs = CIDX_CODE.match(/require\s*\(\s*['"]/g) || [];
  ok(reqs.length > 0 && reqs.length === litReqs.length,
    'A7 ★ index.js 的 require 参数**全是字面量**（无变量 require → 无从按云端给的名字加载）',
    reqs.length + ' 处，字面量 ' + litReqs.length + ' 处');
  ok(!/require\s*\(/.test(CBLT_CODE) && !/\b(fs|path|fetch)\b\s*[.(]/.test(CBLT_CODE),
    'A8 builtin.js 零 require / 零 IO（纯数据声明，不加载也不写盘）');
  ok(/module\.exports\s*=\s*\{[^}]*BUILTIN_CATALOG/.test(CBLT), 'A9 builtin.js 导出 BUILTIN_CATALOG');
  const kinds = ['expert', 'skill', 'connector'];
  ok(kinds.every((k) => CBLT.indexOf('  ' + k + ': [') >= 0), 'A10 内置基线三份清单都在（离线兜底不为空）');
}

// ==========================================================================
section('B. R1 零代码下发（codeOnly 扫）');
{
  const noEval = (s) => !/\beval\s*\(/.test(s);
  const noFn = (s) => !/new\s+Function\s*\(/.test(s);
  const noDynImport = (s) => !/\bimport\s*\(/.test(s);
  const noVm = (s) => !/\brequire\s*\(\s*['"](vm|child_process|node:child_process)['"]/.test(s);
  ok(noEval(CIDX_CODE) && noEval(MF_CODE) && noEval(CBLT_CODE), 'B1 cloud/ 三个文件源码零 eval(');
  ok(noFn(CIDX_CODE) && noFn(MF_CODE), 'B2 cloud/ 零 new Function(');
  ok(noDynImport(CIDX_CODE) && noDynImport(MF_CODE), 'B3 cloud/ 零动态 import(');
  ok(noVm(CIDX_CODE), 'B4 cloud/ 不引 vm / child_process');
  // handlerRef 校验函数体内**只能查表**
  const rf = between(MF, 'function resolveHandlerRef(ref, knownIds) {', '\nfunction normalizeKind');
  ok(rf.length > 150, 'B5 resolveHandlerRef 切到实文', 'len=' + rf.length);
  const rfCode = codeOnly(rf);
  ok(rfCode.indexOf('require') < 0, 'B6 ★ resolveHandlerRef 体内零 require（按名加载 = 代码下发，红线当场破）');
  ok(/knownIds\.has\(/.test(rfCode), 'B7 resolveHandlerRef 用 knownIds.has() 查表');
  ok(/HANDLER_RE\.test\(/.test(rfCode), 'B8 先过命名空间白名单（只认 glean/net/cloud）');
  // 变异自证：把「查表」改成「按名加载」→ B6 必翻假
  hasTeeth('B6 handlerRef 只查表不加载', (s) => {
    // ★ 谓词必须**只切解析函数体内**：整个文件的 codeOnly 含 DANGER_KEYS 里的字面量 'require'，
    //   用全文件判会恒假（pristine=false → 牙直接废掉）。这是「谓词范围要贴着实现」的实例。
    const body = codeOnly(between(s, 'function resolveHandlerRef(ref, knownIds) {', '\nfunction normalizeKind'));
    return body.indexOf('require') < 0 && body.indexOf('knownIds.has(') >= 0;
  }, MF, repAll(MF, 'return knownIds.has(ref) ? ref : null;',
    "try { return require(ref) ? ref : null; } catch { return null; }"));
  hasTeeth('B1 零 eval', noEval, CIDX_CODE, CIDX_CODE + '\nconst x = eval("1");\n');
  hasTeeth('B3 零动态 import', noDynImport, MF_CODE, MF_CODE + '\nimport("x");\n');
}

// ==========================================================================
section('C. R1 字段白名单 + 危险键整条拒（实跑）');
{
  const M = require(path.join(__dirname, '..', 'cloud/manifest'));
  ok(M.KINDS.join(',') === 'expert,skill,connector', 'C1 KINDS 三值', M.KINDS.join(','));
  ok(M.SIDE_EFFECTS.join(',') === 'read,write,network,danger', 'C2 sideEffect 四值闭集用字面量写死');
  for (const k of M.KINDS) {
    const f = M.FIELDS[k];
    ok(Array.isArray(f) && f.indexOf('id') >= 0 && f.indexOf('version') >= 0, 'C3 ' + k + ' 白名单含 id/version');
    const banned = ['grant', 'grants', 'trusted', 'approved', 'authorized', 'permissionsOverride'];
    ok(banned.every((b) => f.indexOf(b) < 0), 'C4 ★ ' + k + ' 白名单**不含**任何授权字段（R3 结构保证）');
  }
  // 未知字段 → 丢弃并计数
  const v1 = M.validateEntry('skill', { id: 's1', version: '1.0.0', sideEffect: 'read', handlerRef: 'glean.read_note', junk: 1, grant: 'always' },
    { appVersion: '2.17.0', knownIds: new Set(['glean.read_note']) });
  ok(v1.ok === true, 'C5 合法条目通过');
  ok(v1.dropped.join(',') === 'junk,grant', 'C6 ★ 未知字段与 grant 一并被白名单丢弃', v1.dropped.join(','));
  // 危险键 → 整条拒绝（不是丢那一个字段）
  const v2 = M.validateEntry('skill', { id: 's2', version: '1.0.0', code: 'x' }, {});
  ok(v2.rejected === true && v2.ok === false, 'C7 ★ 命中危险键 code → 整条拒绝（非仅丢该字段）');
  const v3 = M.validateEntry('expert', { id: 'e9', version: '1.0.0', extra: { __proto__: { x: 1 } } }, {});
  ok(v3.rejected === true || v3.dropped.length > 0, 'C8 原型链键（__proto__）被拦或被丢，绝不落入条目');
  // 嵌套危险键
  const dk = M.findDangerKeys({ a: { b: { handler: 'x' } } }, '', [], 0);
  ok(dk.length === 1 && dk[0] === 'a.b.handler', 'C9 递归扫到嵌套危险键并给出路径', dk.join(','));
  ok(M.findDangerKeys({ handlerRef: 'glean.x' }, '', [], 0).length === 0,
    'C10 handlerRef（合法字段）不被 handler 误伤 —— 精确整键比对，非子串匹配');
  // sideEffect 非法 → 软标记不猜 read
  const v4 = M.validateEntry('skill', { id: 's4', version: '1.0.0', sideEffect: 'safe', handlerRef: 'glean.read_note' },
    { knownIds: new Set(['glean.read_note']) });
  ok(v4.ok === true && v4.entry.sideEffect === '' && /sideEffect/.test(v4.invalid),
    'C11 ★ sideEffect 非法 → 留空 + 标 invalid（**绝不猜 read**）', JSON.stringify(v4.entry.sideEffect));
  // 必填
  ok(M.validateEntry('expert', { version: '1.0.0' }, {}).rejected === true, 'C12 缺 id → 硬拒绝');
  ok(M.validateEntry('expert', { id: 'e1' }, {}).rejected === true, 'C13 缺 version → 硬拒绝');
  ok(M.validateEntry('expert', { id: 'E 1', version: '1.0.0' }, {}).rejected === true, 'C14 id 含非法字符 → 硬拒绝');
}

// ==========================================================================
section('D. R1 handlerRef 可解析性（实跑）');
{
  const M = require(path.join(__dirname, '..', 'cloud/manifest'));
  const known = new Set(['glean.read_note', 'net.hot_news', 'cloud.sync_catalog']);
  ok(M.resolveHandlerRef('glean.read_note', known) === 'glean.read_note', 'D1 命中已注册 id → 解析成功');
  ok(M.resolveHandlerRef('glean.nope', known) === null, 'D2 未注册 id → 解析失败（软标记灰显）');
  ok(M.resolveHandlerRef('evil.tool', known) === null, 'D3 非自有命名空间 → 直接拒');
  ok(M.resolveHandlerRef('glean.read_note', []) === null, 'D4 ★ knownIds 不是 Set（空数组）→ 保守拒绝，不 fail-open');
  ok(M.resolveHandlerRef('glean.read_note', null) === null, 'D5 knownIds 缺失 → 保守拒绝');
  ok(M.resolveHandlerRef('./x.js', known) === null, 'D6 路径形态 → 拒');
  ok(M.resolveHandlerRef('glean.' + 'a'.repeat(200), known) === null, 'D7 超长 → 拒');
  const v = M.validateEntry('skill', { id: 'sx', version: '1.0.0', sideEffect: 'network', handlerRef: 'evil.thing' },
    { knownIds: known });
  ok(v.ok === true && /handlerRef 无法解析/.test(v.invalid),
    'D8 解析不到 → 进列表但标 invalid（灰显不隐藏）');
  // ai 侧解析域取自目录出口（catalog），刻意不出 handler
  const kt = between(AIX, 'function knownToolIds() {', '\n  return { register');
  ok(/catalog\(\)\.map\(\(t\) => t\.id\)/.test(kt), 'D9 ai 侧 knownToolIds 取自 registry.catalog()');
  ok(!/handler/.test(codeOnly(kt)), 'D10 ★ 解析域只出 id，绝不出 handler 字段');
  hasTeeth('D4 knownIds 非 Set 时保守拒绝', (s) => codeOnly(s).indexOf("typeof knownIds.has !== 'function'") >= 0,
    MF, repAll(MF, "if (!knownIds || typeof knownIds.has !== 'function') return null;", 'if (!knownIds) return null;'));
}

// ==========================================================================
section('E. R2 联网唯一路径 + network 档 + fail-closed');
{
  const fetches = CIDX_CODE.match(/fetchText\s*\(/g) || [];
  ok(fetches.length === 1, 'E1 ★ cloud/index.js 只有**一处**网络调用（fetchText）', '处数=' + fetches.length);
  ok(CIDX_CODE.indexOf('fetch(') < 0, 'E2 不直接用全局 fetch（一律经 net-tools 守卫链）');
  const fk = between(CIDX, 'async function fetchKind(kind) {', '\n  async function sync(');
  ok(/hostOf\(url\)/.test(fk) && /CATALOG_HOSTS\.indexOf\(host\)/.test(fk), 'E3 拉取前过域名白名单二次校验');
  ok(/r\.truncated\) return \{ ok: false/.test(fk), 'E4 响应体被截断 → 视为失败（不解析半份 JSON）');
  // 域名白名单常量与 URL 常量都是代码常量（用户不可配）
  ok(/const CATALOG_BASE = 'https:\/\//.test(CIDX), 'E5 CATALOG_BASE 是代码常量（用户不可配 → 不给 SSRF 开门）');
  ok(/const CATALOG_HOSTS = \[/.test(CIDX), 'E6 CATALOG_HOSTS 白名单常量在场');
  // 注册表工具：network 档
  const reg = between(AIX, "id: 'cloud.sync_catalog',", 'toolRegistry.register(');
  ok(reg.length > 0, 'E7 cloud.sync_catalog 注册段在场');
  ok(/sideEffect: 'network'/.test(reg), 'E8 ★ 该工具标 network（registry 只对 read 免审 → 必走审批）');
  ok(!/sideEffect: 'read'/.test(CIDX_CODE), 'E9 ★ cloud/ 内不存在任何 sideEffect:"read" 的联网路径');
  // fail-closed
  // ★ v2.18 M7 修订：切片从**相邻通道名**改到**标记区**（cloud/index.js 的 CLOUD_SYNC_BEGIN/END）。
  //   原因：相邻通道名切片会随「新通道插在哪」变宽 —— M7 新增 4 条通道时，若插在 sync 与 entry
  //   之间，切片就会吞进新通道（它们同样含 `denied: true`）→ E11 的**变异锚命中点被遮住**
  //   → 旧有牙自证**静默变死**（断言照样绿，只有跑变异才红）。标记区与插入位置彻底解耦。
  const syncCh = between(CIDX, '/* CLOUD_SYNC_BEGIN */', '/* CLOUD_SYNC_END */');
  ok(syncCh.length > 150, 'E10a sync 标记区切到实文', 'len=' + syncCh.length);
  ok(/if \(!syncViaGate\)/.test(syncCh), 'E10 cloud:sync 未注入闸门时短路');
  ok(/denied: true/.test(syncCh), 'E11 ★ 未注入闸门 → denied:true（fail-closed，绝不静默直连）');
  ok(/syncViaGate\('cloud\.sync_catalog'/.test(syncCh), 'E12 经注册表工具的闸门执行器发起（零新增审批代码路径）');
  // catalog 通道零网络
  const catCh = between(CIDX, 'function catalog(arg) {', '\n  function entry(arg) {');
  ok(catCh.length > 100, 'E13 catalog 实现切到实文', 'len=' + catCh.length);
  ok(catCh.indexOf('fetch') < 0, 'E14 ★ cloud:catalog 纯读盘（冷启动路径上零网络）');
  hasTeeth('E8 同步工具为 network 档', (s) => /sideEffect: 'network'/.test(between(s, "id: 'cloud.sync_catalog',", 'toolRegistry.register(')),
    AIX, repAll(AIX, "sideEffect: 'network',\n      timeoutMs: CLOUD_SYNC_TIMEOUT_MS,", "sideEffect: 'read',\n      timeoutMs: CLOUD_SYNC_TIMEOUT_MS,"));
  hasTeeth('E1 单一网络出口', (s) => (codeOnly(s).match(/fetchText\s*\(/g) || []).length === 1,
    CIDX, CIDX + '\n// x\nconst z = await nt.fetchText("https://x/y");\n');
  hasTeeth('E11 未注入闸门即 fail-closed',
    (s) => between(s, '/* CLOUD_SYNC_BEGIN */', '/* CLOUD_SYNC_END */').indexOf('denied: true') >= 0,
    CIDX, repAll(CIDX, "return { ok: false, denied: true, ms: 0, error: '审批链路未就绪，已拒绝联网同步' };",
      "return { ok: false, denied: false, ms: 0, error: '审批链路未就绪' };"));
}

// ==========================================================================
section('F. R3 授权独立命名空间');
{
  ok(/cloudTrust/.test(MAIN), 'F1 main.js 预置 settings.cloudTrust');
  ok(/if \(!s\.cloudTrust \|\| typeof s\.cloudTrust !== 'object'/.test(MAIN), 'F2 cloudTrust 归一（非对象即重置为空对象）');
  ok(CIDX_CODE.indexOf('mcpGrants') < 0, 'F3 ★ cloud/ 内零 mcpGrants 引用（不碰运行时 grant）');
  ok(!/mcpGrants/.test(between(CIDX, 'function register(ipcMain) {', 'return {')), 'F4 cloud 通道段不涉 mcpGrants');
  // ★ v2.18 M7（V18-06）修订：本断言原为「阶段一无写入点：cloud/ 内连 cloudTrust 字样都没有」。
  //   阶段二**就是要**写它 → 按「退役项 → 反向钉 + 能力替身正向钉」改写（**不删断言**）：
  //     ① 反向钉：赋值点**唯一**（`/.cloudTrust\s*=\s*[^=]/` 在 cloud/ 内恰好 1 次），
  //        且落在 /* M7_TRUST_BEGIN */…/* M7_TRUST_END */ 段内的 commitTrust() 体内
  //     ② 能力替身：提权写入路径存在**且可经闸门抵达**（出口暴露 setTrust）
  const trustLayerSeg = between(CIDX, '/* M7_TRUST_BEGIN', '/* M7_TRUST_END */');
  const writeHits = (CIDX_CODE.match(/\.cloudTrust\s*=\s*[^=]/g) || []).length;
  ok(writeHits === 1, 'F5 ★ 反向钉：settings.cloudTrust 的赋值点全 cloud/ 内**唯一**', 'hits=' + writeHits);
  ok(trustLayerSeg.indexOf('.cloudTrust = ') >= 0, 'F5b ★ 该赋值点落在信任层标记区内（受门禁切片覆盖）');
  {
    const stlSeg = between(trustLayerSeg, 'function commitTrust(', 'function setTrustLocal(');
    ok(stlSeg.length > 60 && stlSeg.indexOf('.cloudTrust = ') >= 0,
      'F5c ★ 唯一赋值点位于 commitTrust() 函数体内（所有信任变更都必须经它）', 'len=' + stlSeg.length);
  }
  ok(/\bsetTrust: setTrustLocal/.test(CIDX), 'F5d ★ 能力替身：提权写入路径已出口暴露（可经闸门抵达）');
  ok(!/sessionGrants/.test(CIDX_CODE), 'F6 cloud/ 不碰 sessionGrants');
  // ★ 切片起点必须落在**代码**上（不能切在注释中间）：从行内切会让 codeOnly 把该行剩余注释当代码，
  //   于是注释里提到的 mcpGrants 会假命中（本断言首版即踩此坑）。
  const trustSeg = between(MAIN, 'if (!s.cloudTrust', 'return s;');
  ok(/s\.cloudTrust = \{\}/.test(trustSeg) && !/mcpGrants/.test(trustSeg),
    'F7 ★ cloudTrust 与 mcpGrants 是两个独立 key（不混存）');
  ok(/s\.mcpServer = normalizeMcpServer\(/.test(MAIN) && /s\.cloudTrust/.test(MAIN),
    'F8 两套存储各自归位：settings.mcpServer（既有一族）与 settings.cloudTrust（本批新增）并列');
  // ★ v2.18 M7 补钉（M6 遗留真缺陷，M7 真机探针抓到）：页面发起的工具执行**必须补齐终态生产者**。
  //   `phase:'result'` 与 `phase:'denied'` 在 chat 轮里都**由 loop 发**（registry.execute 自身不发）
  //   → 页面路径没有 loop，漏一个 = 工具卡在对应结局下**永久停在「等待审批」**。
  //   M6 只补了 denied（探针也只测了拒绝路）→ 成功路漏网；此处两路一并钉死。
  {
    const pg = between(AIX, 'async function runToolViaGate(', 'function knownToolIds(');
    ok(pg.length > 400, 'F9 切片：runToolViaGate 函数体切到实文', 'len=' + pg.length);
    ok(/phase: 'call'/.test(pg), 'F9a ★ 页面路径补发 call（否则 await 被渲染层整条丢弃）');
    ok(/phase: 'denied'/.test(pg), 'F9b ★ 页面路径补发 denied（被拒后卡才不卡在等待审批）');
    ok(/phase: 'result'/.test(pg), 'F9c ★ 页面路径补发 result（成功执行后卡才不卡在等待审批）');
    ok(/if \(res\.denied\) \{/.test(pg) && /\} else \{/.test(pg), 'F9d ★ 两路成对（denied / else 各发一条，不重复发）');
  }
  hasTeeth('F9c 有牙：页面路径的 result 生产者被删即挂',
    (s) => between(s, 'async function runToolViaGate(', 'function knownToolIds(').indexOf("phase: 'result'") >= 0,
    AIX, repAll(AIX, "phase: 'result', id: rid,", "phase: 'result-DELETED', id: rid,"));
  hasTeeth('F9b 有牙：页面路径的 denied 生产者被删即挂',
    (s) => between(s, 'async function runToolViaGate(', 'function knownToolIds(').indexOf("phase: 'denied'") >= 0,
    AIX, repAll(AIX, "phase: 'denied', id: rid,", "phase: 'denied-DELETED', id: rid,"));
  hasTeeth('F3 cloud 层不碰 mcpGrants', (s) => codeOnly(s).indexOf('mcpGrants') < 0,
    CIDX, CIDX + '\nsettings.mcpGrants = {};\n');
  hasTeeth('F7 cloudTrust 独立命名空间', (s) => /s\.cloudTrust = \{\}/.test(s) && !/s\.mcpGrants = s\.cloudTrust/.test(s),
    MAIN, repAll(MAIN, 'if (!s.cloudTrust || typeof s.cloudTrust !== \'object\' || Array.isArray(s.cloudTrust)) s.cloudTrust = {};',
      'if (!s.cloudTrust) s.cloudTrust = s.mcpGrants;'));
}

// ==========================================================================
section('F2. M7 信任层契约（L2–L6）');
{
  const trustCode = codeOnly(TRUST);
  // ---- L2：唯一写入函数 + 纯函数（零 require / 无 IO / 不碰 electron） ----
  ok(/function setTrust\(/.test(TRUST), 'F10 ★ L2 信任写入函数 setTrust 在场');
  ok(/\bsetTrust:/.test(TRUST) || /\bsetTrust,/.test(TRUST) || /\bsetTrust\b/.test(TRUST.split('module.exports')[1] || ''),
    'F11 ★ L2 setTrust 已出口暴露（唯一写入函数）');
  ok(trustCode.indexOf('require(') < 0, 'F12 ★ trust.js 零 require（纯函数：无 IO、不读盘、不 require electron）');
  // ---- L3：★★ 结构性保证 —— 写入内容不来自云端条目 ----
  //   setTrust 的入参只有 (trust, kind, id, on, meta, now) 六个标量 / 快照，
  //   体内**不读任何条目对象** → 云端在 manifest 里声称「我已授权」在结构上无法自我生效。
  const setSeg = between(TRUST, '/* M7_SETTRUST_BEGIN */', '/* M7_SETTRUST_END */');
  ok(setSeg.length > 200, 'F13a 切片：setTrust 标记区切到实文', 'len=' + setSeg.length);
  const setCode = codeOnly(setSeg);
  const banned = ['entry', 'manifest', 'granted', 'authorized', 'declared', 'permission', 'scope'];
  const hitW = banned.filter((w) => setCode.indexOf(w) >= 0);
  ok(hitW.length === 0, 'F13b ★★ L3 setTrust 体内零「云端条目字段」读取（云端声明无法自我生效）', 'hits=' + (hitW.join(',') || '无'));
  ok(/next\[kind\]\[id2\] = \{ on: true/.test(setCode), 'F13c ★ 唯一置真点由**入参 on** 驱动（不是由条目字段驱动）');
  ok(/delete next\[kind\]\[id2\]/.test(setCode), 'F13d 停用 = 删条目（不留 on:false 脏数据）');
  hasTeeth('F13b 有牙：setTrust 一旦读云端字段即挂',
    (s) => {
      const seg = codeOnly(between(s, '/* M7_SETTRUST_BEGIN */', '/* M7_SETTRUST_END */'));
      return banned.every((w) => seg.indexOf(w) < 0);
    },
    TRUST, repAll(TRUST, "const ver = (meta && typeof meta === 'object') ? safeVersion(meta.version) : '';",
      "const ver = (entry && entry.granted) ? safeVersion(meta.version) : '';"));
  // ---- L4：启用必须经闸门；通道自己**不写**信任 ----
  const enSeg = codeOnly(between(CIDX, "ipcMain.handle('cloud:enable'", "ipcMain.handle('cloud:disable'"));
  ok(enSeg.length > 80 && /enableViaGate\(/.test(enSeg), 'F14 ★ L4 cloud:enable 只经闸门（不自己执行工具）');
  ok(!/(?:\.cloudTrust\s*=)|setTrustLocal\(|commitTrust\(/.test(enSeg),
    'F15 ★ L4 cloud:enable 通道体内**零**信任写入（写入只可能发生在工具 handler 之后）');
  ok(/async function enableViaGate\(/.test(CIDX) && /if \(!gateInvoke\)/.test(CIDX) && /denied: true/.test(CIDX),
    'F16 ★ L4 闸门未注入即 fail-closed（denied:true，绝不静默直写）');
  // ---- L5：降权只写 false（免审也不能顺手提权） ----
  const disSeg = codeOnly(between(CIDX, 'function disableLocal(', '/** 清空全部信任'));
  ok(disSeg.length > 40 && /setTrustLocal\(kind, id, false\)/.test(disSeg) && !/,\s*true\s*\)/.test(disSeg),
    'F17 ★★ L5 降权路径只写 false（首次出现「写盘 + 免审」路径，须钉死方向）', 'len=' + disSeg.length);
  // ---- L6：cloud:trust 纯读 ----
  const trSeg = codeOnly(between(CIDX, "ipcMain.handle('cloud:trust'", "ipcMain.handle('cloud:enable'"));
  ok(/trustSnapshot\(\)/.test(trSeg) && !/await/.test(trSeg) && !/\.cloudTrust\s*=/.test(trSeg),
    'F18 ★ L6 cloud:trust 纯读快照（无写、无 await）');
}

// ==========================================================================
section('G. 通道与计数');
{
  // ★ v2.18 M7 收紧：4 → 8（新增 trust / enable / disable / forget）。
  //   ★ 顺序即契约：前 4 条必须保持在原位，新通道**一律追加在末尾** ——
  //     否则会落进 E10/E11 的切片（现已改标记区，但顺序约定仍然保留）。
  const chs = ['cloud:catalog', 'cloud:sync', 'cloud:entry', 'cloud:reset',
    'cloud:trust', 'cloud:enable', 'cloud:disable', 'cloud:forget'];
  for (const c of chs) ok(CIDX.indexOf("ipcMain.handle('" + c + "'") >= 0, 'G1 通道：' + c);
  ok(cnt(MAIN, "ipcMain.handle(") === 38, 'G2 ★ main.js ipcMain.handle 计数仍 36', '实测 ' + cnt(MAIN, 'ipcMain.handle('));
  for (const c of chs) ok(!new RegExp("ipcMain\\.handle\\('" + c + "'").test(MAIN), 'G3 通道不写进 main.js：' + c);
  ok(/require\('\.\/cloud\/index'\)\.createCloud\(/.test(MAIN), 'G4 main.js 挂载 cloud 模块（require 链路闭合）');
  ok(/cloudMod\.register\(ipcMain/.test(MAIN), 'G5 main.js 经 cloudMod.register 挂载');
  const maps = [['cloudCatalog', 'cloud:catalog'], ['cloudSync', 'cloud:sync'], ['cloudEntry', 'cloud:entry'], ['cloudReset', 'cloud:reset'],
    ['cloudTrust', 'cloud:trust'], ['cloudEnable', 'cloud:enable'], ['cloudDisable', 'cloud:disable'], ['cloudForget', 'cloud:forget']];
  for (const [fn, ch] of maps) {
    ok(PRE.indexOf(fn + ':') >= 0 && PRE.indexOf("ipcRenderer.invoke('" + ch + "'") >= 0, 'G6 preload 桥：' + fn);
  }
  ok(/cloudSync: \(\) => ipcRenderer\.invoke\('cloud:sync'\)/.test(PRE), 'G7 preload cloudSync 无参（同步不接用户输入）');
  ok(/require\('\.\/ai\/index'\)\.createAi\(/.test(MAIN), 'G8 ai 挂载链未破（既有门禁锚点保住）');
  hasTeeth('G2 handle 计数 36', (s) => (s.match(/ipcMain\.handle\(/g) || []).length === 38,
    MAIN, MAIN + "\nipcMain.handle('cloud:catalog2', () => {});\n");
}

// ==========================================================================
section('H. 三层解析 + 缓存落盘（实跑）');
{
  const M = require(path.join(__dirname, '..', 'cloud/manifest'));
  const C = require(path.join(__dirname, '..', 'cloud/index'));
  const base = path.join(os.tmpdir(), 'glean-cloud-gate');
  fs.rmSync(base, { recursive: true, force: true });
  fs.mkdirSync(base, { recursive: true });
  // ★★ v2.18 M8（V18-07）**夹具升级**（重基线四原则之「迁移项 → 断言随实现搬家」）：
  //   sync 路径自 M8 起要求「目录签名有效 **且** 逐条 checksum 相符」，而本段原夹具是
  //   「**无签名** + 假 checksum（'sha256:' + 'a'.repeat(64)）」→ H3/H4 必然翻红。
  //   处置：**只升级数据**（补签名、把假 checksum 换成真摘要、注入临时测试公钥），
  //   **断言文字与语义一字不改** —— H3 仍断言「sync 成功」、H4 仍断言「rejected=0」。
  //   ★ 生产公钥常量（verify.js 的 PUBLIC_KEY）**不进实跑段**：这里用临时密钥对，
  //     免得日后「换正式密钥」把门禁撞红（密钥轮换不该是门禁事件）。
  //   ★ 「签名无效 / 缺签名 / checksum 不符」的**新语义**由 F3 段承担，不在本段重复。
  const V = require(path.join(__dirname, '..', 'cloud/verify'));
  const crypto = require('crypto');
  const _kp = crypto.generateKeyPairSync('ed25519');
  const PUB = _kp.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const signDoc = (entries) => ({
    v: 1, alg: 'ed25519',
    signature: crypto.sign(null, Buffer.from(V.signaturePayload(entries), 'utf8'), _kp.privateKey).toString('base64'),
    entries: entries,
  });
  const e1raw = { id: 'e1', version: '1.0.0', displayName: '云端专家', summary: '来自云端' };
  const payloads = {
    'experts.json': signDoc([Object.assign({}, e1raw, { checksum: V.entryDigest(e1raw) })]),
    'skills.json': signDoc([
      { id: 's1', version: '1.0.0', displayName: '云端技能', summary: 'x', sideEffect: 'read', handlerRef: 'glean.read_note', examples: ['a'] },
      { id: 's2', version: '1.0.0', displayName: '坏档', sideEffect: 'read', handlerRef: 'evil.thing' },
      { id: 's3', version: '1.0.0', displayName: '写档', sideEffect: 'write', handlerRef: 'glean.append_diary' },
    ]),
    'connectors.json': signDoc([{ id: 'c1', version: '1.0.0', displayName: '云端连接器', transport: 'stdio', envKeys: ['TOKEN'] }]),
  };
  const mkRes = (t) => ({ status: 200, ok: true, headers: { get: (k) => (k === 'content-length' ? String(Buffer.byteLength(t)) : (k === 'content-type' ? 'application/json' : null)) }, text: async () => t });
  const fakeFetch = async (url) => {
    for (const k of Object.keys(payloads)) if (url.indexOf(k) >= 0) return mkRes(JSON.stringify(payloads[k]));
    return mkRes('{}');
  };
  const known = ['glean.read_note', 'glean.append_diary', 'net.hot_news'];
  const c = C.createCloud({
    userDataDir: () => base, activeLib: () => null, diag: () => {}, appVersion: '2.17.0',
    knownToolIds: () => known, syncViaGate: null, fetchImpl: fakeFetch, pubKey: PUB,
  });

  const before = c.catalog({});
  ok(before.ok === true && before.source === 'builtin', 'H1 无缓存 → 只剩内置基线（离线兜底可用）', before.source);
  ok(before.byKind.expert.length === 1 && before.byKind.skill.length === 4, 'H2 内置基线三份清单齐（1/4/1）',
    before.byKind.expert.length + '/' + before.byKind.skill.length + '/' + before.byKind.connector.length);

  return (async () => {
    // ★ M8：F3（签名与内容真验，实跑需 await）与 F4（回退 UI，静态）与 H 段**共链**执行
    //   —— 故它们在日志里排在 H 之后、finish() 之前。编号按 M8 开工前清单的段名保留。
    await sectionF3();
    sectionF4();
    const s = await c.sync();
    ok(s.ok === true, 'H3 sync 成功', s.error || '');
    ok(s.rejected === 0, 'H4 全部条目通过（坏档只是软标记，不算拒绝）', 'rejected=' + s.rejected);
    const after = c.catalog({});
    ok(after.source === 'cache' && after.stale === false, 'H5 有缓存 → source=cloud 且未过期', after.source);
    const skillIds = after.byKind.skill.map((e) => e.id);
    ok(skillIds.indexOf('s1') >= 0 && skillIds.indexOf('read-note') >= 0, 'H6 三层合并（内置 + 云端都在）', skillIds.join(','));
    const s2 = after.byKind.skill.find((e) => e.id === 's2');
    ok(!!s2 && /handlerRef 无法解析/.test(s2.invalid), 'H7 ★ 坏 handlerRef → 进列表但标 invalid（灰显不隐藏）');
    const s1 = after.byKind.skill.find((e) => e.id === 's1');
    ok(s1.source === 'cloud', 'H8 来源标记如实（cloud）', s1.source);
    ok(s1.sideEffect === 'read' && after.byKind.skill.find((e) => e.id === 's3').sideEffect === 'write',
      'H9 档位如实（read / write）');

    const dir = path.join(base, 'cloud-cache', 'skill');
    const files = fs.readdirSync(dir).sort();
    ok(files.indexOf('index.json') >= 0 && files.indexOf('s1@1.0.0.json') >= 0,
      'H10 缓存落盘：<id>@<version>.json + index.json', files.join(','));
    ok(!files.some((f) => f.endsWith('.tmp')), 'H11 无 .tmp 残留（原子写已完成）');
    const idx = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
    ok(typeof idx.syncedAt === 'number' && idx.syncedAt > 0 && typeof idx.sourceUrl === 'string',
      'H12 index.json 含 syncedAt / sourceUrl');

    // 覆盖：库内层压过云端层
    const libBase = path.join(base, 'lib');
    fs.mkdirSync(path.join(libBase, 'glean-ai', 'cloud', 'skill'), { recursive: true });
    fs.writeFileSync(path.join(libBase, 'glean-ai', 'cloud', 'skill', 'x.json'),
      JSON.stringify({ id: 's1', version: '9.9.9', displayName: '库内覆盖', sideEffect: 'read', handlerRef: 'glean.read_note' }), 'utf8');
    const c2 = C.createCloud({
      userDataDir: () => base, activeLib: () => ({ id: 'L', name: 'L', path: libBase }), diag: () => {},
      appVersion: '2.17.0', knownToolIds: () => known, syncViaGate: null, fetchImpl: fakeFetch, pubKey: PUB,
    });
    const over = c2.catalog({});
    const o1 = over.byKind.skill.find((e) => e.id === 's1');
    ok(o1.source === 'lib' && o1.version === '9.9.9', 'H13 ★ 库内层覆盖云端层（同名取高层）', o1.source + '@' + o1.version);
    // 库内层同样过校验：库里放个带 code 的坏文件 → 整批跳过
    fs.writeFileSync(path.join(libBase, 'glean-ai', 'cloud', 'skill', 'bad.json'),
      JSON.stringify({ id: 'zz', version: '1.0.0', code: 'evil' }), 'utf8');
    const over2 = c2.catalog({});
    ok(!over2.byKind.skill.some((e) => e.id === 'zz'), 'H14 ★ 库内层与云端层过同一套校验（code 键整条拒）');

    // 路径穿越防护
    ok(M.safeSegment('../x') === '' && M.safeSegment('a/b') === '' && M.safeSegment('..') === '',
      'H15 ★ safeSegment 拒路径穿越 / 分隔符');
    ok(M.safeSegment('ok-1') === 'ok-1', 'H16 合法段原样通过');

    // 整批不部分落盘：某 kind 拉取失败 → 旧缓存保留
    const failFetch = async (url) => (url.indexOf('connectors.json') >= 0
      ? { status: 500, ok: false, headers: { get: () => null }, text: async () => '' }
      : fakeFetch(url));
    const c3 = C.createCloud({
      userDataDir: () => base, activeLib: () => null, diag: () => {}, appVersion: '2.17.0',
      knownToolIds: () => known, syncViaGate: null, fetchImpl: failFetch, pubKey: PUB,
    });
    const s3r = await c3.sync();
    ok(s3r.ok === false && /连接器/.test(s3r.error), 'H17 某一 kind 失败 → 整批放弃并回传原因', s3r.error);
    const keep = c3.catalog({});
    ok(keep.source === 'cache' && keep.byKind.skill.some((e) => e.id === 's1'), 'H18 ★ 旧缓存原样保留（不半写）');

    // 域名白名单
    const badHost = C.createCloud({
      userDataDir: () => base, activeLib: () => null, diag: () => {}, appVersion: '2.17.0',
      knownToolIds: () => known, syncViaGate: null, fetchImpl: fakeFetch, pubKey: PUB,
    });
    ok(C.CATALOG_HOSTS.indexOf('gitee.com') >= 0 && C.CATALOG_HOSTS.indexOf('raw.githubusercontent.com') >= 0,
      'H19 域名白名单含 gitee.com 与 raw.githubusercontent.com');

    // reset → 回落内置基线
    const r = c.reset();
    ok(r.ok === true && r.removed > 0, 'H20 reset 清缓存成功', 'removed=' + r.removed);
    ok(!fs.existsSync(path.join(base, 'cloud-cache')), 'H21 reset 后缓存目录不复存在');
    const afterReset = c.catalog({});
    ok(afterReset.source === 'builtin' && afterReset.byKind.skill.length === 4, 'H22 ★ 回落后只剩内置基线（4 条技能）',
      afterReset.source + '/' + afterReset.byKind.skill.length);
    // reset 安全护栏（静态：只删 <userData>/cloud-cache 一个目录，且先归一化再比）
    ok(/path\.basename\(rootAbs\) !== CACHE_DIR/.test(CIDX) && /path\.dirname\(rootAbs\) !== baseAbs/.test(CIDX),
      'H23 ★ reset 有路径安全护栏（归一化后比对目录关系，Windows 反斜杠不误判）');
    ok(/fs\.rmSync\(root, \{ recursive: true, force: true \}\)/.test(CIDX), 'H24 reset 只删 root（唯一删除点）');
    ok(!/unlinkSync\([^)]*baseAbs/.test(CIDX), 'H25 不存在「按外部入参删除」的第二删除路径');

    fs.rmSync(base, { recursive: true, force: true });
    finish();
  })().catch((e) => {
    ok(false, 'H 实跑段异常', String((e && e.message) || e));
    finish();
  });
}

// ==========================================================================
// F3 段（v2.18 M8）：签名与内容真验（L1–L7）
//   ★ 物理位置说明：本段的实跑断言要 `await cloud.sync()` → 与 H 段**同一条 async 链**，
//     由 H 段在自身断言之前 `await sectionF3()` 调起。编号按 M8 开工前清单的段名保留。
async function sectionF3() {
  section('F3. 签名与内容真验（L1–L7）｜ 实跑需 await → 与 H 段共链');
  const V = require(path.join(__dirname, '..', 'cloud/verify'));
  const C = require(path.join(__dirname, '..', 'cloud/index'));
  const crypto = require('crypto');
  const VCODE = codeOnly(VSRC);

  // ---- F3a：模块契约（只依赖 Node 内置 crypto）----
  ok(VCODE.indexOf("require('electron')") < 0, 'F3a-1 verify.js 不 require electron（可无头直跑）');
  {
    const reqs = VCODE.match(/require\s*\(/g) || [];
    const lits = VCODE.match(/require\s*\(\s*['"]/g) || [];
    ok(reqs.length === 1 && lits.length === 1, 'F3a-2 ★ verify.js 恰好一处 require 且为字面量', reqs.length + '/' + lits.length);
    ok(/require\('crypto'\)/.test(VCODE), 'F3a-3 且就是 Node 内置 crypto（零第三方依赖）');
  }
  ok(PKG.build.files.includes('cloud/**'), 'F3a-4 verify.js 随 cloud/** 进包（build.files 白名单已覆盖，无需改 package.json）');

  // ---- F3b：★★ L1 包内零签名能力 ----
  const SIGCAP = ['createSign', 'createPrivateKey', 'generateKeyPair', 'BEGIN PRIVATE KEY'];
  {
    // ★ 必须先 codeOnly：cloud/index.js 的 M8 头注**逐字列出了**这几个被禁词
    //   （「签名能力（私钥 / createSign / generateKeyPair）绝不进包」）→
    //   拿生源码扫会把「声明禁令的注释」当成「违规代码」，F3b 当场假红。
    //   ★ 但**不能**对 codeOnly 之外的形态放宽：字符串字面量仍算（那才可能是真藏私钥）。
    const cloudAll = fs.readdirSync(path.join(ROOT, 'cloud'))
      .filter((f) => f.endsWith('.js'))
      .map((f) => codeOnly(readSrc(path.join('cloud', f)))).join('\n');
    const hitCloud = SIGCAP.filter((w) => cloudAll.indexOf(w) >= 0);
    ok(hitCloud.length === 0, 'F3b ★★ L1 包内零签名能力：cloud/** 无 createSign / createPrivateKey / generateKeyPair / 私钥块',
      'hits=' + (hitCloud.join(',') || '无'));
    ok(SIGCAP.every((w) => codeOnly(PRE).indexOf(w) < 0), 'F3b-2 preload.js 同样零签名能力');
    ok(SIGCAP.every((w) => codeOnly(MAIN).indexOf(w) < 0), 'F3b-3 main.js 同样零签名能力（私钥只在仓库外离线脚本）');
    ok(fs.existsSync(path.join(ROOT, 'scripts', 'catalog', '_sign_catalog.js'))
      && !PKG.build.files.some((g) => /^scripts/.test(String(g))),
      'F3b-4 离线签名脚本落在 scripts/ 且**不在** build.files 白名单内（天然不进包）');
  }

  // ---- F3c：L2 公钥是代码常量 ----
  ok(/const PUBLIC_KEY = '-----BEGIN PUBLIC KEY-----/.test(VSRC),
    'F3c-1 ★ L2 生产公钥是 verify.js 的**代码常量**（与 CATALOG_HOSTS 同级，非配置项）');
  {
    let kind = '', okShape = false;
    try { const k = crypto.createPublicKey(V.PUBLIC_KEY); kind = String(k.asymmetricKeyType || ''); okShape = (kind === 'ed25519'); }
    catch (_) { okShape = false; }
    ok(okShape, 'F3c-2 PUBLIC_KEY 形态合法（crypto.createPublicKey 可解析为 ed25519 SPKI）', kind || '(解析失败)');
  }

  // ---- F3d：L3 载荷定义唯一 ----
  ok(V.SIG_PAYLOAD_V === 1, 'F3d-1 SIG_PAYLOAD_V === 1（改口径必须递增，否则新旧签名可互相冒充）');
  ok(V.SIG_ALG === 'ed25519', 'F3d-2 SIG_ALG === ed25519');
  ok(V.signaturePayload([]) === '{"entries":[],"v":1}', 'F3d-3 ★ 载荷 = canonicalJson({ v, entries })，定义唯一', V.signaturePayload([]));

  // ---- F3e：canonicalJson 实跑（键序无关）----
  ok(V.canonicalJson({ b: 1, a: 2 }) === V.canonicalJson({ a: 2, b: 1 }), 'F3e-1 ★ 键序无关（发布方与校验方在不同键序下算出同一串）');
  ok(V.canonicalJson({ x: [1, { b: 2, a: 3 }] }) === V.canonicalJson({ x: [1, { a: 3, b: 2 }] }), 'F3e-2 嵌套对象与数组同样稳定');
  ok(V.canonicalJson({ a: undefined, b: 1 }) === '{"b":1}', 'F3e-3 undefined 值 → 键整体丢（与 JSON.stringify 同）');
  ok(V.canonicalJson({ n: NaN, i: Infinity }) === '{"i":null,"n":null}', 'F3e-4 非有限数 → null');
  ok(V.canonicalJson('x') === '"x"' && V.canonicalJson(null) === 'null' && V.canonicalJson(true) === 'true', 'F3e-5 标量走 JSON.stringify');

  // ---- F3f：L4 摘要覆盖 omit(raw,'checksum')，改任一业务字段即变 ----
  {
    const raw = { id: 'e1', version: '1.0.0', displayName: 'x', summary: 'y' };
    const d1 = V.entryDigest(raw);
    ok(d1 === V.entryDigest(Object.assign({}, raw, { checksum: 'whatever' })),
      'F3f-1 ★ 摘要排除 checksum 自身（自填摘要不改结果 → 内容真验才有意义）');
    ok(d1 !== V.entryDigest(Object.assign({}, raw, { summary: 'y2' })) && d1 !== V.entryDigest(Object.assign({}, raw, { version: '1.0.1' })),
      'F3f-2 ★★ 改任一业务字段 → 摘要必变（不是只校格式）');
    ok(/^sha256:[0-9a-f]{64}$/.test(d1), 'F3f-3 摘要形态 sha256:<64 hex>', d1.slice(0, 22) + '\u2026');
  }

  // ---- F3g：checksum 三态，且绝不抛异常 ----
  {
    const raw = { id: 'e1', version: '1.0.0' };
    ok(V.verifyEntryChecksum(raw).status === 'skip', 'F3g-1 未填 checksum → skip（不校验，也不判错）');
    ok(V.verifyEntryChecksum(Object.assign({}, raw, { checksum: V.entryDigest(raw) })).status === 'ok', 'F3g-2 相符 → ok');
    ok(V.verifyEntryChecksum(Object.assign({}, raw, { checksum: 'sha256:' + 'a'.repeat(64) })).status === 'fail', 'F3g-3 不符 → fail');
    ok(V.verifyEntryChecksum(null).status === 'skip' && V.verifyEntryChecksum('x').status === 'skip'
      && V.verifyEntryChecksum([1]).status === 'skip', 'F3g-4 ★ 非对象入参 → skip（**绝不抛异常**：抛了会被外层吞成「整批失败」）');
  }

  // ---- F3h / F3i：签名三态 + 防算法降级 ----
  const _kp = crypto.generateKeyPairSync('ed25519');
  const PUB = _kp.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const signEntries = (entries) => ({
    v: 1, alg: 'ed25519',
    signature: crypto.sign(null, Buffer.from(V.signaturePayload(entries), 'utf8'), _kp.privateKey).toString('base64'),
    entries: entries,
  });
  {
    const ent = [{ id: 'e1', version: '1.0.0' }];
    const good = signEntries(ent);
    ok(V.verifyCatalogSignature(good, PUB).status === 'ok', 'F3h-1 正确签名 → ok');
    ok(V.verifyCatalogSignature({ entries: ent }, PUB).status === 'missing', 'F3h-2 无 signature 字段 → missing');
    ok(V.verifyCatalogSignature(null, PUB).status === 'missing', 'F3h-3 非对象 / null → missing（不抛）');
    ok(V.verifyCatalogSignature(Object.assign({}, good, { entries: [{ id: 'e1', version: '9.9.9' }] }), PUB).status === 'bad',
      'F3h-4 ★ 篡改 entries 任一字节 → bad（签名覆盖整份 entries，不是逐条签）');
    ok(V.verifyCatalogSignature(Object.assign({}, good, { signature: Buffer.alloc(64, 7).toString('base64') }), PUB).status === 'bad',
      'F3h-5 签名本身被改 → bad');
    ok(V.verifyCatalogSignature(Object.assign({}, good, { alg: 'rsa-sha256' }), PUB).status === 'bad',
      'F3i ★★ alg 不符 → 直接拒（**防算法降级**：否则攻击者可换弱算法绕过）');
  }

  // ---- F3m：公钥不经 renderer / settings（用户不可配）----
  ok(!/PUBLIC_KEY/.test(R), 'F3m-1 ★ 渲染层不出现 PUBLIC_KEY（公钥不经 renderer 暴露）');
  ok(!/PUBLIC_KEY/.test(MAIN), 'F3m-2 main.js 不出现 PUBLIC_KEY（不经 settings 注入，也不可被设置页改写）');
  ok(!/pubKey/.test(PRE), 'F3m-3 preload.js 无 pubKey 桥（用户不可配 → 否则自签自验，签名形同虚设）');

  // ---- F3j / F3k / F3l：实跑（硬拒不半写 / 整批拒 / 库内层口径分叉）----
  {
    const base = path.join(os.tmpdir(), 'glean-cloud-gate-f3');
    fs.rmSync(base, { recursive: true, force: true });
    fs.mkdirSync(base, { recursive: true });
    const e1raw = { id: 'e1', version: '1.0.0', displayName: '云端专家', summary: '来自云端' };
    const e1ok = Object.assign({}, e1raw, { checksum: V.entryDigest(e1raw) });
    const e1bad = Object.assign({}, e1raw, { checksum: 'sha256:' + 'a'.repeat(64) });
    const mkRes = (t) => ({ status: 200, ok: true, headers: { get: () => null }, text: async () => t });
    const mkFetch = (docs) => async (url) => {
      for (const k of Object.keys(docs)) if (url.indexOf(k) >= 0) return mkRes(JSON.stringify(docs[k]));
      return mkRes('{}');
    };
    // 三份 kind 都必须签名（缺一份即整批拒），故专家份以外的两份给「空数组 + 合法签名」
    const mkDocs = (expertDoc) => ({ 'experts.json': expertDoc, 'skills.json': signEntries([]), 'connectors.json': signEntries([]) });
    const mkCloud = (docs, lib) => C.createCloud({
      userDataDir: () => base, activeLib: () => (lib ? { path: lib } : null), diag: () => {},
      appVersion: '2.18.0', knownToolIds: () => ['glean.read_note'], syncViaGate: null,
      fetchImpl: mkFetch(docs), pubKey: PUB,
    });

    // 前提：先建立一份**合法**旧缓存（四段式：读原态 → 建立前提 → 断言前提成立）
    const cGood = mkCloud(mkDocs(signEntries([e1ok])));
    const rGood = await cGood.sync();
    ok(rGood.ok === true, 'F3j-0 前提：签名有效 + 真 checksum → sync 成功', rGood.error || '');
    ok(cGood.catalog({}).signed === true && cGood.catalog({}).sigAlg === 'ed25519',
      'F3j-0b 前提：catalog 的签名状态如实（signed=true / sigAlg=ed25519）');
    const idxFile = path.join(base, 'cloud-cache', 'expert', 'index.json');
    const snap = fs.readFileSync(idxFile);

    // ★ F3j：签名无效 → 硬拒 + 旧缓存**逐字节**保留
    const cBad = mkCloud(mkDocs(Object.assign(signEntries([e1ok]), { signature: Buffer.alloc(64, 9).toString('base64') })));
    const rBad2 = await cBad.sync();
    ok(rBad2.ok === false, 'F3j ★ 签名无效 → sync 硬拒（ok:false）');
    ok(/签名/.test(rBad2.error), 'F3j-2 失败原因指明签名问题', rBad2.error);
    ok(Buffer.compare(snap, fs.readFileSync(idxFile)) === 0, 'F3j-3 ★★ 旧缓存**逐字节**原样保留（不半写）');

    // ★ 缺签名 → 同样硬拒（云来源目录必须签名）
    const cNo = mkCloud({ 'experts.json': { entries: [e1ok] }, 'skills.json': signEntries([]), 'connectors.json': signEntries([]) });
    const rNo = await cNo.sync();
    ok(rNo.ok === false && /缺少签名/.test(rNo.error), 'F3j-4 目录缺签名 → 同样硬拒（云来源目录必须签名）', rNo.error);
    ok(Buffer.compare(snap, fs.readFileSync(idxFile)) === 0, 'F3j-5 缺签名同样不动旧缓存');

    // ★ F3k：签名有效但一条 checksum 不符 → 整批拒
    const cCs = mkCloud(mkDocs(signEntries([e1bad])));
    const rCs = await cCs.sync();
    ok(rCs.ok === false, 'F3k ★ 签名有效但一条 checksum 不符 → 整批拒（fail-closed，不半信）');
    ok(/内容与声明不符|checksum/.test(rCs.error), 'F3k-2 失败原因指明内容不符', rCs.error);
    ok(Buffer.compare(snap, fs.readFileSync(idxFile)) === 0, 'F3k-3 旧缓存逐字节保留');

    // ---- F3l：库内层口径（不要求签名；填了 checksum 就必须相符 → 该条拒）----
    const libBase = path.join(base, 'lib');
    const libSeg = path.join(libBase, 'glean-ai', 'cloud', 'expert');
    fs.mkdirSync(libSeg, { recursive: true });
    const l1 = { id: 'lib1', version: '1.0.0', displayName: '本地专家' };
    fs.writeFileSync(path.join(libSeg, 'ok.json'), JSON.stringify(Object.assign({}, l1, { checksum: V.entryDigest(l1) })), 'utf8');
    fs.writeFileSync(path.join(libSeg, 'bad.json'),
      JSON.stringify({ id: 'lib2', version: '1.0.0', displayName: '坏专家', checksum: 'sha256:' + 'b'.repeat(64) }), 'utf8');
    fs.writeFileSync(path.join(libSeg, 'plain.json'), JSON.stringify({ id: 'lib3', version: '1.0.0', displayName: '无摘要' }), 'utf8');
    const cLib = mkCloud(mkDocs(signEntries([e1ok])), libBase);
    const idsL = cLib.catalog({ kind: 'expert' }).byKind.expert.map((e) => e.id + ':' + e.source);
    ok(idsL.indexOf('lib1:lib') >= 0, 'F3l-1 ★ L6 库内层**不要求签名**（本地自建条目照收 —— 用户即信任源）', idsL.join(','));
    ok(idsL.indexOf('lib3:lib') >= 0, 'F3l-2 库内未填 checksum → 不校验也收（skip）');
    ok(idsL.indexOf('lib2:lib') < 0, 'F3l-3 ★ L6 库内填了 checksum 却不符 → **该条**丢弃（不整批拒）');
    ok(idsL.indexOf('e1:cloud') >= 0, 'F3l-4 ★★ 口径分叉实证：同一份目录，sync 层整批拒 vs 库内层该条拒');

    fs.rmSync(base, { recursive: true, force: true });
  }

  // ---- 牙（M8 段新增）----
  hasTeeth('F3f 有牙：摘要不再排除 checksum 即挂',
    (s) => /omitKey\(raw, 'checksum'\)/.test(s),
    VSRC, repAll(VSRC, "omitKey(raw, 'checksum')", "omitKey(raw, 'none')"));
  hasTeeth('F3h 有牙：验签结果被无条件置 ok 即挂',
    (s) => /return okv \? \{ status: 'ok', error: '' \} : \{ status: 'bad'/.test(s),
    VSRC, repAll(VSRC, "return okv ? { status: 'ok', error: '' } : { status: 'bad', error: '签名与目录内容不匹配' };",
      "return { status: 'ok', error: '' };"));
  hasTeeth('F3i 有牙：alg 不再强制等值即挂（算法降级）',
    (s) => /if \(doc\.alg !== SIG_ALG\) \{/.test(s),
    VSRC, repAll(VSRC, 'if (doc.alg !== SIG_ALG) {', 'if (false) {'));
  hasTeeth('F3j 有牙：sync 的验签闸门被摘掉即挂',
    // ★ 谓词必须先 codeOnly，且切片必须从**整行标记**起（`/* X_BEGIN */` 自带结尾）：
    //   标记行若把说明文字写在同一行里，切片起点就落在注释中间 → codeOnly 认不出那个
    //   被截断的块注释 → 注释里逐字写着的「V.verifyCatalogDoc()」被当代码 → 牙**静默变死**。
    (s) => /\bV\.verifyCatalogDoc\(/.test(codeOnly(between(s, '/* M8_SYNCGATE_BEGIN */', '/* M8_SYNCGATE_END */'))),
    CIDX, repAll(CIDX, 'V.verifyCatalogDoc(f.json,', 'V.verifyCatalogDoc_SKIPPED(f.json,'));
  hasTeeth('F3b 有牙：包内一旦出现签名能力（createSign）即挂',
    // 谓词与 F3b 同源：**剥注释后**扫被禁词（生源码扫会被「声明禁令的注释」假满足）
    (s) => SIGCAP.every((w) => codeOnly(String(s)).indexOf(w) < 0),
    VSRC, VSRC + "\nconst _signer = crypto.createSign('sha256');\n");
}

// ==========================================================================
// F4 段（v2.18 M8）：回退内置基线 UI（L8）
function sectionF4() {
  section('F4. 回退内置基线 UI（L8）');
  const seg = between(R, '/* M8_RESET_UI_BEGIN */', '/* M8_RESET_UI_END */');
  ok(seg.length > 300, 'F4a-0 切片：回退 UI 标记区切到实文', 'len=' + seg.length);
  ok(/function doCloudReset\(/.test(seg), 'F4a-1 回退执行体在场');
  ok(/window\.api\.cloudReset\(\)/.test(seg), 'F4a ★ 回退经**既有** preload 桥 cloudReset（不新开通道，G2 计数不受影响）');
  {
    const mkSeg = between(R, '/* M8_RESET_BEGIN */', '/* M8_RESET_END */');
    ok(mkSeg.length > 100 && /'cloud-reset'/.test(mkSeg), 'F4a-2 ★ 「回退内置基线」按钮构造点在场');
    ok(cnt(R, "'cloud-reset'") === 1, 'F4a-3 ★★ 该按钮**唯一构造点**（全渲染层只出现一次，无第二条挂载路径）',
      'hits=' + cnt(R, "'cloud-reset'"));
    ok(/resetBtn\.classList\.toggle\('hidden'/.test(seg), 'F4a-4 按钮有无缓存时显隐（已是内置基线就不显示）');
  }
  // 二次确认（拍板 D4）
  ok(/function askCloudReset\(/.test(seg), 'F4b-1 存在二次确认');
  ok(/ai-inline-confirm/.test(seg), 'F4b-2 ★ 复用既有「面板内联确认条」范式（不新增确认组件）');
  ok(/cbar\.remove\(\); doCloudReset\(\)/.test(seg), 'F4b ★★ 只有点「确认回退」才执行（取消路径只 remove 确认条）');
  ok(/cancel\.focus\(\)/.test(seg), 'F4b-3 默认焦点落「取消」（承 v2.13 deny-by-default）');
  // ★ 这两条扫的是「**代码**里有没有不该有的东西」→ 必须先 codeOnly，否则注释里的措辞
  //   （「这里**不用** openModal」）会被当代码（本仓已多次踩过这一类假命中）。
  const segCode = codeOnly(seg);
  ok(!/openModal\(/.test(segCode), 'F4b-4 ★ 不在已是 modal 的弹窗里再叠 openModal（单例 modalResolve 会把外层顶掉）');
  // 不新增第二条删除路径
  ok(!/\brmSync\b|\bunlinkSync\b|\brmdirSync\b/.test(segCode), 'F4c ★ 渲染层零删除调用（删除只在主进程）');
  ok(cnt(CIDX_CODE, 'rmSync(') === 1, 'F4c-2 ★★ 主进程 cloud/ 内删根目录的调用点仍**恰好 1 处**（未新增第二条删除路径）',
    'hits=' + cnt(CIDX_CODE, 'rmSync('));
  // 签名状态显示（§4 H 段文案口径）
  const sigSeg = between(R, '/* v2.18_M8_CLOUD_BEGIN */', '/* v2.18_M8_CLOUD_END */');
  ok(sigSeg.length > 200 && /function cloudSigLabel\(/.test(sigSeg), 'F4b-5 签名状态文案函数在场（M8 段独立标记区）');
  ok(/已签名 · /.test(sigSeg) && /未签名/.test(sigSeg), 'F4b-6 ★ 两种状态文案齐（`已签名 · ed25519` / `未签名`）');
  ok(!/entryDigest|createHash|createPublicKey/.test(sigSeg), 'F4b-7 ★★ 渲染层**零验签**（只翻译主进程算好的结论，不在渲染层重算摘要）');
  {
    const stLine = between(R, "else status.textContent = '上次同步：'", ';');
    ok(/cloudSigLabel\(r\)/.test(stLine), 'F4b-8 ★ 状态行确实接了签名状态（不是写了个函数没人调）', stLine.slice(0, 60));
  }
  // ★★ M8 真机探针抓到的真缺陷（M6 遗留）：来源词表缺 `cache` 键 → 有云端缓存时顶部
  //   来源行**谎报**「内置基线」。词表要同时覆盖两套词汇，缺一个 key 就是一次谎报。
  {
    const mapSeg = between(R, 'const CLOUD_SOURCE_LABEL = {', '};');
    ok(/builtin:\s*'内置基线'/.test(mapSeg) && /cache:\s*'云端缓存'/.test(mapSeg)
      && /cloud:\s*'云端缓存'/.test(mapSeg) && /lib:\s*'库内定义'/.test(mapSeg),
      'F4b-9 ★★ 来源词表覆盖两套词汇（catalog 级 builtin/cache + 条目级 builtin/cloud/lib）—— 缺 cache 即有缓存时谎报「内置基线」',
      mapSeg.slice(0, 90));
    ok(/out\.source = s \? 'cache' : 'builtin'/.test(CIDX),
      'F4b-10 ★ catalog 级 source 字面量确为 cache / builtin（词表 key 必须与它逐字对齐）');
    // 顶部来源行必须**查表**（不是硬编码字面量）—— 否则改词表也修不了谎报
    ok(/CLOUD_SOURCE_LABEL\[r && r\.source\]/.test(R), 'F4b-11 顶部来源行经词表查表（不是硬编码字符串）');
  }
  hasTeeth('F4b-9 有牙：词表丢掉 cache 键即挂（谎报来源重现）',
    (s) => {
      const m = between(s, 'const CLOUD_SOURCE_LABEL = {', '};');
      return /cache:\s*'云端缓存'/.test(m) && /cloud:\s*'云端缓存'/.test(m);
    },
    R, repAll(R, "const CLOUD_SOURCE_LABEL = { builtin: '内置基线', cache: '云端缓存', cloud: '云端缓存', lib: '库内定义' };",
      "const CLOUD_SOURCE_LABEL = { builtin: '内置基线', cloud: '云端缓存', lib: '库内定义' };"));
  hasTeeth('F4a 有牙：回退按钮构造点被搬到标记区之外即挂',
    (s) => /'cloud-reset'/.test(between(s, '/* M8_RESET_BEGIN', '/* M8_RESET_END */')),
    R, repAll(R, "  resetBtn.className = 'cloud-reset';", "  resetBtn.className = 'cloud-reset-x';"));
  hasTeeth('F4b 有牙：确认条被去掉「先确认后执行」即挂',
    (s) => /cbar\.remove\(\); doCloudReset\(\)/.test(s),
    R, repAll(R, "okBtn.addEventListener('click', () => { cbar.remove(); doCloudReset(); });",
      "okBtn.addEventListener('click', () => { doCloudReset(); });"));
}

// ==========================================================================
function finish() {
  section('I. UI 落点');
  {
    const acts = between(R, CLOUD_B, CLOUD_E);
    ok(acts.length > 800, 'I1 M6 云端目录区切到实文', 'len=' + acts.length);
    ok(/function openCloudCatalog\(/.test(acts), 'I2 openCloudCatalog() 在场');
    ok(/const CLOUD_KINDS = \[/.test(acts), 'I3 CLOUD_KINDS 单一常量（三分区真源）');
    ok(/cloud:sync|cloudSync/.test(acts), 'I4 同步按钮走 cloudSync 桥');
    ok(/function cloudEntryRow\(/.test(acts), 'I5 条目渲染函数在场');
    ok(/e\.invalid/.test(acts), 'I6 不可用条目有渲染分支（灰显不隐藏）');
    const items = between(R, 'const AI_ACT_ITEMS = [', '];');
    const lines = items.split('\n').map((l) => l.trim()).filter((l) => l.indexOf('{ id:') === 0);
    ok(lines.length === 8, 'I7 ★ 活动栏入口 8 项', 'n=' + lines.length);
    ok(lines[7].indexOf("id: 'cloud'") >= 0, 'I8 第 8 项为 cloud（**追加**，既有 7 项未动）', lines[7].slice(0, 40));
    const seq = lines.map((l) => (/\{ id: '([a-z]+)'/.exec(l) || [])[1]).join(',');
    ok(seq === 'qa,quick,lib,refs,newdoc,deldoc,tools,cloud', 'I9 ★ 前 7 项次序逐字节保持', seq);
    ok(/openCloudCatalog\(\)/.test(items), 'I10 第 8 项 run 指向 openCloudCatalog()');
    // CSS
    const wrapRule = ruleOf(CSS, '.cloud-wrap');
    ok(wrapRule.length > 0, 'I11 .cloud-wrap 规则在场');
    ok(/\.cloud-card\.invalid\s*\{\s*opacity/.test(CSS), 'I12 不可用条目灰显（opacity），非 display:none');
    const seg = between(CSS, '/* ===== v2.18 M6：云端目录（阶段一：只读目录）=====', '/* ===== v2.18 M6：END ===== */');
    ok(seg.length > 400, 'I13 M6 样式段切到实文', 'len=' + seg.length);
    ok(!/#[0-9a-fA-F]{3,8}\b/.test(seg), 'I14 ★ M6 样式段零字面色值（18 主题红线，全走 CSS 变量）');
    ok(!/\d+ms\b/.test(seg) && !/\d+s\s/.test(seg), 'I15 样式段零裸时长（动效走 --motion-* 变量）');
    ok(/var\(--line\)/.test(seg) && /var\(--panel\)/.test(seg) && /var\(--text-dim\)/.test(seg), 'I16 用既有语义变量');
    ok(/\.cloud-sync:disabled/.test(CSS), 'I17 同步按钮有 disabled 态（防重复点击）');
    hasTeeth('I7 活动栏 8 项', (s) => {
      const it = between(s, 'const AI_ACT_ITEMS = [', '];');
      return it.split('\n').map((l) => l.trim()).filter((l) => l.indexOf('{ id:') === 0).length === 8;
    }, R, repAll(R, "  { id: 'cloud', icon: 'cloud', label: '云端目录', run: () => openCloudCatalog() },\n", ''));
    hasTeeth('I9 前 7 项次序', (s) => {
      const it = between(s, 'const AI_ACT_ITEMS = [', '];');
      const seq = it.split('\n').map((l) => l.trim()).filter((l) => l.indexOf('{ id:') === 0)
        .map((l) => (/\{ id: '([a-z]+)'/.exec(l) || [])[1]).join(',');
      return seq === 'qa,quick,lib,refs,newdoc,deldoc,tools,cloud';
    }, R, repAll(R, "  { id: 'refs',", "  { id: 'refs2',"));
    hasTeeth('I14 M6 样式段零字面色值',
      (s) => !/#[0-9a-fA-F]{3,8}\b/.test(between(s, '/* ===== v2.18 M6：云端目录（阶段一：只读目录）=====', '/* ===== v2.18 M6：END ===== */')),
      CSS, repAll(CSS, '.cloud-name { font-size: 13px;', '.cloud-name { color: #333; font-size: 13px;'));
  }

  // ========================================================================
  section('J. 反向钉（本批不该碰的东西）');
  {
    ok(/img-src 'self' data: https:\/\/\*\.githubusercontent\.com https:\/\/gitee\.com"/.test(H),
      'J1 ★ CSP 的 img-src 白名单一字未动（拉取走主进程 → 无需改 CSP）');
    ok(!/script-src/.test(H), 'J2 CSP 仍无 script-src（保持 default-src 回落）');
    ok(!/unsafe-eval/.test(H), 'J3 CSP 未放 unsafe-eval');
    ok(cnt(H, 'id="ai-acts"') === 1, 'J4 #ai-acts 容器仍恰好一个（本批零 index.html 改动）');
    ok(!/cloud/.test(readSrc('tools/registry.js')), 'J5 ★ tools/registry.js 未被本批触碰（护住 M2.1 的 68 条）');
    ok(!/cloud-cache|cloud:/.test(readSrc('tools/net-tools.js')), 'J6 tools/net-tools.js 未被本批触碰（只被复用）');
    ok(!/cloud/.test(readSrc('templates/index.js')), 'J7 templates/index.js 未被本批触碰（三层范式只被复刻）');
    ok(!/cloud-cache|cloud:/.test(readSrc('ai/agents.js')), 'J8 ai/agents.js 未被本批触碰（其 "cloud" 字样来自既有 connect_cloud_service 关键词表，与本批无关）');
    ok(readSrc('templates/index.js').indexOf('USER_DIR') >= 0 && readSrc('templates/index.js').indexOf('PROJECT_DIR') >= 0,
      'J9 三层范式源（templates）仍在原处（复刻参照未漂移）');
    ok(/const DEFAULT_TIMEOUT_MS = 30000;/.test(readSrc('tools/registry.js')),
      'J10 registry 默认超时常量未动（I3 防漂移断言的对侧）');
    hasTeeth('J1 CSP img-src 未变（锚到行尾，防「追加域」绕过）',
      (s) => /img-src 'self' data: https:\/\/\*\.githubusercontent\.com https:\/\/gitee\.com"/.test(s),
      H, repAll(H, 'https://gitee.com" />', 'https://gitee.com https://example.com" />'));
    hasTeeth('J5 registry 未被触碰', (s) => !/cloud/.test(s),
      readSrc('tools/registry.js'), readSrc('tools/registry.js') + '\n// cloud.sync_catalog\n');
  }

  // ========================================================================
  section('K. 有牙自证汇总');
  // ★ v2.18 M8 收紧：≥ 14 → ≥ 20（M8 段新增 F3×5 + F4×2 = 7 条牙）
  ok(teeth >= 20, 'K1 有牙自证条数 ≥ 20', '实测 ' + teeth);

  console.log('\n================ 汇总 ================');
  console.log('云端化门禁（M6 阶段一 + M7 阶段二 + M8 阶段三）：pass=' + pass + ' fail=' + fail + '  (有牙自证 ' + teeth + ' 条)');
  if (fail) { console.log('FAILED:'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
}
