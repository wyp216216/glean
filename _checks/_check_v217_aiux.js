/* ============================================================================
 * _check_v217_aiux.js —— v2.17 专项门禁：AI 面板四项体验修复
 *
 * 用户报障（2026-10-10）：
 *   1 AI 面板没有滚动条 / 没法往下看
 *   2 历史 AI 聊天记录没有看的地方
 *   3 不能直接在 md 文档里改、不能直接新建 md 文档
 *   4 让它查新闻，它把用户自己写的文本当结果插进文档
 *
 * 覆盖：
 *   A 滚动条（styles.css）：.ai-log min-height:0 + 专属加粗滚动条
 *   B 会话历史本地留存（renderer.js）：CHATLOG 纯逻辑区实跑（touch/上限/删除/清空）
 *   C 历史回看入口：index.html #ai-history + renderer 绑定 + openAiChatHistory 三动作
 *   D 直接写入（免确认）：index.html #ai-direct-write + settings.aiDirectWrite + runAi 落文档分支
 *   E 阅读态可写入：aiAppendDiff.canWrite 自动切编辑态（不再直接拒绝）
 *   F 问题 4 双保险：无联网纪律进 system（两路）+ 「与原文相同不出写入钮」
 *   G 有牙自证
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v217_aiux.js）。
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
const CSS = readSrc('styles.css');
const R = readSrc('renderer.js');
const H = readSrc('index.html');

console.log('===== v2.17 门禁：AI 面板四项体验修复 =====');

// ---------- A 滚动条 ----------
section('A. AI 对话区滚动条（问题 1）');
{
  const block = (CSS.match(/\.ai-log \{[\s\S]*?\n\}/) || [''])[0];
  ok(block.includes('min-height: 0;'), '.ai-log 解除 flex min-height:auto（长内容不顶破面板）', '');
  ok(block.includes('overflow-y: auto;'), '.ai-log 可纵向滚动', '');
  ok(/\.ai-log::-webkit-scrollbar \{[\s\S]{0,80}?width: 14px;/.test(CSS), '滚动条专属加宽到 14px（原全局 12px / 视觉仅 ~6px）', '');
  ok(/\.ai-log::-webkit-scrollbar-thumb \{[\s\S]{0,200}?color-mix\(in srgb, var\(--text-dim\) 45%, var\(--accent\)\)/.test(CSS),
    '滚动条 thumb 提对比（text-dim × accent，仍全走令牌）', '');
  ok(!/\.ai-log[\s\S]{0,120}?#[0-9a-fA-F]{3,6}/.test(CSS), '.ai-log 段零硬编码色值', '');
}

// ---------- B 会话历史纯逻辑区实跑 ----------
section('B. 会话历史本地留存（问题 2 · 纯逻辑实跑）');
const CB = '/* v2.17_CHATLOG_BEGIN */';
const CE = '/* v2.17_CHATLOG_END */';
ok(R.includes(CB) && R.includes(CE), '纯逻辑区标记存在（BEGIN/END）', '');
function logApi(src) {
  const a = src.indexOf(CB), b = src.indexOf(CE);
  if (a < 0 || b <= a) throw new Error('chatlog region not found');
  const body = src.slice(a + CB.length, b);
  // v2.19 A 批B：区内已收敛为**纯变换**（零 IO / 零 DOM / 零 window）——不再需要 localStorage stub。
  return new Function(body + '\nreturn { aiChatLogLoad, aiChatLogSave, aiChatLogMerge, aiChatLogTouch, aiChatLogNewSession, aiChatLogDelete, aiChatLogClearAll, KEY: AI_CHAT_LOG_KEY, MAX: AI_CHAT_LOG_MAX };')();
}
let L = null;
try { L = logApi(R); } catch (e) { ok(false, '纯逻辑区抽取', e.message); }
if (L) {
  ok(L.KEY === 'glean-ai-chat-log-v1' && L.MAX === 30, '键与上限常量 = glean-ai-chat-log-v1 / 30', '');
  // v2.19 A 批B：断言**随实现搬家** —— 由「有状态 localStorage」改为对**纯变换**（归一/合并/截断/取新）实跑。
  let store = L.aiChatLogMerge([], L.aiChatLogTouch([{ role: 'user', content: 'u1' }, { role: 'assistant', content: 'a1' }], '日记/2026-10-08.md', 40));
  ok(store.length === 1, '首轮写入 → 1 个会话', '');
  ok(store[0].msgs.length === 2 && store[0].doc === '日记/2026-10-08.md', '会话带 2 条消息 + 文档路径', '');
  store = L.aiChatLogMerge(store, L.aiChatLogTouch([{ role: 'user', content: 'u1' }, { role: 'assistant', content: 'a1' }, { role: 'user', content: 'u2' }, { role: 'assistant', content: 'a2' }], '日记/2026-10-08.md', 40));
  ok(store.length === 1 && store[0].msgs.length === 4, '同一会话续写 → 覆盖更新（不新增条目）', '');
  ok(store[0].msgs[0].content === 'u1' && store[0].msgs[0].role === 'user', '消息按 role/content 原样留存', '');
  store = L.aiChatLogMerge(store, L.aiChatLogTouch([{ role: 'user', content: 'u' }, { role: 'assistant', content: 'a' }], '', 40));
  ok(store.length === 1, '同一会话（换文档）仍只有 1 条记录', '');
  // 上限：造 35 个会话 → 只留 30（丢最旧）
  let acc = [];
  for (let i = 0; i < 35; i++) {
    L.aiChatLogNewSession();
    acc = L.aiChatLogMerge(acc, L.aiChatLogTouch([{ role: 'user', content: 'bulk' + i }, { role: 'assistant', content: 'r' + i }], '', 40));
  }
  const bulk = acc;
  ok(bulk.length === 30, '超过 30 个会话 → 只留 30', 'len=' + bulk.length);
  ok(bulk[0].msgs[0].content === 'bulk34', '最新的排在最前', 'head=' + (bulk[0] && bulk[0].msgs[0].content));
  ok(!bulk.some((s) => s.msgs[0] && s.msgs[0].content === 'bulk0'), '最旧的已被淘汰', '');
  // 单会话消息上限：maxMsgs=4 时只留最后 4 条
  L.aiChatLogNewSession();
  const eight = Array.from({ length: 8 }, (_, i) => ({ role: 'user', content: 'm' + i }));
  const one = L.aiChatLogMerge([], L.aiChatLogTouch(eight, '', 4));
  ok(one[0].msgs.length === 4 && one[0].msgs[0].content === 'm4', '单会话按 maxMsgs 只留最后 4 条', '');
  // 删除 / 清空
  const id = one[0].id;
  const afterDel = L.aiChatLogDelete(one, id);
  ok(!afterDel.some((s) => s.id === id), '删除单条生效', '');
  const afterClear = L.aiChatLogClearAll();
  ok(afterClear.length === 0, '清空全部生效', '');
  L.aiChatLogNewSession();
  ok(L.aiChatLogTouch([], '', 40) === undefined && L.aiChatLogClearAll().length === 0, '空历史不写记录（touch 直接返回）', '');
}

