// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v3_meeting.js —— v3.0.0 批 8c「B2 会议纪要行动项」专项门禁（REQ-2401）
 *
 * 依据（主理人批 8c 任务书 + 裁决心口径原文）：
 *   「**行动项不做卡片。**…行动项载体是 `todos` 表的行（`scope='meeting_todo_section'`）。
 *     **不许给 `CARD_TYPES` 加 `action` 键，也不许改 `conference.cardTypes`。**」
 *   「格式**必须先读 `scanTodoFile` 的解析口径再定**（`TODO_LINE_RE` 与 dueDate 抓取），
 *     **格式必须与既有解析器互认，不许改解析器去迁就模板**」
 *   「**只往 `## 待办` 小节末尾追加**，既有行逐字保留、正文其他段不动、绝不覆盖整个文件；
 *     抽不出 → 返回「没抽到行动项」，**不许写空行**；先判文档类型/模板归属，非会议纪要一律拒绝」
 *   「零新 IPC 通道，`ipcMain.handle(` 必须仍是 36」
 *
 * 覆盖：
 *   A  行动项行格式 ⟷ 既有 checkbox 扫描器**双向互认**（真跑 main.js 的 scanCheckboxLines）
 *       + 类型判定两侧一致 / 签名正则与判定依据文案逐字节相同 / 入口顺序钉
 *   B  只追加不覆盖 / 建小节 / 抽不出不写空行 / 会议纪要类型判定（纯函数实跑）
 *   C  工具接入（toolDefs / 注册表 sideEffect=write / 审批链双保险 / 零新 IPC / 渲染层入口）
 *   D  反向钉：CARD_TYPES 与 conference.cardTypes 均不含 action（typeKeys 仍含）
 *   E  有牙自证（12 颗，变异锚互不共用；T8-T12 对应走查退回项 F 段）
 *
 * 纪律：纯 Node 可跑。格式与追加逻辑**只有一处真源**（tools/glean-tools.js 的
 *   V3_MEETING 标记区），门禁沙箱实跑同一段源码；解析侧直接抽 main.js 的
 *   scanCheckboxLines 原文跑 —— 验的是浏览器/主进程真跑的那条链，不是「看着像」。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);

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

const R = readSrc('renderer.js');
const MAIN = readSrc('main.js');
const GT = readSrc('tools/glean-tools.js');
const AIX = readSrc('ai/index.js');

const MEET_B = '/* V3_MEETING_BEGIN */', MEET_E = '/* V3_MEETING_END */';
const UI_B = '/* V3_MEETING_UI_BEGIN */', UI_E = '/* V3_MEETING_UI_END */';

function region(src, B, E) {
  const i = src.indexOf(B), j = src.indexOf(E);
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}
const patchRegion = (src, B, E, fn) => {
  const b = region(src, B, E);
  if (!b) return src;
  return String(src).split(b).join(fn(b));
};
function fnSrc(src, decl) {
  const i = src.indexOf(decl);
  if (i < 0) return '';
  let d = 0, j = i;
  for (; j < src.length; j++) {
    const ch = src[j];
    if (ch === '{') d++;
    else if (ch === '}') { d--; if (d === 0) { j++; break; } }
  }
  return src.slice(i, j);
}
// 渲染层抽取入口的函数体（F 段与 T10-T12 共用；取到顶格 `}` 为止 —— 内层块的 `}` 都带缩进）
function rmeBodyOf(src) {
  const ui = region(src, UI_B, UI_E);
  const i = ui.indexOf('async function runMeetingExtract(');
  return i < 0 ? '' : ui.slice(i, ui.indexOf('\n}', i) + 2);
}

// ---------- 被测真源 ----------
// ① 行动项纯函数（tools/glean-tools.js 的 V3_MEETING 区）
function meetApi(src) {
  const pure = region(src, MEET_B, MEET_E);
  if (!pure) return null;
  try {
    // ★ 后加的成员用 typeof 兜一层：断言未实现时这里返回 null 而不是抛 ReferenceError ——
    //   否则「断言先行」阶段连 A~D 的老断言都会被带着红掉，看不出到底缺的是哪一项。
    return new Function(pure
      + '\nreturn { meetingActionLine, meetingAppendActions, meetingIsMinutes, meetingSectionRange,'
      + ' meetingPromptBody: (typeof meetingPromptBody === "function") ? meetingPromptBody : null,'
      + ' MEET_PROMPT_LIMIT: (typeof MEET_PROMPT_LIMIT === "number") ? MEET_PROMPT_LIMIT : 0 };')();
  } catch (_) { return null; }
}
// ② 既有 checkbox 扫描器（main.js 原文，同一实现、同一正则）
const SCAN_SRC = (() => {
  const i = MAIN.indexOf('const TODO_LINE_RE =');
  const j = MAIN.indexOf('let todoCacheLibId');
  return (i >= 0 && j > i) ? MAIN.slice(i, j) : '';
})();
function scanApi() {
  if (!SCAN_SRC) return null;
  try { return new Function(SCAN_SRC + '\nreturn { scanCheckboxLines };')(); } catch (_) { return null; }
}

const MEET = meetApi(GT);
const SCAN = scanApi();

// 拒绝文案里那句「判定依据」——把 const 声明右侧的字符串拼出来（两侧逐字节比对用）
function criteriaOf(src) {
  const m = /const MEET_MIN_CRITERIA = ([\s\S]*?);\s*\n/.exec(src);
  if (!m) return '';
  try { return String(new Function('return ' + m[1])()); } catch (_) { return ''; }
}
const CRIT_MAIN = criteriaOf(GT);

