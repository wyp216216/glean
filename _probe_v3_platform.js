/* ============================================================================
 * _probe_v3_platform.js —— v3.0 批 10 走查探针（T-30 场景自建：建 → 切 → 删 → 库回落）
 *
 * 定位：**不是 CI 门禁**（不叫 _check_*，不进 _lead_runall.sh）。它只负责产出「实际读数」：
 *   把 renderer.js 的**真函数**（V3_SCENE_DEFS + V3_SCENE_RESOLVE + V3_SCENE_CUSTOM 三区）
 *   放进沙箱，配一个**真落盘的 persist 替身**（写临时 settings.json），跑一遍
 *   「建自建场景 → 切到它 → 删掉」的完整链路，并把 settings.json 的**前 / 中 / 后**三段原文打出来。
 *
 * 边界（老实写在这里，别当门禁的替代品）：
 *   · 本探针不起 Electron、不开窗（无 CDP）。它证明的是「真函数 + 真落盘文件」，
 *     不是「真窗口里用户看到的像素」。像素级走查另配 _launch_* + CDP 探针（批 9c 同款）。
 *   · 库回落那条尤其关键：本节读的是**磁盘上的 settings.json**，不是内存对象
 *     —— 这样「只在读的时候糊弄」这种假实现会被当场照出来。
 *
 * 用法：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _probe_v3_platform.js
 * ========================================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = __dirname;
const R = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');

const SB = '/* V3_SCENE_DEFS_BEGIN */';
const SE = '/* V3_SCENE_DEFS_END */';
const RB = '/* V3_SCENE_RESOLVE_BEGIN */';
const RE = '/* V3_SCENE_RESOLVE_END */';
const CB = '/* V3_SCENE_CUSTOM_BEGIN */';
const CE = '/* V3_SCENE_CUSTOM_END */';
function regionRaw(src, begin, end) {
  const i = src.indexOf(begin);
  if (i < 0) return '';
  const j = src.indexOf(end, i + begin.length);
  return src.slice(i + begin.length, j < 0 ? src.length : j);
}
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-b10-'));
const file = path.join(tmpDir, 'settings.json');
const settings = { theme: 'paper', sceneOverrides: {}, userScenes: [] };
const writeSettings = () => fs.writeFileSync(file, JSON.stringify(settings, null, 2));
writeSettings();

// persist 替身 = 主进程 settings:set 的**同语义**（浅合并 + 立即落盘）→ 读数才等价于真机
const persist = (patch) => { Object.assign(settings, JSON.parse(JSON.stringify(patch))); writeSettings(); };
const libraries = [{ id: 'L1', name: '库一', path: 'D:/a', scene: 'daily' }];

const body = regionRaw(R, SB, SE) + '\n' + regionRaw(R, RB, RE) + '\n' + regionRaw(R, CB, CE) +
  '\nreturn { SCENE_DEFS: SCENE_DEFS, allSceneDefs: allSceneDefs, normalizeSceneKey: normalizeSceneKey,' +
  ' resolveSceneValue: resolveSceneValue, createUserScene: createUserScene,' +
  ' updateUserScene: updateUserScene, deleteUserScene: deleteUserScene,' +
  ' normalizeUserScenes: normalizeUserScenes, relinkOrphanLibScenes: relinkOrphanLibScenes };';
const X = new Function('settings', 'libraries', 'persist', body)(settings, libraries, persist);

const show = (title) => {
  console.log('\n--- ' + title + ' ---');
  console.log(fs.readFileSync(file, 'utf8'));
};

console.log('=== T-30 走查：settings.json 三段读数（temp=' + file + '） ===');
show('① BEFORE（未建自建场景）');

const c = X.createUserScene('场地甲');
console.log('createUserScene("场地甲") →', JSON.stringify({ ok: c.ok, key: c.key, label: c.def && c.def.label, custom: c.def && c.def.custom }));
show('② AFTER CREATE（userScenes 落了 1 条）');

