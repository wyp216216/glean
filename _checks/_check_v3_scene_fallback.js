/* ============================================================================
 * _check_v3_scene_fallback.js —— v3.0.0 批 1「场景地基」T-03 专项门禁（REQ-2003 三层回退）
 *
 * 覆盖（对应开工包批 1 T-03 验收标准 + 基线 §3.6 三层回退）：
 *   A  解析器单点出口：resolveSceneValue(libId, key) 唯一定义（批 3 场景差异接线全部走这里，
 *      禁止第二套解析）；normalizeSceneOverrides() 形状守卫 + 逐键白名单（只存合法 diff）
 *   B  三层优先级（沙箱实跑，每层缺席分支各一条）：
 *      ① override（settings.sceneOverrides[libId][key]，值非法视同缺席）
 *      ② 库级场景默认（SCENE_DEFS[normalizeSceneKey(库.scene)][key]）
 *      ③ 全局默认（代码内置 = 日常记录 SCENE_DEFS.daily[key]，基线 §3.6）
 *      全部缺席（collapse 未拍板为 null）→ null（调用方自行兜底，不接管）
 *   C  override 只存 diff：非法键/值剔除、空库条目删除、首行判空（防 Number(null)===0 类坑）
 *   D  写盘只走 persist()：init 调用点「有变化才 persist」；区体零 setTimeout/saveTimer
 *      （_check_v219_b8.js:69 反向钉同口径）；主进程 loadSettings 形状守卫（照 cloudTrust 范式）
 *   E  有牙自证（4 处，变异锚全部为本批新增字符串，无共锚）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v3_scene_fallback.js）。
 *   B/C 段沙箱：SCENE_DEFS 标记区 + RESOLVE 标记区拼接后 new Function(settings, libraries, body)
 *   ——区体自包含（不触 DOM / window），实跑即真值。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
// ★ 换行归一（v3.0 外壳批次统一修）：renderer.js 是 **CRLF**，而本仓所有跨行切片锚都写成 '\n}\n' 这种 LF 形式。
//   indexOf 在 CRLF 里永远找不到 → region() 的「找不到 end 就切到文件尾」兜底会把**后面的函数**整片框进来，
//   谓词就判到邻居代码上。实测代价：新增一个排在后面的函数，就会让前面已有的牙集体失效
//   （pristine=true/mutated=true 假绿）。统一成 LF 后切片才真的只切目标函数。
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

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
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
function regionRaw(src, begin, end) {
  const i = src.indexOf(begin);
  if (i < 0) return '';
  const j = src.indexOf(end, i + begin.length);
  return src.slice(i + begin.length, j < 0 ? src.length : j);
}
function region(src, begin, end) { return codeOnly(regionRaw(src, begin, end)); }
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const R = readSrc('renderer.js');
const RNC = codeOnly(R);
const M = codeOnly(readSrc('main.js'));

const SB = '/* V3_SCENE_DEFS_BEGIN */';
const SE = '/* V3_SCENE_DEFS_END */';
const RB = '/* V3_SCENE_RESOLVE_BEGIN */';
const RE = '/* V3_SCENE_RESOLVE_END */';

// 沙箱工厂：SCENE 区（常量+归一）+ RESOLVE 区（解析器+override 归一）拼接，settings/libraries 注入。
// ★ 实现缺失/语法坏时返回 null（红灯态仍要跑完全部断言并归入 fail，不许异常中断门禁本身）。
function makeSandbox(src, settingsVal, libsVal) {
  try {
    const body = region(src, SB, SE) + '\n' + region(src, RB, RE) +
      '\nreturn { resolveSceneValue: resolveSceneValue, normalizeSceneOverrides: normalizeSceneOverrides };';
    return new Function('settings', 'libraries', body)(settingsVal, libsVal);
  } catch (_) { return null; }
}

console.log('===== v3.0 批 1 T-03 门禁：场景值三层回退单点出口 =====');

