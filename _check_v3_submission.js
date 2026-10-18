/* ============================================================================
 * _check_v3_submission.js —— v3.0.0 批 6c「T-22 投稿目标」专项门禁
 *                            （REQ-2216 目标库 / REQ-2217 格式规则 / REQ-2218 四步闭环 / REQ-2219 出包）
 *
 * 依据（基线 §5.7）：
 *   · 投稿目标是**工具级资源**，不是作品资产 —— 不进库内容区、不进关系图、不被 git 同步。
 *     所以它有自己的一对目录（userData/submissions + <库>/.glean-templates/submissions），
 *     绝不混进 templates/（混进去就会出现在「新建文档」模板列表里）。
 *   · 三层解析（复用 templates/index.js 范式）：内嵌兜底 < 用户级 < 库级覆盖。
 *   · ★★★ 格式规则**声明式**：首行缩进 / 引号 / 省略号 / 章节标题 / 文件格式 / 文件命名 / 字数口径，
 *     七类全部是**卡片里的数据**，由解析器读出来；代码里一条 `kind === 'journal'` 的分支都不许有。
 *     这条做成了硬编码 switch，整个设计就废了（任务书原话）。
 *   · 四步闭环：① 匹配 ② 校验 ③ 清单 ④ 出包 —— ②③④ 全是「提示 + 生成」，**绝不自动改正文**。
 *
 * 覆盖：
 *   A 数据层（内嵌兜底 8~12 张 / 五分类全覆盖 / 三段齐全 / kind 可选参零回归 / 三层覆盖 / 白名单）
 *   B 声明式规则解析（七类 / 未知 key 宽容 / 规则是数据不是分支）
 *   C 四步闭环（匹配 / 校验 / 清单 / 出包 + 纯函数无副作用）
 *   D 反向钉（平台名只许在 .md / 零 kind 硬编码分支 / 零 fs / 零写盘）
 *   E 有牙（原写「5 处」是漂移；批 7c 自述计数牙逮到，实数见 TEETH_COUNT）
 *   F v3.0 批 7a T-23（REQ-2301）：出包**落盘**（通道在模块内 / 六字段契约 / 复用 docx / 越界拒绝 /
 *     SKIP_DIRS / 零新增顶层句柄）
 *   G v3.0 批 7a T-24（REQ-2302）：清单勾选**持久化**（三维键 / _at / _doneAt 不清空 / 90 天惰性清理）
 *
 * ★★ 批 7a 的核心风险是**第二真源**：主进程若自己再实现一套文件名清洗或规则渲染，出包产物与
 *   清单里显示的文件名就会算出两个值（批 6c 的 CHG-16 刚刚栽过一次）。所以 F 段既验「真落盘」，
 *   也验「docx 复用 office/ooxml + office/mdblocks」（F10）与「渲染层不自己拼产物目录」（F18）。
 *
 * 纪律：纯 Node 可跑，不起 Electron。数据层走真引擎 + 真 fs 临时目录；闭环走源码标记区沙箱。
 * ========================================================================== */
'use strict';
/* TEETH_COUNT: 15 —— 本文件 hasTeeth 调用数（Z 段自校验；改牙必改这里，机器会咬）。
   批 7c 立项：本文件头注释原写「E 有牙（5 处）」，实际 15 处 —— 漂移已经发生过一次，
   只是当时没人咬。现在由 Z 段自校验兜住。 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const ROOT = __dirname;
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
const md5 = (s) => crypto.createHash('md5').update(String(s == null ? '' : s), 'utf8').digest('hex');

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

// templates/index.js 的真源码 + 可注入沙箱：主进程数据层的断言能带牙（改源码 → 行为变 → 谓词红）
const TPL_SRC = readSrc(path.join('templates', 'index.js'));
function tplSandbox(src, userData, libPath) {
  const mod = { exports: {} };
  const req = (p) => require(p.charAt(0) === '.' ? path.join(ROOT, 'templates', p) : p);
  new Function('module', 'exports', 'require', '__dirname', src)(mod, mod.exports, req, path.join(ROOT, 'templates'));
  return mod.exports.createTemplates({
    legacyTemplates: [],
    activeLib: () => ({ id: 'lib-x', name: 'X', path: libPath }),
    userDataDir: () => userData,
    diag: () => { },
  });
}

const R = readSrc('renderer.js');
const SUB_REGION = (function () {
  const i = R.indexOf('/* V3_SUBMISSION_BEGIN */');
  const j = R.indexOf('/* V3_SUBMISSION_END */');
  return (i >= 0 && j > i) ? R.slice(i, j) : '';
})();
const SUBUI_REGION = (function () {
  const i = R.indexOf('/* V3_SUBMISSION_UI_BEGIN */');
  const j = R.indexOf('/* V3_SUBMISSION_UI_END */');
  return (i >= 0 && j > i) ? R.slice(i, j) : '';
})();
// 批 7a 的 T-24 勾选持久化自成一个纯函数区（与 ④ 出包分开：一个管「生成副本」，一个管「核对进度」）
const CHK_REGION = (function () {
  const i = R.indexOf('/* V3_SUBMISSION_CHECKS_BEGIN */');
  const j = R.indexOf('/* V3_SUBMISSION_CHECKS_END */');
  return (i >= 0 && j > i) ? R.slice(i, j) : '';
})();
const SUB_API = 'return { SUB_CARD_KINDS, SUB_RULE_KEYS, SUB_SECTIONS, SUB_RESOURCE_KIND,'
  + ' submissionCardOf, submissionRulesOf, submissionMatch, submissionCheck, submissionChecklist,'
  + ' submissionFileName, tidyFileName, submissionPacket };';
function buildSandbox(src) {
  const api = new Function(src + '\n' + SUB_API)();
  api.__ok = true;
  return api;
}
let S = {};
try { S = buildSandbox(SUB_REGION); } catch (e) { S = { __ok: false, __err: String(e && e.message) }; }
const fnOf = (name) => ((S && typeof S[name] === 'function') ? S[name] : () => undefined);

// ---------- 批 7a 新增纯函数（T-24 勾选持久化）的**独立**沙箱 ----------
// ★ 不复用上面的 SUB_API：那串一旦带上还没实现的名字，new Function 会整体抛 ReferenceError，
//   A~D 段 69 条全部连坐变红 —— 红态数字就失去诊断价值了（分不清「没实现」和「实现坏了」）。
const SUB_API_7A = 'return { SUB_CHECKS_TTL_MS, submissionChecksKey, submissionChecksOf,'
  + ' submissionChecksWith, submissionChecksDrop, submissionChecksMarkDone, submissionChecksPrune,'
  + ' submissionChecksDoneLabel };';
function buildSandbox7a(src) {
  try {
    const api = new Function(src + '\n' + SUB_API_7A)();
    api.__ok = true;
    return api;
  } catch (e) { return { __ok: false, __err: String((e && e.message) || e) }; }
}
const S7 = buildSandbox7a(CHK_REGION);
const fn7 = (name) => ((S7 && typeof S7[name] === 'function') ? S7[name] : () => undefined);

// ---------- 批 7a：novel/index.js 的可注入沙箱（真源码 + 假 ipcMain + 真 fs 临时库）----------
// 与 _check_v3_card.js G 段同范式，差别只在走 new Function 装源码 ——
// 因为 F 段的牙要**跑变异后的源码**，require 缓存给不了这个能力。
const NOVEL_SRC = readSrc(path.join('novel', 'index.js'));
const NOVEL_CODE = codeOnly(NOVEL_SRC);
const MAIN_SRC = readSrc('main.js');
const PRELOAD_SRC = readSrc('preload.js');

/** 与 main.js 的 safeJoin 同口径（ctx 注入给沙箱的那一份）：resolve + 前缀判定，越界抛 403 */
function safeJoinStrict(root, rel) {
  const base = path.resolve(root);
  const full = path.resolve(base, String(rel == null ? '' : rel));
  if (full !== base && !full.startsWith(base + path.sep)) {
    const e = new Error('路径越界，已拒绝');
    e.code = 403;
    throw e;
  }
  return full;
}

/**
 * 把 novel/index.js 源码装进沙箱并 register 一次。
 * @returns {{handlers:object, reg:Function, lib:object}}
 */
function novelApi(src, libRoot) {
  const mod = { exports: {} };
  const handlers = {};
  const lib = { id: 'lib-sub', name: '创作库', path: libRoot };
  const req = (p) => (p.charAt(0) === '.' ? require(path.resolve(ROOT, 'novel', p)) : require(p));
  new Function('module', 'exports', 'require', '__dirname', src)(mod, mod.exports, req, path.join(ROOT, 'novel'));
  const reg = mod.exports.register;
  reg({ handle: (ch, fn) => { handlers[ch] = fn; } }, {
    activeLib: () => lib,
    findLib: () => lib,
    safeJoin: safeJoinStrict,
    scheduleIndex: () => { },
    diag: () => { },
  });
  return { handlers: handlers, reg: reg, lib: lib };
}