// 切到它：库 scene 指向自建 key（等价于「设为这个库的默认」的落盘部分）
libraries[0].scene = c.key;
console.log('切到自建场景：resolveSceneValue(L1, theme) =', JSON.stringify(X.resolveSceneValue('L1', 'theme')),
  '/ agent =', JSON.stringify(X.resolveSceneValue('L1', 'agent')),
  '/ normalizeSceneKey =', JSON.stringify(X.normalizeSceneKey(c.key)));

// 造一条 override 残留，验删除时被清
persist({ sceneOverrides: { L1: { theme: 'dark' } } });
console.log('叠一条 override 残留：settings.sceneOverrides =', JSON.stringify(settings.sceneOverrides));

const d = X.deleteUserScene(c.key);
console.log('deleteUserScene(' + JSON.stringify(c.key) + ') →', JSON.stringify({ ok: d.ok, relinked: d.relinked, cleared: d.cleared }));
show('③ AFTER DELETE（userScenes 清空 / 库回落 daily / override 残留清除）');

const back = JSON.parse(fs.readFileSync(file, 'utf8'));
console.log('读数核对：');
console.log('  userScenes.length      =', back.userScenes.length, '（期望 0）');
console.log('  libraries[0].scene     =', JSON.stringify(libraries[0].scene), '（期望 "daily"）');
console.log('  sceneOverrides.L1      =', JSON.stringify(back.sceneOverrides.L1), '（期望 undefined）');
console.log('  resolveSceneValue(L1,theme) =', JSON.stringify(X.resolveSceneValue('L1', 'theme')), '（期望 "paper"，即 daily 的 theme）');

try { fs.unlinkSync(file); fs.rmdirSync(tmpDir); } catch (_) { /* 清理失败忽略 */ }

