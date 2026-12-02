/* ============================================================================
 * _check_v215_chat.js —— v2.15 第 2 件专项门禁：AI 对话多轮上下文
 *
 * 覆盖（renderer.js / index.html）：
 *   A 会话历史状态：内存数组 + 上限常量（20 轮 / 40 条）+ 清空函数
 *   B runAi 组装 messages：system → ...历史 → 本轮 user（顺序断言）
 *   C 历史累积挂在**请求成功之后**（失败 / 中止不进历史）；只记最终文本
 *   D 剪枝：先剪到最近 ≤20 轮再拼（纯函数实跑 + 上限常量核对）
 *   E 「新会话」按钮：index.html 在 .ai-head 内 + renderer.js 有绑定（清历史 + 清日志 + toast）
 *   F 契约：aiChat messages 仍为第 2 参；会话历史落盘（v2.17「本地留档 localStorage」→
 *     **v2.19 A 批B「主进程 ai:session:* 落盘」**：仍不走 aiChat 通道，但**已走 IPC = ai:session:save/clear**）
 *   G 只读作用域（通用问答）同样保留历史：累积语句不在 readonly 守卫内
 *   H 有牙自证
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v215_chat.js）；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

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
function sliceBetween(src, a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = src.indexOf(b, i + a.length);
  return j < 0 ? src.slice(i) : src.slice(i, j);
}

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const runAiBody = sliceBetween(R, 'async function runAi(kind, cmd) {', 'function aiField(label, inputEl, hint) {');
const PURE_BEGIN = '/* v2.15_PURE_BEGIN */';
const PURE_END = '/* v2.15_PURE_END */';
function pureOf(src) {
  const a = src.indexOf(PURE_BEGIN), b = src.indexOf(PURE_END);
  if (a < 0 || b <= a) throw new Error('pure region not found');
  return new Function(src.slice(a + PURE_BEGIN.length, b) + '\nreturn { v215HistoryPrune };')();
}

console.log('===== v2.15 第 2 件门禁：AI 对话多轮上下文 =====');

// ---------- A ----------
section('A. 会话历史状态与上限常量');
ok(R.includes('const AI_HISTORY_MAX_ROUNDS = 20;'), '上限常量 = 20 轮', '');
ok(R.includes('const AI_HISTORY_MAX_MSGS = AI_HISTORY_MAX_ROUNDS * 2;'), '条数上限 = 轮数 × 2（每轮 user + assistant）', '');
ok(R.includes('let aiHistory = [];'), '会话历史为内存数组', '');
// v3.97.3：函数体内新增用量累计复位（aiUsageReset），断言改看「函数体含清空动作」，
// 不再硬锚整行字面（硬锚会把合法的合法扩展判成红）
const clrBody = (R.match(/function aiHistoryClear\(\) \{([^}]*)\}/) || [])[1] || '';
ok(/aiHistory = \[\]/.test(clrBody), '清空函数存在（函数体含 aiHistory = []）', '');

// ---------- B ----------
section('B. runAi 组装 messages（顺序：system → 历史 → user）');
ok(runAiBody.includes('aiHistory = v215HistoryPrune(aiHistory, AI_HISTORY_MAX_MSGS);'), '拼接前先剪枝', '');
ok(runAiBody.includes('...aiHistory.map((m) => ({ role: m.role, content: m.content })),'), '展开会话历史', '');
ok(runAiBody.includes("{ role: 'system', content: sys },"), '首条为 system', '');
ok(runAiBody.includes("{ role: 'user', content: userText },"), '末条为本轮 user', '');
{
  const iSys = runAiBody.indexOf("{ role: 'system', content: sys },");
  const iHis = runAiBody.indexOf('...aiHistory.map(');
  const iUsr = runAiBody.indexOf("{ role: 'user', content: userText },");
  ok(iSys > 0 && iHis > iSys && iUsr > iHis, '三条顺序正确（system < 历史 < 本轮 user）',
    'sys=' + iSys + ' his=' + iHis + ' usr=' + iUsr);
}