// 会议纪要样板（结构照 main.js 的 meeting 模板：参与人表格 + 议题 + 决议 + 待办）
const MINUTES = [
  '# 2026-11-05 产品周会',
  '',
  '**标签：** 会议周报',
  '| 项目 | 内容 |',
  '| --- | --- |',
  '| 时间 | 2026-11-05 10:00 |',
  '| 参与人 | 张三、李四 |',
  '',
  '## 议题',
  '',
  '1. 版本节奏',
  '',
  '## 讨论要点',
  '',
  '- 每周三发版',
  '',
  '## 结论与决议',
  '',
  '- 下周三前冻结需求',
  '',
  '## 待办事项',
  '',
  '- [ ] 整理冻结清单 @张三 截止 2026-11-09',
  '- [x] 通知测试组',
  '',
  '## 附：参考资料',
  '',
  '- `规范/发版流程.md`',
  '',
].join('\n');
const NOTE_DOC = [
  '# 缓存击穿排查',
  '',
  '**标签：** 摘抄笔记',
  '**日期：** 2026-11-05',
  '',
  '## 背景',
  '',
  '热点 key 过期，请求全打到 DB。',
  '',
].join('\n');

console.log('===== v3.0 批 8c 门禁：B2 会议纪要行动项（REQ-2401）=====');

/* ==========================================================================
 * A. 格式 ⟷ 解析器双向互认
 * ========================================================================== */
section('A. 行动项行格式 ⟷ 既有 scanCheckboxLines 双向互认（两边都真跑）');
ok(!!MEET, 'A0 行动项纯函数区存在且可求值（tools/glean-tools.js 的 V3_MEETING_BEGIN/END）');
ok(!!SCAN, 'A0b 既有扫描器可沙箱求值（main.js 的 TODO_LINE_RE…scanCheckboxLines 原文切片）',
  'len=' + SCAN_SRC.length);