// ============================================================================
// T-32 走查：云端来源的两个**实际返回**（未信任 / 已信任但服务端未上线）
//   ★ 这段读的是真模块（require），返回的是真 handler 的响应 —— 不是代码看起来对不对。
// ============================================================================
const sceneMod = require('./scene/index');
const mkIpc = () => { const h = {}; return { h, handle: (ch, fn) => { h[ch] = fn; } }; };
const mkCtx = (trust) => {
  const ctx = {
    settings: { cloudTrust: trust, userScenes: [] },
    saveSettings: () => {}, getWindow: () => null,
    dialog: { showSaveDialog: async () => ({ canceled: true }), showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    builtinSceneKeys: () => ['daily', 'collect', 'office', 'project', 'conference', 'write'],
    diag: () => {},
    gateInvoke: async (id, args) => {
      const api = sceneMod.getApi();
      // 与 ai/index.js 的工具 handler 同口径：按工具 id 分派（export → exportNow，import → 两条分支）
      const out = (id === 'glean.scene_export') ? await api.exportNow(args)
        : ((args && args.source === 'cloud') ? await api.importFromCloud(args) : await api.importNow(args));
      return { ok: out.ok === true, denied: false, extra: out };
    },
  };
  return ctx;
};

(async () => {
  console.log('\n=== T-32 走查：云端来源实际返回 ===');
  const c1 = mkCtx({});
  const i1 = mkIpc(); sceneMod.register(i1, c1);
  const r1 = await i1.h['scene:import'](null, { source: 'cloud', sourceId: 'glean_scene_catalog' });
  console.log('① 未信任源（cloudTrust = {}）实际返回：', JSON.stringify({ ok: r1.ok, code: r1.code, message: r1.message }));

  const c2 = mkCtx({ connector: { glean_scene_catalog: { on: true, at: 1, version: '1.0.0' } } });
  const i2 = mkIpc(); sceneMod.register(i2, c2);
  const r2 = await i2.h['scene:import'](null, { source: 'cloud', sourceId: 'glean_scene_catalog' });
  console.log('② 已信任 + 云端未上线实际返回：', JSON.stringify({ ok: r2.ok, code: r2.code, message: r2.message }));
  console.log('   settings 是否被改动：', JSON.stringify(c2.settings));
  console.log('③ 网络出口真跑（注入假 fetchImpl，能被截到就说明走的是 fetchText）：');
  const hit = [];
  const c3 = mkCtx({});
  c3.fetchImpl = async (url) => {
    hit.push(url);
    return {
      status: 200, ok: true, headers: { get: () => 'application/json' },
      text: async () => JSON.stringify({
        schemaVersion: 1, exportedAt: '2026-01-01T00:00:00.000Z', source: 'cloud',
        scenes: [{
          key: 'k1', label: '云端样例', family: 'custom', railOrder: ['docs'], railHidden: [],
          defaultTab: 'docs', typeKeys: [], cardTypes: [], newDefault: 'docs', workbenchView: 'list',
          templateSet: 'daily', agent: '记录助手', theme: 'paper', officeOn: false,
          exportFormat: 'md', searchSort: 'mtime', collapse: null, custom: true,
        }],
      }),
    };
  };
  sceneMod.register(mkIpc(), c3);
  const f = await sceneMod.getApi().fetchSceneDoc('https://gitee.com/xuanxiaoyunyou/glean-catalog/raw/main/catalog/scenes.json');
  console.log('   截到的请求 =', JSON.stringify(hit));
  console.log('   解析结果 =', JSON.stringify({ ok: f.ok, scenes: f.data ? f.data.scenes.length : 0, code: f.code }));

  // ---- T-31 走查：导出 → 导入 → 再导出，两份 JSON 的实际差异 ----
  console.log('\n=== T-31 走查：round-trip 两份 JSON 的实际差异 ===');
  const rtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-b10-rt-'));
  const c4 = mkCtx({});
  c4.settings.userScenes = [{
    key: 'scene', label: '场地甲', family: 'custom', railOrder: ['docs', 'note'], railHidden: ['diary'],
    defaultTab: 'docs', typeKeys: ['note'], cardTypes: [], newDefault: 'note', workbenchView: 'list',
    templateSet: 'daily', agent: '记录助手', theme: 'mo', officeOn: false, exportFormat: 'md',
    searchSort: 'mtime', collapse: 1, custom: true,
  }];
  c4.__savePath = path.join(rtDir, 'a.json');
  c4.__openPath = path.join(rtDir, 'a.json');
  c4.dialog = {
    showSaveDialog: async () => ({ canceled: false, filePath: c4.__savePath }),
    showOpenDialog: async () => ({ canceled: false, filePaths: [c4.__openPath] }),
  };
  const i4 = mkIpc(); sceneMod.register(i4, c4);
  const e1 = await i4.h['scene:export'](null, { scenes: c4.settings.userScenes, source: 'file' });
  const docA = JSON.parse(fs.readFileSync(e1.data.file, 'utf8'));
  c4.settings.userScenes = [];
  const im = await i4.h['scene:import'](null, { source: 'file' });
  c4.__savePath = path.join(rtDir, 'b.json');
  const e2 = await i4.h['scene:export'](null, {});
  const docB = JSON.parse(fs.readFileSync(e2.data.file, 'utf8'));
  const strip = (d) => JSON.stringify({ schemaVersion: d.schemaVersion, source: d.source, scenes: d.scenes });
  console.log('  第一次导出 exportedAt =', docA.exportedAt);
  console.log('  第二次导出 exportedAt =', docB.exportedAt);
  console.log('  导入 added / total =', im.data.added, '/', im.data.total);
  console.log('  除 exportedAt 外逐字段比对：', strip(docA) === strip(docB) ? '完全相同（差异为空）' : '有差异！');
  try { fs.rmSync(rtDir, { recursive: true, force: true }); } catch (_) { /* 忽略 */ }
})();