// ---------- C 历史回看入口 ----------
section('C. 历史回看入口（问题 2）');
{
  const headBlock = (H.match(/class="ai-head"[\s\S]*?<\/div>/) || [''])[0];
  ok(headBlock.includes('id="ai-history"'), 'index.html：#ai-history 在 .ai-head 内', '');
  ok(H.indexOf('id="ai-history"') < H.indexOf('id="ai-new-chat"'), '#ai-history 位于「新会话」之前（就近成组）', '');
  ok(R.includes("el('ai-history')") && /if \(aiHistoryBtnEl\) aiHistoryBtnEl\.addEventListener\('click'/.test(R), 'renderer.js：绑定点击（带存在性守卫）', '');
  ok(/function openAiChatHistory\(\)/.test(R), 'openAiChatHistory() 存在', '');
  ok(/mkBtn\('查看全文'/.test(R) && /mkBtn\('继续此会话'/.test(R) && /mkBtn\('删除'/.test(R), '三动作：查看全文 / 继续此会话 / 删除', '');
  // v2.19 A 批B：清空入口随实现迁移 —— 走区外单通道 ai:session:clear（aiChatLogWipe），非旧区内存写。
  ok(/await aiChatLogWipe\(\); toast\('已清空历史会话'\)/.test(R), '「清空全部历史」入口存在', '');
  ok(R.includes('openModal({ title: \'AI 历史会话\', body: wrap, hideOk: true'), '复用共享大弹窗（零新增弹层机制）', '');
  // v2.19 A 批 B 契约变更（本契约第 3 改）：会话历史由「渲染层 localStorage」改为「主进程 ai:session:* 落盘」。
  // ★ 旧断言 `!/ai:chatlog|ai:history/` 是**窄拼写反向钉**（只钉两个拼写，换命名即绕过 → 假绿），
  //   已随契约变更退役 → 改为**正向注册点钉**（钉主进程确实注册了历史落盘通道）。
  //   渲染层改走该通道由「A 批 B 前端接线」批另配能力替身正钉。
  const AIREG = readSrc('ai/index.js');
  ok(/ipcMain\.handle\('ai:session:save'/.test(AIREG) && /ipcMain\.handle\('ai:session:migrate'/.test(AIREG),
    '历史落盘走主进程 ai:session:* 通道（原「零新增 IPC 通道」钉已随契约变更退役）', '');
}

// ---------- D 直接写入（免确认）----------
section('D. 直接写入免确认（问题 3）');
ok(H.includes('id="ai-direct-write"') && /class="ai-direct-row"/.test(H), 'index.html：勾选框在 .ai-foot（#ai-scope 之后）', '');
{
  const foot = (H.match(/class="ai-foot"[\s\S]*?<!-- v2.16 M5-b1/ ) || [''])[0];
  ok(foot.indexOf('id="ai-scope"') < foot.indexOf('id="ai-direct-write"'), '位于 #ai-scope 之后', '');
  ok(foot.indexOf('id="ai-direct-write"') < foot.indexOf('id="syntax-img-hint"'), '不插在 #syntax-img-hint 与 .ai-input-row 之间（护住 m44 邻接断言）', '');
}
ok(/function aiDirectWriteOn\(\) \{ return settings\.aiDirectWrite === true; \}/.test(R), 'aiDirectWriteOn 读 settings.aiDirectWrite（默认关）', '');
ok(/persist\(\{ aiDirectWrite: aiDirectCb\.checked === true \}\)/.test(R), '勾选即持久化（persist → settings）', '');
{
  const runAiBody = R.slice(R.indexOf('async function runAi(kind, cmd) {'), R.indexOf('function aiField(label, inputEl, hint) {'));
  // v2.19 B8-c：直写条件升级为「非只读 + 编辑意图(editIntent) + 开关开 + 有差异」——自由输入不再走直写。
  ok(/if \(!s\.readonly && editIntent && aiDirectWriteOn\(\) && !aiDiffIsSame\(s\.text, text\)\)/.test(runAiBody), 'runAi：非只读 + 编辑意图 + 开关开 + 有差异 → 直接写入', '');
  ok(/aiWriteEditor\(text, 'replace', s\.selected\);/.test(runAiBody), '直接写入走同一写入函数 aiWriteEditor（不新开旁路）', '');
  ok(/aiAppendBubble\('note', '已按「直接写入」落文档（编辑指令 · 替换全文）/.test(runAiBody), '落盘后在对话区留痕（可追溯）', '');
}

// ---------- E 阅读态可写入 ----------
section('E. 阅读态不再拒绝写入（问题 3）');
{
  const fn = (R.match(/function aiAppendDiff\(before, after, scope\) \{[\s\S]*?\n\}/) || [''])[0];
  ok(/setMode\('edit'\);/.test(fn), 'canWrite 阅读态自动切编辑态', '');
  ok(!/toast\('先切到编辑模式（Ctrl\+E）再写入', true\)/.test(fn), '旧的「先切编辑模式」硬拒绝已移除', '');
  ok(/if \(!isWritable\(\)\) \{ toast\('请先打开一篇文档再写入', true\); return false; \}/.test(fn), '仅在切态失败（无文档）时才拒绝', '');
}

// ---------- F 问题 4 双保险 ----------
section('F. 问题 4：不复述原文 / 不编造实时信息');
ok(/const AI_NO_NET = /.test(R) && /你没有联网能力/.test(R), 'AI_NO_NET 常量存在', '');
ok(/const AI_SYSTEM = '你是 Markdown 文档编辑助手。' \+ AI_NO_NET/.test(R), 'AI_SYSTEM 拼入无联网纪律（文档作用域）', '');
ok(/'你是通用问答助手，直接回答用户的问题，不要客套、不要包裹代码围栏。' \+ \(aiNetToolsOn\(\) \? AI_NO_NET_ONLINE : AI_NO_NET\)/.test(R), '通用问答作用域同样拼入（v2.17 起按联网开关分流）', '');
ok(/绝不把用户文档的原文当成结果返回/.test(R), '明写「不得把文档原文当结果返回」', '');
{
  // 纯函数 aiDiffIsSame 实跑
  const i = R.indexOf('function aiDiffIsSame(before, after) {');
  const j = R.indexOf('}', i);
  let same = null;
  try { same = new Function(R.slice(i, j + 1) + '\nreturn aiDiffIsSame;')(); } catch (e) { ok(false, 'aiDiffIsSame 抽取', e.message); }
  if (same) {
    ok(same('a\nb', 'a\nb') === true, '[纯逻辑] 逐字相同 → true', '');
    ok(same('a\nb', 'a\nb\n') === true, '[纯逻辑] 仅尾空白差 → true（不算新内容）', '');
    ok(same('a\nb', 'a\nc') === false, '[纯逻辑] 有一行不同 → false', '');
    ok(same('', 'x') === false, '[纯逻辑] 空原文 → false', '');
    ok(same(null, undefined) === true, '[纯逻辑] 空值对空值 → true', '');
  }
  const fn = (R.match(/function aiAppendDiff\(before, after, scope\) \{[\s\S]*?\n\}/) || [''])[0];
  ok(fn.includes('const same = aiDiffIsSame(before, after);'), 'aiAppendDiff 用纯函数判定', '');
  ok(fn.includes("const rows = same ? [] : lineDiff(before, after);"), '相同 → 不列差异行', '');
  ok(fn.includes("'AI 未产生新内容 · 与原文完全相同（不提供写入）'"), '相同 → 卡片头明示不提供写入', '');
  ok(fn.includes('if (ro || same) {'), '相同 / 只读 → 只出「复制结果」+「丢弃」（无替换 / 插入钮）', '');
}

// ---------- G 有牙自证 ----------
section('G. 有牙自证（原样 PASS / 变异 FAIL）');
hasTeeth('.ai-log min-height:0', (s) => {
  const b = (s.match(/\.ai-log \{[\s\S]*?\n\}/) || [''])[0];
  return b.includes('min-height: 0;');
}, CSS, CSS.replace('.ai-log {\n  flex: 1 1 auto;\n  min-height: 0;', '.ai-log {\n  flex: 1 1 auto;'));
hasTeeth('.ai-log 专属滚动条 14px', (s) => /\.ai-log::-webkit-scrollbar \{ width: 14px; \}/.test(s),
  CSS, CSS.replace('.ai-log::-webkit-scrollbar { width: 14px; }', ''));
hasTeeth('#ai-history 按钮', (s) => s.includes('id="ai-history"'),
  H, H.replace('<button id="ai-history"', '<button id="ai-history-x"'));
hasTeeth('#ai-direct-write 勾选框', (s) => s.includes('id="ai-direct-write"'),
  H, H.replace('id="ai-direct-write"', 'id="ai-direct-write-x"'));
hasTeeth('runAi 直接写入分支', (s) => /if \(!s\.readonly && editIntent && aiDirectWriteOn\(\) && !aiDiffIsSame\(s\.text, text\)\)/.test(s),
  R, R.replace('if (!s.readonly && editIntent && aiDirectWriteOn() && !aiDiffIsSame(s.text, text)) {', 'if (false) {'));
hasTeeth('阅读态自动切编辑态', (s) => /function aiAppendDiff\(before, after, scope\) \{[\s\S]*?setMode\('edit'\);/.test(s),
  R, R.replace("      setMode('edit');\n      if (!isWritable())", "      if (!isWritable())"));
hasTeeth('无联网纪律进 system', (s) => /const AI_SYSTEM = '你是 Markdown 文档编辑助手。' \+ AI_NO_NET/.test(s),
  R, R.replace("+ AI_NO_NET\n  + '直接输出处理后的 Markdown 正文", "+ ''\n  + '直接输出处理后的 Markdown 正文"));
hasTeeth('同内容不出写入钮', (s) => /function aiAppendDiff\(before, after, scope\) \{[\s\S]*?if \(ro \|\| same\) \{/.test(s),
  R, R.replace('  if (ro || same) {', '  if (ro) {'));
// v2.19 A 批B：契约第 3 改（localStorage → 主进程）。原「会话历史落 localStorage」有牙自证转
//   「会话历史经主进程 ai:session:save 落盘」——谓词与断言同源（钉渲染层落盘路径 + 落盘封装存在）。
hasTeeth('会话历史经主进程 ai:session:save 落盘', (s) => /window\.api\.aiSessionSave\(/.test(s) && /function aiChatLogPersist\(/.test(s),
  R, R.replace('window.api.aiSessionSave(session)', 'window.api.aiSessionSaveX(session)'));
hasTeeth('历史回看入口 openAiChatHistory', (s) => /function openAiChatHistory\(\)/.test(s),
  R, R.replace('function openAiChatHistory() {', 'function openAiChatHistoryX() {'));

// ---------- 收口 ----------
console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