// ---------- C ----------
section('C. 历史累积挂在请求成功之后（失败 / 中止不进）');
const iPushU = runAiBody.indexOf("aiHistory.push({ role: 'user', content: userText });");
const iPushA = runAiBody.indexOf("aiHistory.push({ role: 'assistant', content: text });");
const iErr = runAiBody.indexOf("bubble.className = 'ai-msg error';");
const iText = runAiBody.indexOf('const text = res.text || acc;');
ok(iPushU > 0 && iPushA > iPushU, 'user 与 assistant 两条都入历史（user 在前）', 'u=' + iPushU + ' a=' + iPushA);
ok(iPushU > iText, '累积在「取得最终文本」之后', 'push=' + iPushU + ' text=' + iText);
ok(iPushU > iErr, '累积在失败分支（error 气泡 return）之后', 'push=' + iPushU + ' err=' + iErr);
ok(runAiBody.includes('aiHistory = v215HistoryPrune(aiHistory, AI_HISTORY_MAX_MSGS);') === true
  && (runAiBody.match(/aiHistory = v215HistoryPrune\(/g) || []).length >= 2, '累积后再次剪枝（两处调用）', '');
ok(runAiBody.includes('content: text }') && !/content: acc \}/.test(runAiBody), '只记最终文本 text（不记流式 acc）', '');

// ---------- D ----------
section('D. 剪枝：先剪到最近 ≤20 轮');
ok(R.includes('const AI_HISTORY_MAX_MSGS = AI_HISTORY_MAX_ROUNDS * 2;'), 'AI_HISTORY_MAX_MSGS 定义', '');
let P = null;
try { P = pureOf(R); } catch (e) { ok(false, '纯逻辑区抽取', e.message); }
if (P) {
  const mk = (n) => Array.from({ length: n }, (_, i) => i);
  const r42 = P.v215HistoryPrune(mk(42), 40);
  ok(r42.length === 40, '[纯逻辑] 42 条 → 保留 40 条', 'len=' + r42.length);
  ok(r42[0] === 2 && r42[r42.length - 1] === 41, '[纯逻辑] 超出从最早丢（首=第 3 条，尾=最后一条）', 'head=' + r42[0]);
  ok(P.v215HistoryPrune(mk(3), 40).length === 3, '[纯逻辑] 未超上限保持原样', '');
}

// ---------- E ----------
section('E. 「新会话」按钮');
const headBlock = sliceBetween(H, 'class="ai-head"', 'v2.10 块 A/B/C');
ok(headBlock.includes('id="ai-new-chat"'), 'index.html：按钮在 .ai-head 内', '');
ok(H.includes('id="ai-new-chat"') && H.indexOf('id="ai-new-chat"') < H.indexOf('id="ai-cfg"'), 'index.html：按钮位于 ⚙ 设置钮之前', '');
ok(R.includes("el('ai-new-chat').addEventListener('click'"), 'renderer.js：绑定了点击', '');
{
  const hb = sliceBetween(R, "el('ai-new-chat').addEventListener('click'", "el('ai-quick').addEventListener('click'");
  ok(hb.includes('aiHistoryClear();'), '新会话清空内存历史', '');
  ok(hb.includes('aiLogEmpty();'), '新会话清空日志区', '');
  ok(hb.includes("toast('已开启新会话')"), '新会话 toast 文案', '');
}