/**
 * 取「出包落盘」这一段的**同步**出口（register._submissionPacket）。
 * ★ 红态护栏：没实现时返回一个恒失败的桩，让后续断言逐条红，而不是整段崩掉。
 */
function packOf(src, libRoot) {
  const api = novelApi(src, libRoot);
  const fn = (api.reg && typeof api.reg._submissionPacket === 'function') ? api.reg._submissionPacket : null;
  if (!fn) return () => ({ ok: false, code: 'NO_IMPL', message: 'register._submissionPacket 未导出', data: null });
  return (a) => fn(api.lib, a);
}

/** main.js 的 SKIP_DIRS 字面量 → 数组（解析数据形态，不是 grep 字符串） */
function skipDirsOf(src) {
  const m = /const SKIP_DIRS = new Set\(\[([^\]]*)\]\)/.exec(String(src == null ? '' : src));
  if (!m) return [];
  return m[1].split(',').map((x) => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
}

/**
 * 目录列举（不抛）。用于「拒绝之后一个文件都没落盘」这类反向证据 —— 只断言返回码不看磁盘，
 * 挡不住「先写了再报错」的实现。
 */
function listDirSafe(root, rel) {
  try { return fs.readdirSync(path.join(root, rel)).sort(); } catch (_) { return []; }
}

/**
 * 牙专用空目录。
 * ★★ 必须每次**清空重建**：E8~E10 三条牙的原始态都会真落盘，不清目录的话「变异后」那条
 *   读到的还是上一次留下的文件 → pristine/mutated 双 true = 假牙（本门禁第一次跑就踩了）。
 */
function freshDir(name) {
  const d = path.join(TMP, name);
  try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { }
  fs.mkdirSync(d, { recursive: true });
  return d;
}

// 内嵌投稿卡语料（平台名**只**在这批 .md 里出现；本门禁从数据里派生，不写死任何平台名）
const SUB_DIR = path.join(ROOT, 'templates', 'submissions');
function builtinFiles() {
  try {
    return fs.readdirSync(SUB_DIR).filter((n) => /\.md$/i.test(n) && !n.startsWith('.') && !n.startsWith('_')).sort();
  } catch (_) { return []; }
}
function rawOf(name) { try { return fs.readFileSync(path.join(SUB_DIR, name), 'utf8'); } catch (_) { return ''; } }
function platformNames() {
  const out = [];
  for (const n of builtinFiles()) {
    const m = /^name:\s*(.+)$/m.exec(rawOf(n));
    if (!m) continue;
    const base = String(m[1]).split(/[（(]/)[0].trim();
    if (base && out.indexOf(base) < 0) out.push(base);
  }
  return out;
}

let TMP = '';
function newTemplates(userDataPath) {
  const { createTemplates } = require(path.join(ROOT, 'templates', 'index.js'));
  return createTemplates({
    legacyTemplates: [],
    activeLib: () => ({ id: 'lib-sub', name: '创作库', path: path.join(TMP, 'lib') }),
    userDataDir: () => userDataPath,
    diag: () => { },
  });
}

// ==========================================================================
function aSection() {
  section('A. 数据层（内嵌兜底 / 五分类 / 三段齐全 / kind 可选参零回归 / 三层覆盖 / 白名单）');
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-sub-'));
  const userData = path.join(TMP, 'userData');
  const libPath = path.join(TMP, 'lib');
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(path.join(libPath, '正文'), { recursive: true });

  const files = builtinFiles();
  ok(files.length >= 8 && files.length <= 12,
    'A1 内嵌兜底 8~12 家（实际 ' + files.length + '）', files.join(' / '));

  const T = newTemplates(userData);
  const subs = T.list('submission');
  ok(Array.isArray(subs) && subs.length === files.length && subs.length > 0,
    'A2 list(\'submission\') 返回内嵌全部投稿卡', 'n=' + (subs || []).length);

  const KINDS = ['journal', 'platform', 'wechat', 'site', 'contest'];
  const kinds = (subs || []).map((x) => String(x.cardKind || ''));
  const missingKind = KINDS.filter((k) => kinds.indexOf(k) < 0);
  ok(missingKind.length === 0, 'A3 \u2605 五种 kind 全覆盖（journal / platform / wechat / site / contest）',
    '缺=' + JSON.stringify(missingKind));
  ok(kinds.every((k) => KINDS.indexOf(k) >= 0), 'A4 每张卡的 kind 都在五分类闭集里', JSON.stringify(kinds));

  const badType = (subs || []).filter((x) => {
    const m = /^type:\s*(.+)$/m.exec(String(x.raw || ''));
    return !m || String(m[1]).trim() !== '投稿目标';
  });
  ok(badType.length === 0, 'A5 每张卡 type 都是「投稿目标」', JSON.stringify(badType.map((x) => x.name)));

  const lackSec = (subs || []).filter((x) => {
    const raw = String(x.raw || '');
    return ['## 投稿细则', '## 导出规则', '## 投稿信模板'].some((h) => raw.indexOf(h) < 0);
  });
  ok(lackSec.length === 0, 'A6 每张卡正文三段齐全（## 投稿细则 / ## 导出规则 / ## 投稿信模板）',
    JSON.stringify(lackSec.map((x) => x.name)));

  const withRule = (subs || []).filter((x) => String(x.raw || '').indexOf('## 导出规则') >= 0
    && String(x.raw || '').indexOf('- ') >= 0);
  ok(withRule.length === subs.length && subs.length > 0, 'A7 每张卡都写了导出规则条目（规则是数据）');

  // ★ 零参回归：不传 kind 时**不返回 body/raw**，也不返回任何投稿卡（投稿目标不进「新建文档」模板列表）
  const plain = T.list();
  ok(Array.isArray(plain) && plain.every((t) => !('body' in t) && !('raw' in t)),
    'A8 零参 list() 不返回 body / raw（载荷形状与升级前一致）');
  ok(plain.every((t) => t.kind === undefined), 'A9 零参 list() 不带 kind 字段（缺省行为逐字节不变）');

  // ★★ 真实行为钉：往 userData/submissions 放一张卡，零参 list() 里绝不能出现它
  const userSub = path.join(userData, 'submissions');
  fs.mkdirSync(userSub, { recursive: true });
  fs.writeFileSync(path.join(userSub, '本地小刊.md'),
    '---\nname: 本地小刊\ntype: 投稿目标\nkind: journal\ngenres: [散文]\nwordMin: 100\nwordMax: 900\nstatus: 在用\n---\n\n## 投稿细则\n\n- 无\n\n## 导出规则\n\n- 首行缩进：2全角\n\n## 投稿信模板\n\n{author} 敬上\n', 'utf8');
  const plain2 = T.list();
  ok(plain2.every((t) => t.name !== '本地小刊'),
    'A10 \u2605\u2605 反向钉：userData/submissions 里的投稿卡**不进** templates:list 零参结果（不进「新建文档」模板列表）');
  const subs2 = T.list('submission');
  ok(subs2.some((t) => t.name === '本地小刊') && subs2.length === files.length + 1,
    'A11 \u2605 三层合并：用户级投稿卡只在 list(\'submission\') 里出现（内嵌 ' + files.length + ' + 用户级 1）');

  // 库级覆盖：同名覆盖用户级
  const projDir = path.join(libPath, '.glean-templates', 'submissions');
  fs.mkdirSync(projDir, { recursive: true });
  fs.writeFileSync(path.join(projDir, '本地小刊.md'),
    '---\nname: 本地小刊（本书特供）\ntype: 投稿目标\nkind: journal\ngenres: [随笔]\nwordMin: 200\nwordMax: 800\nstatus: 在用\n---\n\n## 投稿细则\n\n- 本书专用\n\n## 导出规则\n\n- 首行缩进：0\n\n## 投稿信模板\n\n{author}\n', 'utf8');
  const subs3 = T.list('submission');
  const hit = subs3.filter((t) => t.id === '本地小刊');
  ok(hit.length === 1 && hit[0].name === '本地小刊（本书特供）' && subs3.length === files.length + 1,
    'A12 \u2605 库级覆盖优先于用户级（同名只留一条 = 覆盖不叠加）', JSON.stringify(hit.map((t) => t.name)));

  // kind 只往 SCALAR_KEYS 加一个键，解析器结构没动
  const TPL = readSrc(path.join('templates', 'index.js'));
  ok(/const SCALAR_KEYS = \[[^\]]*'kind'[^\]]*\]/.test(TPL),
    'A13 \u2605 SCALAR_KEYS 加 kind（只加标量键，不动解析器结构 —— 不加子块解析 / 不加数组类型）');
  ok(!/key === 'kind'/.test(codeOnly(TPL)),
    'A14 kind 走白名单统一分支，没有为它另开一条 if');

  const PKG = JSON.parse(readSrc('package.json'));
  ok(PKG.build.files.some((p) => p === 'templates/**' || p === 'templates' || /^templates\//.test(p)),
    'A15 build.files 白名单覆盖 templates/**（内嵌投稿卡随包，出包不静默 404）',
    JSON.stringify(PKG.build.files.filter((p) => /templates/.test(p))));

  ok(/templates:submission:save/.test(TPL) && /templates:submission:delete/.test(TPL) && /templates:submission:openDir/.test(TPL),
    'A16 三条编辑通道都在模块内（save / delete / openDir）—— main.js 的 ipcMain.handle 计数不变');
}

