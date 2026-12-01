'use strict';
/* _check_v34_b.js —— v3.4 REQ#6「任务到期提醒」**真跑**门禁（不是静态锚）
 *
 * 为什么单独一个门禁：v3.4 的 8 条需求里，只有提醒是**时间驱动**的 ——
 *   静态断言能证明「调了 scheduleReminders」，证不了「到点真的会 notify」。
 *   本文件用临时库 + 假 ipcMain + 假 notify 真跑一遍，读数按毫秒等出来。
 *
 * 覆盖（每条都真调 tasks:save / toggle / remove，再等 timer 兑现）：
 *   U1 新建带计划时间 → 到点 notify 一次，文案 = 「计划时间已到：<标题>」
 *   U2 排程留痕（diag「任务提醒排程：N 条」）—— 真机上这是唯一可观测点
 *   U3 窗口内远期（+6h）不立即触发；窗口外（+25h）压根不排程（24h 窗口口径）
 *   U4 到点前完成任务 → 不提醒（幽灵提醒）
 *   U5 到点前删除任务 → 不提醒
 *   U6 ★ 改计划时刻 → 必须按**新时刻**提醒（2026-10-22 真跑抓出的 bug：按 taskId 去重会让
 *      新时刻永远不生效、旧 timer 到点又把自己删掉 → 提醒彻底丢失）
 *   G  变异体真跑：把「时刻变了清旧重排」改成「排过就跳过」→ U6 场景必须变红（牙有齿）
 *
 * 纪律：不碰仓库库、不碰用户库（os.tmpdir 临时库，用完即弃）；不写 stdout 以外的东西。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const TASKS_SRC = path.join(ROOT, 'tasks', 'index.js');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n===== ' + t + ' ====='); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dbLayer = require(path.join(__dirname, '..', 'db/db'));

// 装一套「假 ipcMain + 假 ctx」：notify 收进数组，diag 收进数组，库是临时库
function makeRig(modPath) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v34b-'));
  const dbPath = path.join(tmp, 'glean.db');
  dbLayer.reset();
  const inst = dbLayer.openDb({ dbPath: dbPath, diag: () => {} });
  if (!inst) throw new Error('临时库 openDb 失败');
  const notices = [];
  const logs = [];
  const handlers = {};
  const fakeIpc = { handle: (n, f) => { handlers[n] = f; } };
  const mod = require(modPath);
  mod.register(fakeIpc, {
    activeLib: () => ({ id: 'lib-r' }),
    findLib: () => null,
    diag: (m) => logs.push(String(m)),
    db: dbLayer,
    notify: (title, body) => notices.push({ title: String(title), body: String(body), at: Date.now() }),
  });
  return { notices, logs, call: (ch, a) => handlers[ch]({}, a), tmp, mod };
}

(async () => {
  // ---------------------------------------------------------------- 正常体
  section('U. 提醒真跑（正常模块）');
  const rig = makeRig(path.join(ROOT, 'tasks', 'index.js'));
  ok(rig.notices.length === 0 && rig.logs.some((l) => l.indexOf('任务提醒排程') >= 0),
    'U0 装好：假 notify 空数组起步 + 挂载即首扫已留痕', 'logs=' + rig.logs.length);

  // U1/U2：新建 1.2 秒后到点
  const t0 = Date.now();
  await rig.call('tasks:save', {
    libraryId: 'lib-r', title: '甲任务', dueDate: null, dueTime: null, planAtMs: t0 + 1200,
  });
  ok(rig.logs.some((l) => /^任务提醒排程：\d+ 条（24h 窗口）$/.test(l)),
    'U2 排程留痕 diag「任务提醒排程：N 条（24h 窗口）」', rig.logs.filter((l) => l.indexOf('排程') >= 0).slice(-1).join(''));
  ok(rig.notices.length === 0, 'U1a 建完瞬间不触发（还没到点）', 'n=' + rig.notices.length);
  await sleep(1900);
  ok(rig.notices.length === 1, 'U1b \u2605 到点触发恰 1 次 notify', 'n=' + rig.notices.length);
  ok(rig.notices[0] && rig.notices[0].title === '任务提醒', 'U1c 通知标题 = 任务提醒', JSON.stringify(rig.notices[0] && rig.notices[0].title));
  ok(rig.notices[0] && rig.notices[0].body === '计划时间已到：甲任务', 'U1d 通知正文含任务标题', JSON.stringify(rig.notices[0] && rig.notices[0].body));
  {
    const lag = rig.notices[0] ? rig.notices[0].at - (t0 + 1200) : -1;
    ok(lag >= -60 && lag <= 900, 'U1e 触发时刻贴合计划时刻（误差 ≤900ms）', 'lag=' + lag + 'ms');
  }

  // U3a：窗口内远期（+6h）不立即触发
  const base3 = rig.notices.length;
  await rig.call('tasks:save', { libraryId: 'lib-r', title: '乙任务', planAtMs: Date.now() + 6 * 3600 * 1000 });
  await sleep(700);
  ok(rig.notices.length === base3, 'U3a \u2605 6 小时后到点 → 现在不触发（不是「建了就弹」）', 'n=' + (rig.notices.length - base3));
  // U3b：窗口外（+25h）压根不排程
  const before4 = rig.logs.length;
  await rig.call('tasks:save', { libraryId: 'lib-r', title: '丙任务', planAtMs: Date.now() + 25 * 3600 * 1000 });
  const lastPlan = rig.logs.slice(before4).filter((l) => l.indexOf('任务提醒排程') >= 0).pop() || '';
  ok(/任务提醒排程：1 条/.test(lastPlan),
    'U3b 25 小时后到点 → 不进 24h 窗口（排程数仍是上一条 乙任务 = 1）', lastPlan);

  // U4：到点前完成 → 不提醒
  const base4 = rig.notices.length;
  const r4 = await rig.call('tasks:save', { libraryId: 'lib-r', title: '丁任务', planAtMs: Date.now() + 900 });
  const id4 = r4 && r4.data && r4.data.id;
  await rig.call('tasks:toggle', { libraryId: 'lib-r', id: id4, done: true });
  await sleep(1400);
  ok(rig.notices.length === base4, 'U4 \u2605 到点前勾完成 → 不弹（幽灵提醒已清）', 'n=' + (rig.notices.length - base4));
  ok(rig.logs.slice(-6).some((l) => /排程：2 条|排程：1 条/.test(l)), 'U4b 完成后重排一次（乙/丙 仍在窗口内）');

  // U5：到点前删除 → 不提醒
  const base5 = rig.notices.length;
  const r5 = await rig.call('tasks:save', { libraryId: 'lib-r', title: '戊任务', planAtMs: Date.now() + 900 });
  const id5 = r5 && r5.data && r5.data.id;
  await rig.call('tasks:remove', { libraryId: 'lib-r', id: id5 });
  await sleep(1400);
  ok(rig.notices.length === base5, 'U5 \u2605 到点前删除 → 不弹', 'n=' + (rig.notices.length - base5));

  // U6：改计划时刻（本轮修的 bug）—— 先排 6 秒后，再改成 0.7 秒后
  const base6 = rig.notices.length;
  const t6 = Date.now();
  const r6 = await rig.call('tasks:save', { libraryId: 'lib-r', title: '己任务', planAtMs: t6 + 6000 });
  const id6 = r6 && r6.data && r6.data.id;
  await sleep(200);
  await rig.call('tasks:save', { libraryId: 'lib-r', id: id6, title: '己任务', planAtMs: Date.now() + 700 });
  await sleep(1500);
  ok(rig.notices.length === base6 + 1,
    'U6 \u2605\u2605 计划时刻从 6s 改到 0.7s → 按**新时刻**提醒（不是等 6s，也不是永不提醒）',
    'n=' + (rig.notices.length - base6));
  {
    const hit = rig.notices[base6];
    const lag = hit ? hit.at - t6 : -1;
    ok(lag >= 0 && lag <= 2500, 'U6b 触发落在改后的时刻附近（≤2.5s，而非 6s）', 'lag=' + lag + 'ms');
  }

  // ---------------------------------------------------------------- 变异体
  section('G. 变异体真跑（牙）');
  const src = fs.readFileSync(TASKS_SRC, 'utf8');
  const MUT_FROM = 'if (cur && cur.at === at) continue;';
  const MUT_TO = 'if (cur) continue;';
  ok(src.indexOf(MUT_FROM) >= 0, 'G1 变异锚在源码里逐字存在', MUT_FROM);
  const mutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v34b-mut-'));
  const mutPath = path.join(mutDir, 'tasks-mut.js');
  fs.writeFileSync(mutPath, src.replace(MUT_FROM, MUT_TO), 'utf-8');
  ok(fs.readFileSync(mutPath, 'utf8').indexOf(MUT_TO) >= 0, 'G2 变异体已落盘（锚真的被替换）');

  const rig2 = makeRig(mutPath);
  const t7 = Date.now();
  const r7 = await rig2.call('tasks:save', { libraryId: 'lib-r', title: '庚任务', planAtMs: t7 + 6000 });
  const id7 = r7 && r7.data && r7.data.id;
  await sleep(200);
  await rig2.call('tasks:save', { libraryId: 'lib-r', id: id7, title: '庚任务', planAtMs: Date.now() + 700 });
  await sleep(1500);
  ok(rig2.notices.length === 0,
    'G3 \u2605 变异体在「改时刻」场景下**一条都不弹**（旧实现按 taskId 去重 → 新时刻被吞）',
    'n=' + rig2.notices.length);
  ok(rig.notices.length >= base6 + 1 && rig2.notices.length === 0,
    'G4 同一场景：正常体弹了、变异体没弹 → 判据有牙（pristine=true / mutated=false）');

  console.log('\nv3.4 提醒真跑：pass=' + pass + ' fail=' + fail);
  if (fail) console.log('FAILED: ' + fails.join(' | '));
  process.exitCode = fail ? 1 : 0;
})().catch((e) => {
  console.error('CHECK ERROR: ' + (e && e.stack || e));
  process.exit(2);
});