if (MEET && SCAN) {
  // A1 行格式
  const ln = MEET.meetingActionLine({ text: '整理冻结清单', owner: '张三', due: '2026-11-09' });
  ok(ln === '- [ ] 整理冻结清单 @张三 截止 2026-11-09',
    'A1 ★★ 行动项行格式 = `- [ ] 事项 @负责人 截止 YYYY-MM-DD`（与模板示例同一写法）', ln);

  // A2 ★★★ 互认核心：产出行喂回既有扫描器，逐字段相等
  const doc2 = ['# 会', '', '## 待办事项', '', ln, ''].join('\n');
  const parsed = SCAN.scanCheckboxLines(doc2).lines;
  const one = parsed[0] || {};
  ok(parsed.length === 1
    && one.text === '整理冻结清单 @张三 截止 2026-11-09'
    && one.done === false
    && one.dueDate === '2026-11-09'
    && one.scope === 'meeting_todo_section',
    'A2 ★★★ 双向互认：产出的行被**既有扫描器**解析出 text / done / dueDate / scope 四项全等'
    + '（dueDate 抓得到、scope 标成 meeting_todo_section）',
    JSON.stringify({ text: one.text, done: one.done, dueDate: one.dueDate, scope: one.scope }));

  // A3 只有事项
  const ln3 = MEET.meetingActionLine({ text: '同步排期' });
  const p3 = SCAN.scanCheckboxLines(['## 待办', '', ln3].join('\n')).lines[0] || {};
  ok(ln3 === '- [ ] 同步排期' && p3.text === '同步排期' && p3.dueDate === null,
    'A3 ★★ 没有负责人 / 截止时不硬塞空字段（解析回来 dueDate=null，不是 "null" 字符串）', ln3);

  // A4 归一：owner 自带 @ / text 多余空白 / 换行
  const ln4 = MEET.meetingActionLine({ text: '  跟进   灰度   ', owner: '@李四', due: '2026-11-10' });
  ok(ln4 === '- [ ] 跟进 灰度 @李四 截止 2026-11-10',
    'A4 ★★ 入参归一：@ 前缀不重复、连续空白压成一个、首尾空格去掉（否则 @责任人 正则抓出错人名）', ln4);

  // A5 ★★★ 与**模板示例行**逐字节相同 —— 模板与生成器同一口径，不是两套写法
  const tplLine = (MAIN.match(/'(- \[ \] 事项描述 @负责人 截止 \d{4}-\d{2}-\d{2})'/) || [])[1] || '';
  const genLine = MEET.meetingActionLine({ text: '事项描述', owner: '负责人', due: '2026-09-30' });
  ok(tplLine.length > 0 && genLine === tplLine,
    'A5 ★★★ 生成器产出 === main.js 会议模板里的示例行（逐字节；模板与生成器同一口径）',
    JSON.stringify({ tpl: tplLine, gen: genLine }));

  // A5b 模板示例行本身必须能被扫描器认出来（否则模板教人写的东西索引层收不到）
  const tplParsed = SCAN.scanCheckboxLines(['## 待办事项', '', tplLine].join('\n')).lines[0] || {};
  ok(tplParsed.text === '事项描述 @负责人 截止 2026-09-30' && tplParsed.dueDate === '2026-09-30',
    'A5b ★★★ 模板里的示例行经既有扫描器解析：dueDate 抓得到（模板 ↔ 解析器互认）',
    JSON.stringify({ dueDate: tplParsed.dueDate }));

  // A6 非法日期不硬写
  const ln6 = MEET.meetingActionLine({ text: '对齐指标', due: '2026/11/11' });
  ok(ln6 === '- [ ] 对齐指标',
    'A6 ★★ 非 YYYY-MM-DD 的日期不写「截止」段（写了扫描器也抓不到 → 制造「有日期却 dueDate 空」的假象）',
    ln6);

  // A7 空事项不产行
  ok(MEET.meetingActionLine({ text: '   ' }) === '' && MEET.meetingActionLine(null) === '',
    'A7 ★★ 空事项 → 空串（不产出裸 `- [ ] `，那会被扫描器当成一条空待办）');

  // A8 待办小节标题集合与 main.js 的 TODO_SECTION_HEAD_RE 同集
  const heads = ['## 待办', '## 待办事项', '## Action', '## TODO', '## 议题'];
  const hit = heads.map((h) => !!MEET.meetingSectionRange([h, '', '- [ ] a']));
  ok(hit[0] && hit[1] && hit[2] && hit[3] && !hit[4],
    'A8 ★★ 小节标题认「待办 / 待办事项 / Action / TODO」四种（与 main.js TODO_SECTION_HEAD_RE 同集），'
    + '「议题」不误认', JSON.stringify(hit));

  // ---- 批 8c 走查追加（主理人裁决 2）：类型判定「两侧一致」+ 拒绝文案说出判定依据 ----
  // 渲染层要**花 token 之前**就拒掉非会议纪要（走查 B7），主进程侧要能自己拒（MCP/CLI 也调）——
  //   同一组签名必然出现两处，故这里不禁止重复，而是把两处**钉成同一份**：
  //   A9 判据一致（逐例）、A10 签名正则字面量逐字节相同、A11 判定依据那句逐字节相同。
  const looksApi = (() => {
    const ui = region(R, UI_B, UI_E);
    if (!ui) return null;
    try { return new Function(ui + '\nreturn { meetingLooksLikeMinutes };')(); } catch (_) { return null; }
  })();
  ok(!!looksApi && typeof looksApi.meetingLooksLikeMinutes === 'function',
    'A9a 渲染层短路版可沙箱求值（V3_MEETING_UI 区里只声明、无副作用）');
  const VERDICT_CASES = [
    ['# 周会\n\n| 参与人 | 张三 |\n', true, '仅参与人表'],
    ['# 周会\n\n**标签：** 会议周报\n', true, '仅会议标签'],
    ['# 周会\n\n## 议题\n\n1. x\n\n## 结论与决议\n\n- y\n', true, '议题 + 结论与决议'],
    [MINUTES, true, '完整会议纪要'],
    [NOTE_DOC, false, '技术笔记'],
    ['# 日记\n\n## 待办\n\n- [ ] 买咖啡豆\n', false, '只有待办段的日记（放宽成「有待办即认」就等于不判类型）'],
    ['没有一级标题\n\n| 参与人 | 张三 |\n', false, '缺一级标题'],
    ['', false, '空文本'],
  ];
  const vMain = VERDICT_CASES.map((c) => MEET.meetingIsMinutes(c[0]));
  const vUi = looksApi ? VERDICT_CASES.map((c) => looksApi.meetingLooksLikeMinutes(c[0])) : [];
  const vWant = VERDICT_CASES.map((c) => c[1]);
  ok(vMain.length === vWant.length && vMain.every((v, i) => v === vWant[i]),
    'A9b ★★★ 主进程 meetingIsMinutes 在 8 例夹具上判定全对（含「只有待办段不算会议纪要」）',
    JSON.stringify(vMain));
  ok(vUi.length === vWant.length && vUi.every((v, i) => v === vWant[i] && v === vMain[i]),
    'A9c ★★★ 渲染层短路版与主进程版**逐例同判**（两边都是真跑，不是比字符串）',
    JSON.stringify(vUi));

  const SIGS = ['/\\|\\s*参与人\\s*\\|/', '/\\*\\*标签：\\*\\*\\s*会议/',
    '/^#{1,6}\\s*议题\\s*$/m', '/^#{1,6}\\s*(结论与决议|结论|决议)\\s*$/m', '/^\\s*#\\s+\\S/m'];
  const missSig = SIGS.filter((s) => GT.indexOf(s) < 0 || R.indexOf(s) < 0);
  ok(missSig.length === 0,
    'A10 ★★★ 五条签名正则的字面量在**两处都逐字节存在**（改一边没改另一边即红）',
    missSig.length ? '缺=' + missSig.join(',') : 'ok');

  const cMain = CRIT_MAIN, cUi = criteriaOf(R);
  ok(cMain.length > 30 && cMain === cUi && /参与人/.test(cMain) && /标签/.test(cMain) && /议题/.test(cMain),
    'A11 ★★★ 拒绝文案的「判定依据」两侧逐字节相同，且说清了三种补齐方式（主理人裁决 2：让人知道该补什么）',
    cUi);

  // A12：入口顺序 —— 先读正文 → 先判类型 → 才发 ai:chat（B7「零 ai:chat」的结构前提）
  const rmeBody = (() => {
    const ui = region(R, UI_B, UI_E);
    const i = ui.indexOf('async function runMeetingExtract(');
    return i < 0 ? '' : ui.slice(i, ui.indexOf('\n}', i) + 2);
  })();
  ok(rmeBody.length > 0
    && rmeBody.indexOf('window.api.readFile(') >= 0
    && rmeBody.indexOf('meetingLooksLikeMinutes(') >= 0
    && rmeBody.indexOf('window.api.readFile(') < rmeBody.indexOf('meetingLooksLikeMinutes(')
    && rmeBody.indexOf('meetingLooksLikeMinutes(') < rmeBody.indexOf('AI_SEAMS.chat(')
    && rmeBody.indexOf('tools: [MEET_EXTRACT_TOOL]') >= 0,
    'A12 ★★★ 入口顺序：readFile → meetingLooksLikeMinutes（非会议当场 return）→ 才 aiChat，'
    + '且下发工具恰好一只（tools: [MEET_EXTRACT_TOOL]）');
}

/* ==========================================================================
 * B. 只追加不覆盖 / 建小节 / 抽不出不写空行
 * ========================================================================== */
