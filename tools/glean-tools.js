'use strict';
/* ==================================================================
   v2.13 M1.1：Glean 工具实现（tools/glean-tools.js）
   由 mcp-server.js L12-198 抽取而来（方案见 docs/v2.13/主进程方案 §5.4 / §5.4.1）。
   本步「只搬不改」：逻辑、文案、错误码、数字与原实现逐字一致。
   - 显式依赖注入：createGleanTools({ activeLib, settings, diag })
   - 不接受整个 payload；仅取真正用到的三项
   - 不得 require('electron')（M2.1 会从 GUI 主进程 require 本文件）
   - 返回超集：除 toolDefs / callTool 外，另导出 runCli 所需的
     listDocs / readDoc / searchDocs / resolveDoc / diaryEntries / ensureDiary / todayISO
   ================================================================== */
const fs = require('fs');
const path = require('path');
// v3.38.0（M5.59）：阅读进度存储真源复用（reading/index.js 的库内 .glean-reading 读写实现，
//   与跨设备续读两通道同一份 —— 绝不在工具侧重写第二份 clamp/merge/prune）
const readingStore = require('../reading/index');
// v3.42.0（M5.63）：划线提取真源复用 —— marks/index.js 的纯函数（mkCollect / mkSortDocs /
//   mkHitKw / mkTrimDocs / CONST）与 GUI「划线库」面板同一份，绝不在工具侧重写第二套正则；
//   walkDocs 走 search/index.js 的同一条目录遍历（SKIP_DIRS 与 GUI marks:list 完全同集）。
const marksStore = require('../marks/index');
const searchStore = require('../search/index');
// v3.59.0（需求池 #3）：反链出口真源复用 —— links/index.js 的 computeBacklinks（与 GUI
//   大纲浮层反链区段 links:backlinks 通道同一份解析/缓存），绝不在工具侧重写第二套 [[wiki]] 反解。
const linksStore = require('../links/index');

const SKIP_DIRS = new Set(['node_modules', '.git', '.workbuddy', '$RECYCLE.BIN']);
const MAX_DEPTH = 8;

// v3.99.3（需求池 #18 第三小步）：归一化匹配键 → 原文 UTF-16 边界表。
// 全角/音标/ß 等折叠前后长度可能不同，不能拿 norm 的 idx 直接切 raw（会截错字）。
// 逐码点累计归一化长度；整串对表失败时返回 null，调用方退回归栏原文，绝不回显归一化文本。
function normRawOffsets(raw) {
  const text = String(raw == null ? '' : raw);
  const offsets = [0];
  let rawPos = 0;
  for (const ch of text) {
    const n = searchStore.normForMatch(ch).length;
    for (let j = 0; j < n; j++) offsets.push(rawPos + ch.length);
    rawPos += ch.length;
  }
  return offsets.length === searchStore.normForMatch(text).length + 1 ? offsets : null;
}
const DIARY_DIR = '日记';
const DIARY_RE = /^日记\/(\d{4})\/(\d{4}-\d{2})\/(\d{4}-\d{2}-\d{2})(?:-\d+)?\.md$/;