// ---------- F ----------
// v2.17 契约变更：会话历史由「纯内存不落盘」改为「落 localStorage（可回看）」。
// v2.19 A 批 B 契约变更（本契约第 3 改）：会话历史再由「渲染层 localStorage」改为「主进程 ai:session:* 落盘」。
//   ★ 原「历史不流入任何 IPC / 不写文件」两条为**窄拼写反向钉**（只钉 aiHistory|aiChatSession 变量名，
//     换命名即绕过 → 假绿），已随契约变更退役 → 改为**正向注册点钉**（钉主进程落盘通道）。
//   仍守住的硬红线：① aiChat 契约不变（messages 仍为第 2 参、单点调用）。
section('F. 契约：aiChat 不变 + 历史落盘（v2.17 localStorage → v2.19 主进程）');
// v2.17：第 3 参（工具开关）加入后，messages 仍是第 2 参 → 契约是**扩参不是改参**；
//   且此时必须由渲染层决定下发（开关关着传 undefined → 主进程 normalizeRunOpts 关工具）。
ok(runAiBody.includes('window.api.aiChat(aiBusyReqId, messages, aiChatOpts())'), 'aiChat 契约：messages 仍为第 2 参，第 3 参 = 工具开关', '');
ok((runAiBody.match(/window\.api\.aiChat\(/g) || []).length === 1, 'runAi 内 aiChat 调用唯一（未新开旁路）', '');
ok(R.includes("const AI_CHAT_LOG_KEY = 'glean-ai-chat-log-v1';"), 'v2.17：会话历史键 = glean-ai-chat-log-v1', '');
// v2.19 A 批B：契约第 3 改 —— 历史落盘由渲染层 localStorage 迁至主进程 ai:session:save（正向钉）。
ok(/window\.api\.aiSessionSave\(/.test(R), '历史唯一落盘 = 主进程 ai:session:save（v2.19 迁主进程）', '');
const AIREG2 = readSrc('ai/index.js');
ok(/ipcMain\.handle\('ai:session:save'/.test(AIREG2) && /ipcMain\.handle\('ai:session:list'/.test(AIREG2),
  '历史落盘/读取走主进程 ai:session:save / ai:session:list 通道（原「历史不流入任何 IPC」钉已随契约变更退役）', '');
ok(/ipcMain\.handle\('ai:session:clear'/.test(AIREG2),
  '历史清空走主进程 ai:session:clear 通道（原「历史不写文件」钉已随契约变更退役）', '');

// ---------- G ----------
section('G. 只读作用域（通用问答）同样保留历史');
{
  const before = runAiBody.slice(Math.max(0, iPushU - 320), iPushU);
  ok(!/readonly/.test(before), '累积语句不在 readonly 守卫内（只读态同样进历史）', '');
  ok(runAiBody.includes('const text = res.text || acc;') && iPushU > 0, '累积为无条件路径（成功即记）', '');
}

// ---------- H ----------
section('H. 有牙自证（原样 PASS / 变异 FAIL）');
hasTeeth('messages 展开历史', (s) => s.includes('...aiHistory.map((m) => ({ role: m.role, content: m.content })),'),
  R, R.replace('...aiHistory.map((m) => ({ role: m.role, content: m.content })),', ''));
hasTeeth('成功后才累积（push 在 error 分支之后）', (s) => {
  const i = s.indexOf("aiHistory.push({ role: 'user'");
  const j = s.indexOf("bubble.className = 'ai-msg error';");
  return i > 0 && j > 0 && i > j;
}, R, R.replace("aiHistory.push({ role: 'user', content: userText });", 'void 0;'));
hasTeeth('上限常量 20 轮', (s) => /const AI_HISTORY_MAX_ROUNDS = 20;/.test(s),
  R, R.replace('const AI_HISTORY_MAX_ROUNDS = 20;', 'const AI_HISTORY_MAX_ROUNDS = 99;'));
hasTeeth('剪枝从最早丢', (s) => {
  const a = s.indexOf(PURE_BEGIN), b = s.indexOf(PURE_END);
  const p = new Function(s.slice(a + PURE_BEGIN.length, b) + '\nreturn { v215HistoryPrune };')();
  const r = p.v215HistoryPrune([0, 1, 2, 3, 4, 5], 4);
  return r.length === 4 && r[0] === 2;
}, R, R.replace('return hist.length > maxMsgs ? hist.slice(hist.length - maxMsgs) : hist;', 'return hist;'));
hasTeeth('新会话清空历史', (s) => {
  const hb = sliceBetween(s, "el('ai-new-chat').addEventListener('click'", "el('ai-quick').addEventListener('click'");
  return hb.includes('aiHistoryClear();') && hb.includes('aiLogEmpty();');
}, R, R.replace("  aiHistoryClear();\n  aiLogEmpty();\n  toast('已开启新会话');", "  toast('已开启新会话');"));

// v2.19 A 批B：契约第 3 改 —— 有牙自证随之迁移（localStorage → 主进程）。
hasTeeth('会话历史经主进程 ai:session:save 落盘（v2.19 契约）', (s) => /window\.api\.aiSessionSave\(/.test(s) && /function aiChatLogPersist\(/.test(s),
  R, R.replace('window.api.aiSessionSave(session)', 'window.api.aiSessionSaveX(session)'));
// ★ 必须用全局替换：该调用在 renderer 里有**两处**（runAi / runAiNewDoc），
//   只用字符串参数的 String.replace 会漏掉第二处 → 变异后谓词仍真 → 牙齿是死的。
hasTeeth('aiChat 第 3 参 = 工具开关（v2.17 扩参）', (s) => s.includes('window.api.aiChat(aiBusyReqId, messages, aiChatOpts())'),
  R, R.replace(/window\.api\.aiChat\(aiBusyReqId, messages, aiChatOpts\(\)\)/g, 'window.api.aiChat(aiBusyReqId, messages)'));

// ---------- 收口 ----------
console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
