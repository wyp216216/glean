/* ============================================================================
 * _probe_final300_sceneio.js —— 3.0.0 交付走查（场景导出/导入：round-trip + 坏 JSON 零半态）
 *
 * 定位：**不是 CI 门禁**（不叫 _check_*）。它 require **真模块** scene/index.js，
 *   用假 ipcMain / 假 dialog / 真磁盘文件跑真 handler —— 产出的是**实际返回值与实际文件内容**，
 *   不是「代码看起来对不对」。
 *
 * 为什么这条不能用 CDP：
 *   scene:export / scene:import 都是写动作，主进程侧必过审批闸门。CDP 里 await 会挂到
 *   审批卡被点掉为止（实测 60s 超时）。这两条通道的正确性只能在 handler 层判 ——
 *   审批是「谁来点按钮」的事，与「导进去几个字段、坏文件会不会写坏设置」是两件事。
 *
 * 四段：
 *   A  round-trip：导出 → 改一处 → 导入 → 再导出，除 exportedAt 外逐字段相等
 *   B  坏输入零半态：四种坏 JSON 各喂一次，settings.userScenes 必须**逐字节不变**
 *   C  撞内置 key 整份拒绝（不静默改名）
 *   D  导入后导出可再导入（幂等），且文件是真的 UTF-8 JSON
 * ========================================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const sceneMod = require('./scene/index');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-f300-io-'));

/** 造一个「真 handler + 假 ipcMain + 真 dialog」的 ctx */
function mkCtx(userScenes) {
  const ctx = {
    settings: { cloudTrust: {}, userScenes: userScenes ? JSON.parse(JSON.stringify(userScenes)) : [] },
    saveSettings: () => {},
    getWindow: () => null,
    dialog: {
      showSaveDialog: async () => ({ canceled: false, filePath: ctx.__savePath }),
      showOpenDialog: async () => ({ canceled: false, filePaths: [ctx.__openPath] }),
    },
    builtinSceneKeys: () => ['daily', 'collect', 'office', 'project', 'conference', 'write'],
    diag: () => {},
    // 与 ai/index.js 的注册表工具同口径：按工具 id 分派到模块内部方法
    gateInvoke: async (id, args) => {
      const api = sceneMod.getApi();
      const out = (id === 'glean.scene_export') ? await api.exportNow(args)
        : ((args && args.source === 'cloud') ? await api.importFromCloud(args) : await api.importNow(args));
      return { ok: out.ok === true, denied: false, extra: out };
    },
  };
  ctx.__savePath = path.join(TMP, 'out.json');
  ctx.__openPath = path.join(TMP, 'out.json');
  return ctx;
}
function mkIpc() { const h = {}; return { h, handle: (ch, fn) => { h[ch] = fn; } }; }
function boot(userScenes) {
  const ctx = mkCtx(userScenes);
  const ipc = mkIpc();
  sceneMod.register(ipc, ctx);
  return { ctx, ipc };
}

const SAMPLE = (over) => Object.assign({
  key: 'my-scene', label: '我的场景', family: 'custom',
  railOrder: ['docs', 'note'], railHidden: ['diary'],
  defaultTab: 'docs', typeKeys: ['note'], cardTypes: [], newDefault: 'note',
  workbenchView: 'list', templateSet: 'daily', agent: '记录助手', theme: 'mo',
  officeOn: false, exportFormat: 'md', searchSort: 'mtime', collapse: 1, custom: true,
}, over || {});