// ==========================================================================
function bSection() {
  section('B. 声明式格式规则（七类 / 未知 key 宽容 / 规则是数据不是分支）');
  ok(S.__ok === true, 'B1 renderer.js 有 `/* V3_SUBMISSION_BEGIN */` … `END */` 纯函数区', S.__ok ? '' : String(S.__err || ''));
  ok(JSON.stringify((S.SUB_CARD_KINDS || []).map((x) => x.key)) === JSON.stringify(['journal', 'platform', 'wechat', 'site', 'contest']),
    'B2 SUB_CARD_KINDS = 五分类闭集（顺序即展示顺序）', JSON.stringify((S.SUB_CARD_KINDS || []).map((x) => x.key)));
  const rk = (S.SUB_RULE_KEYS || []).map((x) => x.key);
  ok(['indent', 'quote', 'ellipsis', 'chapter', 'format', 'fileName', 'words'].every((k) => rk.indexOf(k) >= 0),
    'B3 SUB_RULE_KEYS 覆盖七类规则（缩进 / 引号 / 省略号 / 章节标题 / 文件格式 / 文件命名 / 字数）', JSON.stringify(rk));

  const sample = rawOf(builtinFiles()[0] || '');
  const card = fnOf('submissionCardOf')(sample) || {};
  ok(card.name && card.name.length > 0 && card.kind === 'journal',
    'B4 卡头解析：name / kind 从 frontmatter 读出来', JSON.stringify({ n: card.name, k: card.kind }));
  ok(Array.isArray(card.genres) && card.genres.length > 0, 'B5 genres 解析成数组（匹配步骤要用）', JSON.stringify(card.genres));
  ok(Number(card.wordMin) > 0 && Number(card.wordMax) >= Number(card.wordMin),
    'B6 wordMin / wordMax 解析成数字（校验步骤要用）', card.wordMin + '~' + card.wordMax);
  const rules = card.rules || [];
  const ruleKeys = rules.map((r) => r.key);
  ok(['indent', 'quote', 'ellipsis', 'chapter', 'format', 'fileName', 'words'].every((k) => ruleKeys.indexOf(k) >= 0),
    'B7 \u2605\u2605 七类规则**从卡片数据里读出来**（不是代码里 switch 出来的）', JSON.stringify(ruleKeys));
  ok(rules.every((r) => r.value !== '' && r.value != null), 'B8 每条规则都带原值（不猜、不改写用户的写法）');

  const tol = fnOf('submissionRulesOf')('## 导出规则\n\n- 首行缩进：2全角\n- 稿件尺寸：A4\n- 什么鬼：随便\n') || {};
  ok(Array.isArray(tol.rules) && tol.rules.length === 1 && tol.rules[0].key === 'indent',
    'B9 \u2605 未知 key 宽容：只认七类，其余进 unsupported 不抛', JSON.stringify((tol.rules || []).map((r) => r.key)));
  ok(Array.isArray(tol.unsupported) && tol.unsupported.length === 2
    && tol.unsupported.every((u) => u.field && u.value),
    'B10 \u2605 未支持的规则**不静默丢弃**：原样收进 unsupported（清单里要标「本产品暂不支持」）',
    JSON.stringify((tol.unsupported || []).map((u) => u.field)));
  const empty = fnOf('submissionRulesOf')('') || {};
  ok(Array.isArray(empty.rules) && empty.rules.length === 0, 'B11 空正文 → 空规则表，不抛');
}

