/* ============================================================================
 * _check_v3_platform.js —— v3.0 批 10「平台化」专项门禁（T-30 / T-31 / T-32）
 *
 * 覆盖（对应开工包批 10 验收标准）：
 *   A  T-30 场景自建（REQ-3003 / D-59）：
 *      A1 「内置 ∪ 自建」合并表唯一出口 allSceneDefs()（内置 6 逐字在前）
 *      A2 resolveSceneValue 能解析到自建场景（theme / agent 取自自建条目）
 *      A3 normalizeSceneKey 认自建 key、仍拒非法值；normalizeSceneValue 值域随自建扩张
 *      A4 撞内置 6 key → 拒绝（SCENE_KEY_BUILTIN），settings 一个字节不变
 *      A5 撞 rail 标签禁用四值（diary/note/meeting/todo）→ 拒绝（SCENE_KEY_FORBIDDEN）
 *      A6 空 label → 拒绝（SCENE_LABEL_EMPTY）
 *      A7 自建之间重名 → 去重加后缀（不静默覆盖）
 *      A8 内置 6 个改/删一律被拒（SCENE_BUILTIN_LOCKED），且 settings / libraries 零变化
 *      A9 删自建场景连坐：库 lib.scene **真改写** daily + 该库 sceneOverrides 残留清除 + **真落盘**
 *      A10 normalizeUserScenes 白名单重建（非数组 / 缺 custom / 撞内置 → 剔除）
 *      A11 relinkOrphanLibScenes 悬空引用自愈
 *   （T-31 / T-32 段在后续批次追加，本文件是它们的落点）
 *   B  有牙自证（7 颗：变异全局替换、锚为本处独有整串、不与既有门禁共锚 ——
 *      _check_audit_coanchor.js 兜底）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _check_v3_platform.js）。
 *   沙箱 = V3_SCENE_DEFS 区 + V3_SCENE_RESOLVE 区 + V3_SCENE_CUSTOM 区拼接，
 *   `new Function('settings','libraries','persist', 区体)` 注入 —— 与 _check_v3_scene_fallback.js 同范式。
 * ========================================================================== */
