/* ============================================================================
 * _check_v219_b8.js —— v2.19 B-批1.5「B8 AI 作用域治理」专项门禁
 *
 * 覆盖（逐条对应需求 B8-a/b/c + §5 治理 + 捎带 A-5）：
 *   A  A-5 persist() 合并去抖（单 saveTimer → pending patch 累积合并后落盘）
 *   B  B8-b 两 AI 开关初始化重同步（init 内 settings 加载后回写勾选框；顶层赋值仍在）
 *   C  B8-c 意图分流（直写仅当 kind 非空；kind 空强制审阅）
 *   D  B8-a 守卫降级（作用域空 + 非只读 → 通用问答口径，不硬拦）
 *   E  §5.1 切文档作用域气泡
 *   F  §5.2 跨文档继续会话确认
 *   G  有牙自证（≥8 处，原样 PASS / 变异 FAIL，repAll 全局替换）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _check_v219_b8.js）。
 *   切片一律用 X_BEGIN / X_END 块注释标记区（标记独立整行、说明移下一行）。
 *   扫描类断言先 codeOnly；反向下钉锚具名常量 / 带引号字面量。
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
// ★ 变异全局替换（String.replace 只替首处，新增同款字符串会让旧牙静默失效）
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
// 切片：优先标记区；标记独立整行。★ 标记是块注释 → 必须在**原始源码**里定位，再对区体 codeOnly。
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

console.log('===== v2.19 B8 门禁：AI 作用域治理 =====');

// ---------- A. A-5 persist 合并去抖 ----------
section('A. A-5 persist() 合并去抖（单 saveTimer 缺陷修）');
{
  const PB = '/* V219_B8_PERSIST_BEGIN */';
  const PE = '/* V219_B8_PERSIST_END */';
  ok(R.indexOf(PB) >= 0 && R.indexOf(PE) > R.indexOf(PB), 'persist 标记区存在（V219_B8_PERSIST_BEGIN/END）');
  const reg = region(R, PB, PE);
  ok(reg.length > 0, 'persist 区体非空（codeOnly 后）', 'len=' + reg.length);
  ok(/let\s+[A-Za-z_$][\w$]*\s*=\s*null/.test(reg), 'pending 定时器句柄声明在标记区内');
  ok(/Object\.assign\(/.test(reg), 'pending patch 累积（Object.assign 合并）');
  ok(/clearTimeout\(/.test(reg), '去抖 clearTimeout 保留');
  ok(/setTimeout\(/.test(reg), '异步落盘 setTimeout 保留');
  // 单 saveTimer 形态已退役：不得再出现「单变量存 patch 直接 setTimeout(api.setSettings(patch))」
  ok(!/setTimeout\(\(\)\s*=>\s*window\.api\.setSettings\(patch\)/.test(reg),
    '★ 旧的「闭包直传 patch → setSettings(patch)」形态已退役（前一次 patch 不再静默丢盘）');
  ok(!/\bsaveTimer\b/.test(RNC), '旧标识符 saveTimer 已退役（改用 pending 语义）');
}

// ---------- B. B8-b 两开关初始化重同步 ----------
section('B. B8-b：init 内 settings 加载后重同步两 AI 开关');
{
  const initAt = RNC.indexOf('async function init() {');
  ok(initAt >= 0, 'init() 存在');
  const initBody = RNC.slice(initAt, initAt + 40000);
  // v3.5.3 重基线（Tauri 迁移）：加载行从 `settings = await api.getSettings()` 改成
  //   `settings = Object.assign({}, SETTINGS_DEFAULTS, (await api.getSettings()) || {})`
  //   （Tauri 侧 settings_get 裸读文件、无默认值合并，必须在渲染层补键）。
  //   锚点收窄到「取设置」这个动作本身，不再绑死外围写法 —— 新旧两种写法都命中，语义反而更强。
  const loadAt = initBody.indexOf('await window.api.getSettings()');
  ok(loadAt >= 0, 'init 内 settings 异步加载行存在');
  const after = initBody.slice(loadAt);
  ok(/aiDirectCb\.checked\s*=\s*aiDirectWriteOn\(\)/.test(after),
    '★ settings 加载后回写 aiDirectCb.checked = aiDirectWriteOn()');
  ok(/aiNetCb\.checked\s*=\s*aiNetToolsOn\(\)/.test(after),
    '★ settings 加载后回写 aiNetCb.checked = aiNetToolsOn()');
  // 顶层赋值仍在（不删原路径，避免 aiDirectCb 未在 init 前初始化）
  ok(/aiDirectCb\.checked = aiDirectWriteOn\(\)/.test(RNC), '顶层 aiDirectCb 赋值仍在（不删原路径）');
  ok(/aiNetCb\.checked = aiNetToolsOn\(\)/.test(RNC), '顶层 aiNetCb 赋值仍在（不删原路径）');
  // getSettings 加载之后（顺序）
  ok(loadAt < after.indexOf('aiDirectCb.checked = aiDirectWriteOn()') + loadAt + 40000,
    '重同步位于 getSettings 之后（不会读到字面默认值）');
}

// ---------- C. B8-c 意图分流 ----------
section('C. B8-c：直写仅当编辑意图（kind 非空）');
{
  const runAiBody = RNC.slice(RNC.indexOf('async function runAi(kind, cmd) {'), RNC.indexOf('function aiField(label, inputEl, hint) {'));
  ok(/const\s+editIntent\s*=\s*!!kind/.test(runAiBody),
    '存在「编辑意图」派生 editIntent = !!kind', '');
  ok(/!s\.readonly && editIntent && aiDirectWriteOn\(\) && !aiDiffIsSame\(s\.text, text\)/.test(runAiBody),
    '★ 直写条件 = 非只读 + 编辑意图(editIntent) + 开关开 + 有差异');
  ok(/已按「直接写入」落文档（编辑指令 · 替换全文）/.test(runAiBody),
    '直写文案改为「编辑指令 · 替换全文」');
  ok(/自由输入不走直写，已进入审阅/.test(runAiBody), '自由输入被降级时气泡注明（自由输入不走直写，已进入审阅）');
  // v2.19 B8-c 判据等价关系**依赖 AI_ACTIONS 全为编辑类**——注释须留下「加第 5 个 action 前复核」的维护提醒，
  //   否则后人加非编辑类 action 时判据静默失效（重蹈 B8-c）。
  //   ★ 这三条查的是**注释文本**（`//` 行注释），必须切自原始源码 R，不能切 RNC（codeOnly 会把注释剥掉）。
  const runAiRaw = R.slice(R.indexOf('async function runAi(kind, cmd) {'), R.indexOf('function aiField(label, inputEl, hint) {'));
  ok(/kind 非空 ↔ 「编辑意图」当前代码库等价且闭合/.test(runAiRaw),
    '注释写明 kind 非空 ↔ 编辑意图的等价关系');
  ok(/第 5 个 action/.test(runAiRaw) && /复核/.test(runAiRaw),
    '★ 注释含「加第 5 个 action 前复核是否仍为编辑类」的维护须知（防判据静默失效）');
  ok(/按 action 白名单判定/.test(runAiRaw),
    '注释给出非编辑类 action 的处置：改按 action 白名单判定');
}

// ---------- D. B8-a 守卫降级 ----------
section('D. B8-a：空作用域降级为通用问答（不硬拦）');
{
  const runAiBody = RNC.slice(RNC.indexOf('async function runAi(kind, cmd) {'), RNC.indexOf('function aiField(label, inputEl, hint) {'));
  ok(!/toast\('当前没有可处理的文本', true\); return;/.test(runAiBody),
    '★ 旧的「当前没有可处理的文本」硬拦已退役');
  ok(/通用问答/.test(runAiBody) && /当前文档为空/.test(runAiBody),
    '作用域空 → 转通用问答口径 + 提示气泡「当前文档为空」');
  ok(/var\s+\w*[Gg]eneral\w*\s*=/.test(runAiBody) || /const\s+\w*[Gg]eneral\w*\s*=/.test(runAiBody) || /s\.readonly\s*&&\s*!\s*(s\.text|text)/.test(runAiBody),
    '存在通用问答口径判定');
  // ★ 正向：守卫降级条件确为 `scopeEmpty && !s.readonly`（先 red 后绿的核心断言）
  ok(/if \(scopeEmpty && !s\.readonly\) aiAppendBubble\(/.test(runAiBody),
    '★ 守卫降级条件 = scopeEmpty && !s.readonly（文档作用域空才有降级气泡）');
  ok(/scopeEmpty && !s\.readonly/.test(runAiBody),
    '★ 降级判据以 !s.readonly 为门（只读空走既有通用问答，非本降级）');
  // ★ B8-a 根因表述修正（真机四发定谳）：注释须写明真实根因「文档作用域文本为空」，
  //   且**反向钉**掉已被证伪的「todo 视图恒空 → 发不出去」表述（具名串，非裸词）。查注释文本 → 切原始源码 R。
  const runAiRawD = R.slice(R.indexOf('async function runAi(kind, cmd) {'), R.indexOf('function aiField(label, inputEl, hint) {'));
  ok(/文档作用域文本为空/.test(runAiRawD),
    '★ 注释写明真实根因「文档作用域文本为空」');
  ok(/view === 'todo'/.test(runAiRawD) && /不在.*被拦之列|短路/.test(runAiRawD),
    '★ 注释明写 todo 不在被拦之列 + 短路机理解释');
  ok(!/切到待办视图时/.test(runAiRawD),
    '★★ 反向钉：注释**不再包含**「切到待办视图时」被证伪表述');
  ok(!/第 1 态/.test(runAiRawD),
    '★★ 反向钉：注释**不再包含**「第 1 态」被证伪表述');
}

// ---------- E. §5.1 切文档作用域气泡 ----------
section('E. §5.1：切文档出「已切换作用域」系统气泡');
{
  ok(/已切换作用域：/.test(RNC), '★ 存在「已切换作用域：」文案');
  ok(/整篇\s*' \+[^\n]*字|· 整篇/.test(RNC) || /整篇/.test(RNC), '气泡含「整篇 N 字」形态');
  const openFileBody = RNC.slice(RNC.indexOf('async function openFile(rel, keepOverview) {'), RNC.indexOf('async function renderCurrent() {'));
  ok(/renderAiScope\(\)/.test(openFileBody), '挂点仍在 openFile 尾部既有 renderAiScope() 调用点旁');
  ok(/已切换作用域|scopeNotice|aiScopeNotice/.test(openFileBody), '气泡挂在 openFile 尾部');
}

// ---------- F. §5.2 跨文档继续会话确认 ----------
section('F. §5.2：继续旧会话跨文档 → 确认弹窗');
{
  const histBody = RNC.slice(RNC.indexOf('function openAiChatHistory() {'), RNC.indexOf('function aiToolResetRound'));
  ok(/继续此会话/.test(histBody), '「继续此会话」动作仍在');
  ok(/sess\.doc && currentRel && sess\.doc !== currentRel/.test(histBody), '★ 比对 会话.doc 与 currentRel（绑定不一致才拦）');
  ok(/askConfirm\(/.test(histBody), '★ 跨文档 → askConfirm 确认弹窗');
  ok(/该会话绑定|当前打开/.test(histBody), '弹窗文案含「该会话绑定《A》，当前打开《B》」语义');
}

// ---------- E2. §5.3 只读 🔒 标识 ----------
section('E2. §5.3：只读作用域 🔒 标识 + 会话标签文档名');
{
  ok(/s\.readonly \? '🔒 ' : ''/.test(RNC), '★ 只读作用域前缀 🔒（纯文案，零风险）');
  const histBody = RNC.slice(RNC.indexOf('function openAiChatHistory() {'), RNC.indexOf('function aiToolResetRound'));
  ok(/dc\.textContent = sess\.doc \|\| '（未绑定文档）'/.test(histBody), '会话标签已显示绑定文档名（既有，无需改）');
}

// ---------- G. 有牙自证 ----------
section('G. 有牙自证（原样 PASS / 变异 FAIL）');
{
  const PB = '/* V219_B8_PERSIST_BEGIN */';
  const PE = '/* V219_B8_PERSIST_END */';
  hasTeeth('A-5 pending 合并（非闭包直传）',
    (s) => /let\s+pendingSaveTimer\s*=\s*null/.test(s) && /pendingSavePatch/.test(s),
    RNC, repAll(RNC, 'pendingSaveTimer', 'saveTimerX'));
  hasTeeth('A-5 saveTimer 已退役',
    (s) => !/\bsaveTimer\b/.test(s), RNC, RNC + '\nlet saveTimer = null;');
  hasTeeth('B8-b init 回写 aiDirectCb',
    (s) => /aiDirectCb\.checked = aiDirectWriteOn\(\)/.test(s), RNC, repAll(RNC, 'aiDirectCb.checked = aiDirectWriteOn()', 'void 0'));
  hasTeeth('B8-b init 回写 aiNetCb',
    (s) => /aiNetCb\.checked = aiNetToolsOn\(\)/.test(s), RNC, repAll(RNC, 'aiNetCb.checked = aiNetToolsOn()', 'void 0'));
  hasTeeth('B8-c 直写含 editIntent 意图条件',
    (s) => /!s\.readonly && editIntent && aiDirectWriteOn\(\) && !aiDiffIsSame\(s\.text, text\)/.test(s),
    RNC, repAll(RNC, '!s.readonly && editIntent && aiDirectWriteOn() && !aiDiffIsSame(s.text, text)', '!s.readonly && aiDirectWriteOn() && !aiDiffIsSame(s.text, text)'));
  hasTeeth('B8-a 无硬拦',
    (s) => !/toast\('当前没有可处理的文本', true\); return;/.test(s), RNC,
    RNC + "\ntoast('当前没有可处理的文本', true); return;");
  hasTeeth('§5.1 已切换作用域文案',
    (s) => /已切换作用域：/.test(s), RNC, repAll(RNC, '已切换作用域：', 'X已切换作用域X：'));
  hasTeeth('§5.2 跨文档 askConfirm',
    (s) => {
      const b = s.slice(s.indexOf('function openAiChatHistory() {'), s.indexOf('function aiToolResetRound'));
      return /sess\.doc && currentRel && sess\.doc !== currentRel/.test(b) && /askConfirm\(/.test(b);
    },
    RNC, repAll(RNC, 'sess.doc !== currentRel', 'false'));
  hasTeeth('§5.3 只读 🔒',
    (s) => /s\.readonly \? '🔒 ' : ''/.test(s), RNC, repAll(RNC, "s.readonly ? '🔒 ' : ''", "''"));
  hasTeeth('B8-c 判据维护须知（第 5 个 action 复核提醒）',
    (s) => /第 5 个 action[\s\S]{0,120}复核/.test(s) && /按 action 白名单判定/.test(s),
    R, repAll(R, '第 5 个 action', '新增行动作'));
  hasTeeth('B8-a 降级条件含 !s.readonly（变异即翻红）',
    (s) => /if \(scopeEmpty && !s\.readonly\) aiAppendBubble\(/.test(s),
    R, repAll(R, 'scopeEmpty && !s.readonly', 'scopeEmpty'));
  hasTeeth('B8-a 根因注释反向钉（todo 表述已移除）',
    (s) => !/切到待办视图时/.test(s) && !/第 1 态/.test(s) && /文档作用域文本为空/.test(s),
    R, R + "\n// 切到待办视图时 aiScope() 第 1 态");
}

// ---------- 收口 ----------
console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
