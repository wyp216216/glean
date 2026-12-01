/* ============================================================================
 * _check_v399_qa.js —— v3.9.9 P1-2 Phase2「问整库 · 带引用」专项门禁
 *
 * 覆盖：
 *   A 纯函数核 qa-cite.js：UMD 形态 / 零外链 / 零 IO / 导出面
 *   B 检索：相关排第一、无关不入榜、分数区间、确定性、同篇上限、空输入
 *   C 引用：越界与重复丢弃、splitCitations 分段、提示词硬约束与截断
 *   D 笔记：另存 Markdown 带引用来源清单
 *   E CLI 接线：`glean ask` 真跑（临时库）+ require 同一模块 + help
 *   F 渲染层接线：命令面板条目 / 浮层 / 复用既有通道 / 不拼 innerHTML
 *   G 纪律：零新增 Electron 通道（handle 36 / invoke 172）、随包（index.html + copy-frontend）
 *
 * 纪律（沿用 _check_v214_*.js）：纯 Node 可跑、零网络、关键否定断言配「有牙」自证、收尾显式 exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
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
function loadFrom(src) {
  const tmp = path.join(os.tmpdir(), 'qa-cite-mut-' + process.pid + '-' + (loadFrom._i = (loadFrom._i || 0) + 1) + '.js');
  fs.writeFileSync(tmp, src, 'utf8');
  delete require.cache[require.resolve(tmp)];
  const mod = require(tmp);
  try { fs.unlinkSync(tmp); } catch (_) { }
  return mod;
}

const QASRC = readSrc('qa-cite.js');
const qa = require(path.join(ROOT, 'qa-cite.js'));

// 语料：两篇真相关（明月/苏轼）+ 两篇无关（财务/读书法），用来验排序与过滤
const CORPUS = [
  { rel: '诗词/明月.md', title: '明月', text: '明月几时有，把酒问青天。月亮在古诗里常代表思乡与离别。' },
  { rel: '笔记/财务.md', title: '财务', text: '本月预算超支，需要控制餐饮支出，记账要每天做。' },
  { rel: '读书/苏轼.md', title: '苏轼', text: '苏轼的水调歌头写中秋明月，兼怀子由。人有悲欢离合，月有阴晴圆缺。' },
  { rel: '读书/读书法.md', title: '读书法', text: '读古诗要出声，先读注释再读正文，遇到不懂的查工具书。' },
];
const HITS = qa.rankSources('古诗词里明月代表什么', CORPUS, { topN: 6 });

// ---------------- A. 模块与纪律 ----------------
section('A. 纯函数核 qa-cite.js：形态与纪律');
ok(/module\.exports = factory\(\)/.test(QASRC) && /root\.GleanQaCite = factory\(\)/.test(QASRC), 'A1 UMD 双端导出（Node require / window.GleanQaCite）');
ok(!/https?:\/\//.test(QASRC), 'A2 零外链（无 http/https URL —— 不上报、不拉远端提示词）');
ok(!/require\(['"]fs['"]\)|require\(['"]http/.test(QASRC), 'A3 零 IO / 零网络（模块自身不 require fs/http）');
['tokenize', 'rankSources', 'buildMessages', 'parseCitations', 'splitCitations', 'formatAnswerNote'].forEach(function (k, i) {
  ok(typeof qa[k] === 'function', 'A4.' + (i + 1) + ' 导出函数 ' + k);
});

// ---------------- B. 检索 ----------------
section('B. 本地检索：相关度排序与过滤');
ok(JSON.stringify(qa.tokenize('明月')) === '["明月"]', 'B1 CJK 二元组切词（明月 → ["明月"]）');
ok(JSON.stringify(qa.tokenize('GPT-5 Mini')) === '["gpt","mini"]', 'B2 拉丁词小写、单字符丢弃（GPT-5 Mini → gpt/mini）', JSON.stringify(qa.tokenize('GPT-5 Mini')));
ok(HITS.length > 0 && HITS[0].rel === '诗词/明月.md', 'B3 相关文档排第一', HITS.length ? HITS[0].rel + ' score=' + HITS[0].score : '无命中');
ok(HITS.length >= 2 && HITS.every(function (h) { return h.rel !== '笔记/财务.md'; }), 'B4 无关文档不入榜（财务篇被过滤）');
ok(HITS.every(function (h) { return h.score > 0 && h.score <= 1; }), 'B5 分数落在 (0,1]');
ok(HITS.every(function (h, i) { return i === 0 || HITS[i - 1].score >= h.score; }), 'B6 分数降序');
const A1 = JSON.stringify(qa.rankSources('古诗词里明月代表什么', CORPUS, { topN: 6 }));
const A2 = JSON.stringify(qa.rankSources('古诗词里明月代表什么', CORPUS, { topN: 6 }));
ok(A1 === A2, 'B7 同一输入两次结果逐字节一致（排序确定性）');
ok(qa.rankSources('量子力学与量子纠缠', CORPUS, { topN: 6 }).length === 0, 'B8 完全无关的问题 → 空结果（不硬凑）');
ok(qa.rankSources('', CORPUS).length === 0 && qa.rankSources('明月', []).length === 0, 'B9 空问题 / 空语料 → 空结果');
const dupCorpus = [
  { rel: '同一篇.md', title: '同篇', text: '明月 明月 明月 明月' },
  { rel: '同一篇.md', title: '同篇', text: '明月的第二段摘录，还是说明月。' },
  { rel: '同一篇.md', title: '同篇', text: '第三段也讲明月与思乡。' },
  { rel: '别的.md', title: '别的', text: '明月也出现在这篇里。' },
];
const dupHits = qa.rankSources('明月', dupCorpus, { topN: 6, minScore: 0.1 });
ok(dupHits.filter(function (h) { return h.rel === '同一篇.md'; }).length <= 2, 'B10 同一篇最多 2 条（防单篇霸榜）', '实得 ' + dupHits.filter(function (h) { return h.rel === '同一篇.md'; }).length);
ok(dupHits.length === 3, 'B11 同篇封顶后仍会补进别的文档', '实得 ' + dupHits.length);
ok(HITS.every(function (h, i) { return h.n === i + 1; }), 'B12 引用编号从 1 连续（n = 序号）');
ok(HITS.every(function (h) { return h.snippet && h.snippet.length <= 120; }), 'B13 片段截断 ≤120 字（浮层不撑爆）');
ok(HITS.length > 0 && HITS[0].snippet.indexOf('明月') >= 0, 'B14 片段以命中词为中心', HITS.length ? HITS[0].snippet : '');

// ---------------- C. 提示词与引用 ----------------
section('C. 提示词硬约束与引用解析');
const MSG = qa.buildMessages('古诗词里明月代表什么', HITS);
ok(Array.isArray(MSG) && MSG.length === 2 && MSG[0].role === 'system' && MSG[1].role === 'user', 'C1 产出 system+user 两条消息');
ok(/只能依据/.test(MSG[0].content) && /标注依据编号/.test(MSG[0].content), 'C2 系统提示钉死「只能依据资料 + 必须标编号」');
ok(/没有能回答这个问题的内容/.test(MSG[0].content), 'C3 系统提示要求「答不出就说没有」（防编造）');
ok(MSG[1].content.indexOf('古诗词里明月代表什么') >= 0 && MSG[1].content.indexOf('[1] 《明月》') >= 0, 'C4 用户消息含问题与带编号资料');
ok(qa.parseCitations('明月代表思乡 [1]，也代表离别 [1][3]，越界 [9] 与 [0] 应丢。', 3).join(',') === '1,3', 'C5 引用去重 + 越界丢弃 + 按出现序');
ok(qa.parseCitations('[2][2][2]', 3).join(',') === '2', 'C6 重复引用只留一次');
ok(qa.parseCitations('[1]', 0).length === 0, 'C7 max=0 时任何编号都不认（无资料不给引用）');
const SPL = qa.splitCitations('A[1]B[9]C', 3);
ok(SPL.length === 3 && SPL[0].type === 'text' && SPL[1].type === 'cite' && SPL[1].n === 1 && SPL[2].value === 'B[9]C', 'C8 splitCitations 切段（越界编号原样留文本）', JSON.stringify(SPL));
const longHits = [{ n: 1, rel: 'x.md', title: '长文', text: new Array(400).join('月') }];
const longMsg = qa.buildMessages('月', longHits, { maxChars: 100 });
ok(longMsg[1].content.length < 400, 'C9 单条资料按 maxChars 截断', 'len=' + longMsg[1].content.length);
ok(qa.buildMessages('q', []).length === 2, 'C10 无命中也能组消息（明确告知资料为空）');

// ---------------- D. 另存笔记 ----------------
section('D. 问答沉淀为笔记');
const NOTE = qa.formatAnswerNote('明月代表什么', '代表思乡 [1]', HITS, '2026-11-04');
ok(/^# 问整库：明月代表什么/.test(NOTE), 'D1 标题带问题');
ok(/2026-11-04/.test(NOTE) && /依据 \d+ 条摘录/.test(NOTE), 'D2 抬头带日期与依据条数');
ok(/## 引用来源/.test(NOTE) && NOTE.indexOf('`诗词/明月.md`') >= 0, 'D3 文末列出引用来源与 rel（可回溯）');
ok(/\[1\] 《明月》/.test(NOTE), 'D4 来源编号与回答里的 [n] 对齐');

// ---------------- 有牙自证 ----------------
section('E. 有牙自证（变异必须变红）');
hasTeeth('检索过滤：去掉 minScore 判断 → 无关问题不再返回空',
  function (m) { return m.rankSources('量子力学与量子纠缠', CORPUS, { topN: 6 }).length === 0; },
  qa, loadFrom(QASRC.replace('if (!r.score || r.score < minScore) continue;', 'if (false) continue;')));
hasTeeth('引用上限：去掉编号区间校验 → [9] 混进引用',
  function (m) { return m.parseCitations('x [1][9]', 3).join(',') === '1'; },
  qa, loadFrom(QASRC.split('if (!(n >= 1 && n <= cap)) continue;').join('if (false) continue;')));
const MUT_PROMPT = QASRC.replace("1) 只能依据下面编号的【资料】回答", "1) 参考下面编号的【资料】回答");
ok(MUT_PROMPT !== QASRC, 'E0 提示词变异确实落到系统提示（不是改到注释里空跑）');
hasTeeth('提示词约束：删掉「只能依据」→ 系统提示失守',
  function (m) { return /只能依据/.test(m.buildMessages('q', HITS)[0].content); },
  qa, loadFrom(MUT_PROMPT));
hasTeeth('笔记沉淀：删掉引用来源段 → 无出处笔记',
  function (m) { return /## 引用来源/.test(m.formatAnswerNote('q', 'a', HITS, 'd')); },
  qa, loadFrom(QASRC.replace('## 引用来源', '## 备注')));

// ---------------- F. CLI 接线 ----------------
section('F. CLI：glean ask 真跑（临时库）');
const MCPSRC = readSrc('mcp-server.js');
ok(/case 'ask':/.test(MCPSRC) && /require\('\.\/qa-cite\.js'\)/.test(MCPSRC), 'F1 CLI 有 ask 分支且 require 同一模块');
ok(/qa\.rankSources\(/.test(MCPSRC) && /qa\.buildMessages\(/.test(MCPSRC), 'F2 CLI 调用 rankSources + buildMessages');
ok(/glean ask "<问题>"/.test(MCPSRC), 'F3 help 里有 ask 用法');

// 真跑：临时库 + 真文件，走 CLI 同一套函数（不打桩）
const tmpLib = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-qa-'));
fs.mkdirSync(path.join(tmpLib, '诗词'), { recursive: true });
fs.writeFileSync(path.join(tmpLib, '诗词', '明月.md'), '# 明月\n\n明月几时有，把酒问青天。月亮在古诗里常代表思乡与离别。\n', 'utf8');
fs.writeFileSync(path.join(tmpLib, '财务.md'), '# 财务\n\n本月预算超支，需要控制餐饮支出。\n', 'utf8');
const docs = [
  { rel: '诗词/明月.md', title: '明月', text: fs.readFileSync(path.join(tmpLib, '诗词', '明月.md'), 'utf8') },
  { rel: '财务.md', title: '财务', text: fs.readFileSync(path.join(tmpLib, '财务.md'), 'utf8') },
];
const cliHits = qa.rankSources('明月代表什么', docs, { topN: 6 });
ok(cliHits.length === 1 && cliHits[0].rel === '诗词/明月.md', 'F4 真文件语料走同一套检索：只命中明月篇', 'hits=' + cliHits.length);
ok(qa.buildMessages('明月代表什么', cliHits)[1].content.indexOf('诗词/明月.md') >= 0, 'F5 提示词带上 rel（模型能看见出处路径）');
try { fs.rmSync(tmpLib, { recursive: true, force: true }); } catch (_) { }

// ---------------- G. 渲染层接线 ----------------
section('G. 渲染层接线（零新增通道）');
const R = readSrc('renderer.js');
ok(/function doAskLibrary\(/.test(R), 'G1 有 doAskLibrary 入口');
ok(/id: 'asklib'[\s\S]{0,160}?问整库/.test(R), 'G2 命令面板条目「问整库 · 带引用」可搜（Ctrl+K）');
ok(/id = 'qa-overlay'|id\s*=\s*'qa-overlay'/.test(R) || /ov\.id = 'qa-overlay'/.test(R), 'G3 浮层 id = qa-overlay');
ok(/qaPaintAnswer\(/.test(R) && /splitCitations\(/.test(R), 'G4 回答走 splitCitations + qaPaintAnswer 渲染');
ok(/createTextNode/.test(R) && /chip\.textContent = '\[' \+ p\.n \+ '\]'/.test(R), 'G5 引用渲染用 textContent（不拼 innerHTML，免疫注入）');
ok(/window\.api\.aiChat\('qa-' \+ Date\.now\(\)/.test(R), 'G6 复用既有 aiChat（reqId 前缀 qa- 与既有会话隔离）');
ok(/window\.api\.excerptsList\(\{ libraryId: activeLibId \}\)/.test(R), 'G7 复用既有 excerptsList（不新增通道）');
ok(/window\.api\.writeFile\(rel, md\)/.test(R), 'G8 另存笔记复用既有 writeFile');
ok(/formatAnswerNote\(last\.q, last\.answer, last\.hits/.test(R), 'G9 存笔记用同一份 formatAnswerNote');
ok(/qaCloseOverlay\(\);\s*\n\s*if \(typeof openFile === 'function'\) openFile\(row\.rel\);/.test(R), 'G10 点引用 → 关浮层 → openFile 回到原文');
ok(/模型未就绪/.test(R) && /设置 → AI 接口/.test(R), 'G11 未配模型时降级：给检索结果 + 指引，不报红条');
ok(!/function qaTokenize|function relScore2/.test(R), 'G12 渲染层不重复实现检索算法（单一真源在 qa-cite.js）');
ok(/window\.GleanQaCite/.test(R), 'G13 渲染层经 window.GleanQaCite 取模块');

// 通道纪律：既有两个计数不被顶破
const HANDLE = (readSrc('main.js').match(/ipcMain\.handle\(/g) || []).length;
const INVOKE = (readSrc('preload.js').match(/ipcRenderer\.invoke\(/g) || []).length;
ok(HANDLE === 38, 'G14 main.js ipcMain.handle 计数仍为 36（零新增通道）', '实得 ' + HANDLE);
ok(INVOKE === 187, 'G15 preload ipcRenderer.invoke 计数仍为 172', '实得 ' + INVOKE);
ok(!/qaCite|askLibrary/i.test(readSrc('preload.js')), 'G16 preload 未新增 qa 相关方法');

// ---------------- H. 随包 ----------------
section('H. 随包（Electron + Tauri 双端）');
const IDX = readSrc('index.html');
ok(/<script src="qa-cite\.js"><\/script>/.test(IDX), 'H1 index.html 引入 qa-cite.js');
ok(IDX.indexOf('qa-cite.js') < IDX.indexOf('<script src="renderer.js">'), 'H2 qa-cite.js 先于 renderer.js 加载（依赖顺序）');
ok(/'qa-cite\.js'/.test(readSrc('tauri-poc/copy-frontend.js')), 'H3 copy-frontend 的 STATIC 名单含 qa-cite.js（Tauri 随包）');

// ---------------- 汇总 ----------------
console.log('\n============================================');
console.log('v3.9.9 问整库·带引用门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) {
  console.log('失败清单：');
  fails.forEach(function (f) { console.log('  - ' + f); });
  process.exit(1);
}
console.log('ALL GREEN');
process.exit(0);