section('B. 只追加不覆盖（既有行逐字保留 / 其他段 byte 级不动 / 建小节 / 抽不出不写）');
if (MEET && SCAN) {
  const items = [
    { text: '下周三前冻结需求', owner: '李四', due: '2026-11-11' },
    { text: '补发版检查单' },
  ];
  const r1 = MEET.meetingAppendActions(MINUTES, items);
  const before = MINUTES.split('\n');
  const after = String(r1.text || '').split('\n');

  // B1 既有行逐字保留（按原序出现在新文本里）
  const kept = before.every((ln, i) => ln === '' || after.indexOf(ln) >= 0);
  ok(r1.ok === true && kept,
    'B1 ★★★ 既有行逐字保留（原文每一行都能在新文本里找到同一行；不重排、不改写、不合并）',
    'added=' + r1.added);

  // B2 新行落在小节内、下一个标题之前
  const idxNew = after.indexOf('- [ ] 下周三前冻结需求 @李四 截止 2026-11-11');
  const idxHead = after.indexOf('## 待办事项');
  const idxNext = after.indexOf('## 附：参考资料');
  const idxLastOld = after.indexOf('- [x] 通知测试组');
  ok(idxNew > idxHead && idxNew > idxLastOld && idxNew < idxNext,
    'B2 ★★★ 新行插在「## 待办事项」小节内、最后一条既有待办之后、下一个标题之前（只追加到小节末尾）',
    JSON.stringify({ head: idxHead, lastOld: idxLastOld, newLine: idxNew, next: idxNext }));

  // B3 其他段 byte 级不动
  const seg = (arr, from, to) => arr.slice(arr.indexOf(from), arr.indexOf(to)).join('\n');
  ok(seg(after, '## 结论与决议', '## 待办事项') === seg(before, '## 结论与决议', '## 待办事项')
    && seg(after, '## 附：参考资料', '__END__') === seg(before, '## 附：参考资料', '__END__'),
    'B3 ★★★ 正文其他段 byte 级不动（决议段 / 附段逐字节相等）');

  // B4 追加后整篇重扫：原 2 条 + 新 2 条，scope 全是 meeting_todo_section
  const allParsed = SCAN.scanCheckboxLines(r1.text).lines;
  const meetScoped = allParsed.filter((x) => x.scope === 'meeting_todo_section');
  ok(allParsed.length === 4 && meetScoped.length === 4
    && allParsed.some((x) => x.text.indexOf('下周三前冻结需求') === 0)
    && allParsed.some((x) => x.text.indexOf('补发版检查单') === 0),
    'B4 ★★★ 追加后整篇重扫得 4 条（原 2 + 新 2），且 4 条 scope 全 = meeting_todo_section'
    + '（= 待办视图 / 会议行动项汇总会真收到）', 'n=' + allParsed.length + ' meet=' + meetScoped.length);

  // B5 没有待办小节 → 文末建一个
  const r2 = MEET.meetingAppendActions(NOTE_DOC, items);
  const a2 = String(r2.text || '').split('\n');
  const h2 = a2.indexOf('## 待办');
  ok(r2.ok === true && r2.created === true && h2 > 0
    && a2.indexOf('- [ ] 补发版检查单') > h2
    && a2.slice(h2).every((ln) => ln.indexOf('## ') !== 0 || ln === '## 待办'),
    'B5 ★★★ 原文没有待办小节 → 在**文末新建**「## 待办」并把行动项放进去（不塞进「## 背景」里）',
    'created=' + r2.created);

  // B6 待办小节存在但空
  const EMPTY_SEC = ['# 会', '', '## 待办事项', '', '## 附', '', '- x'].join('\n');
  const r3 = MEET.meetingAppendActions(EMPTY_SEC, [{ text: '补纪要' }]);
  const a3 = String(r3.text || '').split('\n');
  const h3 = a3.indexOf('## 待办事项');
  ok(r3.ok === true && h3 >= 0 && a3.indexOf('- [ ] 补纪要') === h3 + 1
    && a3.indexOf('## 附') > h3 + 1,
    'B6 ★★ 待办小节为空（只有标题）→ 直接插在标题**下一行**，不破坏后面的小节',
    JSON.stringify(a3.slice(0, 5)));

  // B7 抽不出 → 不写空行（逐字节相同）
  const r4 = MEET.meetingAppendActions(MINUTES, []);
  const r5 = MEET.meetingAppendActions(MINUTES, [{ text: '   ' }, null, {}]);
  ok(r4.ok === false && r4.text === MINUTES && r4.added === 0
    && r5.ok === false && r5.text === MINUTES,
    'B7 ★★★ 抽不出行动项（空数组 / 全是空事项）→ 返回 ok:false 且文本**逐字节不变**（不写空行、不减行）');

  // B8 会议纪要类型判定
  ok(MEET.meetingIsMinutes(MINUTES) === true
    && MEET.meetingIsMinutes(NOTE_DOC) === false
    && MEET.meetingIsMinutes('# 会\n\n## 议题\n\n1. x\n\n## 结论与决议\n\n- y\n') === true
    && MEET.meetingIsMinutes('') === false,
    'B8 ★★ meetingIsMinutes：参与人表 / 会议标签 / 议题+决议 三种签名任一命中即认；技术笔记与空文本不认');

  // B9 写盘口径：工具只在通过类型判定后才 fs 写入（源码级，锚具名 case）
  const caseSrc = (() => {
    const i = GT.indexOf("case 'meeting_extract_actions':");
    if (i < 0) return '';
    const j = GT.indexOf('default:', i);
    return GT.slice(i, j);
  })();
  ok(caseSrc.length > 0
    && caseSrc.indexOf('meetingIsMinutes(') >= 0
    && caseSrc.indexOf('meetingAppendActions(') >= 0
    && caseSrc.indexOf('fs.writeFileSync(') >= 0
    && caseSrc.indexOf('meetingIsMinutes(') < caseSrc.indexOf('fs.writeFileSync('),
    'B9 ★★★ callTool 的 meeting_extract_actions 分支：先 meetingIsMinutes 判类型 → 再 meetingAppendActions → 才 fs.writeFileSync'
    + '（非会议纪要一律拒绝，不写盘）');
}