// ---------- A. 解析器单点出口 ----------
section('A. resolveSceneValue 单点出口 + normalizeSceneOverrides 定义');
{
  const iB = R.indexOf(RB);
  const iE = R.indexOf(RE);
  ok(iB >= 0 && iE > iB, 'RESOLVE 标记区存在（V3_SCENE_RESOLVE_BEGIN/END，标记独立整行）');
  const reg = region(R, RB, RE);
  ok(reg.length > 0, 'RESOLVE 区体非空（codeOnly 后）', 'len=' + reg.length);
  ok(/function resolveSceneValue\(libId, key\)/.test(reg), 'resolveSceneValue(libId, key) 已定义');
  ok(/function normalizeSceneOverrides\(\)/.test(reg), 'normalizeSceneOverrides() 已定义');
  ok((RNC.match(/function resolveSceneValue/g) || []).length === 1,
    '★ 单点出口：resolveSceneValue 全文唯一定义（批 3 接线禁第二套解析）');
  ok(/Object\.prototype\.hasOwnProperty\.call\(ov, key\)/.test(reg),
    '★ override 取值用 hasOwnProperty（只认自身键，防原型链污染）');
  ok(!/setTimeout/.test(reg) && !/\bsaveTimer\b/.test(reg),
    '★ 区体零 setTimeout / 零 saveTimer（写盘只走 persist，_check_v219_b8.js:69 反向钉同口径）');
  ok(/sceneOverrides: \{\}/.test(RNC), '渲染层 settings 声明含 sceneOverrides: {}（init 前访问安全）');
  // RESOLVE 区位于 SCENE 区之后（归一函数已初始化，声明顺序依赖）
  ok(R.indexOf(RB) > R.indexOf(SE), 'RESOLVE 区位于 SCENE_DEFS 区之后（依赖顺序正确）');
}

// ---------- B. 三层优先级（沙箱实跑，每层缺席分支各一条） ----------
section('B. 三层优先级：override ?? 库级场景 ?? 全局默认（日常记录）');
{
  // ★ v3.12.6（BUG-13/14）：office / project 两场景退役，取样点改为现役场景——
  //   ①theme：conference（zhi）承接原 office；②exportFormat：write（docx）承接原 project。
  // B1 override 最高
  let X = makeSandbox(R, { sceneOverrides: { L1: { theme: 'mo' } } }, [{ id: 'L1', scene: 'conference' }]);
  ok(X && X.resolveSceneValue('L1', 'theme') === 'mo',
    '★ 第①层：override 命中即返回（conference 库被手改成 mo 主题）');
  // B2 override 缺席 → 库级场景层
  X = makeSandbox(R, { sceneOverrides: {} }, [{ id: 'L1', scene: 'write' }]);
  ok(X && X.resolveSceneValue('L1', 'exportFormat') === 'docx',
    '★ 第②层：override 缺席 → 库级场景默认（write → docx）');
  // B3 override 值非法 → 视同缺席回落场景层
  X = makeSandbox(R, { sceneOverrides: { L1: { theme: 'ghost' } } }, [{ id: 'L1', scene: 'conference' }]);
  ok(X && X.resolveSceneValue('L1', 'theme') === 'zhi',
    '★ ①层值非法（ghost）视同缺席 → 回落②层（conference → zhi），不抛错不透传脏值');
  // B4 场景层缺席（collapse=null）→ 全局层也 null → null
  X = makeSandbox(R, { sceneOverrides: {} }, [{ id: 'L1', scene: 'conference' }]);
  ok(X && X.resolveSceneValue('L1', 'collapse') === null,
    '★ ②③层均缺席（collapse 批 1 为 null）→ 返回 null（调用方自行兜底）');
  // B5 库 scene 非法 → ② 层缺席（SCENE_DEFS 无此键）→ 全局层 = 日常记录
  X = makeSandbox(R, { sceneOverrides: {} }, [{ id: 'L2', scene: 'bogus' }]);
  ok(X && X.resolveSceneValue('L2', 'agent') === '记录助手',
    '★ 库 scene 非法 → ② 层缺席 → 第③层全局默认（代码内置 = 日常记录，基线 §3.6）');
  // B6 未知库 id（libraries 无此库）→ 同样回落全局默认
  X = makeSandbox(R, { sceneOverrides: {} }, []);
  ok(X && X.resolveSceneValue('nope', 'searchSort') === 'mtime',
    '★ 未知库 id → 归一 daily → 全局默认（searchSort=mtime），不炸');
}