(async () => {
  console.log('===== 3.0.0 走查 · 场景导出/导入（真模块真文件）=====');
  console.log('  临时目录：' + TMP);

  /* ---------------- A. round-trip ---------------- */
  console.log('\n--- A. round-trip：导出 → 改一处 → 导入 → 再导出 ---');
  {
    const s = boot([SAMPLE()]);
    const e1 = await s.ipc.h['scene:export'](null, { scenes: s.ctx.settings.userScenes, source: 'file' });
    ok(e1.ok === true && !!e1.data.file, '导出成功并落盘', 'file=' + J(e1.data && e1.data.file) + ' count=' + J(e1.data && e1.data.count));
    const docA = JSON.parse(fs.readFileSync(e1.data.file, 'utf8'));
    ok(docA.schemaVersion === 1 && Array.isArray(docA.scenes) && docA.scenes.length === 1,
      '导出文件是真 UTF-8 JSON，含 schemaVersion=1 与 1 条场景', J({ v: docA.schemaVersion, n: docA.scenes.length }));

    // 改一处：把 label 改掉，再导入 → 应当是「新增一条」而不是覆盖（导入是并集语义）
    s.ctx.settings.userScenes = [];
    s.ctx.__openPath = e1.data.file;
    const im = await s.ipc.h['scene:import'](null, { source: 'file' });
    ok(im.ok === true && im.data && im.data.added === 1,
      '导入回来 added=1', J(im.data && { added: im.data.added, total: im.data.total }));

    s.ctx.__savePath = path.join(TMP, 'out2.json');
    const e2 = await s.ipc.h['scene:export'](null, {});
    const docB = JSON.parse(fs.readFileSync(e2.data.file, 'utf8'));
    const strip = (d) => JSON.stringify({ schemaVersion: d.schemaVersion, source: d.source, scenes: d.scenes });
    ok(strip(docA) === strip(docB), '★ 除 exportedAt 外**逐字段相等**（round-trip 无损）',
      strip(docA) === strip(docB) ? '差异为空' : '有差异');
    ok(docA.exportedAt !== docB.exportedAt, '两次导出的 exportedAt 不同（时间戳是真写的，不是常量）',
      docA.exportedAt + ' / ' + docB.exportedAt);
  }

  /* ---------------- B. 坏输入零半态 ---------------- */
  console.log('\n--- B. 坏 JSON：settings.userScenes 必须逐字节不变 ---');
  {
    const base = [SAMPLE()];
    const cases = [
      { name: '① 根本不是 JSON', body: '这不是 JSON {{{' },
      { name: '② scenes 不是数组', body: JSON.stringify({ schemaVersion: 1, scenes: { a: 1 } }) },
      { name: '③ 条目缺 key / label 非法', body: JSON.stringify({ schemaVersion: 1, scenes: [{ label: '' }] }) },
      { name: '④ 条目 key 形状非法（大写/空格）', body: JSON.stringify({ schemaVersion: 1, scenes: [SAMPLE({ key: 'My Scene' })] }) },
      { name: '⑤ scenes 超过 50 条上限', body: JSON.stringify({ schemaVersion: 1, scenes: Array.from({ length: 51 }, (_, i) => SAMPLE({ key: 'k' + i, label: 'L' + i })) }) },
    ];
    for (const c of cases) {
      const f = path.join(TMP, 'bad-' + Math.abs(c.name.charCodeAt(1)) + '.json');
      fs.writeFileSync(f, c.body, 'utf8');
      const s = boot(base);
      const before = JSON.stringify(s.ctx.settings.userScenes);
      s.ctx.__openPath = f;
      let r;
      try { r = await s.ipc.h['scene:import'](null, { source: 'file' }); } catch (e) { r = { ok: false, code: 'THREW', message: String(e && e.message) }; }
      const after = JSON.stringify(s.ctx.settings.userScenes);
      ok(r.ok === false && before === after,
        '★ ' + c.name + ' → 整份拒绝且 settings 零变化',
        J({ ok: r.ok, code: r.code, 零变化: before === after }));
    }
  }

  /* ---------------- C. 撞内置 key ---------------- */
  console.log('\n--- C. 撞内置 key：整份拒绝，不静默改名 ---');
  {
    const f = path.join(TMP, 'collide.json');
    fs.writeFileSync(f, JSON.stringify({
      schemaVersion: 1,
      scenes: [SAMPLE({ key: 'daily', label: '假装日常' }), SAMPLE({ key: 'ok-one', label: '合法的' })],
    }), 'utf8');
    const s = boot([]);
    s.ctx.__openPath = f;
    const r = await s.ipc.h['scene:import'](null, { source: 'file' });
    ok(r.ok === false, '撞内置 key 的整份文件被拒（ok:false）', J({ ok: r.ok, code: r.code }));
    ok((s.ctx.settings.userScenes || []).length === 0,
      '★ 合法的第二条也没有被偷偷写入（不「导一半」）',
      'userScenes=' + J(s.ctx.settings.userScenes.length));
  }

  /* ---------------- D. 二次导入幂等 ---------------- */
  console.log('\n--- D. 同一份文件导入两次：条目不翻倍 ---');
  {
    const s = boot([]);
    const e1 = await s.ipc.h['scene:export'](null, { scenes: [SAMPLE()], source: 'file' });
    s.ctx.__openPath = e1.data.file;
    const i1 = await s.ipc.h['scene:import'](null, { source: 'file' });
    const n1 = (s.ctx.settings.userScenes || []).length;
    const i2 = await s.ipc.h['scene:import'](null, { source: 'file' });
    const n2 = (s.ctx.settings.userScenes || []).length;
    ok(i1.data.added === 1 && n1 === 1, '第一次导入 added=1', 'n=' + n1);
    ok(i2.ok === true && n2 === n1, '★ 第二次导入不翻倍（同 key 不重复插入）', J({ added: i2.data && i2.data.added, n2 }));
  }

  console.log('\n=======================================');
  console.log('场景导出/导入走查：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log(fail === 0 ? '结果：SCENE-IO ALL PASS' : '结果：HAS FAILURES');
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* 忽略 */ }
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('探针异常：' + (e && e.stack || e)); process.exit(2); });