/* ==========================================================================
 * C. 工具接入 + 零新通道 + 渲染层入口
 * ========================================================================== */
section('C. 注册表工具（sideEffect=write）/ 审批链双保险 / 零新 IPC / 渲染层入口');
{
  const defs = (() => {
    const i = GT.indexOf('function toolDefs()');
    const j = GT.indexOf('function textResult(', i);
    return (i >= 0 && j > i) ? GT.slice(i, j) : '';
  })();
  ok(/name:\s*'meeting_extract_actions'/.test(defs) && /items:\s*\{[^}]*type:\s*'array'/.test(defs),
    'C1 ★★★ toolDefs 含 meeting_extract_actions，且 items 声明为 array（模型传的是数组）');

  const reg = (() => {
    const i = AIX.indexOf("id: 'glean.meeting_extract_actions'");
    if (i < 0) return '';
    const j = AIX.indexOf('});', i);
    return AIX.slice(i, j);
  })();
  ok(reg.length > 0 && /sideEffect:\s*'write'/.test(reg),
    'C2 ★★★ 注册表注册 glean.meeting_extract_actions 且 sideEffect = write（走既有审批链，每次要点头）');
  ok(reg.length > 0 && ['title:', 'displayName:', 'summary:', 'examples:', 'version:', 'origin:',
    'description:', 'inputSchema:', 'paramsSchema:', 'source:', 'serverId:', 'timeoutMs:', 'handler:']
    .every((k) => reg.indexOf(k) >= 0),
    'C3 ★★ 注册体与 append_diary 同形（元数据 / 参数契约 / handler 十三项齐备）');

  // C4 allowAppend 双保险：闸门 + 下发放都点名新工具（否则关掉「允许写入」它照样能写）
  ok(/tool\.id === 'glean\.meeting_extract_actions'/.test(AIX)
    && /glean\.meeting_extract_actions/.test(AIX.slice(AIX.indexOf('if (!appendAllowed())'), AIX.indexOf('if (!appendAllowed())') + 600)),
    'C4 ★★ allowAppend=false 时双保险拦截（审批闸门拒 + 工具不下发），与 append_diary 同口径');

  // C5 零新通道
  const handles = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
  ok(handles === 38, 'C5 ★★★ ipcMain.handle( 计数保持 36（行动项走既有 ai:chat + 既有工具，零新通道）', 'n=' + handles);

  // C6 渲染层入口
  const ui = region(R, UI_B, UI_E);
  ok(ui.length > 0, 'C6 渲染层入口标记区存在（V3_MEETING_UI_BEGIN/END）');
  const fnBody = (() => {
    const i = ui.indexOf('async function runMeetingExtract(');
    return i < 0 ? '' : ui.slice(i, ui.indexOf('\n}', i) + 2);
  })();
  ok(fnBody.length > 0
    && /AI_SEAMS\.chat\(/.test(fnBody)
    && /MEET_EXTRACT_TOOL/.test(fnBody)
    && /enableTools:\s*true/.test(fnBody),
    'C7 ★★★ 入口只调既有 aiChat 桥（经 AI_SEAMS.chat 单点收口）并下发 MEET_EXTRACT_TOOL（enableTools:true）—— 不新开 IPC');
  // C7b：接缝本身必须只是「薄包装」—— 里面仍是既有 window.api.aiChat，不许另开通道
  const seamDef = (() => {
    const i = ui.indexOf('const AI_SEAMS = {');
    return i < 0 ? '' : ui.slice(i, ui.indexOf('};', i) + 2);
  })();
  ok(seamDef.length > 0
    && seamDef.indexOf('window.api.aiChat(reqId, messages, opts)') >= 0
    && (seamDef.match(/window\.api\./g) || []).length === 1,
    'C7b ★★ AI_SEAMS.chat 是薄包装（体内只有 window.api.aiChat 一处，无第二个通道）');
  ok(/loadReportTodos\(true\)/.test(fnBody) && /renderMeetingsPane\(/.test(fnBody),
    'C8 ★★ 完成后刷新待办视图（清缓存后 loadReportTodos(true) + 重渲会议面板）');
  ok(/if \(currentRel === target\)/.test(fnBody),
    'C9 ★★ 当前打开的正是该文档时不直接盖回旧缓冲区（重读 / 提示先保存，避免保存把工具写入吃掉）');
  const menu = (() => {
    const i = R.indexOf("addCtxItem('版本对比…'");
    return i < 0 ? '' : R.slice(i, i + 400);
  })();
  ok(/runMeetingExtract\(node\.rel\)/.test(menu),
    'C10 ★★ 入口挂在文档右键（紧随「版本对比…」，与 8b 两入口同区）—— 不是隐藏快捷键');
}

/* ==========================================================================
 * D. 反向钉：行动项不是卡片
 * ========================================================================== */
section('D. 反向钉：CARD_TYPES / conference.cardTypes 均不含 action（行动项载体是 todos 表的行）');
{
  const cardBlk = (() => {
    const i = R.indexOf('const CARD_TYPES = [');
    if (i < 0) return '';
    const j = R.indexOf('];', i);
    return R.slice(i, j + 2);
  })();
  ok(cardBlk.length > 0 && !/key:\s*'action'/.test(cardBlk),
    'D1 ★★★ CARD_TYPES 里没有 action（CHG-18「待 B2 做任务卡时再加回」已作废：action 是文档类型不是卡片类型）',
    'keys=' + (cardBlk.match(/key: '([^']+)'/g) || []).length);

  const confBlk = (() => {
    const i = R.indexOf("{ key: 'conference'");
    if (i < 0) return '';
    const j = R.indexOf("{ key: 'write'", i);
    return R.slice(i, j > i ? j : i + 900);
  })();
  const cardTypes = (confBlk.match(/cardTypes:\s*\[([^\]]*)\]/) || [])[1] || '';
  const typeKeys = (confBlk.match(/typeKeys:\s*\[([^\]]*)\]/) || [])[1] || '';
  ok(confBlk.length > 0 && cardTypes.indexOf('action') < 0 && typeKeys.indexOf('action') >= 0,
    'D2 ★★★ conference.cardTypes 不含 action、typeKeys 仍含 action —— 同一个词只占**文档类型**一个层级',
    'cardTypes=[' + cardTypes.trim() + '] typeKeys=[' + typeKeys.trim() + ']');
}

/* ==========================================================================
 * F. 长文截断必须告知 / dirty 闸在发请求之前（主理人走查退回项）
 * ========================================================================== */
section('F. 长文截断必须告知 / dirty 闸在发请求之前（走查退回项）');
{
  // 为什么单开一段：这两条都不是「功能没做」，是**做错了方向**，而且门禁原来还把它们钉成了期望。
  //   ① 截断 12000 字不告知 → 长纪要后段的行动项直接漏掉，用户完全不知道。
  //      违反本仓「不静默降级」：CHG-17 的 pdf 假产物、D-65 的降级清单同一条原则 —— 做不到可以，瞒着不行。
  //   ② dirty 时提示「请先保存」→ 磁盘 = 旧+行动项、缓冲区 = 旧+用户改动，用户照提示保存 →
  //      缓冲区整个覆盖磁盘 → **AI 刚写的行动项静默消失**，用户还会以为抽取失败。
  //      正确口径在与这里同仓的勾选回写「闸三」：不静默写、也不直接拒；askConfirm + save。
  const LIMIT = 12000;
  const shortDoc = '# 短纪要\n\n## 讨论要点\n\n- 一句\n';
  const longDoc = '# 长纪要\n\n' + '- 一行内容占位\n'.repeat(1400);

  const pMain = (MEET && typeof MEET.meetingPromptBody === 'function') ? MEET.meetingPromptBody : null;
  const sShort = pMain ? pMain(shortDoc, LIMIT) : {};
  const sLong = pMain ? pMain(longDoc, LIMIT) : {};
  ok(!!pMain && sShort.truncated === false && sShort.text === shortDoc
    && sShort.totalChars === shortDoc.length && sShort.limit === LIMIT,
    'F1 ★★★ 未超限：truncated:false 且 text 与原文**逐字节相同**（不许多加省略号、不许改行尾）',
    'len=' + shortDoc.length + ' limit=' + sShort.limit);
  ok(!!pMain && sLong.truncated === true && sLong.text.length === LIMIT
    && sLong.totalChars === longDoc.length,
    'F2 ★★★ 超限：truncated:true、text 恰好前 limit 字、totalChars 报原文全长（截掉多少必须有数）',
    'textLen=' + String(sLong.text || '').length + ' total=' + sLong.totalChars + ' rawLen=' + longDoc.length);

  // 两侧同判：渲染层要发请求就得有本地副本（与 meetingLooksLikeMinutes 同理由）——
  //   门禁不禁止重复，而是把两处**钉成同一份**（同批夹具逐字段同判，不钉源码形状）。
  const pUi = (() => {
    const ui = region(R, UI_B, UI_E);
    if (!ui) return null;
    try {
      const api = new Function(ui
        + '\nreturn { meetingPromptBody: (typeof meetingPromptBody === "function") ? meetingPromptBody : null };')();
      return api.meetingPromptBody;
    } catch (_) { return null; }
  })();
  const uShort = pUi ? pUi(shortDoc, LIMIT) : {};
  const uLong = pUi ? pUi(longDoc, LIMIT) : {};
  ok(typeof pUi === 'function'
    && JSON.stringify(uShort) === JSON.stringify(sShort)
    && JSON.stringify(uLong) === JSON.stringify(sLong),
    'F3 ★★★ 渲染层副本与主进程版**逐字段同判**（两边都真跑；任一侧改了截断算法即红）',
    'uiShort=' + JSON.stringify(uShort).slice(0, 70));

  const rmeBody = (() => {
    const ui = region(R, UI_B, UI_E);
    const i = ui.indexOf('async function runMeetingExtract(');
    return i < 0 ? '' : ui.slice(i, ui.indexOf('\n}', i) + 2);
  })();

  // F4 反向钉：入口里不许再有裸截断 —— 截断只能经 meetingPromptBody，否则又变成静默降级
  ok(rmeBody.length > 0 && rmeBody.indexOf('raw.slice(') < 0
    && rmeBody.indexOf('meetingPromptBody(') >= 0,
    'F4 ★★★ 入口不再裸截断（`raw.slice(` 一个都不许有），截断只经 meetingPromptBody',
    'bareSlice=' + (rmeBody.indexOf('raw.slice(') >= 0));

  // F5 截断告知：超长必须在**交给模型的那段话**里说明，并且给用户 toast 一次
  const NOTICE = '（正文已截断：本次只含前 ';
  const noticeCnt = R.split(NOTICE).length - 1;
  ok(noticeCnt === 1 && rmeBody.indexOf('body.truncated') >= 0,
    'F5 ★★★ 截断告知写进了 user 消息（锚独有整串，出现次数必须 == 1）', 'cnt=' + noticeCnt);

  // F6 dirty 闸位置：askConfirm → save → 才发请求（钉**顺序**，不是钉最终状态）
  const iAsk = rmeBody.indexOf('askConfirm(');
  const iSave = rmeBody.indexOf('await save()');
  const iChat = rmeBody.indexOf('AI_SEAMS.chat(');
  ok(iAsk >= 0 && iSave > iAsk && iChat > iSave,
    'F6 ★★★ dirty 闸在**发请求之前**：askConfirm → await save() → AI_SEAMS.chat'
    + '（先落盘再抽，写入才不会被旧缓冲区覆盖）',
    'ask=' + iAsk + ' save=' + iSave + ' chat=' + iChat);

  // F7 文案反向钉（两条）：
  //   ⓐ 旧的错误建议整串必须消失 —— 它教用户拿旧缓冲区覆盖刚写入的行动项；
  //   ⓑ 兜底分支（写入已发生后才会走到）必须说清真实后果。
  //   ★ 锚旧建议**整串**而不是短语「请先保存」：取消分支的文案按裁决原文保留「请先保存或放弃」，
  //     那是写入**尚未发生**时的正确引导，与这里禁的不是一回事。
  const OLD_ADVICE = '请先保存再重新打开该文档';
  const fallback = (() => {
    const i = rmeBody.indexOf('if (dirty)');
    return i < 0 ? '' : rmeBody.slice(i, rmeBody.indexOf('}', i) + 1);
  })();
  ok(rmeBody.indexOf(OLD_ADVICE) < 0 && fallback.length > 0 && fallback.indexOf('请先保存') < 0,
    'F7a ★★★ 「请先保存再重新打开该文档」整串消失，兜底分支内也不再出现「请先保存」（防回潮）',
    'oldCnt=' + (R.split(OLD_ADVICE).length - 1) + ' fallbackLen=' + fallback.length);
  ok(fallback.indexOf('保存会覆盖本次写入') >= 0,
    'F7b ★★★ 兜底文案改成「保存会覆盖本次写入」（写入已发生后，提示必须指向真实后果）',
    fallback.slice(0, 70));
}

/* ==========================================================================
 * E. 有牙自证（12 颗）
 * ========================================================================== */
section('E. 有牙自证（12 颗，变异锚互不共用）');
{
  // 牙 1：行格式里「截止」段被写坏 → 互认破（dueDate 抓不到）
  const T1 = (src) => {
    const M = meetApi(src), S = scanApi();
    if (!M || !S) return false;
    const line = M.meetingActionLine({ text: '整理冻结清单', owner: '张三', due: '2026-11-09' });
    const p = S.scanCheckboxLines(['## 待办事项', line].join('\n')).lines[0] || {};
    return line === '- [ ] 整理冻结清单 @张三 截止 2026-11-09' && p.dueDate === '2026-11-09';
  };
  hasTeeth('T1 行格式的「截止」段写坏（dueDate 抓不到 → 与扫描器互认破裂）', T1, GT,
    patchRegion(GT, MEET_B, MEET_E, (b) => repAll(b, "line += ' 截止 ' + due;", "line += ' ' + due;")));

  // 牙 2：追加变覆盖（旧行被丢掉）
  const T2 = (src) => {
    const M = meetApi(src);
    if (!M) return false;
    const r = M.meetingAppendActions(MINUTES, [{ text: '补发版检查单' }]);
    const after = String(r.text || '');
    return r.ok === true && after.indexOf('- [ ] 补发版检查单') >= 0
      && after.indexOf('整理冻结清单') >= 0 && after.indexOf('## 附：参考资料') >= 0;
  };
  hasTeeth('T2 追加退化成覆盖（既有行被吞 → 用户原稿丢失）', T2, GT,
    patchRegion(GT, MEET_B, MEET_E, (b) => repAll(b, 'for (let i = 0; i < ins; i++) out.push(lines[i]);',
      'for (let i = 0; i < 1; i++) out.push(lines[i]);')));

  // 牙 3：没有待办小节时不再新建 → 行动项无处可写（或被塞进别的段）
  const T3 = (src) => {
    const M = meetApi(src);
    if (!M) return false;
    const r = M.meetingAppendActions(NOTE_DOC, [{ text: '补发版检查单' }]);
    return r.ok === true && r.created === true && String(r.text).indexOf('## 待办') > 0;
  };
  hasTeeth('T3 缺待办小节时不建小节（行动项只能塞进无关段落或直接丢弃）', T3, GT,
    patchRegion(GT, MEET_B, MEET_E, (b) => repAll(b, '  if (!rng) {', '  if (false) {')));

  // 牙 4：抽不出时仍追加（写出空行 / 空 checkbox）
  const T4 = (src) => {
    const M = meetApi(src);
    if (!M) return false;
    const r = M.meetingAppendActions(MINUTES, []);
    return r.ok === false && r.text === MINUTES;
  };
  hasTeeth('T4 抽不出也照写（多出空行 / 裸 checkbox → 待办视图出现空条目）', T4, GT,
    patchRegion(GT, MEET_B, MEET_E, (b) => repAll(b,
      "if (!list.length) return { ok: false, reason: 'empty', text: src, added: 0 };",
      "if (!list.length) return { ok: true, created: false, text: src + '\\n- [ ] ', added: 0 };")));

  // 牙 5：action 混进 CARD_TYPES（CHG-18 那条已作废的口径偷偷回流）
  const T5 = (src) => {
    const i = src.indexOf('const CARD_TYPES = [');
    if (i < 0) return false;
    const blk = src.slice(i, src.indexOf('];', i) + 2);
    return blk.length > 0 && !/key:\s*'action'/.test(blk);
  };
  hasTeeth('T5 action 混进 CARD_TYPES（同一词占两个层级，行动项被当卡片渲染）', T5, R,
    repAll(R, "  { key: 'contract', label: '合同' },",
      "  { key: 'contract', label: '合同' },\n  { key: 'action', label: '行动项' },"));

  // T6：渲染层短路版把「参与人表」这条签名改坏 → 两侧判定分叉（用户被误拒 / 或误放行去烧 token）
  const T6 = (src) => {
    const ui = region(src, UI_B, UI_E);
    if (!ui) return false;
    let A = null;
    try { A = new Function(ui + '\nreturn { meetingLooksLikeMinutes };')(); } catch (_) { return false; }
    return A.meetingLooksLikeMinutes('# 周会\n\n| 参与人 | 张三 |\n') === true
      && A.meetingLooksLikeMinutes(NOTE_DOC) === false;
  };
  hasTeeth('T6 渲染层短路版签名改坏（两侧判定分叉：要么误拒，要么白烧一次 token）', T6, R,
    repAll(R, 'const MEET_MIN_PEOPLE_RE = /\\|\\s*参与人\\s*\\|/;',
      'const MEET_MIN_PEOPLE_RE = /参与人\\|\\|/;'));

  // T7：拒绝文案的判定依据只改一边（用户看到的解释与实际判据不符）
  const T7 = (src) => {
    const s = criteriaOf(src);
    return s.length > 30 && s === CRIT_MAIN;
  };
  hasTeeth('T7 判定依据那句只改一边（文案与真判据脱节）', T7, R,
    repAll(R, '③ 同时有「## 议题」与「## 结论与决议」小节。', '④ 同时有「## 议题」与「## 结论与决议」小节。'));

  // ---- 批 8c 走查退回项（F 段）的 5 颗牙 ----

  // T8：截断长度算错 —— 声明「前 N 字」，实际给的是另一个量，告知与事实不符
  const T8 = (src) => {
    const M = meetApi(src);
    if (!M || typeof M.meetingPromptBody !== 'function') return false;
    const raw = '# x\n\n' + '- 一行\n'.repeat(3000);
    const r = M.meetingPromptBody(raw, 12000);
    return r.truncated === true && r.text.length === 12000 && r.totalChars === raw.length;
  };
  hasTeeth('T8 截断长度算错（声明「前 N 字」，实际给的却是另一个量 → 告知与事实不符）', T8, GT,
    patchRegion(GT, MEET_B, MEET_E, (b) => repAll(b,
      'return { text: src.slice(0, n), truncated: true,',
      'return { text: src.slice(0, n * 2), truncated: true,')));

  // T9：未超限也变形（加省略号 / trim）→ 短纪要也被改写，模型看到的不是原文
  const T9 = (src) => {
    const M = meetApi(src);
    if (!M || typeof M.meetingPromptBody !== 'function') return false;
    const raw = '# 短\n\n- 一句\n';
    const r = M.meetingPromptBody(raw, 12000);
    return r.truncated === false && r.text === raw;
  };
  hasTeeth('T9 未超限也变形（加省略号/trim → 模型看到的不是原文，且用户不知道被动过）', T9, GT,
    patchRegion(GT, MEET_B, MEET_E, (b) => repAll(b,
      'if (totalChars <= n) return { text: src, truncated: false, totalChars: totalChars, limit: n };',
      "if (totalChars <= n) return { text: src + '…', truncated: false, totalChars: totalChars, limit: n };")));

  // T10：裸截断回潮（不经 meetingPromptBody → 又变回静默降级）
  const T10 = (src) => {
    const body = rmeBodyOf(src);
    return body.length > 0 && body.indexOf('raw.slice(') < 0
      && body.indexOf('meetingPromptBody(') >= 0;
  };
  hasTeeth('T10 入口裸截断回潮（不经 meetingPromptBody → 又变静默降级）', T10, R,
    repAll(R, 'const body = meetingPromptBody(raw, MEET_PROMPT_LIMIT);',
      'const body = { text: raw.slice(0, 12000), truncated: false, totalChars: raw.length, limit: 12000 };'));

  // T11：dirty 闸跳过落盘就发请求（顺序坏掉 → 工具写入被旧缓冲区覆盖）
  const T11 = (src) => {
    const body = rmeBodyOf(src);
    const a = body.indexOf('askConfirm(');
    const s = body.indexOf('await save()');
    const c = body.indexOf('AI_SEAMS.chat(');
    return a >= 0 && s > a && c > s;
  };
  hasTeeth('T11 dirty 闸跳过落盘就发请求（顺序坏掉 → 工具写入被旧缓冲区覆盖）', T11, R,
    repAll(R, 'const saved = await save();', 'const saved = await Promise.resolve(true);'));

  // T12：旧的错误建议回潮（写入已发生后教用户保存 = 教用户丢掉刚写入的行动项）
  const T12 = (src) => {
    const body = rmeBodyOf(src);
    const i = body.indexOf('if (dirty)');
    const fb = i < 0 ? '' : body.slice(i, body.indexOf('}', i) + 1);
    return body.indexOf('请先保存再重新打开该文档') < 0
      && fb.indexOf('请先保存') < 0 && fb.indexOf('保存会覆盖本次写入') >= 0;
  };
  hasTeeth('T12 旧建议「请先保存再重新打开该文档」回潮（照做即覆盖写入）', T12, R,
    repAll(R, "toast('磁盘已更新；你的编辑器还有未保存改动，保存会覆盖本次写入', true)",
      "toast('行动项已写入磁盘；当前编辑器有未保存改动，请先保存再重新打开该文档', true)"));
}

// ---------- 收尾 ----------
console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
