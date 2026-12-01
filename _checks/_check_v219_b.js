// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v219_b.js —— v2.19.0 A 批 B 专项门禁：⑤ 事件流 / ④ 会话持久化 / ⑥ 查询统计
 *
 * 覆盖：
 *   ⑤ Trajectory 事件流与回放（ai/trace.js 纯函数 + jsonl 落盘 + 读取/导出）
 *      · 五相相名 = 既有 ai:tool 那套（call/await/result/denied/aborted），禁自创
 *      · lineOf/parseJsonl 往返；畸形行跳过并计数
 *      · groupBySession 按会话成组；querySessions 过滤 + 排序 + 截断
 *      · statsOf 按相/按工具统计；exportText 两种格式
 *      · 纯函数模块：不 require electron / 不写 stdout（可被门禁 require 直测）
 *   ④ 会话持久化与格式版本化（ai/session.js）
 *      · 自定义格式版本号；normalize/merge 幂等；迁移既有 localStorage v1 数据
 *      · 主进程落盘（读/写/删）
 *   ⑥ 查询 / 统计 / 标题
 *      · 基于 ⑤ 索引的查询与统计；LLM 标题默认关（开关前明示花 token）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _check_v219_b.js）；
 *       切片用标记区；反向钉禁裸值；变异全局替换 repAll；关键否定断言配「有牙自证」。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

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
/** 纯模块求值（不触发 electron 顶层 require）：ai/trace.js / ai/session.js 均纯函数 */
function evalPure(src) {
  const M = { exports: {} };
  new Function('module', 'exports', 'require', 'process', src)(M, M.exports, require, { env: {} });
  return M.exports;
}

const AIX = readSrc('ai/index.js');
const MAIN = readSrc('main.js');

console.log('===== v2.19.0 A 批 B 门禁：⑤ 事件流 / ④ 会话持久化 / ⑥ 查询统计 =====');