// ==========================================================================
function cSection() {
  section('C. 四步闭环（匹配 / 校验 / 清单 / 出包 + 纯函数无副作用）');
  const mk = (raw) => fnOf('submissionCardOf')(raw);
  const A = mk('---\nname: 甲刊\ntype: 投稿目标\nkind: journal\ngenres: [散文, 随笔]\nwordMin: 1000\nwordMax: 2000\nstatus: 在用\n---\n\n## 投稿细则\n\n- 稿酬：千字 100\n\n## 导出规则\n\n- 首行缩进：2全角\n- 引号：「」\n- 省略号：……\n- 章节标题：第{n}章 {title}\n- 文件格式：txt\n- 文件命名：{book}-{chapter}\n- 字数：不含标点\n- 稿件尺寸：A4\n\n## 投稿信模板\n\n{author} 敬上，{words}字。\n');
  const B = mk('---\nname: 乙站\ntype: 投稿目标\nkind: site\ngenres: [小说]\nwordMin: 3000\nwordMax: 99999\nstatus: 暂停\n---\n\n## 投稿细则\n\n- 无\n\n## 导出规则\n\n- 首行缩进：0\n\n## 投稿信模板\n\n{author}\n');
  const all = [A, B];

  // ① 匹配
  const m1 = fnOf('submissionMatch')(all, '散文') || [];
  ok(Array.isArray(m1) && m1.length === 1 && m1[0].name === '甲刊',
    'C1 \u2460 匹配：按 genres 交集 —— 写散文 → 只出收散文的那家', JSON.stringify((m1 || []).map((x) => x.name)));
  const m2 = fnOf('submissionMatch')(all, '小说') || [];
  ok(m2.length === 0, 'C2 \u2460 匹配：status !== 在用 的被过滤掉（乙站是「暂停」）', JSON.stringify((m2 || []).map((x) => x.name)));
  const m3 = fnOf('submissionMatch')(all, '诗歌') || [];
  ok(m3.length === 0, 'C3 \u2460 匹配：题材不搭 → 空（不硬凑「都能投」）');

  // ② 校验
  const shortDoc = '很短。';
  const okDoc = '这是一段用来凑字数的正文。'.repeat(100);
  const longDoc = '长'.repeat(4000);
  const v1 = fnOf('submissionCheck')(shortDoc, A) || {};
  const v2 = fnOf('submissionCheck')(okDoc, A) || {};
  const v3 = fnOf('submissionCheck')(longDoc, A) || {};
  ok(v1.verdict === 'short' && v1.min === 1000, 'C4 \u2461 校验：低于 wordMin → short', JSON.stringify({ v: v1.verdict, n: v1.words }));
  ok(v2.verdict === 'ok', 'C5 \u2461 校验：在区间内 → ok', 'words=' + v2.words);
  ok(v3.verdict === 'long' && v3.max === 2000, 'C6 \u2461 校验：超出 wordMax → long', 'words=' + v3.words);
  // ★ 字数口径来自卡片（「不含标点」）——不是代码里写死的
  const punct = '啊啊啊，。。。';
  const vp = fnOf('submissionCheck')(punct, A) || {};
  ok(vp.words === 3, 'C7 \u2605\u2605 字数口径按卡片规则算（不含标点：' + '「啊啊啊，。。。」→ 3）', 'words=' + vp.words);
  const noCal = mk('---\nname: 丙\ntype: 投稿目标\nkind: journal\ngenres: [散文]\nwordMin: 1\nwordMax: 9\n---\n\n## 导出规则\n\n- 首行缩进：0\n');
  const vn = fnOf('submissionCheck')(punct, noCal) || {};
  ok(vn.words === Array.from(punct).length && vn.words === 7,
    'C8 卡片没写字数口径 → 按「全字符」算（不替用户做主）', 'words=' + vn.words);

  // ③ 清单
  const cl = fnOf('submissionChecklist')(A) || [];
  ok(Array.isArray(cl) && cl.length >= 8, 'C9 \u2462 清单：规则逐条列成勾选项', 'n=' + (cl || []).length);
  const unsup = (cl || []).filter((x) => x && x.supported === false);
  ok(unsup.length === 1 && String(unsup[0].label).indexOf('稿件尺寸') >= 0 && String(unsup[0].note).indexOf('暂不支持') >= 0,
    'C10 \u2605 清单里未支持的规则显式标「本产品暂不支持」（不假装能做）', JSON.stringify(unsup.map((x) => x.label)));
  ok((cl || []).every((x) => typeof x.label === 'string' && 'value' in x), 'C11 清单每项都有 label + 原值（可回查卡片原文）');

  // ④ 出包
  const body = '第一段。\n\n第二段。';
  const before = md5(body);
  const pkt = fnOf('submissionPacket')(body, A, { book: '长夜', chapter: '第一章', author: '小王', date: '2026-10-16' }) || {};
  ok(typeof pkt.fileName === 'string' && /\.txt$/.test(pkt.fileName) && pkt.fileName.indexOf('长夜') >= 0
    && pkt.fileName.indexOf('第一章') >= 0,
    'C12 \u2463 出包：文件名按「文件命名 + 文件格式」两条规则渲染', String(pkt.fileName));
  ok(typeof pkt.letter === 'string' && pkt.letter.indexOf('小王') >= 0 && pkt.letter.indexOf('字') >= 0,
    'C13 \u2463 出包：投稿信按「投稿信模板」渲染（变量填进去）', String(pkt.letter).slice(0, 30));
  ok(typeof pkt.text === 'string' && pkt.text.length > 0 && pkt.text.indexOf('第一段') >= 0,
    'C14 \u2463 出包：导出版正文来自作品正文（不是另编一份）');
  ok(typeof pkt.text === 'string' && md5(body) === before && pkt.text !== body,
    'C15 \u2605\u2605 出包产物是**副本**，入参正文一字不动（缩进/规则只作用在副本上）');
  const pkt2 = fnOf('submissionPacket')(body, A, { book: '长夜', chapter: '第一章', author: '小王' }) || {};
  ok(typeof pkt.text === 'string' && pkt2.text === pkt.text && pkt2.fileName === pkt.fileName,
    'C16 纯函数：同一输入两次运行结果逐字节相同（无副作用、无隐藏状态）');
  // 四步整体跑一遍，入参（作品正文）仍是原来那一份
  const b0 = md5(body);
  fnOf('submissionMatch')(all, '散文');
  fnOf('submissionCheck')(body, A);
  fnOf('submissionChecklist')(A);
  fnOf('submissionPacket')(body, A, { book: 'b', chapter: 'c', author: 'a' });
  ok(md5(body) === b0, 'C17 \u2605\u2605\u2605 四步闭环跑完，作品正文 md5 不变（②③④ 全是提示 + 生成，不改正文）');
  const noRule = mk('---\nname: 丁\ntype: 投稿目标\nkind: journal\n---\n\n## 导出规则\n\n- 首行缩进：0\n');
  const pn = fnOf('submissionPacket')(body, noRule, {}) || {};
  ok(typeof pn.fileName === 'string' && pn.fileName.length > 0,
    'C18 卡片没写文件命名规则 → 仍出得来文件名（有兜底，不是 undefined / 空串）', String(pn.fileName));

  // ★★ 裁决 ②（记入基线 CHG-16）：空占位符收边 —— 这不算加工用户规则，算**空值的合理渲染**。
  //   `{book}-{chapter}-{author}` 在 author 为空时合理渲染是「书-章」，不是「书-章-」。
  // ★ 必须用**三槽模板**才能验到收边：A 的模板是 `{book}-{chapter}`（两槽），
  //   作者留空时本来就没有尾随分隔符 → 拿 A 验 C19 是假绿（本门禁自己踩过）。
  const A3 = mk('---\nname: 丙刊\ntype: 投稿目标\nkind: journal\ngenres: [散文]\nwordMin: 10\nwordMax: 9000\nstatus: 在用\n---\n\n## 投稿细则\n\n- 稿酬：千字 80\n\n## 导出规则\n\n- 首行缩进：2全角\n- 文件格式：txt\n- 文件命名：{book}-{chapter}-{author}\n\n## 投稿信模板\n\n{author} 敬上。\n');
  const noAuthor = fnOf('submissionPacket')(body, A3, { book: '长夜', chapter: '第一章', author: '' }) || {};
  const noAuthorFile = String(noAuthor.fileName || '');
  ok(noAuthorFile === '长夜-第一章.txt',
    'C19 \u2605\u2605 作者留空 → 文件名收边为「长夜-第一章.txt」（不留尾随 `-`）', noAuthorFile);
  const withAuthor = String(fnOf('submissionFileName')(A3, { book: '长夜', chapter: '第一章', author: '小王' }) || '');
  ok(withAuthor === '长夜-第一章-小王.txt',
    'C19b 作者有值 → 三段照旧（收边只处理空值，不动正常结果）', withAuthor);
  // ★ 清单必须显示最终文件名，且与出包产物**同一个值**（两处各算一遍就会算出两个结果）
  const clFull = fnOf('submissionChecklist')(A3, { fileName: noAuthorFile }) || [];
  const fnRow = clFull.filter((x) => x && x.key === 'fileNameFinal')[0] || {};
  ok(fnRow.label === '最终文件名' && fnRow.value === noAuthorFile,
    'C20 \u2605\u2605 清单里显示最终文件名，且与出包产物同值（看得见才不怀疑产品坏了）', JSON.stringify(fnRow));
  const clNoCtx = fnOf('submissionChecklist')(A3) || [];
  ok(clNoCtx.every((x) => !x || x.key !== 'fileNameFinal'),
    'C20b 不给变量时清单不硬塞文件名行（纯函数不猜上下文）', 'n=' + clNoCtx.length);
}

