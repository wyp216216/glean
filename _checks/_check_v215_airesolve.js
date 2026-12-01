/* ============================================================================
 * _check_v215_airesolve.js —— v2.15 第 5.1 件专项门禁：aiReady 消费 keyRequired + 服务商预设下拉
 *
 * 覆盖（renderer.js / styles.css）：
 *   A ★ aiReady() 消费后端 keyRequired（Ollama 免 key 也视为就绪）—— 关键守卫
 *   B 服务商列表拉取（ai:providers）：成功/失败分支齐全，失败不阻塞其余字段
 *   C 点选预设：只填空值不覆盖（写 / 替换 / 保留三分支）+ 模型名只换 placeholder
 *   D 保存把 provider 一并给 aiSetConfig；provider 入参存在
 *   E 纯逻辑 v215PresetDecision 真行为（write / replace / keep / 未找到）
 *   F 无空 catch（新增区域）+ 内联确认条零 openModal
 *   G 有牙自证（原样 PASS / 变异 FAIL）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v215_airesolve.js）；收尾显式 process.exit。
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
// 空 catch：catch 体内「去掉注释后」无任何语句 → 视为空（本仓约定 catch 体须有语句或注释）
function emptyCatches(src) {
  const out = [];
  const re = /catch\s*(?:\([^)]*\))?\s*\{/g;
  let m;
  while ((m = re.exec(src))) {
    let i = m.index + m[0].length, depth = 1, body = '';
    while (i < src.length && depth > 0) {
      const c = src[i];
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) break; }
      body += c; i++;
    }
    if (!body.trim()) out.push('@' + m.index);
  }
  return out;
}
const J = (x) => JSON.stringify(x);

const R = readSrc('renderer.js');
const CSS = readSrc('styles.css');
const PURE_BEGIN = '/* v2.15_M1_PURE_BEGIN */';
const PURE_END = '/* v2.15_M1_PURE_END */';
function pureOf(src) {
  const a = src.indexOf(PURE_BEGIN), b = src.indexOf(PURE_END);
  if (a < 0 || b <= a) throw new Error('pure region not found');
  return new Function(src.slice(a + PURE_BEGIN.length, b) + '\nreturn { v215PresetDecision };')();
}

const readyLine = 'function aiReady() { return !!((!aiCfg.keyRequired || aiCfg.hasKey) && aiCfg.baseUrl && aiCfg.model); }';
const loadRegion = sliceBetween(R, 'async function loadAiProviders() {', PURE_BEGIN);
const cfgRegion = sliceBetween(R, 'async function buildAiConfigBody(', 'try {\n  if (window.api && typeof window.api.onAiStream');

console.log('===== v2.15 第 5.1 件门禁：aiReady 消费 keyRequired + 服务商预设下拉 =====');