(async () => {

// ==========================================================================
section('A. ⑤ Trajectory 事件流（ai/trace.js 纯函数）');
// ==========================================================================
{
  let TSRC = null;
  try { TSRC = readSrc('ai/trace.js'); } catch (_) { TSRC = null; }
  let T = null;
  try { T = require(path.join(__dirname, '..', 'ai/trace.js')); } catch (_) { T = null; }

  ok(!!TSRC, 'A1 ★ ai/trace.js 存在');
  ok(!!T && typeof T === 'object', 'A1 ai/trace.js 可 require（纯函数模块）');

  if (T) {
    // A2：五相相名 = 既有 ai:tool 那套（禁自创）
    const wantPhases = ['call', 'await', 'result', 'denied', 'aborted'];
    ok(Array.isArray(T.PHASES) && T.PHASES.slice().sort().join(',') === wantPhases.slice().sort().join(','),
      'A2 ★ PHASES 恰为既有五相（call/await/result/denied/aborted）', (T.PHASES || []).join(','));
    // 与 ai/index.js 实际发射相名一致（从源码抽 phase:'x'）
    const emitted = Array.from(new Set((AIX.match(/phase:\s*'([a-z]+)'/g) || [])
      .map((s) => s.replace(/.*'([a-z]+)'.*/, '$1')))).sort();
    ok(emitted.join(',') === wantPhases.slice().sort().join(','),
      'A2 ★ 五相与 ai/index.js 实际发射一致（未自创）', emitted.join(','));

    // A3：格式版本号存在且为正整数
    ok(typeof T.TRACE_VERSION === 'number' && Number.isInteger(T.TRACE_VERSION) && T.TRACE_VERSION > 0,
      'A3 ★ TRACE_VERSION 为正整数（格式版本化）', 'v=' + T.TRACE_VERSION);

    // A4：lineOf → 合法 JSON 行，含版本/相/会话/时间戳
    const ev = { reqId: 'r1', phase: 'call', id: 'c1', name: 'glean.search_notes', turn: 0 };
    const line = T.lineOf(ev, { sessionId: 's1', ts: 111 });
    let parsed = null; try { parsed = JSON.parse(line); } catch (_) {}
    ok(parsed && parsed.v === T.TRACE_VERSION && parsed.phase === 'call' && parsed.sessionId === 's1'
      && parsed.reqId === 'r1' && parsed.name === 'glean.search_notes' && parsed.ts === 111,
      'A4 ★ lineOf 产出单行 JSON（含 v/phase/sessionId/reqId/ts）', line);

    // A5：parseJsonl 往返 + 畸形行跳过并计数
    const text = line + '\n\n{ not json }\n' + T.lineOf({ reqId: 'r1', phase: 'result', id: 'c1', ok: true, turn: 0 }, { sessionId: 's1', ts: 112 }) + '\n';
    const pr = T.parseJsonl(text);
    ok(pr.events.length === 2 && pr.bad === 1, 'A5 ★ parseJsonl 跳过畸形行并计数', 'events=' + pr.events.length + ' bad=' + pr.bad);

    // A6：groupBySession 按会话成组
    const g = T.groupBySession(pr.events);
    ok(g && Array.isArray(g.s1) && g.s1.length === 2, 'A6 ★ groupBySession 按 sessionId 成组', JSON.stringify(Object.keys(g || {})));

    // A7：statsOf 统计（按相 / 按工具 / 失败数 / 耗时）
    const st = T.statsOf(pr.events);
    ok(st && st.total === 2 && st.byPhase && st.byPhase.call === 1 && st.byPhase.result === 1,
      'A7 ★ statsOf 按相统计正确', JSON.stringify(st && st.byPhase));

    // A8：exportText 两种格式（jsonl / md）
    const ej = T.exportText(pr.events, 'jsonl');
    const em = T.exportText(pr.events, 'md');
    ok(typeof ej === 'string' && ej.split('\n').filter(Boolean).length === 2 && typeof em === 'string' && /call|result/.test(em),
      'A8 ★ exportText 支持 jsonl / md 两种导出');

    // A9：纯函数优先 —— 不依赖 electron、不写 stdout（数据函数 lineOf/parseJsonl/… 无副作用）
    ok(!/require\(\s*['"]electron['"]\s*\)/.test(TSRC)
      && !/console\.(log|error)/.test(TSRC) && !/process\.stdout/.test(TSRC),
      'A9 ★ ai/trace.js 不依赖 electron / 不写 stdout（数据函数纯）');

    // A10：fs 落盘辅助（appendEvent / readEvents）——用临时目录实测
    if (typeof T.appendEvent === 'function' && typeof T.readEvents === 'function') {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v219b-trace-'));
      const f = T.traceFilePath ? T.traceFilePath(dir, 's1') : path.join(dir, 's1.jsonl');
      T.appendEvent(f, ev, { sessionId: 's1', ts: 111 });
      T.appendEvent(f, { reqId: 'r1', phase: 'result', id: 'c1', ok: true, turn: 0 }, { sessionId: 's1', ts: 112 });
      const rr = T.readEvents(f);
      ok(rr.events.length === 2 && rr.bad === 0, 'A10 ★ appendEvent/readEvents jsonl 落盘往返', 'n=' + rr.events.length);
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
    } else {
      ok(false, 'A10 ★ appendEvent/readEvents 落盘辅助存在');
    }

    // A11：querySessions 过滤 + 排序 + 截断（纯函数）
    const sessions = [
      { id: 'a', t1: 300, title: 'Alpha', doc: 'x.md', events: [] },
      { id: 'b', t1: 100, title: 'Beta', doc: 'y.md', events: [] },
      { id: 'c', t1: 200, title: 'Gamma', doc: 'z.md', events: [] },
    ];
    const q1 = T.querySessions(sessions, {});
    ok(q1.length === 3 && q1[0].id === 'a' && q1[2].id === 'b', 'A11 ★ querySessions 按 t1 倒序');
    const q2 = T.querySessions(sessions, { q: 'Beta' });
    ok(q2.length === 1 && q2[0].id === 'b', 'A11 ★ querySessions 关键字过滤');
    const q3 = T.querySessions(sessions, { limit: 2 });
    ok(q3.length === 2, 'A11 ★ querySessions 截断 limit');
  }
}

// ==========================================================================
section('B. ⑤ 集成：ai/index.js 落盘接入 + IPC 通道');
// ==========================================================================
{
  const aiChans = (AIX.match(/ipcMain\.handle\('([^']+)'/g) || [])
    .map((s) => s.replace(/^ipcMain\.handle\('/, '').replace(/'$/, ''));

  // B1：require(path.join(__dirname, '..', 'trace'))
  ok(/require\(\s*['"]\.\/trace['"]\s*\)/.test(AIX), 'B1 ★ ai/index.js 引入 ./trace');

  // B2：两条新通道已注册
  ok(aiChans.indexOf('ai:trace:list') >= 0, 'B2 ★ 注册 ai:trace:list');
  ok(aiChans.indexOf('ai:trace:export') >= 0, 'B2 ★ 注册 ai:trace:export');

  // B3：⑤ 两条通道已注册（能力替身正向钉；精确通道数由 C10（最新）锚定）
  ok(aiChans.indexOf('ai:trace:list') >= 0 && aiChans.indexOf('ai:trace:export') >= 0 && aiChans.length >= 18,
    'B3 ★ ⑤ trace:list/export 已注册（精确计数见 C10）', 'n=' + aiChans.length);

  // B4：main.js 仍 33（新通道挂 ai 模块，repo 既有约定）
  ok((MAIN.match(/ipcMain\.handle\(/g) || []).length === 38, 'B4 ★ main.js ipcMain.handle 仍 36（新通道挂 ai 模块）');

  // B5：落盘接入 —— send('ai:tool', …) 路径存在 trace 记录锚（三处共用 send）
  ok(/function\s+recordTrace\s*\(/.test(AIX), 'B5 ★ ai/index.js 有 recordTrace 落盘函数');
  ok(/channel\s*===\s*'ai:tool'/.test(AIX) && /recordTrace\(/.test(AIX),
    'B5 ★ send 通道为 ai:tool 时接入 recordTrace（五相全落盘）');

  // B6：挂载日志含新通道（能力替身正向钉；精确条数由 C10 锚定）
  ok(/已挂载（\d+ 通道[^）]*trace:list[^）]*trace:export/.test(AIX), 'B6 ★ 挂载日志含 trace:list/trace:export');
}

// ==========================================================================
section('C. ④ 会话持久化与格式版本化（ai/session.js）');
// ==========================================================================
{
  let SSRC = null;
  try { SSRC = readSrc('ai/session.js'); } catch (_) { SSRC = null; }
  let S = null;
  try { S = require(path.join(__dirname, '..', 'ai/session.js')); } catch (_) { S = null; }

  ok(!!SSRC, 'C1 ★ ai/session.js 存在');
  ok(!!S && typeof S === 'object', 'C1 ai/session.js 可 require');

  if (S) {
    // C2：格式版本号
    ok(typeof S.SESSION_FORMAT_VERSION === 'number' && Number.isInteger(S.SESSION_FORMAT_VERSION) && S.SESSION_FORMAT_VERSION > 0,
      'C2 ★ SESSION_FORMAT_VERSION 为正整数（自定义格式版本号）', 'v=' + S.SESSION_FORMAT_VERSION);
    // 迁移源键 = 既有 localStorage 键
    ok(S.LEGACY_KEY === 'glean-ai-chat-log-v1', 'C2 ★ LEGACY_KEY 指向既有 localStorage 键', S.LEGACY_KEY);

    // C3：normalizeSession 规整 + 截断
    const raw = { id: 's1', t0: 1, t1: 2, doc: 'a.md', msgs: Array.from({ length: 100 }, (_, i) => ({ role: 'user', content: 'm' + i })) };
    const n = S.normalizeSession(raw);
    ok(n && n.id === 's1' && n.doc === 'a.md' && n.msgs.length === S.MSG_MAX && n.msgs[0].content === 'm' + (100 - S.MSG_MAX),
      'C3 ★ normalizeSession 规整且截断到 MSG_MAX', 'msgs=' + (n && n.msgs.length));
    ok(S.normalizeSession(null) === null && S.normalizeSession({}) === null, 'C3 normalizeSession 拒绝无 id 输入');

    // C4：migrateLegacy（既有 localStorage v1 数组 → 新格式 + 版本号）
    const legacy = [{ id: 'a', t0: 1, t1: 2, doc: 'x.md', msgs: [{ role: 'user', content: 'hi' }] }, { id: 'b', msgs: [] }, null];
    const mg = S.migrateLegacy(legacy);
    ok(mg && mg.v === S.SESSION_FORMAT_VERSION && mg.migrated === 2 && Array.isArray(mg.sessions) && mg.sessions.length === 2,
      'C4 ★ migrateLegacy 迁移既有 localStorage 数据 + 打版本号', 'migrated=' + (mg && mg.migrated));
    ok(mg.sessions.every((s) => s && typeof s.id === 'string'), 'C4 ★ 迁移结果会话均含 id');

    // C5：mergeSessions 去重（同 id 取新）/ 倒序 / 上限
    const merged = S.mergeSessions(
      [{ id: 'a', t1: 10, msgs: [] }, { id: 'b', t1: 5, msgs: [] }],
      [{ id: 'a', t1: 20, msgs: [] }, { id: 'c', t1: 7, msgs: [] }]);
    ok(merged.length === 3 && merged[0].id === 'a' && merged[0].t1 === 20 && merged.map((s) => s.id).join(',') === 'a,c,b',
      'C5 ★ mergeSessions 同 id 取新 + 按 t1 倒序', merged.map((s) => s.id + '@' + s.t1).join(','));
    const many = Array.from({ length: S.SESSION_MAX + 5 }, (_, i) => ({ id: 'm' + i, t1: i, msgs: [] }));
    ok(S.mergeSessions([], many).length === S.SESSION_MAX, 'C5 ★ mergeSessions 上限 SESSION_MAX', 'n=' + S.mergeSessions([], many).length);

    // C6：deleteSession
    ok(S.deleteSession([{ id: 'a', msgs: [] }, { id: 'b', msgs: [] }], 'a').map((s) => s.id).join(',') === 'b',
      'C6 ★ deleteSession 按 id 删除');

    // C7：store 读/写往返 + 版本号（临时目录）
    if (typeof S.readStore === 'function' && typeof S.writeStore === 'function') {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v219b-sess-'));
      const f = path.join(dir, 'ai-sessions.json');
      const w = S.writeStore(f, { sessions: [{ id: 'a', t1: 3, msgs: [{ role: 'user', content: 'k' }] }] });
      const back = S.readStore(f);
      const disk = JSON.parse(fs.readFileSync(f, 'utf8'));
      ok(w && disk.v === S.SESSION_FORMAT_VERSION && back.sessions.length === 1 && back.sessions[0].id === 'a',
        'C7 ★ writeStore/readStore 往返 + 落盘带格式版本号', 'v=' + disk.v);
      // C8：upgradeStore 幂等升版
      const up = S.upgradeStore({ v: 0, sessions: [{ id: 'a', msgs: [] }] });
      ok(up.v === S.SESSION_FORMAT_VERSION && up.sessions.length === 1, 'C8 ★ upgradeStore 升版幂等', 'from=' + up.upgradedFrom);
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
    } else {
      ok(false, 'C7 ★ readStore/writeStore 存在');
    }

    // C9：纯模块（不依赖 electron / 不写 stdout）
    ok(!/require\(\s*['"]electron['"]\s*\)/.test(SSRC) && !/console\.(log|error)/.test(SSRC) && !/process\.stdout/.test(SSRC),
      'C9 ★ ai/session.js 不依赖 electron / 不写 stdout');

    // C11（v2.19 出包前修 · 修 3）：损坏文件**改名留档**，绝不静默清库
    {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v219b-corrupt-'));
      const f = path.join(dir, 'ai-sessions.json');
      S.writeStore(f, { sessions: [{ id: 'keep', t1: 5, msgs: [{ role: 'user', content: '宝贵历史' }] }] });
      fs.writeFileSync(f, '{ "v": 1, "sessions": [ BROKEN', 'utf8'); // 模拟半截写 / 手工损坏
      const r1 = S.readStore(f);
      ok(r1.corrupt === true && r1.sessions.length === 0, 'C11 ★ 损坏文件被识别为 corrupt（非当空库静默）', JSON.stringify({ corrupt: r1.corrupt, n: r1.sessions.length }));
      ok(r1.moved === true && r1.corruptPath && fs.existsSync(r1.corruptPath), 'C11 ★ 坏文件已改名留档（.corrupt-<时间戳>）', r1.corruptPath ? path.basename(r1.corruptPath) : 'null');
      ok(!fs.existsSync(f), 'C11 ★ 原路径已让出（后续写入落新文件，不覆写坏文件）');
      ok(!!(r1.corruptPath && fs.readFileSync(r1.corruptPath, 'utf8').indexOf('BROKEN') >= 0), 'C11 ★ 留档文件保留原始坏字节（可人工抢救）');
      const r2 = S.readStore(f);
      ok(!r2.corrupt && r2.sessions.length === 0, 'C11 ★ 留档后再次读 = 合法空库（corrupt 不再触发）');
      const w2 = S.writeStore(f, { sessions: [{ id: 'new', t1: 9, msgs: [{ role: 'user', content: 'x' }] }] });
      ok(w2 === true && JSON.parse(fs.readFileSync(f, 'utf8')).sessions.length === 1, 'C11 ★ 留档后写入正常（新文件）');
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
    }

    // C12（v2.19 出包前修 · 修 3）：原子写 —— 不残留 .tmp，写完即最终内容
    {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v219b-atomic-'));
      const f = path.join(dir, 'ai-sessions.json');
      const w = S.writeStore(f, { sessions: [{ id: 'a', t1: 1, msgs: [] }] });
      ok(w === true && fs.existsSync(f), 'C12 ★ 原子写落盘成功');
      ok(!fs.existsSync(f + '.tmp'), 'C12 ★ 不残留 <file>.tmp（rename 后已清理）');
      ok(JSON.parse(fs.readFileSync(f, 'utf8')).v === S.SESSION_FORMAT_VERSION, 'C12 ★ 落盘内容完整可解析');
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
    }

    // C13（v2.19 出包前修 · 修 3）：ENOENT（首次运行）→ 合法空库（不标 corrupt、不碰盘）
    {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v219b-enoent-'));
      const f = path.join(dir, 'nope.json');
      const r = S.readStore(f);
      ok(r && !r.corrupt && Array.isArray(r.sessions) && r.sessions.length === 0, 'C13 ★ 文件不存在 → 合法空库（corrupt 不触发）');
      ok(!fs.existsSync(f), 'C13 ★ ENOENT 不创建 / 不占用任何文件');
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
    }
  }

  // C10：集成 —— 落盘通道 + 通道计数（读 ai/index.js）
  ok(/require\(\s*['"]\.\/session['"]\s*\)/.test(AIX), 'C10 ★ ai/index.js 引入 ./session');
  const aiChans2 = (AIX.match(/ipcMain\.handle\('([^']+)'/g) || []).map((s) => s.replace(/^ipcMain\.handle\('/, '').replace(/'$/, ''));
  const wanted = ['ai:session:list', 'ai:session:get', 'ai:session:save', 'ai:session:delete', 'ai:session:migrate'];
  ok(wanted.every((c) => aiChans2.indexOf(c) >= 0), 'C10 ★ 注册 5 条 ai:session:* 通道', wanted.filter((c) => aiChans2.indexOf(c) >= 0).length + '/5');
  ok(aiChans2.length >= 23, 'C10 ★ AI 通道数 ≥ 23（精确计数见 D7）', 'n=' + aiChans2.length);
  ok((MAIN.match(/ipcMain\.handle\(/g) || []).length === 38, 'C10 ★ main.js 仍 36');
  ok(/已挂载（\d+ 通道[^）]*session:migrate/.test(AIX), 'C10 ★ 挂载日志含 session:migrate');
}

// ==========================================================================
section('D. ⑥ 会话查询 / 统计 / 标题（LLM 标题默认关）');
// ==========================================================================
{
  let S6 = null;
  try { S6 = require(path.join(__dirname, '..', 'ai/session.js')); } catch (_) { S6 = null; }

  // D1：⑥ 纯函数随 session.js 扩展
  ok(S6 && typeof S6.statsOfSessions === 'function', 'D1 ★ session.js 导出 statsOfSessions');
  ok(S6 && typeof S6.titleSourceText === 'function', 'D1 ★ session.js 导出 titleSourceText');

  // D2：statsOfSessions 统计正确
  if (S6 && S6.statsOfSessions) {
    const st = S6.statsOfSessions([
      { id: 'a', t0: 10, t1: 20, doc: 'x.md', msgs: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'yo' }] },
      { id: 'b', t0: 5, t1: 30, doc: 'y.md', msgs: [] },
    ]);
    ok(st && st.count === 2 && st.msgs === 2 && st.docs === 2 && st.spanT0 === 5 && st.spanT1 === 30,
      'D2 ★ statsOfSessions 统计正确', JSON.stringify(st));
  }
  // D3：titleSourceText 纯函数（取用户内容 + 长度约束）
  if (S6 && S6.titleSourceText) {
    const t = S6.titleSourceText({ id: 'a', msgs: [{ role: 'user', content: '帮我总结这篇文章' }, { role: 'assistant', content: '好的' }] }, 100);
    ok(typeof t === 'string' && /帮我总结这篇文章/.test(t), 'D3 ★ titleSourceText 取用户内容');
    const t2 = S6.titleSourceText({ id: 'a', msgs: [{ role: 'user', content: 'x'.repeat(500) }] }, 50);
    ok(typeof t2 === 'string' && t2.length <= 120, 'D3 ★ titleSourceText 受长度约束', 'len=' + (t2 && t2.length));
  }

  // D4~D6：集成（配置缺省 + 标题默认关拒绝）
  const { createAi } = require(path.join(__dirname, '..', 'ai/index.js'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v219b-ai6-'));
  fs.writeFileSync(path.join(tmp, 'ai-config.json'), JSON.stringify({
    baseUrl: 'http://127.0.0.1:1/v1', model: 'm', keyEncrypted: 'aGVsbG8=', keyAlgo: 'safeStorage', keyTail: 'test', savedAt: '',
  }));
  const handlers6 = {};
  const mod6 = createAi({
    userDataDir: () => tmp,
    safeStorage: { isEncryptionAvailable: () => true, decryptString: () => 'sk-test', encryptString: () => Buffer.from('x') },
    getWindow: () => ({ isDestroyed: () => false, webContents: { send: () => {} } }),
    diag: () => {}, activeLib: () => ({ id: 't', name: 'lib', path: tmp }), safeJoin: (a, b) => path.resolve(a, b),
  });
  mod6.register({ handle: (ch, fn) => { handlers6[ch] = fn; } });

  const cfg6 = handlers6['ai:config:get']();
  ok(cfg6 && cfg6.autoTitle === false, 'D4 ★ autoTitle 缺省 false（LLM 标题默认关）', 'autoTitle=' + (cfg6 && cfg6.autoTitle));
  // D5：白名单只收布尔
  handlers6['ai:config:set'](null, { autoTitle: 123 });
  ok(handlers6['ai:config:get']().autoTitle === false, 'D5 ★ 非布尔 autoTitle 被忽略（仍 false）');
  handlers6['ai:config:set'](null, { autoTitle: true });
  ok(handlers6['ai:config:get']().autoTitle === true, 'D5 ★ autoTitle=true 可写入');
  handlers6['ai:config:set'](null, { autoTitle: false });

  // D6：默认关 —— 未开开关且未 force → 拒绝，且文案提示会花 token
  if (typeof handlers6['ai:session:title'] === 'function') {
    const tr = await handlers6['ai:session:title'](null, { sessionId: 's-x' });
    ok(tr && tr.ok === false && tr.code === 1008 && /token/i.test(tr.error || ''), 'D6 ★ 标题默认关：返回 code=1008 且提示会花 token', JSON.stringify(tr));
  } else {
    ok(false, 'D6 ★ ai:session:title 通道存在');
  }

  // D7：集成通道计数
  const aiChans3 = (AIX.match(/ipcMain\.handle\('([^']+)'/g) || []).map((s) => s.replace(/^ipcMain\.handle\('/, '').replace(/'$/, ''));
  ok(aiChans3.indexOf('ai:session:stats') >= 0 && aiChans3.indexOf('ai:session:title') >= 0, 'D7 ★ 注册 ai:session:stats / ai:session:title');
  ok(aiChans3.length === 26, 'D7 ★ AI 通道数 = 26（23 + ⑥ 新增 2 + ⑦ clear 1）', 'n=' + aiChans3.length);
  ok((MAIN.match(/ipcMain\.handle\(/g) || []).length === 38, 'D7 ★ main.js 仍 36');
  ok(/已挂载（26 通道[^）]*session:title[^）]*session:clear/.test(AIX), 'D7 ★ 挂载日志更新为 26 通道且含 session:title/session:clear');

  // D8：⑦ ai:session:clear —— 破坏性操作用**单一通道原子清空**（非渲染层循环重建事务语义）
  ok(aiChans3.indexOf('ai:session:clear') >= 0, 'D8 ★ 注册 ai:session:clear');
  if (typeof S6.clearStore === 'function') {
    const cs = S6.clearStore();
    ok(cs && cs.v === S6.SESSION_FORMAT_VERSION && Array.isArray(cs.sessions) && cs.sessions.length === 0,
      'D8 ★ clearStore 返回空 store（保留格式版本号）', JSON.stringify(cs));
  } else {
    ok(false, 'D8 ★ session.js 导出 clearStore');
  }
  if (typeof handlers6['ai:session:clear'] === 'function') {
    handlers6['ai:session:save'](null, { id: 'c1', t1: 1, msgs: [] });
    const beforeClear = handlers6['ai:session:list']().sessions.length;
    const cr = handlers6['ai:session:clear']();
    const afterClear = handlers6['ai:session:list']().sessions.length;
    ok(beforeClear >= 1 && cr && cr.ok === true && cr.count === 0 && afterClear === 0,
      'D8 ★ clear 实跑：清空后 list 归零（原子清空）', 'before=' + beforeClear + ' after=' + afterClear);
  } else {
    ok(false, 'D8 ★ ai:session:clear 通道存在');
  }

  // D9（v2.19 出包前修 · 修 3b）：save 拒绝对已存在会话写入空 messages（旧行为 = 静默截空）
  if (typeof handlers6['ai:session:save'] === 'function') {
    const good = handlers6['ai:session:save'](null, { id: 'keepme', t1: 5, msgs: [{ role: 'user', content: 'u' }, { role: 'assistant', content: 'a' }] });
    ok(good && good.ok === true, 'D9 前置：正常保存带消息会话成功');
    const blank = handlers6['ai:session:save'](null, { id: 'keepme', t1: 6, msgs: [] });
    ok(blank && blank.ok === false && blank.code === 1010, 'D9 ★★ 对已存在 id 写空 msgs → 拒绝（code 1010，非静默截空）', JSON.stringify(blank));
    const got = handlers6['ai:session:get'](null, 'keepme');
    ok(got && got.ok === true && got.session.msgs.length === 2, 'D9 ★★ 既有消息未被截空（历史仍在）', 'msgs=' + (got && got.session && got.session.msgs.length));
    // 新 id + 空 msgs 仍允许（不误伤正常流程）
    const fresh = handlers6['ai:session:save'](null, { id: 'brandnew', t1: 1, msgs: [] });
    ok(fresh && fresh.ok === true, 'D9 新 id 空 msgs → 正常保存（不误伤）');
  } else {
    ok(false, 'D9 ★ ai:session:save 通道存在');
  }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
}

// ==========================================================================
section('F. 有牙自证（⑤④⑥：变异必须翻红）');
// ==========================================================================
{
  let TSRC = null;
  try { TSRC = readSrc('ai/trace.js'); } catch (_) { TSRC = null; }
  if (TSRC) {
    // F1：lineOf 若丢掉版本号 v → A4 断言须翻红
    const predA4 = (src) => {
      try {
        const M = evalPure(src);
        const p = JSON.parse(M.lineOf({ reqId: 'r1', phase: 'call', id: 'c1', turn: 0 }, { sessionId: 's1', ts: 111 }));
        return p.v === M.TRACE_VERSION && p.phase === 'call' && p.sessionId === 's1';
      } catch (_) { return false; }
    };
    const m1 = repAll(TSRC, 'v: TRACE_VERSION,', 'v: undefined,');
    if (m1 === TSRC) { ok(false, '有牙自证：⑤ lineOf 版号锚唯一', '★ 锚未命中'); }
    else { teeth++; const a = predA4(TSRC), b = predA4(m1); ok(a && !b, '有牙自证：⑤ lineOf 带格式版本号（变异翻红）', 'pristine=' + a + ' mutated=' + b); }

    // F2：parseJsonl 若不再跳过畸形行 → A5 断言须翻红
    const predA5 = (src) => {
      try {
        const M = evalPure(src);
        const r = M.parseJsonl(M.lineOf({ phase: 'call' }, { sessionId: 's' }) + '\n{ bad }\n');
        return r.events.length === 1 && r.bad === 1;
      } catch (_) { return false; }
    };
    // 变异：把「畸形行计数」改成不计数（bad 恒 0）——锚 try/catch 内的 bad++ 语义
    const anchorBad = 'bad += 1;';
    const m2 = repAll(TSRC, anchorBad, '/* bad skipped disabled */');
    if (m2 === TSRC) { ok(false, '有牙自证：⑤ 畸形行计数锚唯一', '★ 锚未命中（锚="' + anchorBad + '"）'); }
    else { teeth++; const a = predA5(TSRC), b = predA5(m2); ok(a && !b, '有牙自证：⑤ parseJsonl 跳过畸形行并计数（变异翻红）', 'pristine=' + a + ' mutated=' + b); }
  } else {
    ok(false, '有牙自证：⑤ ai/trace.js 缺失（无法自证）');
  }

  // F3：⑤ 集成 —— send 的 ai:tool 落盘钩子若被摘掉 → B5 须翻红
  {
    const predB5 = (src) => /channel\s*===\s*'ai:tool'/.test(src) && /recordTrace\(/.test(src);
    const anchorHook = "channel === 'ai:tool'";
    const m3 = repAll(AIX, anchorHook, "channel === 'ai:toolX'");
    if (m3 === AIX) { ok(false, '有牙自证：⑤ send 落盘钩子锚唯一', '★ 锚未命中（锚="' + anchorHook + '"）'); }
    else { teeth++; ok(predB5(AIX) && !predB5(m3), '有牙自证：⑤ send 内 ai:tool → recordTrace 钩子（变异翻红）', 'pristine=' + predB5(AIX) + ' mutated=' + predB5(m3)); }
  }

  // F4：④ mergeSessions 同 id 取新若退化为「被 incoming 无条件覆盖」→ C5 断言须翻红
  let SSRC2 = null;
  try { SSRC2 = readSrc('ai/session.js'); } catch (_) { SSRC2 = null; }
  if (SSRC2) {
    const predC5 = (src) => {
      try {
        const M = evalPure(src);
        const r = M.mergeSessions([{ id: 'a', t1: 10, msgs: [] }], [{ id: 'a', t1: 20, msgs: [] }]);
        return r.length === 1 && r[0].t1 === 20;
      } catch (_) { return false; }
    };
    // 变异：把「较新才覆盖」改成「仅不存在才插入」，则同 id 取新失效 → C5 断言翻红
    const anchorCmp = 'if (!prev || (s.t1 || 0) >= (prev.t1 || 0)) byId.set(s.id, s);';
    const m4 = repAll(SSRC2, anchorCmp, 'if (!prev) byId.set(s.id, s);');
    if (m4 === SSRC2) { ok(false, '有牙自证：④ mergeSessions 取新锚唯一', '★ 锚未命中（锚="' + anchorCmp + '"）'); }
    else { teeth++; const a = predC5(SSRC2), b = predC5(m4); ok(a && !b, '有牙自证：④ mergeSessions 同 id 取新（变异翻红）', 'pristine=' + a + ' mutated=' + b); }

    // F5：④ migrateLegacy 若丢掉格式版本号 → C4 断言须翻红
    const predC4 = (src) => {
      try {
        const M = evalPure(src);
        const r = M.migrateLegacy([{ id: 'a', msgs: [] }]);
        return r.v === M.SESSION_FORMAT_VERSION && r.migrated === 1;
      } catch (_) { return false; }
    };
    const m5 = repAll(SSRC2, 'v: SESSION_FORMAT_VERSION, source: LEGACY_KEY, migrated: sessions.length, sessions: sessions',
      'v: 0, source: LEGACY_KEY, migrated: sessions.length, sessions: sessions');
    if (m5 === SSRC2) { ok(false, '有牙自证：④ 迁移版号锚唯一', '★ 锚未命中'); }
    else { teeth++; const a = predC4(SSRC2), b = predC4(m5); ok(a && !b, '有牙自证：④ migrateLegacy 打格式版本号（变异翻红）', 'pristine=' + a + ' mutated=' + b); }

    // F6：⑥ LLM 标题默认关 —— 若缺省被改成「开」→ D4 断言须翻红
    {
      const predD4 = (src) => /cfg\.autoTitle\s*=\s*\(cfg\.autoTitle\s*===\s*true\)/.test(src);
      const m6 = repAll(AIX, 'cfg.autoTitle = (cfg.autoTitle === true);', 'cfg.autoTitle = true;');
      if (m6 === AIX) { ok(false, '有牙自证：⑥ 标题缺省关锚唯一', '★ 锚未命中'); }
      else { teeth++; ok(predD4(AIX) && !predD4(m6), '有牙自证：⑥ LLM 标题缺省关（变异翻红）', 'pristine=' + predD4(AIX) + ' mutated=' + predD4(m6)); }
    }

    // F7：⑥ titleSourceText 若去掉长度截断 → D3 断言须翻红
    {
      const predD3 = (src) => {
        try {
          const M = evalPure(src);
          const t = M.titleSourceText({ id: 'a', msgs: [{ role: 'user', content: 'x'.repeat(500) }] }, 50);
          return typeof t === 'string' && t.length <= 120;
        } catch (_) { return false; }
      };
      const m7 = repAll(SSRC2, 'return parts.join(\'\\n\').slice(0, cap);', 'return parts.join(\'\\n\');');
      if (m7 === SSRC2) { ok(false, '有牙自证：⑥ titleSourceText 截断锚唯一', '★ 锚未命中'); }
      else { teeth++; const a = predD3(SSRC2), b = predD3(m7); ok(a && !b, '有牙自证：⑥ titleSourceText 长度截断（变异翻红）', 'pristine=' + a + ' mutated=' + b); }
    }

    // F8：⑦ clearStore 若不再返回空集（退化为保留原会话）→ D8 断言须翻红
    {
      const predClear = (src) => {
        try {
          const M = evalPure(src);
          const c = M.clearStore();
          return !!c && Array.isArray(c.sessions) && c.sessions.length === 0;
        } catch (_) { return false; }
      };
      const anchorClear = 'function clearStore() { return { v: SESSION_FORMAT_VERSION, sessions: [] }; }';
      const m8 = repAll(SSRC2, 'function clearStore() { return { v: SESSION_FORMAT_VERSION, sessions: [] }; }',
        'function clearStore() { return { v: SESSION_FORMAT_VERSION, sessions: [{ id: "x" }] }; }');
      if (m8 === SSRC2) { ok(false, '有牙自证：⑦ clearStore 空集锚唯一', '★ 锚未命中（锚="' + anchorClear + '"）'); }
      else { teeth++; const a = predClear(SSRC2), b = predClear(m8); ok(a && !b, '有牙自证：⑦ clearStore 原子清空（变异翻红）', 'pristine=' + a + ' mutated=' + b); }
    }

    // F9（v2.19 出包前修 · 修 3）：writeStore 原子写锚 —— 去掉 renameSync 即翻红（残留 .tmp / 目标未生成）
    {
      const predAtomic = (src) => {
        try {
          const M = evalPure(src);
          const d = fs.mkdtempSync(path.join(os.tmpdir(), 'v219b-f9-'));
          const f = path.join(d, 's.json');
          const w = M.writeStore(f, { sessions: [{ id: 'a', msgs: [] }] });
          const leftover = fs.existsSync(f + '.tmp');
          fs.rmSync(d, { recursive: true, force: true });
          return w === true && !leftover;
        } catch (_) { return false; }
      };
      const m9 = repAll(SSRC2, 'fs.renameSync(tmp, file);', '/* rename removed */;');
      if (m9 === SSRC2) { ok(false, '有牙自证：修 3 原子写锚唯一', '★ 锚未命中'); }
      else { teeth++; const a = predAtomic(SSRC2), b = predAtomic(m9); ok(a && !b, '有牙自证：修 3 writeStore 原子写（变异翻红）', 'pristine=' + a + ' mutated=' + b); }
    }

    // F10（v2.19 出包前修 · 修 3）：损坏文件改名留档锚 —— 去掉 rename 留档即翻红
    {
      const predQuar = (src) => {
        try {
          const M = evalPure(src);
          const d = fs.mkdtempSync(path.join(os.tmpdir(), 'v219b-f10-'));
          const f = path.join(d, 's.json');
          fs.writeFileSync(f, '{ broken', 'utf8');
          const r = M.readStore(f);
          const moved = !!(r && r.corrupt === true && r.moved === true && !fs.existsSync(f));
          fs.rmSync(d, { recursive: true, force: true });
          return moved;
        } catch (_) { return false; }
      };
      const m10 = repAll(SSRC2, 'try { fs.renameSync(file, corruptPath); moved = true; } catch (_) { moved = false; }',
        'moved = false;');
      if (m10 === SSRC2) { ok(false, '有牙自证：修 3 损坏留档锚唯一', '★ 锚未命中'); }
      else { teeth++; const a = predQuar(SSRC2), b = predQuar(m10); ok(a && !b, '有牙自证：修 3 损坏文件改名留档（变异翻红）', 'pristine=' + a + ' mutated=' + b); }
    }
  } else {
    ok(false, '有牙自证：④ ai/session.js 缺失（无法自证）');
  }
}

// ==========================================================================
console.log('\n================ 汇总 ================');
console.log('v2.19 A 批 B 门禁：pass=' + pass + ' fail=' + fail + '  (有牙自证 ' + teeth + ' 条)');
if (fail) { console.log('FAILED:'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
process.exit(0);

})().catch((e) => { console.error(e); process.exit(1); });