// ==========================================================================
function dSection() {
  section('D. 反向钉（平台名只许在 .md / 零 kind 硬编码分支 / 零 fs / 零写盘）');
  const names = platformNames();
  ok(names.length >= 8, 'D1 从内嵌卡里派生出平台名清单（本门禁自身不写死任何平台名）', JSON.stringify(names));

  // 文件名（去扩展名）也是平台名的一种写法
  const stems = builtinFiles().map((n) => n.replace(/\.md$/i, '')).filter((s) => s.indexOf('-') < 0);
  const corpus = names.concat(stems).filter(Boolean);

  const jsFiles = [];
  (function walk(dir, rel) {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name.startsWith('.')) continue;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { walk(path.join(dir, e.name), r); continue; }
      if (/\.js$/i.test(e.name)) jsFiles.push(r);
    }
  })(ROOT, '');

  // 长名（≥4 字）做全局扫：短名（读者 / 收获）是常用词，全局扫会误报，
  // 但它们在**实现文件**里一个都不许有 —— 那里没有「自然语言语境」做借口。
  const longNames = corpus.filter((n) => n.length >= 4);
  const shortNames = corpus.filter((n) => n.length < 4);
  ok(longNames.length >= 5, 'D2 长名（≥4 字）参与全局扫描', JSON.stringify(longNames));

  const dirty = [];
  for (const f of jsFiles) {
    const src = readSrc(f);
    for (const n of longNames) if (src.indexOf(n) >= 0) dirty.push(f + ' ← ' + n);
  }
  ok(dirty.length === 0,
    'D3 \u2605\u2605\u2605 全仓 .js 里 grep 不到任何平台名（平台名只许出现在 templates/submissions/*.md）',
    dirty.slice(0, 5).join(' ; ') || '(clean, ' + jsFiles.length + ' js files)');

  // ★ 短名（读者 / 收获）只在**实现面**里查，不在整个 renderer.js 里查 ——
  //   它们是常用词，正文明文里出现是正常的（「让读者」这种句子不该让门禁红）。
  //   实现面 = 投稿引擎 + main.js 装配 + renderer 的两个投稿标记区。
  const implDirty = [];
  const implChunks = [
    ['templates/index.js', readSrc(path.join('templates', 'index.js'))],
    ['main.js', readSrc('main.js')],
    ['renderer.js#V3_SUBMISSION', SUB_REGION],
    ['renderer.js#V3_SUBMISSION_UI', SUBUI_REGION],
  ];
  for (const pair of implChunks) {
    for (const n of corpus) if (pair[1].indexOf(n) >= 0) implDirty.push(pair[0] + ' ← ' + n);
  }
  ok(implDirty.length === 0,
    'D4 \u2605\u2605 实现面里连短名都不许有（' + shortNames.join('/') + ' 也不行 —— 那里没有自然语言语境做借口）',
    implDirty.slice(0, 5).join(' ; ') || '(clean)');

  // ★★★ 本批价值点：格式规则不许写成硬编码分支
  const hard = [];
  const regionAll = codeOnly(readSrc('renderer.js')) + '\n' + codeOnly(readSrc(path.join('templates', 'index.js')));
  const KINDS = ['journal', 'platform', 'wechat', 'site', 'contest'];
  const hardFiles = ['templates/index.js', 'main.js', 'renderer.js', 'preload.js'];
  for (const f of hardFiles) {
    const src = codeOnly(readSrc(f));
    const re = /kind\s*===?\s*['"]([a-z]+)['"]/g;
    let m;
    while ((m = re.exec(src)) !== null) if (KINDS.indexOf(m[1]) >= 0) hard.push(f + ' ← ' + m[0]);
    if (/switch\s*\(\s*[A-Za-z0-9_.]*kind\s*\)/.test(src)) hard.push(f + ' ← switch(kind)');
    if (/case\s*['"](journal|platform|wechat|site|contest)['"]/.test(src)) hard.push(f + ' ← case 平台分类');
  }
  ok(hard.length === 0,
    'D5 \u2605\u2605\u2605 零硬编码分类分支（不许 `if (kind === \'journal\')` / switch(kind) / case 平台分类）',
    hard.slice(0, 4).join(' ; ') || '(clean)');
  ok(regionAll.indexOf('SUB_RULE_KEYS') >= 0 || codeOnly(readSrc('renderer.js')).indexOf('SUB_RULE_KEYS') >= 0,
    'D6 规则表是**数据数组**（SUB_RULE_KEYS），不是散落的分支');

  const ui = codeOnly(SUBUI_REGION);
  ok(!!SUBUI_REGION, 'D7 renderer.js 有 `/* V3_SUBMISSION_UI_BEGIN */` … `END */` 标记区');
  ok(ui.length > 0 && !/require\s*\(/.test(ui), 'D8 投稿 UI 区零 require（渲染层零 fs）');
  ok(ui.length > 0 && !/aiWriteEditor|cm\.setValue|window\.api\.writeFile|fileWrite|novelOutlineBuild/.test(ui),
    'D9 \u2605\u2605 投稿 UI 区零写正文（②③④ 只提示 + 生成；改正文只能走既有链路）');
  const sub = codeOnly(SUB_REGION);
  ok(sub.length > 0 && !/window\.api|require\s*\(/.test(sub), 'D10 纯函数区零 IPC / 零 require');
  ok(ui.length > 0 && !/novelRelScan|novelCards/.test(ui),
    'D11 投稿目标不进作品资产链路（不扫设定册、不进关系图）');

  // ★★★ 工具级资源 / 作品模板的分界线（REQ-2216）：新建文档模板池里一条投稿目标都不许出现。
  //   ★ 分界做在**数据源**（templates/index.js 的 list()，那里能看见 front-matter 的 kind），
  //     不在渲染层：模板池条目按 A9 不带 kind，渲染层筛不到事实，只能筛空气。
  const ud2 = path.join(TMP, 'ud2');
  const tplDir = path.join(ud2, 'templates');
  fs.mkdirSync(tplDir, { recursive: true });
  fs.writeFileSync(path.join(tplDir, '普通模板.md'), '---\nname: 普通模板\ntype: doc\n---\n\n正文\n', 'utf-8');
  fs.writeFileSync(path.join(tplDir, '误放的投稿卡.md'),
    '---\nname: 误放的投稿卡\nkind: submission\n---\n\n## 投稿细则\n\n- 稿酬：100/千字\n', 'utf-8');
  const T2 = newTemplates(ud2);
  const poolAll = T2.list() || [];
  const poolEmpty = T2.list('') || [];
  const hasName = (n) => poolAll.some((t) => t.name === n);
  ok(!hasName('误放的投稿卡') && hasName('普通模板'),
    'D12 \u2605\u2605\u2605 投稿目标不进新建文档模板池，普通模板照旧在（误丢进 templates/ 的投稿卡也被摘掉）',
    poolAll.map((t) => t.name).join(","));
  ok(poolAll.length === poolEmpty.length && poolAll.length > 0,
    'D13 \u2605\u2605 可选参缺省 = 全量（list() 与 list(\'\') 同集合）—— 老调用点零改动',
    'list()=' + poolAll.length + ' list(\'\')=' + poolEmpty.length);
}

// ==========================================================================
function eSection() {
  section('E. 有牙（变异方向按实现语义推）');
  // E6 用的真目录：一张普通模板 + 一张被误丢进 templates/ 的投稿卡
  const tpl3 = path.join(TMP, 'ud3', 'templates');
  fs.mkdirSync(tpl3, { recursive: true });
  fs.writeFileSync(path.join(tpl3, '普通模板.md'), '---\nname: 普通模板\ntype: doc\n---\n\n正文\n', 'utf-8');
  fs.writeFileSync(path.join(tpl3, '误放的投稿卡.md'),
    '---\nname: 误放的投稿卡\nkind: submission\n---\n\n## 投稿细则\n\n- 稿酬：100/千字\n', 'utf-8');
  hasTeeth('E1 规则解析改回「只认一类」的硬编码（声明式塌成 switch，七类只剩一条能读）',
    (s) => {
      const f = buildSandbox(s);
      const c = f.submissionCardOf(rawOf(builtinFiles()[0] || '')) || {};
      return Array.isArray(c.rules) && c.rules.length >= 7;
    },
    SUB_REGION, repAll(SUB_REGION, "for (const def of SUB_RULE_KEYS) {", "for (const def of SUB_RULE_KEYS.slice(0, 1)) {"));

  hasTeeth('E2 未知规则被静默丢弃（用户写了「稿件尺寸：A4」，清单里看不到，以为已经照顾到了）',
    (s) => {
      const f = buildSandbox(s);
      const r = f.submissionRulesOf('## 导出规则\n\n- 首行缩进：2全角\n- 稿件尺寸：A4\n') || {};
      return Array.isArray(r.unsupported) && r.unsupported.length === 1;
    },
    SUB_REGION, repAll(SUB_REGION, 'unsupported.push(', 'void ('));

  hasTeeth('E3 字数口径不看卡片（「不含标点」被写死成一律按全字符算）',
    (s) => {
      const f = buildSandbox(s);
      const c = f.submissionCardOf('---\nname: T\ntype: 投稿目标\nkind: journal\nwordMin: 1\nwordMax: 99\n---\n\n## 导出规则\n\n- 字数：不含标点\n');
      return (f.submissionCheck('啊啊啊，。。。', c) || {}).words === 3;
    },
    SUB_REGION, repAll(SUB_REGION, 'excludePunct: ', 'excludePunct: false && '));

  // ★ JS 字符串不可变，「把缩进写回原文」根本写不出来 —— 所以这条牙咬的是**另一半**：
  //   出包产物必须是「按规则处理过的副本」，砍掉规则应用 → pkt.text 变回原文 → C15 立刻红。
  hasTeeth('E4 出包不应用规则（直接回吐原文，缩进/格式等于没设置）',
    (s) => {
      const f = buildSandbox(s);
      const body = '第一段。\n\n第二段。';
      const pkt = f.submissionPacket(body, f.submissionCardOf('---\nname: T\ntype: 投稿目标\nkind: journal\n---\n\n## 导出规则\n\n- 首行缩进：2全角\n'), {}) || {};
      return typeof pkt.text === 'string' && pkt.text !== body;
    },
    SUB_REGION, repAll(SUB_REGION, "const out = applyIndent(src, ruleOf(rules, 'indent'));", "const out = src;"));

  hasTeeth('E5 匹配不看 status（「暂停」的投稿目标照样出现在可投列表里）',
    (s) => {
      const f = buildSandbox(s);
      const a = f.submissionCardOf('---\nname: A\ntype: 投稿目标\nkind: journal\ngenres: [散文]\nstatus: 在用\n---\n\n## 导出规则\n\n- 首行缩进：0\n');
      const b = f.submissionCardOf('---\nname: B\ntype: 投稿目标\nkind: journal\ngenres: [散文]\nstatus: 暂停\n---\n\n- 首行缩进：0\n');
      const r = f.submissionMatch([a, b], '散文') || [];
      return r.length === 1 && r[0].name === 'A';
    },
    SUB_REGION, repAll(SUB_REGION, "SUB_STATUS_OK = '在用'", "SUB_STATUS_OK = ''"));

  // ★ 牙的变异方向按实现语义推：这条咬「收边真的在做」，不是「有 tidyFileName 这个函数」。
  //   把收边从返回链上摘掉 → 作者留空就回吐「B-C-.txt」→ C19 立刻红。
  hasTeeth('E7 空占位符不收边（作者留空 → 文件名尾随 `-`，用户以为产品坏了）',
    (s) => {
      const f = buildSandbox(s);
      const c = f.submissionCardOf('---\nname: T\ntype: 投稿目标\nkind: journal\n---\n\n## 导出规则\n\n- 文件格式：txt\n- 文件命名：{book}-{chapter}-{author}\n');
      return (f.submissionFileName(c, { book: 'B', chapter: 'C', author: '' }) || '') === 'B-C.txt';
    },
    SUB_REGION, repAll(SUB_REGION, 'return tidyFileName(fillSubTemplate(nameTpl, v)) +', 'return fillSubTemplate(nameTpl, v) +'));

  // ★ 牙的变异方向按实现语义推：这条咬的是「数据源真的在剔」，不是「函数存在」。
  //   把 kind 判定改成恒假 → 误放的投稿卡冒回模板池 → 新建文档时多出一个「投稿目标」模板。
  hasTeeth('E6 数据源不再剔除投稿目标（工具级资源混进新建文档模板池）',
    (s) => {
      const T = tplSandbox(s, path.join(TMP, 'ud3'), path.join(TMP, 'lib3'));
      const names = (T.list() || []).map((t) => t.name);
      return names.indexOf('误放的投稿卡') < 0 && names.indexOf('普通模板') >= 0;
    },
    TPL_SRC,
    repAll(TPL_SRC, 'if (k === KIND_SUBMISSION) return false;', 'if (false) return false;'));
}

// ==========================================================================
// F. T-23 出包落盘（v3.0 批 7a / REQ-2301）
// ==========================================================================
function fSection() {
  section('F. T-23 出包落盘（REQ-2301）：模块内通道 / 六字段契约 / 复用 docx / 真落盘 / 越界拒绝');
  const iReg = NOVEL_CODE.indexOf('function register(ipcMain, ctx)');
  const iPkt = NOVEL_CODE.indexOf("ipcMain.handle('novel:submissionPacket'");
  ok(iReg >= 0 && iPkt > iReg,
    'F1 通道 novel:submissionPacket 注册在 register(ipcMain, ctx) 内（不是 main.js 顶层新增句柄）',
    'reg@' + iReg + ' handle@' + iPkt);
  ok(MAIN_SRC.indexOf('submissionPacket') < 0,
    'F2 main.js 里零 submissionPacket 字样（出包通道完全不碰 main.js）');
  const mainHandles = (MAIN_SRC.match(/ipcMain\.handle\(/g) || []).length;
  ok(mainHandles === 33, 'F3 main.js 的 ipcMain.handle( 计数仍是 33（通道挂在模块内，计数不变）', 'n=' + mainHandles);

  // ---- 契约：入参六字段 + 出参形状 ----
  const iFn = NOVEL_CODE.indexOf('function submissionPacket(lib, a)');
  const pktBody = (iFn >= 0 && iPkt > iFn) ? NOVEL_CODE.slice(iFn, iPkt) : '';
  const missFields = ['a.target', 'a.fileName', 'a.format', 'a.text', 'a.letter'].filter((k) => pktBody.indexOf(k) < 0);
  ok(pktBody.length > 0 && missFields.length === 0,
    'F4 入参契约：target / fileName / format / text / letter 逐个读（渲染层算内容，主进程只落盘）',
    missFields.length ? ('缺 ' + missFields.join(',')) : 'bodyLen=' + pktBody.length);

  const body = '第一段。\n\n第二段。';
  const libRoot = path.join(TMP, 'pkt-lib');
  fs.mkdirSync(libRoot, { recursive: true });
  const pack = packOf(NOVEL_SRC, libRoot);
  const r1 = pack({ target: '甲刊', fileName: '长夜-第一章.txt', format: 'txt', text: body, letter: '编辑老师您好。' });
  ok(r1 && r1.ok === true && r1.data && r1.data.dir === '投稿/甲刊'
    && Array.isArray(r1.data.files) && r1.data.files.length === 2,
    'F5 出参形状 { ok:true, dir:\'投稿/<target>\', files:[{name,bytes}] }（dir 由主进程给，渲染层不再自己拼）',
    JSON.stringify(r1 && r1.data));
  const f1 = path.join(libRoot, '投稿', '甲刊', '长夜-第一章.txt');
  ok(fs.existsSync(f1) && fs.readFileSync(f1, 'utf8') === body,
    'F6 \u2605\u2605 正文**真落盘**且与入参逐字节相同（主进程不重算内容，也不改一个字）');
  const letterAbs = path.join(libRoot, '投稿', '甲刊', '投稿信.txt');
  ok(fs.existsSync(letterAbs) && fs.readFileSync(letterAbs, 'utf8') === '编辑老师您好。',
    'F7 投稿信非空 → 写 投稿信.txt，内容 == 渲染层 fillSubTemplate 已替换的那份（主进程不再替换一遍）');
  const r2 = pack({ target: '乙刊', fileName: '稿.txt', format: 'txt', text: body, letter: '   ' });
  ok(r2 && r2.ok === true && r2.data.files.length === 1
    && !fs.existsSync(path.join(libRoot, '投稿', '乙刊', '投稿信.txt')),
    'F8 投稿信为空（或纯空白）→ 不写 投稿信.txt（不留空文件让用户猜）', JSON.stringify(r2 && r2.data && r2.data.files));
  const r3 = pack({ target: '丙刊', fileName: '长夜.docx', format: 'docx', text: '第一段。\n\n## 小标题\n\n第二段。', letter: '' });
  const docxAbs = path.join(libRoot, '投稿', '丙刊', '长夜.docx');
  let docxHead = Buffer.alloc(0), docxSize = -1;
  try { const b = fs.readFileSync(docxAbs); docxHead = b.slice(0, 4); docxSize = b.length; } catch (_) { }
  ok(r3 && r3.ok === true && docxHead.length === 4 && docxHead[0] === 0x50 && docxHead[1] === 0x4b
    && r3.data.files[0].bytes === docxSize,
    'F9 \u2605\u2605 format=docx → 产物是真 ZIP（首两字节 PK），files[0].bytes == 磁盘大小',
    'head=' + docxHead.toString('hex') + ' bytes=' + docxSize);
  ok(pktBody.indexOf("require('../office/ooxml').buildDocx(") >= 0
    && pktBody.indexOf("require('../office/mdblocks').mdToBlocks(") >= 0,
    'F10 \u2605\u2605\u2605 docx 复用 office/ooxml.buildDocx + office/mdblocks.mdToBlocks（不写第二套 docx 生成 = 不造第二真源）');

  // ---- 安全：越界先于落盘（一条非法 = 一个文件都不写） ----
  const r4 = pack({ target: '../evil', fileName: '稿.txt', format: 'txt', text: 'x', letter: '' });
  const escaped = fs.existsSync(path.join(libRoot, 'evil')) || fs.existsSync(path.join(TMP, 'evil'));
  ok(r4 && r4.ok === false && Number(r4.code) === 403 && !escaped,
    'F11 \u2605\u2605 target 含 `../` → 403 且库内外都没有产物（越界拒绝先于落盘）',
    'code=' + (r4 && r4.code) + ' escaped=' + escaped);
  const tRes = ['a/b', 'a\\b', '..', '.'].map((t) => pack({ target: t, fileName: '稿.txt', format: 'txt', text: 'x', letter: '' }));
  ok(tRes.every((r) => r && r.ok === false && Number(r.code) === 403),
    'F12 \u2605\u2605 target 含 `/` 或 `\\`（或就是 `.` / `..`）→ 403（名字必须是单段，不许借它越层）',
    JSON.stringify(tRes.map((r) => r && r.code)));
  const fRes = ['../x.txt', 'a/x.txt', 'a\\x.txt'].map((n) => pack({ target: '丁刊', fileName: n, format: 'txt', text: 'x', letter: '' }));
  ok(fRes.every((r) => r && r.ok === false && Number(r.code) === 403),
    'F13 \u2605\u2605 fileName 同上越界 → 403（文件名也不能带路径）',
    JSON.stringify(fRes.map((r) => r && r.code)));
  const r5 = pack({ target: '戊刊', fileName: '稿.pdf', format: 'pdf', text: 'x', letter: '' });
  const r6 = pack({ target: '戊刊', fileName: '稿.txt', format: 'docx', text: 'x', letter: '' });
  ok(r5 && Number(r5.code) === 400 && r6 && Number(r6.code) === 400,
    'F14 format 不在白名单 / 与扩展名矛盾 → 400（不猜：写个真 docx 却叫 .txt 是在骗人）',
    JSON.stringify({ pdf: r5 && r5.code, mismatch: r6 && r6.code }));

  // ---- CHG-17（团队裁决）：卡里声明 pdf 之类 → 不静默降级成「叫 .pdf 的纯文本」 ----
  // ★ 这条和 E9 是同一类病的**另一个入口**：E9 咬 format 撒谎（说 docx 其实写 txt），
  //   这两条咬 ext 撒谎（卡说 pdf，产物是 txt 却顶 .pdf 后缀）。内嵌卡全是 txt，夹具碰不到。
  const r7 = pack({ target: '己刊', fileName: '稿.pdf', format: 'txt', text: 'x', letter: '' });
  const r8 = pack({ target: '己刊', fileName: '稿.PDF', format: 'txt', text: 'x', letter: '' });
  ok(r7 && Number(r7.code) === 400 && r8 && Number(r8.code) === 400,
    'F14b ★★★ 扩展名不是 txt/docx（pdf / 大写 PDF）→ 400，且一个文件都不落盘（双保险的第二道：通道硬拒）',
    JSON.stringify({ pdf: r7 && r7.code, PDF: r8 && r8.code }) + ' 落盘=' +
      JSON.stringify(listDirSafe(libRoot, path.join('投稿', '己刊'))));

  const skip = skipDirsOf(MAIN_SRC);
  ok(skip.indexOf('投稿') >= 0,
    'F15 \u2605\u2605\u2605 SKIP_DIRS 含 \'投稿\'（产物是输出物不是素材：进列表就污染文档池 / 周报骨架 / 关系图）',
    JSON.stringify(skip));
  ok(pktBody.length > 0 && pktBody.indexOf('scheduleIndex') < 0,
    'F16 出包不触发索引（产物不该被当成新素材进索引）');
  // ★ 裁决：出包**不受 officeOn 门控** —— 关掉办公能力的人照样要投稿。
  //   反向钉：模块活代码里一条 office 判定都不许有（有了就说明出包被挂到办公能力上了）。
  ok(NOVEL_CODE.indexOf('officeOn') < 0 && NOVEL_CODE.indexOf('officeOff') < 0,
    'F16b ★★ 出包通道零 officeOn / officeOff 判定（关掉办公能力的人照样能投稿）');
  ok(PRELOAD_SRC.indexOf("novelSubmissionPacket: (args) => ipcRenderer.invoke('novel:submissionPacket', args)") >= 0,
    'F17 preload 暴露 novelSubmissionPacket（渲染层经桥调用，不摸 ipcRenderer）');
  const uiCode = codeOnly(SUBUI_REGION);
  ok(uiCode.indexOf('revealInFolder(') >= 0 && uiCode.indexOf("'投稿/'") < 0 && uiCode.indexOf('"投稿/"') < 0,
    'F18 \u2605\u2605 「打开产物目录」复用既有 workbench:reveal（revealInFolder），渲染层不自己拼 `投稿/`（目录由主进程给）');

  // ---- CHG-17（团队裁决）：格式不支持要「明确拒绝」，不静默降级 ----
  const mkCard = (raw) => fnOf('submissionCardOf')(raw);
  const noFmt = mkCard('---\nname: 庚刊\ntype: 投稿目标\nkind: journal\nstatus: 在用\n---\n\n## 导出规则\n\n- 文件命名：{book}\n');
  const noFmtName = String(fnOf('submissionFileName')(noFmt, { book: '长夜' }) || '');
  ok(/\.txt$/.test(noFmtName),
    'F19 \u2605\u2605\u2605 卡没写「文件格式」→ 默认 **.txt**（`md` 是库内原生格式，不是投稿平台接受的稿件格式）',
    JSON.stringify(noFmtName));
  const pdfCard = mkCard('---\nname: 辛刊\ntype: 投稿目标\nkind: journal\nstatus: 在用\n---\n\n## 导出规则\n\n- 文件格式：pdf\n- 文件命名：{book}\n');
  const pdfPkt = fnOf('submissionPacket')('正文', pdfCard, { book: '长夜' }) || {};
  const txtPkt = fnOf('submissionPacket')('正文', mkCard('---\nname: 壬刊\ntype: 投稿目标\n---\n\n## 导出规则\n\n- 文件格式：txt\n'), {}) || {};
  ok(pdfPkt.unsupportedFormat === 'pdf' && txtPkt.unsupportedFormat === '',
    'F20 \u2605\u2605\u2605 卡声明 pdf → submissionPacket 明确报「不支持」（不是静默返回一个 .pdf 的 txt 副本）',
    JSON.stringify({ pdf: pdfPkt.unsupportedFormat, txt: txtPkt.unsupportedFormat, file: pdfPkt.fileName }));
  ok(uiCode.indexOf('btnPack.disabled') >= 0 && uiCode.indexOf('unsupportedFormat') >= 0
    && uiCode.indexOf('导出为 PDF') >= 0,
    'F21 \u2605\u2605 不支持时出包按钮置灰 + 指一条真能走的路（「导出为 PDF」是既有右键入口，不是我编的文案）',
    'disabled=' + (uiCode.indexOf('btnPack.disabled') >= 0) + ' hint=' + (uiCode.indexOf('导出为 PDF') >= 0));

  // ---- 牙：变异方向按实现语义推 ----
  hasTeeth('E8 出包只提示不落盘（点完什么都没生成，用户以为已经交出去了）',
    (s) => {
      const root = freshDir('teeth8');
      const r = packOf(s, root)({ target: '牙刊', fileName: '稿.txt', format: 'txt', text: '正文', letter: '' });
      return !!(r && r.ok === true) && fs.existsSync(path.join(root, '投稿', '牙刊', '稿.txt'));
    },
    NOVEL_SRC, repAll(NOVEL_SRC, 'fs.writeFileSync(fileAbs, buf);', 'void (buf);'));

  hasTeeth('E9 format=docx 时偷偷写 txt（产物叫 .docx 其实是纯文本，投稿系统打不开）',
    (s) => {
      const root = freshDir('teeth9');
      const r = packOf(s, root)({ target: '牙刊', fileName: '稿.docx', format: 'docx', text: '正文', letter: '' });
      if (!r || r.ok !== true) return false;
      let head = Buffer.alloc(0);
      try { head = fs.readFileSync(path.join(root, '投稿', '牙刊', '稿.docx')).slice(0, 2); } catch (_) { return false; }
      return head.length === 2 && head[0] === 0x50 && head[1] === 0x4b;
    },
    NOVEL_SRC, repAll(NOVEL_SRC,
      "? require('../office/ooxml').buildDocx(require('../office/mdblocks').mdToBlocks(text))",
      '? Buffer.from(text, \'utf8\')'));

  hasTeeth('E10 target 里的 `../` 不被拒（产物跑出投稿目录，越界写到库根甚至库外）',
    (s) => {
      const root = freshDir('teeth10');
      const r = packOf(s, root)({ target: '../evil', fileName: '稿.txt', format: 'txt', text: 'x', letter: '' });
      return !!(r && r.ok === false) && Number(r.code) === 403;
    },
    NOVEL_SRC, repAll(NOVEL_SRC, 'if (!isPlainName(target)) return fail(E.PATH_ESCAPE', 'if (false) return fail(E.PATH_ESCAPE'));

  hasTeeth('E11 SKIP_DIRS 摘掉 \'投稿\'（产物被扫描器当素材：文档列表 / 周报数字凭空多一份）',
    (s) => skipDirsOf(s).indexOf('投稿') >= 0,
    MAIN_SRC, repAll(MAIN_SRC, ", '投稿'])", '])'));

  // ★ CHG-17 的两颗牙。变异方向**容易想反**，按「原样应 PASS 的判据」想：
  //   E14 咬「拒绝没生效」（原样 = 返回 400 且零落盘）；E15 咬「默认值」（原样 = `.txt`）。
  hasTeeth('E14 非 txt/docx 扩展名静默写出（用户拿到叫 .pdf 的纯文本，投稿系统打不开）',
    (s) => {
      const root = freshDir('teeth14');
      const r = packOf(s, root)({ target: '牙刊', fileName: '稿.pdf', format: 'txt', text: '正文', letter: '' });
      return !!(r && r.ok === false) && Number(r.code) === 400
        && listDirSafe(root, path.join('投稿', '牙刊')).length === 0;
    },
    NOVEL_SRC, repAll(NOVEL_SRC, 'if (ext && FORMS.indexOf(ext.toLowerCase()) < 0) {', 'if (false) {'));

  hasTeeth('E15 缺格式规则时默认扩展名退回 md（给投稿平台一个它读不了的原生格式）',
    (s) => {
      const f = buildSandbox(s);
      const c = f.submissionCardOf('---\nname: T\ntype: 投稿目标\n---\n\n## 导出规则\n\n- 文件命名：{book}\n');
      return /\.txt$/.test(String(f.submissionFileName(c, { book: 'B' }) || ''));
    },
    SUB_REGION, repAll(SUB_REGION,
      "const ext = String((fmt && fmt.value) || 'txt').replace(/^\\./, '').toLowerCase();",
      "const ext = String((fmt && fmt.value) || 'md').replace(/^\\./, '').toLowerCase();"));
}

// ==========================================================================
// G. T-24 清单勾选持久化（v3.0 批 7a / REQ-2302）
// ==========================================================================
function gSection() {
  section('G. T-24 清单勾选持久化（REQ-2302）：三维键 / _at / _doneAt 不清空 / 90 天惰性清理');
  ok(S7 && S7.__ok === true,
    'G0 批 7a 纯函数已导出（勾选持久化的全部逻辑都在纯函数区，可沙箱测）', (S7 && S7.__err) || '');
  const keyOf = fn7('submissionChecksKey');
  const k1 = keyOf('lib1', '甲刊', '正文/第1卷/001-楔子.md');
  ok(k1 === 'lib1|甲刊|正文/第1卷/001-楔子.md',
    'G1 \u2605\u2605 键 = `<libId>|<target>|<docRel>` 三维（同一家刊投两篇稿，勾选不能互相串）', String(k1));
  ok(String(k1).split('|').length === 3,
    'G2 键确实三段（只拿 target 做键 → 换一篇稿就复用上一篇的清单）', 'n=' + String(k1).split('|').length);

  const withFn = fn7('submissionChecksWith');
  const k2 = keyOf('lib1', '乙站', '正文/第1卷/001-楔子.md');
  const t1 = 1000, t2 = 2000;
  let m = withFn({}, k1, 'indent', true, t1) || {};
  m = withFn(m, k2, 'quote', true, t2) || {};
  const round = JSON.parse(JSON.stringify(m));
  ok(round[k1] && round[k1].indent === true && round[k2] && round[k2].quote === true,
    'G3 \u2605\u2605 勾选写进 settings 后能原样读回（JSON round-trip 两条都在 —— 刷新页面不会丢）',
    JSON.stringify(Object.keys(round)));
  ok(round[k1] && round[k1]._at === t1,
    'G4 每条带 _at 时间戳（90 天惰性清理的唯一判据）', JSON.stringify(round[k1]));
  const off = withFn(m, k1, 'indent', false, t2) || {};
  ok(off[k1] && !('indent' in off[k1]),
    'G5 取消勾选 = 删键（不在 settings 里留 `indent:false` 这种垃圾）', JSON.stringify(off[k1]));
  const doneFn = fn7('submissionChecksMarkDone');
  const done = doneFn(m, k1, t2) || {};
  ok(done[k1] && done[k1]._doneAt === t2 && done[k1].indent === true,
    'G6 \u2605\u2605\u2605 出包成功写 _doneAt 而**不清空勾选**（下次接着核同一份清单，不是从零开始）',
    JSON.stringify(done[k1]));

  const day = 24 * 3600 * 1000;
  const now = 1000 * day;
  const oldMap = {};
  oldMap[keyOf('lib1', '老刊', 'a.md')] = { indent: true, _at: now - 91 * day };
  oldMap[keyOf('lib1', '新刊', 'a.md')] = { indent: true, _at: now - 89 * day };
  const pKeys = Object.keys(fn7('submissionChecksPrune')(oldMap, now) || {});
  ok(pKeys.length === 1 && pKeys[0].indexOf('新刊') >= 0,
    'G7 \u2605\u2605 惰性清理：_at 超 90 天的条目读时丢弃，89 天的留着', JSON.stringify(pKeys));
  ok(Object.keys(oldMap).length === 2,
    'G8 惰性清理**不改入参**（读路径不写盘 —— 只在内存里 prune，不悄悄替用户改 settings）');

  const uiCode = codeOnly(SUBUI_REGION);
  ok(uiCode.indexOf('persist({ submissionChecks:') >= 0 && !/settings\.submissionChecks\s*=[^=]/.test(uiCode),
    'G9 \u2605\u2605 勾选走既有 persist → settings:set（零新增通道），且不直接给 settings 赋值');
  const label = fn7('submissionChecksDoneLabel')(t2);
  ok(typeof label === 'string' && label.indexOf('上次已出包') >= 0,
    'G10 出包后 UI 显示「上次已出包（时间）」（看不出出没出过，用户就会重复出包）', String(label));
  ok(uiCode.indexOf('重置清单') >= 0 && uiCode.indexOf('submissionChecksDrop(') >= 0,
    'G11 「重置清单」入口存在且走纯函数 submissionChecksDrop（重置 = 删掉这一条三维键）');

  hasTeeth('E12 勾选不持久化（后一次勾选把前一次覆盖掉 → 刷新即丢）',
    (s) => {
      const f = buildSandbox7a(s);
      if (!f.__ok) return false;
      const kk = (a, b, c) => f.submissionChecksKey(a, b, c);
      let mm = f.submissionChecksWith({}, kk('lib1', '甲刊', 'a.md'), 'indent', true, 1);
      mm = f.submissionChecksWith(mm, kk('lib1', '乙刊', 'b.md'), 'quote', true, 2);
      const rt = JSON.parse(JSON.stringify(mm));
      return !!(rt[kk('lib1', '甲刊', 'a.md')] && rt[kk('lib1', '甲刊', 'a.md')].indent === true
        && rt[kk('lib1', '乙刊', 'b.md')] && rt[kk('lib1', '乙刊', 'b.md')].quote === true);
    },
    CHK_REGION, repAll(CHK_REGION,
      'const out = submissionChecksClone(map);\n  const cur = Object.assign({}, out[key] || {});',
      'const out = {};\n  const cur = Object.assign({}, out[key] || {});'));

  hasTeeth('E13 出包成功把清单清空（用户看不到「这条已经核过了」，只能凭记忆重核一遍）',
    (s) => {
      const f = buildSandbox7a(s);
      if (!f.__ok) return false;
      const kk = f.submissionChecksKey('lib1', '甲刊', 'a.md');
      const mm = f.submissionChecksWith({}, kk, 'indent', true, 1);
      const dd = f.submissionChecksMarkDone(mm, kk, 2) || {};
      return !!(dd[kk] && dd[kk]._doneAt === 2 && dd[kk].indent === true);
    },
    CHK_REGION, repAll(CHK_REGION,
      'out[key] = Object.assign({}, out[key] || {}, { _doneAt: ts });',
      'out[key] = { _doneAt: ts };'));
}

// ==========================================================================
// ==========================================================================
// Z. 自述计数自洽（批 7c 立项：机器咬「文档漂移」）
// ==========================================================================
function zSection() {
  section('Z. 自述计数自洽：TEETH_COUNT 声明 == 实际 hasTeeth 调用数');
  const SELF = readSrc('_check_v3_submission.js');
  const CUT = "section('Z. 自述计数自洽";
  const declaredOf = (src) => { const m = /TEETH_COUNT:\s*(\d+)/.exec(src); return m ? Number(m[1]) : -1; };
  const actualOf = (src) => {
    const i = src.indexOf(CUT);
    const head = i >= 0 ? src.slice(0, i) : src;
    return (head.match(/^\s*hasTeeth\(/gm) || []).length;
  };
  ok(declaredOf(SELF) > 0 && declaredOf(SELF) === actualOf(SELF),
    'Z1 ★★ 自述牙数 == 实际 hasTeeth 调用数（加牙忘改头注释 → 这里红）',
    '声明=' + declaredOf(SELF) + ' 实际=' + actualOf(SELF));
  hasTeeth('Z1 头注释牙数与实现漂移（声明少一颗）',
    (src) => declaredOf(src) > 0 && declaredOf(src) === actualOf(src),
    SELF, repAll(SELF, 'TEETH_COUNT: 15', 'TEETH_COUNT: 14'));
}

function finish() {
  try { if (TMP) fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { }
  console.log('\n----------------------------------------');
  if (fail) console.log('FAILED(' + fail + '):\n  - ' + fails.join('\n  - '));
  console.log('TOTAL pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
}
try {
  aSection();
  bSection();
  cSection();
  dSection();
  eSection();
  fSection();
  gSection();
  zSection();
  finish();
} catch (e) {
  fail++;
  fails.push('运行期异常：' + ((e && e.message) || String(e)));
  finish();
}