/* V3_MEETING_BEGIN */
// ===== v3.0 批 8c（REQ-2401 会议纪要行动项）：纯函数区 =====
// ★ 硬约束（主理人裁决心口径）：产出的行必须被 main.js **既有** checkbox 扫描器原样解析回来 ——
//   TODO_LINE_RE `^\s*[-*]\s+\[( |x|X)\]\s+` / TODO_DUE_RE `截止\s*(\d{4}-\d{2}-\d{2})` /
//   TODO_MENTION_RE `@([^\s@，。、,;；]+)` / scope 由「待办」小节标题标注 meeting_todo_section。
//   **不许改解析器去迁就这里的写法**；门禁 _check_v3_meeting.js A 段两边都真跑、逐字段比对。
// ★ 本区零 fs / 零 electron：读盘写盘归调用方（createGleanTools 的 callTool）。
// ★ 行动项**不做卡片**：载体是 todos 表的行，CARD_TYPES 不得出现 action。
const MEET_TODO_HEAD_RE = /^#{1,6}\s*(待办|待办事项|Action|TODO)/i; // 与 main.js TODO_SECTION_HEAD_RE 同集
const MEET_HEAD_RE = /^(#{1,6})\s*/;
const MEET_FENCE_RE = /^\s*(```|~~~)/;
const MEET_DUE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
// 拒绝文案里的「判定依据」—— 与渲染层 meetingLooksLikeMinutes 的那句**逐字节相同**
// （门禁 A11 比对；用户被拒后要知道该补什么，不能只说「不像」）。
const MEET_MIN_CRITERIA = '判定依据：需至少满足一项 —— ①「| 参与人 | 姓名 |」表格行；'
  + '②「**标签：** 会议…」标签行；③ 同时有「## 议题」与「## 结论与决议」小节。';

/**
 * 行动项行（格式与会议模板示例行逐字节同口径）：
 *   `- [ ] 事项描述 @负责人 截止 YYYY-MM-DD`（负责人 / 截止可缺）
 * @param {{text?:string, owner?:string, due?:string}} item
 * @returns {string} 行文本；事项为空 → ''（绝不产出裸 `- [ ] `，那会被扫成一条空待办）
 */
function meetingActionLine(item) {
  const it = (item && typeof item === 'object') ? item : {};
  const clean = (v) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  const text = clean(it.text);
  if (!text) return '';
  let line = '- [ ] ' + text;
  const owner = clean(it.owner).replace(/^@+/, '');
  if (owner) line += ' @' + owner;
  const due = clean(it.due);
  if (MEET_DUE_RE.test(due)) line += ' 截止 ' + due;
  return line;
}

/**
 * 「待办」小节范围：[head, end) —— end = 下一个同级或更高级标题（或文末）。
 * 标题识别跳过代码围栏（与 main.js 扫描器同口径：围栏里的 ## 不是标题）。
 * @returns {{head:number,end:number,level:number}|null} 没有待办小节 → null
 */
function meetingSectionRange(lines) {
  const arr = Array.isArray(lines) ? lines : [];
  let head = -1;
  let level = 0;
  let fence = false;
  for (let i = 0; i < arr.length; i++) {
    const ln = String(arr[i] == null ? '' : arr[i]);
    if (MEET_FENCE_RE.test(ln)) fence = !fence;
    if (fence) continue;
    const h = MEET_HEAD_RE.exec(ln);
    if (!h) continue;
    const lv = h[1].length;
    if (head >= 0) {
      if (lv <= level) return { head: head, end: i, level: level };
      continue;
    }
    if (MEET_TODO_HEAD_RE.test(ln)) { head = i; level = lv; }
  }
  return head < 0 ? null : { head: head, end: arr.length, level: level };
}

/**
 * 只往「待办」小节**末尾追加**行动项：既有行逐字保留、其他段 byte 级不动、绝不覆盖整篇。
 * 没有待办小节 → 在文末新建（不塞进无关段落）。
 * 抽不出（空数组 / 全是空事项）→ ok:false 且 text 与输入**逐字节相同**（不许写空行）。
 * @param {string} raw 文档正文
 * @param {Array<{text?:string,owner?:string,due?:string}>} items
 * @returns {{ok:boolean,created?:boolean,text:string,added:number,reason?:string}}
 */
function meetingAppendActions(raw, items) {
  const src = String(raw == null ? '' : raw);
  const list = [];
  for (const it of (Array.isArray(items) ? items : [])) {
    const one = meetingActionLine(it);
    if (one) list.push(one);
  }
  if (!list.length) return { ok: false, reason: 'empty', text: src, added: 0 };
  const lines = src.split('\n');
  const rng = meetingSectionRange(lines);
  const out = [];
  if (!rng) {
    for (const ln of lines) out.push(ln);
    while (out.length && out[out.length - 1].trim() === '') out.pop();
    out.push('', '## 待办', '');
    for (const ln of list) out.push(ln);
    out.push('');
    return { ok: true, created: true, text: out.join('\n'), added: list.length };
  }
  // 插入点 = 小节内最后一条非空行之后（空小节则紧跟标题下一行）
  let ins = rng.head + 1;
  for (let i = rng.head + 1; i < rng.end; i++) {
    if (String(lines[i] == null ? '' : lines[i]).trim() !== '') ins = i + 1;
  }
  for (let i = 0; i < ins; i++) out.push(lines[i]);
  for (const ln of list) out.push(ln);
  for (let i = ins; i < lines.length; i++) out.push(lines[i]);
  return { ok: true, created: false, text: out.join('\n'), added: list.length };
}

/**
 * 文档类型判定：只给「会议纪要」写行动项（别的文档一律拒绝）。
 * 三处签名任一命中即认：参与人表格行 / 会议类标签 / 议题 + 结论与决议双段。
 * @param {string} raw 文档正文
 * @returns {boolean}
 */
function meetingIsMinutes(raw) {
  const head = String(raw == null ? '' : raw).slice(0, 1200);
  if (!/^\s*#\s+\S/m.test(head)) return false;
  if (/\|\s*参与人\s*\|/.test(head)) return true;
  if (/\*\*标签：\*\*\s*会议/.test(head)) return true;
  if (/^#{1,6}\s*议题\s*$/m.test(head) && /^#{1,6}\s*(结论与决议|结论|决议)\s*$/m.test(head)) return true;
  return false;
}

/**
 * 交给模型的正文长度上限（字符数；UTF-16 code unit 口径，与 String#length / slice 一致）。
 * 12000 是「一份正常周会纪要远用不到、超了就该提醒」的经验值，不是模型硬上限。
 */
const MEET_PROMPT_LIMIT = 12000;

/**
 * 交给模型的正文 —— **截断必须告知**（不许静默降级：后段行动项漏了，用户得知道）。
 * 未超限 → text 与原文**逐字节相同**（不加省略号、不 trim、不改行尾）；
 * 超限 → text 只含前 limit 字，truncated:true，totalChars 报原文全长。
 * @param {string} raw 文档正文
 * @param {number} [limit] 上限，缺省 MEET_PROMPT_LIMIT
 * @returns {{text:string, truncated:boolean, totalChars:number, limit:number}}
 */
function meetingPromptBody(raw, limit) {
  const src = String(raw == null ? '' : raw);
  const n = (typeof limit === 'number' && isFinite(limit) && limit > 0)
    ? Math.floor(limit) : MEET_PROMPT_LIMIT;
  const totalChars = src.length;
  if (totalChars <= n) return { text: src, truncated: false, totalChars: totalChars, limit: n };
  return { text: src.slice(0, n), truncated: true, totalChars: totalChars, limit: n };
}
/* V3_MEETING_END */

/* V3_GENERATE_TOOL_BEGIN */
// ===== v3.0 批 9b-2（REQ-2507）：生成动作 = 编译提示词 + 审批 + 成本明示 =====
//
// 主理人裁决 B9-7（能力边界 —— **接手的人必须知道为什么**）：本版**不实现**真实平台 API 调用，
// 只做「编译 + 审批 + 交付提示词」。三条依据：
//   ① 没有各视频平台的官方接口规格可依 —— 凭传闻写请求 = 编；
//   ② `PROVIDERS`（ai/index.js:49）里没有 MiniMax，4 个视频平台都不是本项目已有的 provider；
//   ③ 各家是「提交任务 → 轮询 → 下载」的异步模型且互不兼容，**编一套假的调用链比不实现更坏**：
//      它会假装成功（用户以为已经出片，实际什么都没发生，还找不到错在哪）。
// 产品口径不是缩水：基线 §5.8.4 的定位原文就是「适配器 = 编译器」，出口本来就是提示词。
// 所以适配器用 `gen.mode` 声明生成方式：'copy'（默认，本版唯一实现）/ 'api'（未来接入，现在一律拒绝）。
//
// 单一真源纪律（本项目「两副本同判」硬规矩）：编译逻辑**只有一份**，在 renderer.js 的
//   `/* V3_STORYBOARD_BEGIN */ … END */` 区（它依赖 `/* V3_CARD_BEGIN */ … END */` 的卡头解析）。
//   工具侧**不重写那 5 个适配器**（重写 = 第二真源 = 迟早漂移），而是「读 renderer.js → 按标记切片 →
//   `new Function` 求值」复用同一段源码（与门禁 _check_v3_storyboard.js 的沙箱取法同款）。
//   门禁 _check_v3_generate.js D 段拿同一张卡 / 同一个适配器两侧各编译一次，**逐字节对表**。
//
// 约束不变：CommonJS、零第三方依赖、不 require('electron')、不写 stdout（诊断归调用方 diag）。
const SB_TOOL_RENDERER = '../renderer.js';
const SB_TOOL_CARD_B = '/* V3_CARD_BEGIN */';
const SB_TOOL_CARD_E = '/* V3_CARD_END */';
const SB_TOOL_PURE_B = '/* V3_STORYBOARD_BEGIN */';
const SB_TOOL_PURE_E = '/* V3_STORYBOARD_END */';
// 只取编译链真正用到的几个（导出面越小越不容易被误用成「第二个编译入口」）
const SB_TOOL_EXPORTS = '\nreturn { storyboardFromCard, compilePrompt, splitCards, listAdapters, SB_SPEC_NOTE };';
// 库级风格包目录：`<库>/.glean-templates/<id>.md` —— 与批 9b-1 渲染层 sbStylePackRels 同一约定
//   （那边只认 source='project' 的库级风格包；工具侧同样只认库级这一条路，不猜用户级路径）
const SB_STYLE_DIR_TOOL = '.glean-templates';
const SB_COST_HEAD = '本步不产生费用（仅编译提示词，未调用平台）';
let SB_TOOL_API = null;

/** 按标记切出一段区（标记缺失 → 空串，调用方据此报 NO_COMPILER，而不是静默降级） */
function sbToolSlice(src, b, e) {
  const s = String(src == null ? '' : src);
  const i = s.indexOf(b);
  const j = s.indexOf(e);
  return (i >= 0 && j > i) ? s.slice(i, j) : '';
}

/**
 * 工具侧编译能力（懒求值一次，进程内缓存）。
 * ★ 读的是**渲染层同一份源码**：renderer.js 的 V3_CARD + V3_STORYBOARD 两个标记区。
 *   打包后 renderer.js 在 app.asar 根、本文件在 tools/，相对位置不变（build.files 白名单两者都在）。
 * @returns {{storyboardFromCard:Function, compilePrompt:Function, splitCards:Function, listAdapters:Function, SB_SPEC_NOTE:string}}
 */
function sbToolApi() {
  if (SB_TOOL_API) return SB_TOOL_API;
  const src = fs.readFileSync(path.join(__dirname, SB_TOOL_RENDERER), 'utf-8');
  const card = sbToolSlice(src, SB_TOOL_CARD_B, SB_TOOL_CARD_E);
  const pure = sbToolSlice(src, SB_TOOL_PURE_B, SB_TOOL_PURE_E);
  if (!card || !pure) throw new Error('renderer.js 的 V3_CARD / V3_STORYBOARD 标记区缺失，编译能力不可用');
  SB_TOOL_API = new Function(card + '\n' + pure + SB_TOOL_EXPORTS)();
  return SB_TOOL_API;
}

/** 取编译能力，取不到返回 null（让 sbGeneratePlan 走 NO_COMPILER 分支，绝不抛给审批链） */
function sbTryApi() {
  try { return sbToolApi(); } catch (_) { return null; }
}

/**
 * 只做「编译」那一步（工具与门禁共用同一入口 —— 门禁 D 段拿它和渲染层沙箱比字节）。
 * ★ ctx 的 getCard **由调用方注入**，工具侧**有**设定卡库（`walk` / `resolveDoc` / `readDoc` 就在本文件闭包里）：
 *   真实调用链（`callTool` 的 `storyboard_generate`）注入 `createGleanTools` 内的 `getCard`，
 *   一致性句因此读到**卡里的结构化字段**（类型 + 一句话），而不是降级成「仅角色名」。
 *   基线 §5.8.1 第 2 条：「一致性的真源 = 设定卡 …… 拾穗是整条链里唯一有结构化设定库的环节」，
 *   所以「工具侧没有卡库」这个前提从来不成立 —— 降级成仅角色名等于把别人没有的那件东西弄丢了。
 *   ★ 卡真的不存在时，**照旧**走 9a 裁决 B9-5 的降级路径（明说「找不到设定卡 X」，绝不编造）。
 * @param {string} cardText    一张分镜卡的全文
 * @param {string} adapterKey  适配器 key
 * @param {string} [styleRaw]  风格包 raw md（可空）
 * @param {Function} [getCard] 卡名 → 设定卡（缺省不注入 → 照实降级并 warn，门禁反向用例走这条）
 * @returns {object} compilePrompt 的原始返回（ok / text / usedSlots / ignoredSlots / warnings / adapter）
 */
function sbToolCompile(cardText, adapterKey, styleRaw, getCard) {
  const api = sbToolApi();
  const bp = api.storyboardFromCard(String(cardText == null ? '' : cardText));
  return api.compilePrompt(String(adapterKey == null ? '' : adapterKey).trim(), bp, {
    stylePack: String(styleRaw == null ? '' : styleRaw),
    getCard: (typeof getCard === 'function') ? getCard : undefined,
  });
}

/** 编译形态的中文说法：取值只来自适配器 `params.form` 声明，**不写死任何数字** */
function sbFormLabel(form) {
  const f = String(form == null ? '' : form).trim();
  if (f === 'narrative') return '叙事简报';
  if (f === 'tags') return '标签堆叠';
  return f || '未声明';
}

/**
 * 成本说明（REQ-2507 验收项：如实、非空、可核对）。
 * ★ 本步只编译提示词 → 照实写「不产生费用」，**绝不写金额、绝不写时长/分辨率**；
 *   到平台生成时的规格提示一律取自适配器 `params`（form / note），与本文件无关。
 */
function sbCostNote(a) {
  const ad = (a && typeof a === 'object') ? a : {};
  const p = (ad.params && typeof ad.params === 'object') ? ad.params : {};
  const bits = [SB_COST_HEAD];
  bits.push('到「' + (ad.label || ad.key || '该平台') + '」平台生成时：编译形态 ' + sbFormLabel(p.form)
    + '（取自适配器 params 声明，本工具不写死时长 / 分辨率 / 帧率）');
  if (p.note) bits.push(String(p.note));
  return bits.join('；') + '。';
}

/** 下一步指令（把「生成成功」与「我还要做什么」连起来，别让用户拿着一串文本发呆） */
function sbNextStep(a, entryName) {
  const ad = (a && typeof a === 'object') ? a : {};
  const entry = String(entryName == null ? '' : entryName).trim();
  return '提示词已就绪：复制后到「' + (ad.label || ad.key || '平台') + '」平台生成，把产出文件放进「素材/'
    + (entry || '<分镜名>') + '/」（生成成功时该目录已建好、且不进版本库；放进去的 mp4 / webm / mov 在预览里可直接播放）';
}

/** 拒绝型计划（参数缺失 / 找不到卡）：结构与其他分支同形，成本说明照样给（不许空着） */
function sbRefusePlan(code, message) {
  return {
    ok: false, code: code, message: String(message || '未生成提示词'),
    adapter: null, prompt: '', warnings: [], usedSlots: [], ignoredSlots: [],
    costNote: SB_COST_HEAD + '。', next: '',
  };
}

/**
 * 生成计划（**纯函数**：不读盘、不落盘、不联网、不写 stdout）。
 * @param {object} api  { storyboardFromCard, compilePrompt }（真源或门禁沙箱，注入式）
 * @param {object} o    { cardText, adapterKey, styleRaw, entryName, getCard }
 *   ★ getCard 同样是**注入**的（纯函数区不摸卡库）：调用方给 `createGleanTools` 里的那个 `getCard`，
 *     一致性句就会读到卡里的「类型 + 一句话」；不给则照实降级（不静默、不编造）。
 * @returns {{ok:boolean, code:(number|string), message:string, adapter:(object|null), prompt:string,
 *            warnings:string[], usedSlots:string[], ignoredSlots:string[], costNote:string, next:string}}
 * ★ 三条「不许」：不许 ok:true 而 prompt 为空；不许 gen.mode='api' 时假装成功；
 *   不许在 warnings 里吞掉「丢了什么」（适配器的 ignoredSlots 人话必须转给用户）。
 */
function sbGeneratePlan(api, o) {
  const opts = (o && typeof o === 'object') ? o : {};
  const A = (api && typeof api === 'object') ? api : {};
  if (typeof A.storyboardFromCard !== 'function' || typeof A.compilePrompt !== 'function') {
    const no = sbRefusePlan('NO_COMPILER',
      '编译能力不可用（renderer.js 的 V3_STORYBOARD 标记区读不到），本次没有生成提示词、也没有调用任何平台');
    return no;
  }
  const bp = A.storyboardFromCard(String(opts.cardText == null ? '' : opts.cardText));
  const cardWarn = (bp && Array.isArray(bp.warnings)) ? bp.warnings.slice() : [];
  if (!bp || bp.ok !== true) {
    const no = sbRefusePlan('NOT_A_CARD',
      '这张卡不是分镜卡（### 镜头 / ### 动态 / ### 声音 / ### 结尾 四个槽位子段全空），编译不出提示词');
    no.warnings = cardWarn;
    return no;
  }
  const r = A.compilePrompt(String(opts.adapterKey == null ? '' : opts.adapterKey).trim(), bp, {
    stylePack: String(opts.styleRaw == null ? '' : opts.styleRaw),
    getCard: (typeof opts.getCard === 'function') ? opts.getCard : undefined,
  });
  const adapter = (r && r.adapter) ? r.adapter : null;
  const warnings = cardWarn.concat(Array.isArray(r && r.warnings) ? r.warnings : []);
  const out = {
    ok: false, code: 0, message: '', adapter: adapter, prompt: '',
    warnings: warnings,
    usedSlots: Array.isArray(r && r.usedSlots) ? r.usedSlots.slice() : [],
    ignoredSlots: Array.isArray(r && r.ignoredSlots) ? r.ignoredSlots.slice() : [],
    costNote: sbCostNote(adapter),
    next: sbNextStep(adapter, opts.entryName),
  };
  if (!r || r.ok !== true) {
    out.code = 'COMPILE_FAILED';
    out.message = '编译失败：' + String((r && (r.error || (Array.isArray(r.warnings) && r.warnings[0]))) || '未知原因');
    return out;
  }
  // ★ 能力边界（裁决 B9-7）：gen.mode !== 'copy' → 明确拒绝，**绝不返回 ok:true 假装成功**
  //   （未来接某个平台的官方接口时，把它的适配器声明成 { mode: 'api' } 并在这里接真实调用；
  //     在那之前，'api' 的唯一正确行为就是这句话。）
  const mode = String((adapter && adapter.gen && adapter.gen.mode) || 'copy').trim();
  if (mode !== 'copy') {
    out.code = 'NOT_IMPLEMENTED';
    out.message = '该平台的 API 接入尚未实现（本版只提供提示词编译）';
    return out;
  }
  out.ok = true;
  out.prompt = String(r.text == null ? '' : r.text);
  return out;
}

/** 工具返回的文本（给模型 / MCP 客户端看的那一份：成本与下一步必须写进正文，不许只留在结构体里） */
function sbGenerateText(plan) {
  const p = (plan && typeof plan === 'object') ? plan : {};
  const warn = (Array.isArray(p.warnings) && p.warnings.length) ? '\n\n提示：\n- ' + p.warnings.join('\n- ') : '';
  const cost = String(p.costNote || (SB_COST_HEAD + '。'));
  if (p.ok !== true) {
    return '未生成提示词：' + String(p.message || '未知原因') + '\n\n成本：' + cost + warn;
  }
  return '提示词（' + ((p.adapter && p.adapter.label) || '适配器') + '）：\n\n' + String(p.prompt || '')
    + '\n\n下一步：' + String(p.next || '') + '\n\n成本：' + cost + warn;
}
/* V3_GENERATE_TOOL_END */

/* V3420_MARKS_MCP_BEGIN */
// ===== v3.42.0（M5.63）MCP「划线库」：限流 + 返回体文案（纯函数，与 Rust 侧逐字同口径）=====
// ★ token 纪律（对标 Readwise WiseUp Vol.93 的自曝：「listing a big library through MCP
//   could return more text than an AI assistant could take in」）：MCP 面默认只给引文、
//   不给上下文；默认 40 条（GUI 面板是 200 条），硬上限 200；返回体末尾如实交代「还有多少没列」。
const MK_MCP_LIMIT_DEFAULT = 40;
const MK_MCP_LIMIT_MAX = 200;

/** limit 口径：非法 / 缺省 → 40；四舍五入后夹到 1..200 */
function mkMcpLimit(v) {
  const n = Math.round(Number(v));
  if (!isFinite(n) || n <= 0) return MK_MCP_LIMIT_DEFAULT;
  return Math.max(1, Math.min(MK_MCP_LIMIT_MAX, n));
}

/**
 * 划线总表 → 给模型的文本（纯拼接，零 IO）。
 * @param {{matched?:number,shown?:number,docs?:Array,truncated?:boolean,skippedBig?:number,kw?:string,withContext?:boolean}} d
 * @returns {string}
 */
function marksListText(d) {
  const o = d || {};
  const kw = String(o.kw == null ? '' : o.kw);
  const matched = Number(o.matched) || 0;
  // v3.53.0 收藏线索出口：threads 已按 kw 筛好（与面板同一条 mkThreadList 口径）。
  //   token 先量：compact 一行 ≈ 20~35 token，200 条全列 ≈ 4k~7k token —— 所以默认
  //   threads=false 只给一行指针（≈ 25 token）；true 才列清单，且不给引文（模型拿词
  //   再调 marks_list kw=<词> 按需取材）。
  //   matched=0 时收藏段照样给：Agent 搜词搜到收藏也算搜到（与面板行为一致，不扑空）。
  const th = Array.isArray(o.threads) ? o.threads : [];
  const thSeg = [];
  if (o.threadsOn === true) {
    if (th.length) {
      thSeg.push('## 收藏的线索（' + th.length + ' 条）');
      for (const t of th) {
        thSeg.push('- 「' + String(t.title == null ? '' : t.title) + '」[' + String(t.term == null ? '' : t.term) + ']'
          + ' 存' + (Number(t.saved) || 0) + '仍在' + (Number(t.alive) || 0)
          + ' 更新 ' + String(t.updated == null ? '' : t.updated));
      }
      thSeg.push('（引文不在列 —— 拿上面的词调 marks_list kw=<词> 按需取材）');
    } else if (kw) {
      thSeg.push('（没有匹配「' + kw + '」的收藏线索）');
    }
  } else if (th.length) {
    thSeg.push('（另有 ' + th.length + ' 条收藏线索 —— threads=true 列出）');
  }
  if (!matched) {
    let base = kw
      ? '（没有匹配「' + kw + '」的划线）'
      : '（这个库里还没有划线 —— 正文里用 ==这样== 标出的句子会进划线库）';
    if (thSeg.length) base += '\n\n' + thSeg.join('\n');
    return base;
  }
  const out = [];
  out.push('共 ' + matched + ' 条划线' + (kw ? '（关键词「' + kw + '」）' : ''));
  const docs = Array.isArray(o.docs) ? o.docs : [];
  for (const doc of docs) {
    const ms = (doc && doc.marks) || [];
    if (!ms.length) continue;
    out.push('', '## ' + String(doc.rel == null ? '' : doc.rel) + '（' + ms.length + ' 条）');
    for (const m of ms) {
      out.push('- ' + String(m.quote == null ? '' : m.quote));
      const before = String(m.before == null ? '' : m.before);
      const after = String(m.after == null ? '' : m.after);
      // 整行就是这一句（前后皆空）→ 不给空上下文行（`↳ ▸` 对着模型也是噪声）
      if (o.withContext && (before || after)) out.push('  ↳ ' + before + '▸' + after);
    }
  }
  const shown = Number(o.shown) || 0;
  if (matched > shown) {
    out.push('', '（还有 ' + (matched - shown) + ' 条未列出 —— 用 kw 缩小范围，或调大 limit（上限 200））');
  } else if (o.truncated) {
    out.push('', '（部分长文划线超过单篇上限，本次不全 —— 完整内容回原文看）');
  }
  if (Number(o.skippedBig) > 0) {
    out.push('', '（' + Number(o.skippedBig) + ' 个超过 2MB 的文件未扫描）');
  }
  if (thSeg.length) out.push('', thSeg.join('\n'));
  return out.join('\n');
}
/* V3420_MARKS_MCP_END */

/* V3630_UNRESOLVED_BEGIN */
// ===== v3.63.0（需求池 #21 遗留②）MCP「断链清单」：限流 + 返回体文案（纯函数，与 Rust 侧逐字
//   同口径）。判断本身零第二份 —— 走 links/index.js 的 computeUnresolved（与反链/图谱同一解析器）。
// ★ 只读：不改一个字节，也不提供「顺手修」——改链只有两条既有路径：改名弹窗体检（v3.62.0）
//   或用户自己在编辑器里改。MCP 面出现「静默批量改写」是红线。
// ★ token 纪律：默认 40 条、硬上限 200，末尾如实交代「还有多少没列」。
const UNRESOLVED_LIMIT_DEFAULT = 40;
const UNRESOLVED_LIMIT_MAX = 200;
const UNRESOLVED_LIST_MAX = 200; // 与 links/index.js 的 UNRESOLVED_MAX 同值（清单侧截断上限）

/** limit 口径：非法 / 缺省 → 40；四舍五入后夹到 1..200 */
function unresolvedLimit(v) {
  const n = Math.round(Number(v));
  if (!isFinite(n) || n <= 0) return UNRESOLVED_LIMIT_DEFAULT;
  return Math.max(1, Math.min(UNRESOLVED_LIMIT_MAX, n));
}

/**
 * 断链清单 → 给模型的文本（纯拼接，零 IO）。
 * @param {{count?:number,items?:Array<{from:string,fromName?:string,target:string,line:number}>,truncated?:boolean}} res
 * @param {number} limit 最多列几条（已过 unresolvedLimit 归一）
 * @returns {string}
 */
function unresolvedText(res, limit) {
  const r = res || {};
  const items = Array.isArray(r.items) ? r.items : [];
  const all = Number(r.count) || 0;
  if (!items.length) return '（没有断链：库里所有 [[双链]] 都能解析到文档）';
  const n = Math.max(1, Math.min(Number(limit) || UNRESOLVED_LIMIT_DEFAULT, UNRESOLVED_LIMIT_MAX));
  const shown = items.slice(0, n);
  const docs = [];
  for (const it of shown) {
    const from = String((it && it.from) || '');
    if (docs.indexOf(from) < 0) docs.push(from);
  }
  const lines = ['共 ' + all + ' 处断链（' + docs.length + ' 篇文档）：'];
  let lastFrom = null;
  for (const it of shown) {
    const from = String((it && it.from) || '');
    if (from !== lastFrom) { lines.push('- ' + from); lastFrom = from; }
    lines.push('  第 ' + (Number(it.line) || 0) + ' 行 → [[' + String((it && it.target) || '') + ']]');
  }
  if (shown.length < all) lines.push('（只列前 ' + shown.length + ' 处，共 ' + all + ' 处）');
  if (r.truncated) lines.push('（清单上限 ' + UNRESOLVED_LIST_MAX + ' 处，已截断）');
  lines.push('只读清单，未改动任何文件。');
  return lines.join('\n');
}
/* V3630_UNRESOLVED_END */

/* V3750_ORPHANS_BEGIN */
// ===== v3.75.0（需求池 #3 剩余①）MCP「孤岛文档」：返回体文案（纯函数，与 Rust 侧逐字同口径）。
//   判断本身零第二份 —— 走 links/index.js 的 computeOrphans（与反链同一份入链判定：
//   resolveLinkTarget 能解析且非自引用才算；歧义不救孤岛）。限流复用 unresolvedLimit（同 40/200 口径）。
// ★ 只读：不改一个字节、不提供「顺手删/顺手链」——MCP 面出现「静默批量改写」是红线。
const ORPHANS_LIST_MAX = 200; // 与 links/index.js 的 ORPHANS_MAX 同值（清单侧截断上限）

/**
 * 孤岛清单 → 给模型的文本（纯拼接，零 IO）。
 * @param {{count?:number,items?:Array<{rel:string,title?:string}>,truncated?:boolean}} res
 * @param {number} limit 最多列几条（已过 unresolvedLimit 归一）
 * @returns {string}
 */
function orphanText(res, limit) {
  const r = res || {};
  const items = Array.isArray(r.items) ? r.items : [];
  const all = Number(r.count) || 0;
  if (!items.length) return '（没有孤岛：库里每篇文档都至少有一条入链）';
  const n = Math.max(1, Math.min(Number(limit) || UNRESOLVED_LIMIT_DEFAULT, UNRESOLVED_LIMIT_MAX));
  const shown = items.slice(0, n);
  const lines = ['共 ' + all + ' 篇孤岛文档（没有任何其他文档的双链指向它们）：'];
  for (const it of shown) lines.push('- ' + String((it && it.rel) || ''));
  if (shown.length < all) lines.push('（只列前 ' + shown.length + ' 篇，共 ' + all + ' 篇）');
  if (r.truncated) lines.push('（清单上限 ' + ORPHANS_LIST_MAX + ' 篇，已截断）');
  lines.push('只读清单，未改动任何文件。');
  return lines.join('\n');
}
/* V3750_ORPHANS_END */

/* V3810_BACKLINKS_BEGIN */
// ===== v3.81.0（需求池 #3 剩余②）MCP「反链」：返回体文案（纯函数，与 Rust 侧逐字同口径）。
//   判断本身零第二份 —— 走 links/index.js::computeBacklinks（GUI 大纲浮层反链区段、CLI
//   `glean backlinks` 同一份解析/缓存/去重），本文件只做排序、限流与文案编排。
//   · 排序：按引用者 rel 升序（同文档按行号）—— computeBacklinks 的出参顺序是「扫描序」，
//     Rust 侧 list_docs 顺序与 JS walk 顺序不保证一致，文案层统一排序才谈得上双端逐字对表。
//   · 去重口径沿用真源：同一篇引用者只记首次提及（computeBacklinks 已做），所以条数 = 篇数。
//   · token 纪律：默认 40 篇、上限 200（复用 unresolvedLimit，与断链/孤岛同口径）。
// ★ 只读：不改一个字节，也不提供「顺手补链」——MCP 面出现「静默批量改写」是红线。
/**
 * 反链清单 → 给模型的文本（纯拼接，零 IO）。
 * @param {string} rel 被引用文档的 rel（标题行原样回显）
 * @param {{items?:Array<{from:string,line?:number,snippet?:string}>}} res
 * @param {number} limit 最多列几篇（已过 unresolvedLimit 归一）
 * @returns {string}
 */
function backlinksText(rel, res, limit) {
  const target = String(rel == null ? '' : rel);
  const items = (res && Array.isArray(res.items) ? res.items.slice() : []);
  if (!items.length) return '没有文档引用《' + target + '》（孤岛文档）';
  items.sort((a, b) => {
    const fa = String((a && a.from) || '');
    const fb = String((b && b.from) || '');
    if (fa !== fb) return fa < fb ? -1 : 1;
    return (Number(a && a.line) || 0) - (Number(b && b.line) || 0);
  });
  const n = Math.max(1, Math.min(Number(limit) || UNRESOLVED_LIMIT_DEFAULT, UNRESOLVED_LIMIT_MAX));
  const shown = items.slice(0, n);
  const lines = ['《' + target + '》被 ' + items.length + ' 篇文档引用：'];
  for (const it of shown) {
    lines.push('- ' + String((it && it.from) || '') + '（第 ' + (Number(it && it.line) || 0) + ' 行）'
      + '\n    …' + String((it && it.snippet) || '') + '…');
  }
  if (shown.length < items.length) lines.push('（只列前 ' + shown.length + ' 篇，共 ' + items.length + ' 篇）');
  lines.push('只读清单，未改动任何文件。');
  return lines.join('\n');
}
/* V3810_BACKLINKS_END */

/* V3860_APPEND_SECTION_BEGIN */
// ===== v3.86.0（需求池 #3 补充候选收尾，Obsidian 1.15「在指定标题下追加」对位）：标题小节追加 纯函数区 =====
// ★ 红线（docs/99-需求池.md §二 补充候选段三条，逐条落实）：
//   ① 只追加不改既有行 —— 本函数只做行数组拼接，绝不改写 / 移动任何既有行；
//     目标标题**不存在**（不新建小节）或**重名歧义**（绝不猜）都明确报错、不产出可写文本；
//   ② 路径闸与写盘归调用方（absOf 越库守卫同 meeting_extract_actions 口径），本函数只管正文变换，零 fs；
//   ③ 追加语义：插到该小节末尾（下一个同级或更高级标题之前 / 文件尾），与小节既有内容之间
//     收敛为恰好一个空行（原尾部多余空行收敛掉，反复追加不越积越多），不重排原文任何一行。
// ★ 围栏代码块里的 `## x` 不算标题 —— 复用 links/index.js fenceRangesOf（与反链 / 断链 / 关系图
//   同一份掩码，绝不在工具侧重写第二套围栏判定；v3.66.0 三处同源红线延伸到第四消费点）。
// ★ 只认 md/markdown 标题语法（txt 无标题语法、json 追加会毁结构 → 调用方按扩展名拒绝）。
// ★ EOL 保持：原文含 \r\n 则按 \r\n 重建，不静默改行尾；原文末尾有无换行原样保持。
const APPEND_HEAD_RE = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
function appendUnderHeading(raw, heading, content) {
  const H = String(heading == null ? '' : heading).trim();
  if (!H) return { ok: false, error: 'heading 不能为空' };
  const C = String(content == null ? '' : content).replace(/\r\n/g, '\n')
    .replace(/^\n+/, '').replace(/\n+$/, '').trim();
  if (!C) return { ok: false, error: 'content 不能为空' };
  const eol = String(raw).indexOf('\r\n') >= 0 ? '\r\n' : '\n';
  const text = String(raw).replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const ranges = linksStore.fenceRangesOf(text);
  const lineStarts = [];
  let off = 0;
  for (let i = 0; i < lines.length; i++) { lineStarts.push(off); off += lines[i].length + 1; }
  const inFence = (i) => {
    if (!ranges) return false;
    const s = lineStarts[i];
    for (const rg of ranges) { if (s >= rg[0] && s < rg[1]) return true; }
    return false;
  };
  let headIdx = -1;
  let headLevel = 0;
  const dupLines = [];
  for (let i = 0; i < lines.length; i++) {
    if (inFence(i)) continue;
    const m = APPEND_HEAD_RE.exec(lines[i]);
    if (!m) continue;
    if (m[2].trim() === H) {
      if (headIdx < 0) { headIdx = i; headLevel = m[1].length; }
      dupLines.push(i + 1);
    }
  }
  if (headIdx < 0) {
    return { ok: false, error: '未找到标题「' + H + '」—— 不新建小节，未改动文件' };
  }
  if (dupLines.length > 1) {
    const shown = dupLines.slice(0, 5).join('、') + (dupLines.length > 5 ? '…' : '');
    return { ok: false, error: '标题「' + H + '」出现 ' + dupLines.length + ' 次（第 ' + shown
      + ' 行），歧义不猜，未改动文件' };
  }
  // 小节终点：下一个**同级或更高级**标题（围栏外），否则到文件尾
  let end = lines.length;
  for (let i = headIdx + 1; i < lines.length; i++) {
    if (inFence(i)) continue;
    const m = APPEND_HEAD_RE.exec(lines[i]);
    if (m && m[1].length <= headLevel) { end = i; break; }
  }
  // 尾部空行收敛：小节末尾已有一串空行 → 只补一个分隔空行
  let at = end;
  while (at - 1 > headIdx && lines[at - 1].trim() === '') at--;
  // ★ 后缀取 lines.slice(end)（小节边界之后），被收敛掉的空行不回填
  const out = lines.slice(0, at).concat([''], C.split('\n'), end < lines.length ? [''] : [], lines.slice(end));
  let next = out.join('\n');
  if (eol === '\r\n') next = next.replace(/\n/g, '\r\n');
  if (text.endsWith('\n') && !next.endsWith('\n')) next += eol; // 保持原文末换行
  return { ok: true, text: next, headingLine: headIdx + 1 };
}
/* V3860_APPEND_SECTION_END */

function createGleanTools({ activeLib, settings, diag }) {
  // ---------- 文件系统扫描（独立实现，与 GUI 的 scanTree 互不依赖） ----------
  function walk(root, rel, depth, out) {
    if (depth > MAX_DEPTH || out.length >= 5000) return;
    let entries;
    try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const childRel = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        walk(root, childRel, depth + 1, out);
      } else if (e.isFile() && /\.(md|markdown|txt|json)$/i.test(e.name)) {
        let mtime = 0;
        try { mtime = fs.statSync(path.join(root, childRel)).mtimeMs; } catch {}
        out.push({ rel: childRel, mtime });
      }
    }
  }

  function listDocs() {
    const lib = activeLib();
    if (!lib || !fs.existsSync(lib.path)) return [];
    const out = [];
    walk(lib.path, '', 0, out);
    return out;
  }

  function absOf(rel) {
    const lib = activeLib();
    if (!lib) return null;
    const p = path.resolve(lib.path, rel);
    const root = path.resolve(lib.path);
    if (p !== root && !p.startsWith(root + path.sep)) return null; // 越库防护
    return p;
  }

  function readDoc(rel) {
    const abs = absOf(rel);
    if (!abs || !fs.existsSync(abs)) return null;
    try { return fs.readFileSync(abs, 'utf-8'); } catch { return null; }
  }

  // rel / 标题 / 文件名（不含扩展名）三种寻址（v2.10 D3：同步认 txt；v3.79.0：json 同权——
  //   与 GUI v3.70 口径一致，json 是可读纯文本，MCP/CLI 不该比 GUI 少一只眼）
  function resolveDoc(key) {
    const k = String(key || '').trim().replace(/\\/g, '/').replace(/\.(md|markdown|txt|json)$/i, '');
    if (!k) return null;
    const docs = listDocs();
    let hit = docs.find((d) => d.rel === k || d.rel === k + '.md' || d.rel === k + '.txt' || d.rel === k + '.json');
    if (hit) return hit;
    const base = k.split('/').pop();
    hit = docs.find((d) => d.rel.split('/').pop().replace(/\.(md|markdown|txt|json)$/i, '') === base);
    return hit || null;
  }

  // ---------- v3.0 批 9b-2（REQ-2507）：分镜卡定位（分镜名 → 那张卡的全文） ----------
  /**
   * 从一份文档正文里按卡名切出那张卡的全文（多卡册 / 单卡文件都吃）。
   * ★ 卡边界规则复用渲染层 `splitCards`（同一份规则），本文件**不另写第二套切卡逻辑**。
   * @returns {string} 卡全文；没有该卡名的卡 → ''
   */
  function pickCardText(api, raw, relPath, name) {
    const s = String(raw == null ? '' : raw).replace(/\r\n/g, '\n');
    const want = String(name == null ? '' : name).trim();
    if (!want) return '';
    let list = [];
    try { list = (api.splitCards(s, relPath) || {}).cards || []; } catch (_) { list = []; }
    const lines = s.split('\n');
    for (let i = 0; i < list.length; i++) {
      if (String((list[i] && list[i].name) || '').trim() !== want) continue;
      const from = Math.max(0, (Number(list[i].line) || 1) - 1);
      const nextLine = (i + 1 < list.length) ? Number(list[i + 1].line) : 0;
      const to = nextLine > 0 ? Math.max(from, nextLine - 1) : lines.length;
      return lines.slice(from, to).join('\n');
    }
    return '';
  }

  /**
   * 按分镜名找卡：① 先按文档名 / 标题寻址（既有 resolveDoc 口径，独立卡走这条）；
   * ② 再扫库内文档找 `## 卡名`（册内卡走这条）。
   * ★ 找不到就**报错**，绝不拿库内随便一张卡凑数 —— 编一份提示词比不生成更坏。
   * ★ 扫描顺序排过序（rel 升序）→ 同名的两张卡命中哪一张是确定的，不是「看磁盘顺序」。
   */
  function findStoryboardCard(name) {
    const want = String(name == null ? '' : name).trim();
    if (!want) return { ok: false, error: '分镜名不能为空' };
    const api = sbTryApi();
    const hit = resolveDoc(want);
    if (hit) {
      const raw = readDoc(hit.rel);
      if (raw != null) {
        const picked = api ? pickCardText(api, raw, hit.rel, want) : '';
        // 独立卡（L2，整篇就是一张卡）：卡名可能与文件名不同 → 整篇交给解析器，它会读卡头
        return { ok: true, rel: hit.rel, cardText: picked || raw };
      }
    }
    if (!api) return { ok: false, error: '编译能力不可用，无法按卡名定位' };
    const docs = listDocs().slice().sort((a, b) => (a.rel < b.rel ? -1 : (a.rel > b.rel ? 1 : 0)));
    for (const d of docs) {
      const raw = readDoc(d.rel);
      if (raw == null) continue;
      const picked = pickCardText(api, raw, d.rel, want);
      if (picked) return { ok: true, rel: d.rel, cardText: picked };
    }
    return { ok: false, error: '未找到分镜卡「' + want + '」（卡名 = md 里的 `## 卡名` 或独立卡文件名）' };
  }

  // ---------- v3.0 批 9c（基线 §5.8.1 第 2 条 / D-83）：设定卡查询（工具侧**真读**卡库） ----------
  /**
   * 卡名 → 设定卡（给 `compilePrompt` 的一致性句用；契约与 9a 的 `ctx.getCard` 一致：
   * 返回对象的 `fields` 要有 `typeLabel` / `oneLine`，`sbCardDigest` 就取这两个字段）。
   * ★ **单一真源**：卡头解析只有一份（renderer.js 的 V3_CARD 区）。本函数只做两件事 ——
   *   ① 按卡名找到那篇文档；② 把那篇文档切成卡。切卡与卡头解析全部复用 `api.splitCards`
   *   （它的内部就是那唯一一份解析器），**工具侧不存在第二份卡头解析**。
   *   （所以本文件里连那个函数名都不出现 —— 包含调用形态 —— 那正是门禁要钉的锚。）
   * ★ 寻址复用既有实现，不另立匹配规则：① `resolveDoc`（rel / 标题 / 文件名 —— 独立卡 L2 走这条）；
   *   ② 再扫库找 `## 卡名`（册内卡走这条；扫描按 rel 升序 → 同名卡命中哪一张是确定的）。
   * ★ 找不到 → `null`（**绝不拿库内随便一张卡凑数**：编一份设定比明说「找不到」坏得多）。
   * @param {string} name 卡名（引用只写卡名，见基线 §5.1）
   * @returns {{fields:object, form:string}|null}
   */
  function getCard(name) {
    const want = String(name == null ? '' : name).trim();
    if (!want) return null;
    const api = sbTryApi();
    if (!api || typeof api.splitCards !== 'function') return null;
    const pickFrom = (raw, rel) => {
      let list = [];
      try { list = (api.splitCards(String(raw == null ? '' : raw), rel) || {}).cards || []; } catch (_) { list = []; }
      for (const c of list) {
        if (String((c && c.name) || '').trim() !== want) continue;
        return { fields: Object.assign({}, (c && c.fields) || {}), form: String((c && c.form) || 'none') };
      }
      return null;
    };
    const hit = resolveDoc(want);
    if (hit) {
      const raw = readDoc(hit.rel);
      if (raw != null) {
        const one = pickFrom(raw, hit.rel);
        if (one) return one;
      }
    }
    const docs = listDocs().slice().sort((a, b) => (a.rel < b.rel ? -1 : (a.rel > b.rel ? 1 : 0)));
    for (const d of docs) {
      const raw = readDoc(d.rel);
      if (raw == null) continue;
      const one = pickFrom(raw, d.rel);
      if (one) return one;
    }
    return null;   // 扫遍全库都没有这张卡 —— 明说找不到，绝不拿别的卡凑数
  }

  /** 库级风格包 raw md（`<库>/.glean-templates/<id>.md`）；读不到 → '' + 一句人话 note（绝不静默用空风格） */
  function readStyleRaw(styleId) {
    const id = String(styleId == null ? '' : styleId).trim();
    if (!id) return { raw: '', note: '' };
    // 单段名才认：带分隔符 / 点的相对路径一律不试（避免拼出越界路径）
    if (id.indexOf('/') >= 0 || id.indexOf('\\') >= 0 || id === '.' || id === '..') {
      return { raw: '', note: '风格包 id 不合法（只接受单段名），本次编译不含风格段：' + id };
    }
    const rel = SB_STYLE_DIR_TOOL + '/' + id + '.md';
    const abs = absOf(rel);
    if (abs) {
      try {
        const raw = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf-8') : '';
        if (String(raw).trim()) return { raw: String(raw), note: '' };
      } catch (_) { /* 落到下面统一降级 */ }
    }
    return { raw: '', note: '未找到风格包「' + id + '」的原文（' + rel + '，只认库级风格包），本次编译不含风格段' };
  }

  function searchDocs(kw, fulltext) {
    // v3.99.3（需求池 #18 第三小步）：CLI/MCP 与 GUI/相关度检索共用 search/index.js
    //   的归一化真源（全角折半 + 音标折叠）；只改匹配键，rel/snippet/lineText 仍回显原文。
    const k = searchStore.normForMatch(String(kw || '').trim());
    if (!k) return [];
    const hits = [];
    for (const d of listDocs()) {
      const nameHit = searchStore.normForMatch(d.rel).includes(k);
      let snippet = '';
      let lineNo = 0;
      let lineText = '';
      if (!nameHit || fulltext) {
        const raw = readDoc(d.rel);
        if (!raw) continue;
        const norm = searchStore.normForMatch(raw);
        const idx = norm.indexOf(k);
        if (idx < 0) { if (!nameHit) continue; } else {
          const offsets = normRawOffsets(raw);
          const at = offsets ? offsets[idx] : -1;
          const endAt = offsets ? offsets[Math.min(offsets.length - 1, idx + k.length)] : -1;
          if (at >= 0 && endAt >= at) {
            const start = Math.max(0, at - 30);
            snippet = raw.slice(start, endAt + 60).replace(/\s+/g, ' ');
            // v3.59.0（需求池 #4）：命中行号 + 行文本 —— CLI --lines 输出 rel:line: 文本（grep 式），
            //   --json 消费方直接拿 line 字段定位；文件名命中（无正文匹配）不带行号。
            const before = raw.slice(0, at);
            lineNo = before.split('\n').length;
            let lineEnd = raw.indexOf('\n', at);
            if (lineEnd < 0) lineEnd = raw.length;
            lineText = raw.slice(before.lastIndexOf('\n') + 1, lineEnd).trim();
          } else {
            // 归一化边界无法对回原文时，只退回归栏原文；宁可少上下文，也不把归一化串当原文输出。
            lineNo = norm.slice(0, idx).split('\n').length;
            lineText = raw.split('\n')[lineNo - 1].trim();
            snippet = lineText;
          }
        }
      }
      const hitItem = { rel: d.rel, mtime: d.mtime, snippet };
      if (lineNo) { hitItem.line = lineNo; hitItem.lineText = lineText; }
      hits.push(hitItem);
      if (hits.length >= 30) break;
    }
    return hits;
  }

  // ---------- v3.59.0（需求池 #3）：反链出口（CLI backlinks 子命令用） ----------
  // 只读、无头可跑：入参是 rel（先经 resolveDoc 寻址），出参与 links:backlinks 通道逐字段一致。
  function backlinksOf(rel) {
    const lib = activeLib();
    if (!lib) return { items: [], error: '未选择文档库' };
    return linksStore.computeBacklinks(lib.path, String(rel || ''), lib.id);
  }

  // v3.63.0（需求池 #21 遗留②）：断链清单（只读）—— CLI / MCP 共用 links/index.js 同一份判定
  function unresolvedOf() {
    const lib = activeLib();
    if (!lib) return { count: 0, items: [], truncated: false, error: '未选择文档库' };
    return linksStore.computeUnresolved(lib.path, lib.id);
  }

  // v3.75.0（需求池 #3 剩余①）：孤岛文档清单（只读）—— CLI / MCP 共用同一份判定
  function orphanOf() {
    const lib = activeLib();
    if (!lib) return { count: 0, items: [], truncated: false, error: '未选择文档库' };
    return linksStore.computeOrphans(lib.path, lib.id);
  }

  /* V3860_APPEND_SECTION_API_BEGIN */
  // v3.86.0（需求池 #3 补充候选收尾）：标题小节追加（写）—— CLI / MCP 共用同一份实现。
  // 写盘闸收口在这里：resolveDoc 寻址 → 扩展名拒（txt 无标题语法 / json 追加毁结构）→
  // appendUnderHeading 纯变换（不存在 / 歧义在此报错，零写盘）→ absOf 越库守卫 → 落盘。
  // 与 meeting_extract_actions 同款：只追加，绝不改写 / 移动既有行。
  function appendSection(key, heading, content) {
    const hit = resolveDoc(key);
    if (!hit) return { ok: false, error: '未找到文档：' + key };
    const rel = String(hit.rel || '');
    if (!/\.(md|markdown)$/i.test(rel)) {
      return { ok: false, error: '拒绝：' + rel + ' 不是 md/markdown 文档（txt 无标题语法、json 追加会毁结构），未改动文件' };
    }
    const raw = readDoc(hit.rel);
    if (raw == null) return { ok: false, error: '读取失败：' + hit.rel };
    const r = appendUnderHeading(raw, heading, content);
    if (!r.ok) return r;
    const abs = absOf(hit.rel);
    if (!abs) return { ok: false, error: '路径越界，拒绝写入：' + hit.rel };
    try {
      fs.writeFileSync(abs, r.text, 'utf-8');
    } catch (err) {
      return { ok: false, error: '写入失败：' + ((err && err.message) || String(err)) };
    }
    return { ok: true, rel: hit.rel, heading: String(heading == null ? '' : heading).trim(), headingLine: r.headingLine };
  }
  /* V3860_APPEND_SECTION_API_END */

  function diaryEntries() {
    return listDocs()
      .map((d) => { const m = DIARY_RE.exec(d.rel); return m ? { rel: d.rel, date: m[3], mtime: d.mtime } : null; })
      .filter(Boolean)
      .sort((a, b) => (a.date < b.date ? 1 : -1));
  }

  function ensureDiary(dateISO, template) {
    const lib = activeLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateISO || ''));
    if (!m) return { ok: false, error: '日期不合法，需 YYYY-MM-DD' };
    const rel = '日记/' + m[1] + '/' + m[1] + '-' + m[2] + '/' + dateISO + '.md';
    const abs = path.join(lib.path, rel);
    if (!fs.existsSync(abs)) {
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      const wd = '日一二三四五六'[d.getDay()];
      const tpl = template == null
        ? '# {{date}} {{weekday}}\n\n## 今日\n\n## 摘录\n\n## 相关\n'
        : template;
      const content = String(tpl)
        .replace(/\{\{date\}\}/g, dateISO)
        .replace(/\{\{weekday\}\}/g, '周' + wd);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content, 'utf-8');
    }
    return { ok: true, rel, abs };
  }

  function todayISO() {
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  }

  // ---------- v3.7 P1-1：精选文库一键导入 ----------
  // 把随包内置的 samples/ 古典名篇复制进当前库（只复制、不改写、已存在则跳过 —— 幂等）。
  // 目标路径经 absOf 越库防护，绝不写出库外；零网络、零上报。
  // 内置样本均为公版（先秦至宋，作者辞世逾百年），规避版权风险。
  function importSample(opts) {
    const lib = activeLib();
    if (!lib || !fs.existsSync(lib.path)) return { ok: false, error: '未选择文档库：先在 Glean GUI 里添加并选中一个库。' };
    const sampleDir = path.join(__dirname, '..', 'samples');
    if (!fs.existsSync(sampleDir)) return { ok: false, error: '精选文库目录缺失（samples/ 未随包）' };
    let files;
    try { files = fs.readdirSync(sampleDir).filter((f) => /\.md$/i.test(f)); } catch (_) { return { ok: false, error: '读取精选文库失败' }; }
    if (!files.length) return { ok: false, error: '精选文库为空' };
    const want = (opts && typeof opts === 'object' && opts.name) ? String(opts.name).trim().replace(/\.md$/i, '') : '';
    const targets = want
      ? files.filter((f) => f.replace(/\.md$/i, '') === want)
      : files;
    if (want && !targets.length) return { ok: false, error: '未找到精选文献：' + want };
    const copied = []; const skipped = [];
    for (const f of targets) {
      const abs = absOf(f);            // 复用越库防护（库内相对路径）
      if (!abs) { skipped.push(f + '(越界)'); continue; }
      if (fs.existsSync(abs)) { skipped.push(f + '(已存在)'); continue; }
      try { fs.copyFileSync(path.join(sampleDir, f), abs); copied.push(f); }
      catch (e) { skipped.push(f + '(写入失败)'); }
    }
    return { ok: true, copied: copied, skipped: skipped, total: files.length, requested: want || 'all' };
  }

  // ---------- v3.4 REQ#2：AI 新建文件夹 ----------
  // ★ 有意不进 toolDefs()：toolDefs 是 MCP 服务端的对外暴露面（mcp-server.js 直接转发），
  //   写工具挂出去等于外部 MCP 客户端可无审批写盘。本函数只供 ai/index.js 的 GUI 工具注册表
  //   显式注册（sideEffect:'write' → 每次走审批闸门），不对外开放。
  function createFolder(parentRel, name) {
    const lib = activeLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    const v = String(name == null ? '' : name).trim();
    if (!v || v === '.' || v === '..') return { ok: false, error: '文件夹名称不能为空' };
    if (/[\\/:*?"<>|]/.test(v)) return { ok: false, error: '名称不能包含 \\ / : * ? " < > | 等字符' };
    // parentRel 允许多级（如 "日记/2026"），统一成正斜杠相对路径并做逐段越界检查
    const parent = String(parentRel == null ? '' : parentRel).trim().replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '');
    if (parent && /(^|\/)\.\.?(\/|$)/.test(parent)) return { ok: false, error: '父路径不合法' };
    const root = path.resolve(lib.path);
    const abs = path.resolve(root, parent, v);
    if (abs !== root && !abs.startsWith(root + path.sep)) return { ok: false, error: '路径越出文档库范围' };
    if (fs.existsSync(abs)) return { ok: false, error: '同名文件夹已存在：' + (parent ? parent + '/' : '') + v };
    try {
      fs.mkdirSync(abs, { recursive: true }); // recursive：父级缺失时一并建齐（AI 场景比 UI 的单级更友好）
      return { ok: true, rel: (parent ? parent + '/' : '') + v };
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
  }

  // ---------- v3.38.0（M5.59）：阅读进度读/置文案（纯函数，与 Rust 侧 rp_percent 同口径） ----------
  // 百分比：Math.round(pct*100)（正数域与 Rust f64::round 一致）；时间戳：本地 YYYY-MM-DD HH:mm
  function rpPercentText(pct) { return String(Math.round(Number(pct) * 100)) + '%'; }
  function rpStampText(ts) {
    const d = new Date(Number(ts) || 0);
    if (isNaN(d.getTime())) return '';
    const p2 = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate())
      + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }

  // ---------- MCP 工具集（只读 + 两个只追加写入口：append_diary / meeting_extract_actions，边界见 docs/v2/12 §5.3） ----------
  function toolDefs() {
    return [
      { name: 'list_docs', description: '列出 Glean 当前文档库的全部文档（md / txt / json，相对路径 + 修改时间）',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
      { name: 'search_notes', description: '按关键词搜索 Glean 摘抄库（默认搜文件名，fulltext=true 时同时搜正文），返回命中片段',
        inputSchema: { type: 'object', properties: { query: { type: 'string' }, fulltext: { type: 'boolean' } }, required: ['query'] } },
      { name: 'read_note', description: '读取 Glean 库内指定文档全文。path 支持相对路径、文件名或标题',
        inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
      { name: 'recent_notes', description: 'Glean 库内最近修改的 N 篇文档（默认 10）',
        inputSchema: { type: 'object', properties: { limit: { type: 'number' } } } },
      { name: 'list_diary', description: '列出 Glean 日记（日记/YYYY/YYYY-MM/ 目录下按日期命名的文档）',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
      { name: 'append_diary', description: '向 Glean 某天的日记追加一段内容（默认今天；文件不存在会用模板创建）。只追加不修改已有内容',
        inputSchema: { type: 'object', properties: { content: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD，缺省今天' } }, required: ['content'] } },
      // v3.0 批 8c（REQ-2401）：会议纪要行动项 —— 只追加到「待办」小节末尾，非会议纪要拒绝
      { name: 'meeting_extract_actions', description: '把模型抽出的行动项追加到某份**会议纪要**的「待办」小节末尾（只追加，不改既有行、不动其他段；非会议纪要一律拒绝）',
        inputSchema: { type: 'object', properties: {
          rel: { type: 'string', description: '会议纪要文档的相对路径' },
          items: { type: 'array', description: '行动项数组；每条 { text, owner?, due? }，due 用 YYYY-MM-DD',
            items: { type: 'object', properties: { text: { type: 'string' }, owner: { type: 'string' }, due: { type: 'string' } }, required: ['text'] } },
        }, required: ['rel', 'items'] } },
      // v3.38.0（M5.59，对标 Readwise Reader/Books API「reading_progress 可读写」）：
      //   阅读进度读/置两工具 —— 复用 reading/index.js 的库内 .glean-reading/positions.json
      //   同一真源（v3.37.0 跨设备续读落库内，随 git 同步自然跨设备）。get 是只读；
      //   set 只写这一份位置文件，绝不动文档正文。
      { name: 'reading_progress_get', description: '查询某篇文档的阅读进度（读到百分之几、最近更新时间）。path 支持相对路径、文件名或标题',
        inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
      { name: 'reading_progress_set', description: '把某篇文档的阅读进度置到指定位置（0..1，如 0.62 表示 62%）。只写阅读位置记录，不改文档内容',
        inputSchema: { type: 'object', properties: { path: { type: 'string' }, pct: { type: 'number', description: '0..1，如 0.62 表示 62%' } }, required: ['path', 'pct'] } },
      // v3.42.0（M5.63，对标 Readwise Reader API / MCP 对外提供高亮查询）：
      //   划线库（v3.39.0）已在本地聚合成总表，但对外 10 工具里**一条划线都拿不到** ——
      //   能力有、入口断。本工具只读，复用 marks/index.js 的提取真源（同一条正则/同一套跳过规则），
      //   默认只给引文、不给上下文（token 纪律），默认 40 条、上限 200。
      // v3.53.0（M5.73，对标 Cubox CLI「让 Agent 用上你的阅读记忆」）：
      //   收藏线索（v3.52.0）Agent 也看不见 —— threads=true 列 compact 清单（默认 false 只报条数，
      //   token 先量见 marksListText 注释）；kw 同时筛收藏线索（与面板同一条 mkThreadList 口径）。
      { name: 'marks_list', description: '列出 Glean 全库划线（正文 ==这样== 的高亮句子），按文档分组、最近修改在前。默认只给引文、不带上下文以省上下文；withContext=true 才带前后文。threads=true 同时列出收藏的线索（默认只报条数）',
        inputSchema: { type: 'object', properties: {
          kw: { type: 'string', description: '只保留引文/上下文/标题/路径里含该词的划线' },
          limit: { type: 'number', description: '最多列几条（默认 40，上限 200）' },
          withContext: { type: 'boolean', description: '是否附带每条划线的前后文（默认 false）' },
          threads: { type: 'boolean', description: '是否同时列出收藏的线索（默认 false，只报条数）' },
        } } },
      // v3.63.0（需求池 #21 遗留②，思源「块 ID 不断链」的反面代价）：拾穗按文件名解析双链，
      //   改名 / 手误 / 同名歧义都会留断链，关系图里只是条虚线、没有任何清单可查。本工具只读。
      { name: 'unresolved_links', description: '列出 Glean 库里解析不到目标文档的双链 [[目标]]（含同名歧义）：按引用文档分组给出行号与原目标。只读清单，不改任何文件；改名整理后可用它确认没留下断链',
        inputSchema: { type: 'object', properties: {
          limit: { type: 'number', description: '最多列几条（默认 40，上限 200）' },
        } } },
      // v3.75.0（需求池 #3 剩余①，反链的补集视角）：孤岛文档 = 零入链 md（与反链同一解析器，
      //   自引用不算、同名歧义不救）。只读。整理库结构 / 找没人引用的篇目时用。
      { name: 'orphan_docs', description: '列出 Glean 库里没有任何其他文档双链指向的孤岛文档（零入链）：按路径排序。只读清单，不改任何文件；整理库结构时可用它找出没人引用的篇目',
        inputSchema: { type: 'object', properties: {
          limit: { type: 'number', description: '最多列几条（默认 40，上限 200）' },
        } } },
      // v3.81.0（需求池 #3 剩余②，Obsidian CLI backlinks / 生态 MCP get_backlinks 对位）：
      //   反链（谁引用了我）此前只有 CLI 出口，MCP 面拿不到；判定复用 links/index.js::computeBacklinks。
      { name: 'backlinks', description: '列出引用了某篇文档的全部文档（[[双链]] 反链，谁引用了我）：每篇引用者给出所在行号与上下文片段，按路径排序。path 支持相对路径、文件名或标题。只读清单，不改任何文件',
        inputSchema: { type: 'object', properties: {
          path: { type: 'string', description: '被引用文档：相对路径、文件名或标题' },
          limit: { type: 'number', description: '最多列几篇（默认 40，上限 200）' },
        }, required: ['path'] } },
      // v3.86.0（需求池 #3 补充候选收尾，Obsidian 1.15「在指定标题下追加」对位）：
      //   通用写工具第二只 —— 向指定 md 文档的指定标题小节末尾追加内容。
      //   只追加不改既有行；标题不存在 / 重名歧义明确报错不猜；受 toolAllow + allowAppend 双闸。
      { name: 'append_section', description: '向 Glean 库内某篇 md 文档的指定标题小节末尾追加一段内容（只追加，不改既有行；标题不存在或重名歧义会明确报错，绝不猜、不新建小节）。path 支持相对路径、文件名或标题',
        inputSchema: { type: 'object', properties: {
          path: { type: 'string', description: '目标文档：相对路径、文件名或标题' },
          heading: { type: 'string', description: '目标小节标题（不带 # 号，按标题文字精确匹配；重名歧义会拒绝）' },
          content: { type: 'string', description: '要追加的内容（可多行）' },
        }, required: ['path', 'heading', 'content'] } },
      // v3.0 批 9b-2（REQ-2507）：分镜卡 → 平台提示词。★ 只编译提示词，不调用任何平台、不产生费用；
      //   生成动作挂 danger 档（联网 + 计费比普通 network 更重）→ 每次都要用户点头，见 ai/index.js 的注册段。
      { name: 'storyboard_generate', description: '把一张分镜卡编译成指定平台（h3 / sora / seedance / kling / image）可用的提示词。'
        + '只编译提示词、不调用任何平台、不产生费用；生成的下一步是把提示词复制到平台手动执行',
        inputSchema: { type: 'object', properties: {
          rel: { type: 'string', description: '分镜名（= 分镜卡标题，与 storyboard:outputs / ensureDir 通道的 rel 同语义）' },
          adapter: { type: 'string', description: '适配器 key：h3 / sora / seedance / kling / image' },
          styleId: { type: 'string', description: '可选，库级风格包 id（对应 <库>/.glean-templates/<id>.md）' },
        }, required: ['rel', 'adapter'] } },
    ];
  }

  function textResult(t) { return { content: [{ type: 'text', text: String(t) }] }; }

  function callTool(name, args) {
    args = args || {};
    switch (name) {
      case 'list_docs': {
        const docs = listDocs();
        return textResult(docs.length
          ? '共 ' + docs.length + ' 篇：\n' + docs.map((d) => d.rel).join('\n')
          : '（当前库没有文档或未选择文档库）');
      }
      case 'search_notes': {
        const hits = searchDocs(args.query, !!args.fulltext);
        return textResult(hits.length
          ? hits.map((h) => '- ' + h.rel + (h.snippet ? '\n  …' + h.snippet + '…' : '')).join('\n')
          : '没有匹配结果');
      }
      case 'read_note': {
        const hit = resolveDoc(args.path);
        if (!hit) return textResult('未找到文档：' + args.path);
        const raw = readDoc(hit.rel);
        return textResult(raw == null ? '读取失败：' + hit.rel : raw);
      }
      case 'recent_notes': {
        const limit = Math.max(1, Math.min(50, Number(args.limit) || 10));
        const docs = listDocs().sort((a, b) => b.mtime - a.mtime).slice(0, limit);
        return textResult(docs.length ? docs.map((d) => d.rel).join('\n') : '（空）');
      }
      case 'list_diary': {
        const list = diaryEntries();
        return textResult(list.length
          ? '共 ' + list.length + ' 篇：\n' + list.map((d) => d.rel).join('\n')
          : '（还没有日记；日记放在库内 日记/YYYY/YYYY-MM/ 目录）');
      }
      case 'append_diary': {
        const content = String(args.content || '').trim();
        if (!content) return textResult('content 不能为空');
        const date = args.date ? String(args.date) : todayISO();
        const r = ensureDiary(date, (settings && settings.diaryTemplate) || null);
        if (!r.ok) return textResult('失败：' + r.error);
        const stamp = new Date().toTimeString().slice(0, 5);
        try {
          fs.appendFileSync(r.abs, '\n\n## ' + stamp + ' 记录\n\n' + content + '\n', 'utf-8');
        } catch (err) {
          return textResult('追加失败：' + err.message);
        }
        return textResult('已追加到 ' + r.rel + '（' + stamp + ' 段）');
      }
      case 'meeting_extract_actions': {
        const rel = String(args.rel || '').trim();
        if (!rel) return textResult('rel 不能为空');
        const hit = resolveDoc(rel);
        if (!hit) return textResult('未找到文档：' + rel);
        const raw = readDoc(hit.rel);
        if (raw == null) return textResult('读取失败：' + hit.rel);
        // 先判类型：非会议纪要一律拒绝（绝不往技术笔记 / 正文里写行动项）
        if (!meetingIsMinutes(raw)) {
          return textResult('拒绝：' + hit.rel + ' 不像会议纪要，未改动文件。' + MEET_MIN_CRITERIA
            + ' 补齐后再试。');
        }
        const res = meetingAppendActions(raw, args.items);
        if (!res.ok) return textResult('没抽到行动项（正文里没有可执行的决议）—— 未改动文件');
        const abs = absOf(hit.rel);
        if (!abs) return textResult('路径越界，拒绝写入：' + hit.rel);
        try {
          fs.writeFileSync(abs, res.text, 'utf-8');
        } catch (err) {
          return textResult('写入失败：' + ((err && err.message) || String(err)));
        }
        return textResult('已追加 ' + res.added + ' 条行动项到 ' + hit.rel
          + (res.created ? '（文末新建了「## 待办」小节）' : ' 的「## 待办」小节末尾'));
      }
      case 'reading_progress_get': {
        const lib = activeLib();
        if (!lib) return textResult('未选择文档库');
        const hit = resolveDoc(args.path);
        if (!hit) return textResult('未找到文档：' + args.path);
        if (readingStore.rdIsSingleLib(lib)) return textResult('单文件库不记录阅读位置：' + hit.rel);
        const entry = readingStore.rdReadPositions(lib.path)[hit.rel];
        if (!entry || !isFinite(Number(entry && entry.pct))) {
          return textResult('《' + hit.rel + '》还没有阅读位置记录');
        }
        return textResult('《' + hit.rel + '》读到 ' + rpPercentText(readingStore.rdClampPct(entry.pct))
          + '（' + rpStampText(entry.ts) + ' 更新）');
      }
      case 'reading_progress_set': {
        const lib = activeLib();
        if (!lib) return textResult('未选择文档库');
        const hit = resolveDoc(args.path);
        if (!hit) return textResult('未找到文档：' + args.path);
        if (!isFinite(Number(args.pct))) {
          return textResult('pct 必须是 0..1 之间的数字（如 0.62 表示 62%）');
        }
        if (readingStore.rdIsSingleLib(lib)) return textResult('单文件库不记录阅读位置：' + hit.rel);
        const abs = absOf(hit.rel);
        if (!abs) return textResult('路径越界，拒绝写入：' + hit.rel);
        try {
          const file = readingStore.rdFileOf(lib.path);
          fs.mkdirSync(path.dirname(file), { recursive: true });
          const next = readingStore.rdPrune(
            readingStore.rdMerge(readingStore.rdReadPositions(lib.path), hit.rel, Number(args.pct), Date.now()),
            readingStore.RD_MAX_ENTRIES);
          fs.writeFileSync(file, JSON.stringify({ positions: next }), 'utf-8');
        } catch (err) {
          return textResult('写入失败：' + ((err && err.message) || String(err)));
        }
        return textResult('已置到 ' + rpPercentText(readingStore.rdClampPct(args.pct)) + '：' + hit.rel);
      }
      case 'marks_list': {
        const lib = activeLib();
        if (!lib) return textResult('未选择文档库');
        if (lib.single === true) return textResult('单文件库不做跨文档划线聚合');
        const kw = String(args.kw == null ? '' : args.kw).trim().slice(0, 60);
        const limit = mkMcpLimit(args.limit);
        const withContext = args.withContext === true;
        const threadsOn = args.threads === true;
        const C = marksStore.CONST;
        let files = [];
        try { files = marksStore.mkSortDocs(searchStore.walkDocs(lib.path, '', 0, [])); }
        catch (err) { return textResult('本地读取失败：' + ((err && err.message) || String(err))); }
        let matched = 0;
        let skippedBig = 0;
        let truncated = false;
        const docs = [];
        // v3.53.0：seen 在 kw 过滤之前建（alive 的账不吃 kw 的亏，与 GUI marks:list 同一条纪律）
        const seen = Object.create(null);
        for (const f of files) {
          if (matched >= C.MK_MAX_MARKS) { truncated = true; break; }
          if (Number(f.size) > C.MK_MAX_DOC_BYTES) { skippedBig++; continue; }
          let text = null;
          try { text = fs.readFileSync(f.abs, 'utf-8'); } catch (_) { skippedBig++; continue; }
          const r = marksStore.mkCollect(text);
          if (r.truncated) truncated = true;
          for (const m of r.marks) seen[marksStore.mkLedgerKey(f.rel, m.quote)] = 1;
          let marks = r.marks;
          if (kw) {
            marks = marks.filter(function (m) {
              return marksStore.mkHitKw(m.quote, kw) || marksStore.mkHitKw(m.before, kw)
                || marksStore.mkHitKw(m.after, kw) || marksStore.mkHitKw(f.title, kw)
                || marksStore.mkHitKw(f.rel, kw);
            });
          }
          if (!marks.length) continue;
          const room = C.MK_MAX_MARKS - matched;
          if (marks.length > room) { marks = marks.slice(0, room); truncated = true; }
          matched += marks.length;
          docs.push({ rel: f.rel, marks: marks });
        }
        const trimmed = marksStore.mkTrimDocs(docs, limit);
        let shown = 0;
        for (const t of trimmed) shown += t.marks.length;
        // v3.53.0：收藏线索跟着同一份 seen 算 alive；kw 同时筛收藏（与面板同一条 mkThreadList）
        const threads = marksStore.mkThreadList(marksStore.mkReadThreads(lib.path).items, seen, kw);
        return textResult(marksListText({
          matched: matched, shown: shown, docs: trimmed,
          truncated: truncated || shown < matched, skippedBig: skippedBig,
          kw: kw, withContext: withContext,
          threads: threads, threadsOn: threadsOn,
        }));
      }
      // v3.63.0（需求池 #21 遗留②）：断链只读清单 —— 判断走 links/index.js 同一解析器，
      //   这里只做限流与文案；零写盘（MCP 面不许出现「顺手批量改链」）。
      case 'unresolved_links': {
        const lib = activeLib();
        if (!lib) return textResult('未选择文档库');
        if (lib.single === true) return textResult('单文件库没有跨文档双链');
        const res = linksStore.computeUnresolved(lib.path, lib.id);
        return textResult(unresolvedText(res, unresolvedLimit(args.limit)));
      }
      // v3.75.0（需求池 #3 剩余①）：孤岛只读清单 —— 判断走 links/index.js 同一份入链判定，
      //   这里只做限流与文案；零写盘。
      case 'orphan_docs': {
        const lib = activeLib();
        if (!lib) return textResult('未选择文档库');
        if (lib.single === true) return textResult('单文件库没有跨文档双链');
        const res = linksStore.computeOrphans(lib.path, lib.id);
        return textResult(orphanText(res, unresolvedLimit(args.limit)));
      }
      // v3.81.0（需求池 #3 剩余②）：反链只读清单 —— 寻址走 resolveDoc（与 read_note 同一把尺子），
      //   判定走 links/index.js::computeBacklinks（与 GUI 反链区段 / CLI backlinks 同一份），
      //   这里只做排序、限流与文案；零写盘。
      case 'backlinks': {
        const lib = activeLib();
        if (!lib) return textResult('未选择文档库');
        if (lib.single === true) return textResult('单文件库没有跨文档双链');
        const key = String(args.path == null ? '' : args.path);
        const hit = resolveDoc(key);
        if (!hit) return textResult('未找到文档：' + key);
        const res = backlinksOf(hit.rel);
        if (res && res.error) return textResult(res.error);
        return textResult(backlinksText(hit.rel, res, unresolvedLimit(args.limit)));
      }
      /* V3860_APPEND_SECTION_TOOL_BEGIN */
      case 'append_section': {
        // v3.86.0（需求池 #3 补充候选收尾）：写盘闸 / 扩展名拒 / 歧义拒全在 appendSection
        //（与 CLI `glean append` 同一份实现，不在此重写第二套）。
        const r = appendSection(args.path, args.heading, args.content);
        return textResult(r.ok
          ? '已追加到 ' + r.rel + ' 的「' + r.heading + '」小节末尾（标题在第 ' + r.headingLine + ' 行）'
          : r.error);
      }
      /* V3860_APPEND_SECTION_TOOL_END */
      case 'storyboard_generate': {
        const rel = String(args.rel == null ? '' : args.rel).trim();
        const adapterKey = String(args.adapter == null ? '' : args.adapter).trim();
        let plan = null;
        if (!rel) plan = sbRefusePlan('NO_REL', 'rel（分镜名）不能为空');
        else if (!adapterKey) plan = sbRefusePlan('NO_ADAPTER', 'adapter（适配器 key）不能为空');
        else {
          const found = findStoryboardCard(rel);
          if (!found.ok) plan = sbRefusePlan('CARD_NOT_FOUND', found.error);
          else {
            const st = readStyleRaw(args.styleId);
            plan = sbGeneratePlan(sbTryApi(), {
              cardText: found.cardText, adapterKey: adapterKey, styleRaw: st.raw, entryName: rel,
              getCard: getCard,
            });
            if (st.note) plan.warnings.push(st.note);
            plan.cardRel = found.rel;
          }
        }
        // ★ 返回体同时带结构化字段（costNote / next / prompt…）与 content 文本：
        //   前者供渲染层弹层与控制台直读，后者是模型 / MCP 客户端看到的那一份（两边都说清成本）。
        return Object.assign({}, plan, { content: [{ type: 'text', text: sbGenerateText(plan) }] });
      }
      default:
        return null; // 未知工具 → JSON-RPC error
    }
  }

  // walk / absOf / textResult 留在闭包内，不外露
  // v3.0 批 9c：getCard 外露 —— 门禁要「真读盘取卡 vs 渲染层沙箱取卡」两侧各编译一次逐字节对表
  // v3.4 REQ#2：createFolder 外露（仅供 ai/index.js 注册 GUI 工具，不进 MCP toolDefs）
  // v3.8.7 P1-2 Phase1：本地「相关摘录」推荐引擎（对标 Cubox「相关内容」/ Readwise「similar highlights」）
  //   纯前端/纯本地可跑：基于词重叠（CJK 二元组 + 拉丁词）的 Jaccard 相似度，零外部依赖、零上传。
  function tokenizeZh(text) {
    const toks = [];
    const cjk = String(text == null ? '' : text).match(/[一-鿿]{2,}/g) || [];
    cjk.forEach(function (w) { for (let i = 0; i < w.length - 1; i++) toks.push(w.slice(i, i + 2)); });
    const latin = String(text == null ? '' : text).toLowerCase().match(/[a-z0-9]{2,}/g) || [];
    latin.forEach(function (w) { toks.push(w); });
    return toks;
  }
  function relatedExcerpts(rel, opts) {
    opts = opts || {};
    const topN = opts.topN || 8;
    const minScore = opts.minScore != null ? opts.minScore : 0.02;
    const docs = listDocs() || [];
    const cur = readDoc(rel);
    if (cur == null) return [];
    const curToks = tokenizeZh(cur);
    if (!curToks.length) return [];
    const curSet = {};
    curToks.forEach(function (t) { curSet[t] = (curSet[t] || 0) + 1; });
    const results = [];
    for (let i = 0; i < docs.length; i++) {
      const d = docs[i];
      if (!d || !d.rel || d.rel === rel) continue;
      const txt = readDoc(d.rel);
      if (!txt) continue;
      const toks = tokenizeZh(txt);
      if (!toks.length) continue;
      const set = {};
      toks.forEach(function (t) { set[t] = (set[t] || 0) + 1; });
      const inter = [];
      for (const t in curSet) if (set[t]) inter.push(t);
      if (!inter.length) continue;
      let union = 0;
      for (const t in curSet) union++;
      for (const t in set) if (!curSet[t]) union++;
      const score = inter.length / union; // Jaccard
      if (score < minScore) continue;
      // 共词按在基准文档中的词频排序，取前 6 个
      const shared = inter.slice().sort(function (a, b) { return curSet[b] - curSet[a]; }).slice(0, 6);
      results.push({ rel: d.rel, score: score, shared: shared });
    }
    results.sort(function (a, b) { return b.score - a.score; });
    return results.slice(0, topN);
  }

  return { toolDefs, callTool, listDocs, readDoc, searchDocs, resolveDoc, diaryEntries, ensureDiary, todayISO, findStoryboardCard, getCard, createFolder, importSample, relatedExcerpts, backlinksOf, unresolvedOf, orphanOf, appendSection };
}

// v3.0 批 8c：行动项纯函数另导出（门禁沙箱实跑同一段源码；也便于别处复用同一口径）
// v3.0 批 9b-2（REQ-2507）：生成计划 / 工具侧编译入口另导出 ——
//   门禁要「同一张卡、同一个适配器，工具侧与渲染层各编译一次逐字节对表」，必须能直接调到这两个函数。
module.exports = {
  createGleanTools, meetingActionLine, meetingSectionRange, meetingAppendActions, meetingIsMinutes,
  meetingPromptBody, MEET_PROMPT_LIMIT,
  sbToolApi, sbToolCompile, sbGeneratePlan, sbGenerateText, sbCostNote, sbRefusePlan,
  SB_STYLE_DIR_TOOL, SB_COST_HEAD,
  // v3.42.0（M5.63）：MCP 划线库的限流与文案（门禁 new Function 抽取后真跑同一份源码）
  mkMcpLimit, marksListText, MK_MCP_LIMIT_DEFAULT, MK_MCP_LIMIT_MAX,
  // v3.63.0（需求池 #21 遗留②）：MCP 断链清单的限流与文案（同一份源码真跑）
  unresolvedLimit, unresolvedText, UNRESOLVED_LIMIT_DEFAULT, UNRESOLVED_LIMIT_MAX, UNRESOLVED_LIST_MAX,
  orphanText, ORPHANS_LIST_MAX,
  // v3.81.0（需求池 #3 剩余②）：MCP 反链清单的文案（同一份源码真跑；限流复用 unresolvedLimit）
  backlinksText,
  // v3.86.0（需求池 #3 补充候选收尾）：标题小节追加纯函数（同一份源码真跑；内部复用 links fenceRangesOf）
  appendUnderHeading,
};