// ---------- A ----------
section('A. ★ aiReady() 消费 keyRequired（关键守卫）');
ok(R.includes(readyLine), 'aiReady 已改为「(!keyRequired || hasKey) && baseUrl && model」', '');
ok(R.includes('(!aiCfg.keyRequired || aiCfg.hasKey)'), '守卫表达式含 keyRequired 短路口径', '');
ok(/\(!aiCfg\.keyRequired \|\| aiCfg\.hasKey\) && aiCfg\.baseUrl && aiCfg\.model/.test(R), '三段与关系完整（免 key 仍需地址 + 模型）', '');
ok(!/function aiReady\(\) \{ return !!\(aiCfg\.hasKey &&/.test(R), '旧的 hasKey 硬判据已移除', '');
ok(R.includes("aiCfg.model || (aiReady() ? '未设模型' : '未配置')"), 'renderAiModel 的「未配置」也按 aiReady（Ollama 不误显）', '');

// ---------- B ----------
section('B. 服务商列表拉取（ai:providers）与失败分支');
ok(R.includes('async function loadAiProviders() {'), 'loadAiProviders 存在', '');
ok(R.includes('await window.api.aiProviders()'), '调用点存在', 'window.api.aiProviders()');
ok(loadRegion.includes('if (Array.isArray(r))'), '成功分支：校验返回为数组', '');
ok(loadRegion.includes('aiProvidersErr ='), '失败/异常分支：记录可读原因', '');
ok(/catch \(e\) \{[\s\S]{0,160}aiProvidersErr/.test(loadRegion), 'try/catch 失败分支存在且写原因（非空 catch）', '');
ok(cfgRegion.includes('const providers = await loadAiProviders();'), 'openAiConfig 拉取列表', '');
ok(cfgRegion.includes("(aiProvidersErr || '未获取到服务商列表')"), '失败时给可读提示', '');
ok(cfgRegion.includes('sel.disabled = true;'), '失败时下拉禁用但不阻塞其余输入框', '');

// ---------- C ----------
section('C. 点选预设：只填空值不覆盖（铁律 8）');
ok(cfgRegion.includes('function applyProvider(id) {'), 'applyProvider 存在', '');
ok(cfgRegion.includes('v215PresetDecision(providers, iBase.value, id)'), '决策走纯函数', '');
ok(cfgRegion.includes("dec.action === 'write' || dec.action === 'replace'"), '写/替换：仅在空值或未手改时写入', '');
ok(cfgRegion.includes('已自定义地址，未随预设覆盖'), '保留分支：不覆盖 + 给轻提示', '');
ok(cfgRegion.includes("act.textContent = '改为推荐值（' + dec.recommended + '）'"), '保留分支提供内联「改为推荐值」', '');
ok(cfgRegion.includes('iModel.placeholder = dec.modelPlaceholder ||'), '模型名只换 placeholder', '');
{
  // 只看「点选预设」这条链（applyProvider）：不得写真值（初始回填 iModel.value=aiCfg.model 不在此链内）
  const ap = sliceBetween(cfgRegion, 'function applyProvider(id) {', "sel.addEventListener('change'");
  ok(ap.length > 50 && !/iModel\.value\s*=/.test(ap), '点选预设链永不写模型名真值（applyProvider 内无 iModel.value）', '');
}
ok(cfgRegion.includes("sel.addEventListener('change', function () { applyProvider(sel.value); })"), 'change 绑定', '');

// ---------- D ----------
section('D. 保存带 provider + 回显');
ok(/const patch = \{ provider: sel\.value, baseUrl:/.test(cfgRegion), 'aiSetConfig 入参含 provider', '');
ok(cfgRegion.includes('window.api.aiSetConfig(patch)'), '调用点存在', '');
ok(cfgRegion.includes('function pickInitialProviderId()'), '回显：按 provider / baseUrl 反查', '');
ok(cfgRegion.includes('if (aiCfg.provider && providers.some'), '回显优先用 aiCfg.provider', '');
ok(cfgRegion.includes('renderKeyAffordance(ip.keyRequired !== false)'), '回显 ApiKey 可选态', '');

// ---------- E ----------
section('E. 纯逻辑 v215PresetDecision（实跑）');
let P = null;
try { P = pureOf(R); } catch (e) { ok(false, '纯逻辑区抽取', e.message); }
if (P) {
  const table = [
    { id: 'openai', baseUrl: 'https://api.openai.com', keyRequired: true, modelHint: 'gpt-4o-mini' },
    { id: 'ollama', baseUrl: 'http://localhost:11434/v1', keyRequired: false, modelHint: 'qwen2.5:7b' },
    { id: 'custom', baseUrl: '', keyRequired: true, modelHint: 'deepseek-chat' },
  ];
  const w = P.v215PresetDecision(table, '', 'openai');
  ok(w.ok && w.action === 'write' && w.baseUrlValue === 'https://api.openai.com', '[纯逻辑] 空值 → write', J(w));
  const rp = P.v215PresetDecision(table, 'https://api.openai.com', 'ollama');
  ok(rp.ok && rp.action === 'replace' && rp.baseUrlValue === 'http://localhost:11434/v1', '[纯逻辑] 恰为预设真值 → replace', J(rp));
  const kp = P.v215PresetDecision(table, 'https://my.proxy.local/v1', 'openai');
  ok(kp.ok && kp.action === 'keep' && kp.baseUrlValue === 'https://my.proxy.local/v1', '[纯逻辑] 用户手填 → keep（不覆盖）', J(kp));
  ok(kp.recommended === 'https://api.openai.com', '[纯逻辑] keep 分支给出推荐值', '');
  const ol = P.v215PresetDecision(table, '', 'ollama');
  ok(ol.keyRequired === false && ol.modelPlaceholder === 'qwen2.5:7b', '[纯逻辑] Ollama → keyRequired=false + 模型 placeholder', J(ol));
  ok(P.v215PresetDecision(table, '', 'nope').ok === false, '[纯逻辑] 未知 id → ok:false', '');
  // 尾斜杠归一：手填带尾斜杠仍识别为预设真值 → replace
  const sl = P.v215PresetDecision(table, 'https://api.openai.com/', 'ollama');
  ok(sl.action === 'replace', '[纯逻辑] 尾斜杠归一后仍认作「未手改」→ replace', J(sl));
}

// ---------- F ----------
section('F. 无空 catch + 零 openModal 内联确认');
const empty = emptyCatches(loadRegion + cfgRegion);
ok(empty.length === 0, '新增区域无空 catch', empty.length ? empty.join(',') : '');
ok(cfgRegion.includes('function inlineConfirm(text, okText, okDanger, onOk)'), '内联确认条工厂存在', '');
{
  const ic = sliceBetween(cfgRegion, 'function inlineConfirm(', 'function renderKeyAffordance(');
  ok(!/openModal/.test(ic), '内联确认条不调用 openModal（零嵌套弹层）', '');
  ok(ic.includes('cancel.focus()'), '默认焦点落「取消」', '');
}
ok(cfgRegion.includes('将清空已填的接口地址，确定？'), '清空地址走内联确认（§A6）', '');
ok(CSS.includes('.ai-inline-confirm'), 'CSS：.ai-inline-confirm 存在', '');
ok(CSS.includes('#ai-provider-sel'), 'CSS：#ai-provider-sel 存在', '');
{
  const blk = sliceBetween(CSS, '#ai-provider-sel {', '}') + sliceBetween(CSS, '.ai-inline-confirm {', '}');
  ok(!/#[0-9a-fA-F]{3,8}\b/.test(blk), '新增 CSS 无硬编码色值', '');
  ok(/var\(--line\)/.test(blk) && /var\(--bg\)/.test(blk), '边界/底色走变量（--line / --bg）', '');
}

// ---------- G ----------
section('G. 有牙自证（原样 PASS / 变异 FAIL）');
hasTeeth('aiReady 消费 keyRequired', (s) => s.includes('(!aiCfg.keyRequired || aiCfg.hasKey)'),
  R, R.replace('(!aiCfg.keyRequired || aiCfg.hasKey)', '(aiCfg.hasKey)'));
hasTeeth('keep 分支不覆盖用户值', (s) => {
  const cr = sliceBetween(s, 'async function buildAiConfigBody(', 'try {\n  if (window.api && typeof window.api.onAiStream');
  return cr.includes("dec.action === 'write' || dec.action === 'replace'");
}, R, R.replace("    if (dec.action === 'write' || dec.action === 'replace') {", '    if (true) {'));
hasTeeth('模型名只换 placeholder', (s) => {
  const cr = sliceBetween(s, 'async function buildAiConfigBody(', 'try {\n  if (window.api && typeof window.api.onAiStream');
  const ap = sliceBetween(cr, 'function applyProvider(id) {', "sel.addEventListener('change'");
  return ap.includes('iModel.placeholder = dec.modelPlaceholder ||') && !/iModel\.value\s*=/.test(ap);
}, R, R.replace("    iModel.placeholder = dec.modelPlaceholder || 'deepseek-chat';", "    iModel.value = 'deepseek-chat';"));
hasTeeth('aiSetConfig 入参含 provider', (s) => /const patch = \{ provider: sel\.value, baseUrl:/.test(s),
  R, R.replace('const patch = { provider: sel.value, baseUrl:', 'const patch = { baseUrl:'));
hasTeeth('纯逻辑 keep 分支', (s) => {
  const a = s.indexOf(PURE_BEGIN), b = s.indexOf(PURE_END);
  const p = new Function(s.slice(a + PURE_BEGIN.length, b) + '\nreturn { v215PresetDecision };')();
  const tbl = [{ id: 'openai', baseUrl: 'https://api.openai.com', keyRequired: true, modelHint: 'x' }];
  return p.v215PresetDecision(tbl, 'https://mine.local/v1', 'openai').action === 'keep';
}, R, R.replace("const action = cur === '' ? 'write' : (isPresetValue ? 'replace' : 'keep');",
  "const action = 'write';"));

// ---------- 收口 ----------
console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