// ---------- C. override 只存 diff + 首行判空 ----------
section('C. override 只存合法 diff（非法剔除 / 空条目删除 / 判空防坑）');
{
  let X = makeSandbox(R, { sceneOverrides: { libA: { theme: 'mo', bogus: 'x' }, libB: {} } }, []);
  ok(X && X.normalizeSceneOverrides() === true, '有脏数据 → 返回 true（调用方须 persist）');
  // 终态验证：沙箱内 settings 是注入参数，归一后直接读注入对象
  const S2 = { sceneOverrides: { libA: { theme: 'mo', bogus: 'x' }, libB: {} } };
  const Y = makeSandbox(R, S2, []);
  if (Y) Y.normalizeSceneOverrides(); // 红灯态（实现缺失）Y 为 null，跳过调用让断言自然落红
  ok(JSON.stringify(S2.sceneOverrides) === '{"libA":{"theme":"mo"}}',
    '★ 只存 diff：非法键 bogus 剔除、空库条目 libB 整体删除', JSON.stringify(S2.sceneOverrides));
  const S3 = { sceneOverrides: { libA: { theme: 'paper' } } };
  const Z = makeSandbox(R, S3, []);
  ok(Z && Z.normalizeSceneOverrides() === false, '已干净的 override → 返回 false（不触发无谓写盘）');
  const S4 = { sceneOverrides: null };
  const W = makeSandbox(R, S4, []);
  ok(W && W.normalizeSceneOverrides() === true && JSON.stringify(S4.sceneOverrides) === '{}',
    '★ 首行判空：null → {}（防 Number(null)===0 类坑；数组/非对象同款守卫）');
  const S5 = { sceneOverrides: ['bad'] };
  const V = makeSandbox(R, S5, []);
  ok(V && V.normalizeSceneOverrides() === true && JSON.stringify(S5.sceneOverrides) === '{}',
    '数组形态 → {}（非双层对象一律重置）');
}

// ---------- D. 写盘走 persist + 主进程双端归一 ----------
section('D. 写盘只走 persist()；主进程 loadSettings 形状守卫（cloudTrust 范式）');
{
  ok(RNC.indexOf('if (normalizeSceneOverrides()) persist({ sceneOverrides: settings.sceneOverrides });') >= 0,
    '★ init 调用点：有变化才 persist（合并去抖链路，禁第二 saveTimer）');
  const initAt = RNC.indexOf('async function init() {');
  const sideTabNorm = RNC.indexOf("if (!RAIL_TABS.some((t) => t.id === settings.sideTab)) settings.sideTab = 'docs';");
  const callAt = RNC.indexOf('if (normalizeSceneOverrides()) persist(');
  ok(initAt >= 0 && sideTabNorm >= 0 && callAt > sideTabNorm,
    '★ 调用点位于 init 内 sideTab 归一之后（settings 已就绪）');
  ok(M.indexOf("if (!s.sceneOverrides || typeof s.sceneOverrides !== 'object' || Array.isArray(s.sceneOverrides)) s.sceneOverrides = {};") >= 0,
    '★ 主进程 loadSettings 形状守卫（照 cloudTrust 范式：双端归一）');
}

// ---------- E. 有牙自证 ----------
section('E. 有牙自证（变异锚全部为本批新增字符串，无共锚）');
{
  // 1 override 层拆掉 → B1 语义失效
  hasTeeth('①层 override 命中（拆掉 hasOwnProperty 判定即红）',
    (s) => {
      const X = makeSandbox(s, { sceneOverrides: { L1: { theme: 'mo' } } }, [{ id: 'L1', scene: 'conference' }]);
      return X && X.resolveSceneValue('L1', 'theme') === 'mo';
    },
    R, repAll(R, 'if (ov && Object.prototype.hasOwnProperty.call(ov, key))', 'if (false)'));
  // 2 全局默认层拆掉 → B5 语义失效
  hasTeeth('③层全局默认 = 日常记录（拆掉 daily 兜底即红）',
    (s) => {
      const X = makeSandbox(s, { sceneOverrides: {} }, [{ id: 'L2', scene: 'bogus' }]);
      return X && X.resolveSceneValue('L2', 'agent') === '记录助手';
    },
    R, repAll(R, "SCENE_DEFS.find((s) => s.key === 'daily')", 'null'));
  // 3 diff-only 拆掉（空条目残留）→ C 段语义失效
  hasTeeth('override 只存 diff（空库条目不删即红）',
    (s) => {
      const S2 = { sceneOverrides: { libA: { theme: 'mo' }, libB: {} } };
      makeSandbox(s, S2, []).normalizeSceneOverrides();
      return JSON.stringify(S2.sceneOverrides) === '{"libA":{"theme":"mo"}}';
    },
    R, repAll(R, "if (!Object.keys(m).length) { delete settings.sceneOverrides[libId]; changed = true; }", ''));
  // 4 首行判空拆掉 → null 输入炸掉
  hasTeeth('首行判空（拆掉形状守卫即红）',
    (s) => {
      const S4 = { sceneOverrides: null };
      const X = makeSandbox(s, S4, []);
      return X && X.normalizeSceneOverrides() === true && JSON.stringify(S4.sceneOverrides) === '{}';
    },
    R, repAll(R, "if (!settings.sceneOverrides || typeof settings.sceneOverrides !== 'object' || Array.isArray(settings.sceneOverrides)) {",
      'if (false) {'));
}

// ---------- 收口 ----------
console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
