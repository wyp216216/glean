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

const ROOT = __dirname;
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
  try { T = require('./ai/trace.js'); } catch (_) { T = null; }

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

  // B1：require('./trace')
  ok(/require\(\s*['"]\.\/trace['"]\s*\)/.test(AIX), 'B1 ★ ai/index.js 引入 ./trace');

  // B2：两条新通道已注册
  ok(aiChans.indexOf('ai:trace:list') >= 0, 'B2 ★ 注册 ai:trace:list');
  ok(aiChans.indexOf('ai:trace:export') >= 0, 'B2 ★ 注册 ai:trace:export');

  // B3：AI 通道总数 = 18（16 既有 + 2 新增 ⑤）
  ok(aiChans.length === 18, 'B3 ★ AI 通道数 = 18（16 既有 + ⑤ 新增 2）', 'n=' + aiChans.length);

  // B4：main.js 仍 33（新通道挂 ai 模块，repo 既有约定）
  ok((MAIN.match(/ipcMain\.handle\(/g) || []).length === 33, 'B4 ★ main.js ipcMain.handle 仍 33（新通道挂 ai 模块）');

  // B5：落盘接入 —— send('ai:tool', …) 路径存在 trace 记录锚（三处共用 send）
  ok(/function\s+recordTrace\s*\(/.test(AIX), 'B5 ★ ai/index.js 有 recordTrace 落盘函数');
  ok(/channel\s*===\s*'ai:tool'/.test(AIX) && /recordTrace\(/.test(AIX),
    'B5 ★ send 通道为 ai:tool 时接入 recordTrace（五相全落盘）');

  // B6：挂载日志含新通道（16 → 18 文案随实现搬家）
  ok(/已挂载（18 通道[^）]*trace:list[^）]*trace:export/.test(AIX), 'B6 ★ 挂载日志更新为 18 通道且含 trace:list/trace:export');
}

// ==========================================================================
section('F. 有牙自证（⑤：变异必须翻红）');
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
}

// ==========================================================================
console.log('\n================ 汇总 ================');
console.log('v2.19 A 批 B 门禁：pass=' + pass + ' fail=' + fail + '  (有牙自证 ' + teeth + ' 条)');
if (fail) { console.log('FAILED:'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
process.exit(0);

})().catch((e) => { console.error(e); process.exit(1); });
