/* ============================================================================
 * _check_v218_cloud.js —— v2.18 云端化专项门禁
 *   · M6（V18-05）阶段一：只读目录
 *   · M7（V18-06）阶段二：条目信任层（启用 / 停用 / 忘掉全部）+ 接审批闸门
 *
 * ★ 归属说明：M7 未新建 `_check_v218_m7.js`，而是**合并入本文件**（一个特性一个门禁）。
 *   理由：M7 是 M6 同一特性的阶段二，断言同源（同一批 `cloud/` 切片、同一组常量），
 *   拆文件只会复制 hasTeeth/section 样板，并新增「跨门禁文件共锚不覆盖」（已知规范缺项）
 *   的暴露面。偏离已在 M7 交付包 §8 登记（含 全量 54→55 预期未兑现 的原因）。
 *
 * 覆盖（docs/v2.18/v2.18 M6 V18-05 云端目录 细化方案.md +
 *       docs/v2.18/v2.18 M7 V18-06 开工前门禁影响清单.md）：
 *   A 模块契约（cloud/ 三文件 / 纯函数零 IO / 内置基线纯数据）
 *   B R1 零代码下发（codeOnly 扫 eval / new Function / 动态 import / 变量 require）
 *   C R1 字段白名单 + 危险键整条拒（实跑）
 *   D R1 handlerRef 可解析性（实跑：命中 / 未命中 / 非 Set 保守拒 / 非法前缀）
 *   E R2 联网唯一路径 + network 档 + 未注入闸门即 fail-closed
 *   F R3 独立命名空间（cloudTrust 与 mcpGrants 分开）+ M7：唯一写入点反向钉 +
 *     页面发起执行的**终态事件生产者成对**（call / await / denied / result，M6 遗留缺陷补钉）
 *   G 通道与计数（8 通道 / preload 8 桥 / main.js handle 仍 33 / build.files 含 cloud/**）
 *   H 三层解析 + 缓存落盘（实跑：内置 → 云端覆盖 → reset 回内置；原子写；拒路径穿越）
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

const ROOT = __dirname;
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
section('A. 模块契约（cloud/ 三文件）');
{
  for (const f of ['cloud/manifest.js', 'cloud/builtin.js', 'cloud/index.js']) {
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
  const M = require('./cloud/manifest');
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
  const M = require('./cloud/manifest');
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
  ok(cnt(MAIN, "ipcMain.handle(") === 33, 'G2 ★ main.js ipcMain.handle 计数仍 33', '实测 ' + cnt(MAIN, 'ipcMain.handle('));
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
  hasTeeth('G2 handle 计数 33', (s) => (s.match(/ipcMain\.handle\(/g) || []).length === 33,
    MAIN, MAIN + "\nipcMain.handle('cloud:catalog2', () => {});\n");
}

// ==========================================================================
section('H. 三层解析 + 缓存落盘（实跑）');
{
  const M = require('./cloud/manifest');
  const C = require('./cloud/index');
  const base = path.join(os.tmpdir(), 'glean-cloud-gate');
  fs.rmSync(base, { recursive: true, force: true });
  fs.mkdirSync(base, { recursive: true });
  const sha = 'sha256:' + 'a'.repeat(64);
  const payloads = {
    'experts.json': { entries: [{ id: 'e1', version: '1.0.0', displayName: '云端专家', summary: '来自云端', checksum: sha }] },
    'skills.json': { entries: [
      { id: 's1', version: '1.0.0', displayName: '云端技能', summary: 'x', sideEffect: 'read', handlerRef: 'glean.read_note', examples: ['a'] },
      { id: 's2', version: '1.0.0', displayName: '坏档', sideEffect: 'read', handlerRef: 'evil.thing' },
      { id: 's3', version: '1.0.0', displayName: '写档', sideEffect: 'write', handlerRef: 'glean.append_diary' },
    ] },
    'connectors.json': { entries: [{ id: 'c1', version: '1.0.0', displayName: '云端连接器', transport: 'stdio', envKeys: ['TOKEN'] }] },
  };
  const mkRes = (t) => ({ status: 200, ok: true, headers: { get: (k) => (k === 'content-length' ? String(Buffer.byteLength(t)) : (k === 'content-type' ? 'application/json' : null)) }, text: async () => t });
  const fakeFetch = async (url) => {
    for (const k of Object.keys(payloads)) if (url.indexOf(k) >= 0) return mkRes(JSON.stringify(payloads[k]));
    return mkRes('{}');
  };
  const known = ['glean.read_note', 'glean.append_diary', 'net.hot_news'];
  const c = C.createCloud({
    userDataDir: () => base, activeLib: () => null, diag: () => {}, appVersion: '2.17.0',
    knownToolIds: () => known, syncViaGate: null, fetchImpl: fakeFetch,
  });

  const before = c.catalog({});
  ok(before.ok === true && before.source === 'builtin', 'H1 无缓存 → 只剩内置基线（离线兜底可用）', before.source);
  ok(before.byKind.expert.length === 1 && before.byKind.skill.length === 4, 'H2 内置基线三份清单齐（1/4/1）',
    before.byKind.expert.length + '/' + before.byKind.skill.length + '/' + before.byKind.connector.length);

  return (async () => {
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
      appVersion: '2.17.0', knownToolIds: () => known, syncViaGate: null, fetchImpl: fakeFetch,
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
      knownToolIds: () => known, syncViaGate: null, fetchImpl: failFetch,
    });
    const s3r = await c3.sync();
    ok(s3r.ok === false && /连接器/.test(s3r.error), 'H17 某一 kind 失败 → 整批放弃并回传原因', s3r.error);
    const keep = c3.catalog({});
    ok(keep.source === 'cache' && keep.byKind.skill.some((e) => e.id === 's1'), 'H18 ★ 旧缓存原样保留（不半写）');

    // 域名白名单
    const badHost = C.createCloud({
      userDataDir: () => base, activeLib: () => null, diag: () => {}, appVersion: '2.17.0',
      knownToolIds: () => known, syncViaGate: null, fetchImpl: fakeFetch,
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
    }, R, repAll(R, "  { id: 'cloud', icon: '\\u2601', label: '云端目录', run: () => openCloudCatalog() },\n", ''));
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
  ok(teeth >= 14, 'K1 有牙自证条数 ≥ 14', '实测 ' + teeth);

  console.log('\n================ 汇总 ================');
  console.log('云端化门禁（M6 阶段一 + M7 阶段二）：pass=' + pass + ' fail=' + fail + '  (有牙自证 ' + teeth + ' 条)');
  if (fail) { console.log('FAILED:'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
}