'use strict';
/* TEETH_COUNT: 7 —— 本文件 B 段 hasTeeth 调用数（G 段自校验；改牙必改这里，机器会咬）。 */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };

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
  ok(a === true && b === false, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
function regionRaw(src, begin, end) {
  const i = src.indexOf(begin);
  if (i < 0) return '';
  const j = src.indexOf(end, i + begin.length);
  return src.slice(i + begin.length, j < 0 ? src.length : j);
}
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
function region(src, begin, end) { return codeOnly(regionRaw(src, begin, end)); }

const R = readSrc('renderer.js');

const SB = '/* V3_SCENE_DEFS_BEGIN */';
const SE = '/* V3_SCENE_DEFS_END */';
const RB = '/* V3_SCENE_RESOLVE_BEGIN */';
const RE = '/* V3_SCENE_RESOLVE_END */';
const CB = '/* V3_SCENE_CUSTOM_BEGIN */';
const CE = '/* V3_SCENE_CUSTOM_END */';

// 沙箱：三个区拼接 + 依赖注入（settings/libraries/persist）。实现缺失或语法坏 → null。
function makeSandbox(src, st, libs, persistFn) {
  try {
    const body = region(src, SB, SE) + '\n' + region(src, RB, RE) + '\n' + region(src, CB, CE) +
      '\nreturn { SCENE_DEFS: SCENE_DEFS, allSceneDefs: allSceneDefs, customSceneDefs: customSceneDefs,' +
      ' normalizeSceneKey: normalizeSceneKey, normalizeSceneValue: normalizeSceneValue,' +
      ' resolveSceneValue: resolveSceneValue, createUserScene: createUserScene,' +
      ' updateUserScene: updateUserScene, deleteUserScene: deleteUserScene,' +
      ' normalizeUserScenes: normalizeUserScenes, relinkOrphanLibScenes: relinkOrphanLibScenes,' +
      ' sceneKeyBase: sceneKeyBase };';
    return new Function('settings', 'libraries', 'persist', body)(st, libs, persistFn);
  } catch (_) { return null; }
}
// 夹具：一份干净的 settings + 一个库 + 收集 patch 的 persist 替身
function mkState() {
  const patches = [];
  const settings = { sceneOverrides: {}, userScenes: [] };
  const libraries = [{ id: 'L1', name: '库一', path: 'D:/a', scene: 'daily' }];
  const persist = (p) => { patches.push(JSON.parse(JSON.stringify(p))); };
  return { settings: settings, libraries: libraries, persist: persist, patches: patches };
}
const clone = (v) => JSON.parse(JSON.stringify(v));

console.log('===== v3.0 批 10 门禁：平台化（T-30 场景自建 / T-31 导入导出 / T-32 云端目录对齐） =====');

// ---------- 0. 落点 ----------
section('A0 标记区与合并表唯一出口');
{
  ok(R.indexOf(CB) >= 0 && R.indexOf(CE) > R.indexOf(CB), 'V3_SCENE_CUSTOM 标记区存在（BEGIN/END 独立整行）');
  ok(R.indexOf(CB) > R.indexOf(RE), '自定义场景区位于 V3_SCENE_RESOLVE 之后（依赖 allSceneDefs / sessionSceneOverride）');
  ok((codeOnly(R).match(/function allSceneDefs\(\)/g) || []).length === 1,
    '★ 合并表唯一出口：allSceneDefs() 全文唯一定义（三处消费方禁止各拼一份）',
    'n=' + (codeOnly(R).match(/function allSceneDefs\(\)/g) || []).length);
  ok(/return SCENE_DEFS\.concat\(customSceneDefs\(\)\);/.test(codeOnly(R)),
    '★ allSceneDefs = SCENE_DEFS.concat(customSceneDefs())（内置在前、自建在后）');
  ok(!/key: '/.test(region(R, CB, CE)),
    '★ 自定义场景区零 `key: \'` 字面量（一律赋值式构造，避免与内置表计数钉混淆）');
}

// ---------- A1~A3 合并表 / 解析器 / 归一 ----------
section('A1~A3 合并表生效：allSceneDefs / resolveSceneValue / normalizeSceneKey / normalizeSceneValue');
{
  const S1 = mkState();
  const X = makeSandbox(R, S1.settings, S1.libraries, S1.persist);
  ok(!!X, '沙箱可求值（三个区拼接 + 依赖注入）');
  ok(X && X.allSceneDefs().length === 6, 'A1 无自建场景时 allSceneDefs() === 6', X ? 'n=' + X.allSceneDefs().length : '');
  const r1 = X && X.createUserScene('场地甲');
  ok(r1 && r1.ok && r1.key === 'scene', 'A1 中文 label 归一成 ASCII 基串（场地甲 → scene）', r1 ? 'key=' + r1.key : '');
  ok(X && X.allSceneDefs().length === 7 && X.allSceneDefs()[0].key === 'daily',
    '★ A1 合并表 = 7 条且内置 6 条逐字在前（daily 仍是第 0 条）');
  ok(X && X.customSceneDefs().length === 1 && X.customSceneDefs()[0].custom === true,
    'A1 customSceneDefs() 只认 custom === true 的条目');
  // A2：库绑到自建场景 → 解析到自建条目的值（把 theme 改成自建场景独有的取值域里存在的值）
  S1.settings.userScenes[0].theme = 'mo';
  S1.settings.userScenes[0].agent = '自建助手';
  S1.libraries[0].scene = 'scene';
  ok(X && X.resolveSceneValue('L1', 'theme') === 'mo',
    '★ A2 resolveSceneValue 第②层能解析到自建场景（库 scene = 自建 key）');
  ok(X && X.resolveSceneValue('L1', 'agent') === '自建助手',
    '★ A2 自建场景的 agent 也从②层出（不是回落 daily 的「记录助手」）');
  // A3：键归一 + 值域扩张
  ok(X && X.normalizeSceneKey('scene') === 'scene' && X.normalizeSceneKey('bogus') === 'daily',
    '★ A3 normalizeSceneKey 认自建 key，非法值仍归 daily');
  ok(X && X.normalizeSceneValue('agent', '自建助手') === '自建助手',
    '★ A3 normalizeSceneValue 值域随自建场景扩张（不是写死清单）');
  ok(X && X.normalizeSceneValue('agent', '幽灵助手') === null,
    'A3 反向：不存在的取值仍归 null（值域不是「什么都收」）');
}

// ---------- A4~A7 建场景的四种拒绝 + 去重 ----------
section('A4~A7 建场景：撞内置 / 禁用四值 / 空 label 拒绝 + 重名去重加后缀');
{
  const S2 = mkState();
  const X = makeSandbox(R, S2.settings, S2.libraries, S2.persist);
  const before = clone(S2.settings);
  const rDaily = X && X.createUserScene('Daily');
  ok(rDaily && rDaily.ok === false && rDaily.code === 'SCENE_KEY_BUILTIN',
    '★ A4 撞内置 key（Daily → daily）→ 拒绝', rDaily ? 'code=' + rDaily.code : '');
  ok(JSON.stringify(S2.settings) === JSON.stringify(before), 'A4 拒绝时 settings 一个字节都没变');
  const forbidden = ['Note', 'Todo', 'Meeting', 'Diary'];
  const got = forbidden.map((lb) => (X ? X.createUserScene(lb).code : 'NO_SANDBOX'));
  ok(got.every((c) => c === 'SCENE_KEY_FORBIDDEN'),
    '★ A5 禁用四值（note/todo/meeting/diary）全部拒绝', JSON.stringify(got));
  const empties = ['', '   ', null, undefined];
  const ec = empties.map((v) => (X ? X.createUserScene(v).code : 'NO_SANDBOX'));
  ok(ec.every((c) => c === 'SCENE_LABEL_EMPTY'), '★ A6 空 label 全部拒绝', JSON.stringify(ec));
  ok(JSON.stringify(S2.settings.userScenes) === '[]', 'A4~A6 拒绝路径零写入（userScenes 仍空）');
  // A7：两条中文 label 基串相同 → 第二条加 -2 后缀（不覆盖第一条）
  const a = X && X.createUserScene('场地甲');
  const b = X && X.createUserScene('场地乙');
  ok(a && b && a.ok && b.ok && a.key === 'scene' && b.key === 'scene-2',
    '★ A7 自建之间基串撞车 → 去重加后缀（-2），不静默覆盖', a && b ? a.key + ' / ' + b.key : '');
  ok(X && X.customSceneDefs().length === 2 && X.customSceneDefs()[1].label === '场地乙',
    'A7 两条都留下（label 各自独立）');
  const dup = X && X.createUserScene('场地甲');
  ok(dup && dup.code === 'SCENE_LABEL_DUP', 'A7 同名 label 第二次建 → 拒绝（SCENE_LABEL_DUP）');
}

// ---------- A8 内置 6 个不可改删 ----------
section('A8 内置 6 个不可改删（模块层拒绝，不是 UI 藏按钮）');
{
  const S3 = mkState();
  const X = makeSandbox(R, S3.settings, S3.libraries, S3.persist);
  const snapS = clone(S3.settings); const snapL = clone(S3.libraries);
  const ups = ['daily', 'collect', 'office', 'project', 'conference', 'write']
    .map((k) => (X ? X.updateUserScene(k, { label: '改名' }) : { code: 'NO_SANDBOX' }));
  ok(ups.every((r) => r.ok === false && r.code === 'SCENE_BUILTIN_LOCKED'),
    '★ A8 内置 6 个改 label 全部被拒（SCENE_BUILTIN_LOCKED）', JSON.stringify(ups.map((r) => r.code)));
  const dels = ['daily', 'collect', 'office', 'project', 'conference', 'write']
    .map((k) => (X ? X.deleteUserScene(k) : { code: 'NO_SANDBOX' }));
  ok(dels.every((r) => r.ok === false && r.code === 'SCENE_BUILTIN_LOCKED'),
    '★ A8 内置 6 个删除全部被拒', JSON.stringify(dels.map((r) => r.code)));
  ok(JSON.stringify(S3.settings) === JSON.stringify(snapS) && JSON.stringify(S3.libraries) === JSON.stringify(snapL),
    'A8 拒绝路径 settings / libraries 零变化');
  ok(S3.patches.length === 0, 'A8 拒绝路径一次 persist 都没发（不写盘）', 'n=' + S3.patches.length);
}

// ---------- A9 删自建场景：连坐 + 真落盘 ----------
section('A9 删自建场景：库真改写 daily + override 残留清除 + 真落盘');
{
  const S4 = mkState();
  const X = makeSandbox(R, S4.settings, S4.libraries, S4.persist);
  const c = X && X.createUserScene('场地甲');   // key = scene
  S4.libraries[0].scene = 'scene';
  S4.settings.sceneOverrides = { L1: { theme: 'dark' } };
  S4.patches.length = 0;
  const d = X && X.deleteUserScene('scene');
  ok(d && d.ok === true && d.relinked.join(',') === 'L1' && d.cleared.join(',') === 'L1',
    '★ A9 返回 relinked / cleared 各含 L1', d ? JSON.stringify({ r: d.relinked, c: d.cleared }) : '');
  ok(S4.settings.userScenes.length === 0, '★ A9 自建条目已删');
  ok(S4.libraries[0].scene === 'daily', '★ A9 引用它的库 lib.scene 真回落 daily（内存）');
  ok(!Object.prototype.hasOwnProperty.call(S4.settings.sceneOverrides, 'L1'),
    '★ A9 该库的 sceneOverrides 残留已清');
  const p = S4.patches[0] || null;
  ok(p && Array.isArray(p.libraries) && p.libraries[0] && p.libraries[0].scene === 'daily',
    '★★ A9 **真落盘**：persist 收到的 libraries 里 L1.scene === daily（不是读的时候糊弄）',
    p ? JSON.stringify(p.libraries) : 'no patch');
  ok(p && Array.isArray(p.userScenes) && p.userScenes.length === 0
    && p.sceneOverrides && !Object.prototype.hasOwnProperty.call(p.sceneOverrides, 'L1'),
    '★★ A9 persist 同时带 userScenes 与清干净后的 sceneOverrides（三个键一次写完，不留半态）');
  ok(c && c.key === 'scene', 'A9 前置：被删场景 key = scene');
}

// ---------- A10/A11 启动归一 ----------
section('A10/A11 启动归一：normalizeUserScenes + relinkOrphanLibScenes');
{
  const S5 = mkState();
  const X = makeSandbox(R, S5.settings, S5.libraries, S5.persist);
  S5.settings.userScenes = 'not-an-array';
  ok(X && X.normalizeUserScenes() === true && Array.isArray(S5.settings.userScenes)
    && S5.settings.userScenes.length === 0, '★ A10 非数组 → 清空数组且返回 true（有变化）');
  S5.settings.userScenes = [
    { custom: true, key: 'daily', label: '撞内置' },
    { key: 'nocustom', label: '缺 custom 标记' },
    { custom: true, key: 'note', label: '撞禁用四值' },
    { custom: true, key: 'ok-scene', label: '合法' },
  ];
  ok(X && X.normalizeUserScenes() === true && S5.settings.userScenes.length === 1
    && S5.settings.userScenes[0].key === 'ok-scene',
    '★ A10 白名单重建：撞内置 / 缺 custom / 撞四值 全部剔除，只留合法一条',
    'n=' + S5.settings.userScenes.length);
  S5.libraries[0].scene = 'ghost-scene';
  const or = X && X.relinkOrphanLibScenes();
  ok(or && or.changed === true && S5.libraries[0].scene === 'daily'
    && or.libraries[0].scene === 'daily', '★ A11 悬空场景引用自愈为 daily 且 changed === true');
  const or2 = X && X.relinkOrphanLibScenes();
  ok(or2 && or2.changed === false, 'A11 已自愈后再跑不重复报变化（幂等）');
}

// ---------- B. 有牙自证（7 颗） ----------
section('B 有牙自证（变异全局替换 / 锚为本处独有整串 / 不与既有门禁共锚）');
{
  // 1 合并表
  hasTeeth('合并表退化（allSceneDefs 只返回内置 6）',
    (s) => {
      const S = mkState(); const Y = makeSandbox(s, S.settings, S.libraries, S.persist);
      if (!Y) return false;
      const c = Y.createUserScene('场地甲');
      return !!(c && c.ok) && Y.allSceneDefs().length === 7;
    },
    R, repAll(R, 'return SCENE_DEFS.concat(customSceneDefs());', 'return SCENE_DEFS;'));
  // 2 内置不可改
  hasTeeth('内置场景可被改（custom 守卫拆掉）',
    (s) => {
      const S = mkState(); const Y = makeSandbox(s, S.settings, S.libraries, S.persist);
      const r = Y ? Y.updateUserScene('daily', { label: '改名' }) : null;
      return !!(r && r.ok === false && r.code === 'SCENE_BUILTIN_LOCKED');
    },
    R, repAll(R, "code: 'SCENE_BUILTIN_LOCKED', message: '内置场景不可改'",
      "code: 'SCENE_UPDATED', message: '内置场景不可改'"));
  // 3 内置不可删
  hasTeeth('内置场景可被删（custom 守卫拆掉）',
    (s) => {
      const S = mkState(); const Y = makeSandbox(s, S.settings, S.libraries, S.persist);
      const r = Y ? Y.deleteUserScene('daily') : null;
      return !!(r && r.ok === false && r.code === 'SCENE_BUILTIN_LOCKED');
    },
    R, repAll(R, "code: 'SCENE_BUILTIN_LOCKED', message: '内置场景不可删'",
      "code: 'SCENE_DELETED', message: '内置场景不可删'"));
  // 4 删除连坐（库不回落）
  hasTeeth('删场景时库不回落（relinked 判定失效）',
    (s) => {
      const S = mkState(); const Y = makeSandbox(s, S.settings, S.libraries, S.persist);
      if (!Y) return false;
      Y.createUserScene('场地甲');
      S.libraries[0].scene = 'scene';
      const d = Y.deleteUserScene('scene');
      return !!(d && d.ok && S.libraries[0].scene === 'daily' && d.relinked.length === 1);
    },
    R, repAll(R, 'if (l.scene === key) relinked.push(l.id);', 'if (false) relinked.push(l.id);'));
  // 5 撞内置 key 拒绝
  hasTeeth('撞内置 key 不拒绝（SCENE_KEY_BUILTIN 分支拆掉）',
    (s) => {
      const S = mkState(); const Y = makeSandbox(s, S.settings, S.libraries, S.persist);
      const r = Y ? Y.createUserScene('Daily') : null;
      return !!(r && r.ok === false && r.code === 'SCENE_KEY_BUILTIN');
    },
    R, repAll(R, 'if (SCENE_DEFS.some((s) => s.key === base)) {', 'if (false) {'));
  // 6 禁用四值拒绝
  hasTeeth('禁用四值不拒绝（SCENE_KEY_FORBIDDEN 分支拆掉）',
    (s) => {
      const S = mkState(); const Y = makeSandbox(s, S.settings, S.libraries, S.persist);
      const r = Y ? Y.createUserScene('Todo') : null;
      return !!(r && r.ok === false && r.code === 'SCENE_KEY_FORBIDDEN');
    },
    R, repAll(R, 'if (SCENE_KEY_FORBIDDEN.indexOf(base) >= 0) {', 'if (false) {'));
  // 7 真落盘（persist 被摘掉 → 只有内存改了）
  hasTeeth('删除连坐不落盘（persist 调用被摘掉）',
    (s) => {
      const S = mkState(); const Y = makeSandbox(s, S.settings, S.libraries, S.persist);
      if (!Y) return false;
      Y.createUserScene('场地甲');
      S.libraries[0].scene = 'scene';
      S.patches.length = 0;
      Y.deleteUserScene('scene');
      const p = S.patches[0];
      return !!(p && p.libraries && p.libraries[0].scene === 'daily');
    },
    R, repAll(R, 'persist({ userScenes: settings.userScenes, libraries: nextLibs, sceneOverrides: settings.sceneOverrides });',
      'void 0;'));
}

// ---------- G. 自述计数自洽 ----------
section('G 自述计数自洽（TEETH_COUNT ⟷ hasTeeth 调用数）');
{
  const self = readSrc('_check_v3_platform.js');
  const m = /TEETH_COUNT:\s*(\d+)/.exec(self);
  const n = (self.match(/hasTeeth\(/g) || []).length - 1; // 减去函数定义那一处
  ok(m && Number(m[1]) === n, '★ TEETH_COUNT 与 hasTeeth 调用数一致（改牙必改这里）',
    '声明=' + (m ? m[1] : '缺失') + ' 实测=' + n);
}

console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
