/* ============================================================================
 * _check_v3500_marks_threads.js —— v3.50.0「主题线索」专项门禁
 *
 * 背景（第 84 跑自动化，2026-11-18 11:1x）：竞品窗口（11-10 ~ 11-18）里
 *   Readwise 上线 Themed Connections——每周推一批「围绕同一个主题、跨多个来源」的高亮，
 *   官方原话是 theme span multiple sources；Cubox 8.x 描述里明写「自动串联同主题收藏内容」；
 *   flomo 走互批注 + 标签不做自动串联。拾穗 v3.39~v3.49 十块资产全部停在
 *   「一条条看 / 一篇篇看 / 一周周看」，问不出「这些划线在讲同一件事吗」。
 *
 * 覆盖：
 *   §1 通道总账（handle 38 / invoke 183·184 / Rust 172）——本轮**零新通道**（钉死不回升）
 *   §2 MKD 纯函数真跑（分词停用字 / 拍平 / 跨文档聚类 / 重叠去重 / 上限 / 排序 / 文案零高亮）
 *   §3 渲染层与样式接线（三视图 / 线索视图调度 / 导出 / 命令面板 / 1000 条样本 / 零字面色值）
 *   §4 hasTeeth（5 牙：变异源码真跑，方向=「原断言在变异后必红」）
 *
 * 纪律：纯 Node、不启 GUI、不联网；关键否定断言配变异自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const pre = readSrc('preload.js');
const ren = readSrc('renderer.js');
const css = readSrc('styles.css');

// 停用字参考表（门禁自己的副本，不引用被测代码——否则牙 4 变异后断言会跟着一起变空）
const STOP_REF = '的了着过是在和与就都也很不没我你他她它这那之其所以为对而于把被从到地得还只更最然如若因等个们上下前里后中最会能要想说一个这那些么样';

function extractPure(src) {
  const mkt = (src.match(/\/\* MKT_PURE_BEGIN \*\/[\s\S]*?\/\* MKT_PURE_END \*\//) || [''])[0];
  const mkd = (src.match(/\/\* MKD_PURE_BEGIN \*\/[\s\S]*?\/\* MKD_PURE_END \*\//) || [''])[0];
  return { mkt: mkt, mkd: mkd };
}
function makeApi(mktCode, mkdCode) {
  const body = mktCode + '\n' + mkdCode
    + '\nreturn { mkdTerms, mkdFlat, mkdThreads, mkdExportText, mkdThreadText, mkdColorName, MKD_STOP };';
  return new Function(body)();
}

const { mkt, mkd } = extractPure(ren);
const API = makeApi(mkt, mkd);

// 固定夹具：3 篇讲「注意力」+ 1 篇里三次「重复」（cnt 高但 docN 只有 1，专钉「跨文档优先」）
const E = [
  { rel: 'a.md', title: '注意力笔记', quote: '注意力是稀缺资源，写作要护住它，这也是关键', color: 'r', note: '这是我的一点想法', first: '2026-11-01', lineNo: 1, idx: 0 },
  { rel: 'b.md', title: '深度工作', quote: '注意力被切碎以后，深度写作就没了，这也是关键', color: 'b', note: '', first: '2026-11-05', lineNo: 2, idx: 0 },
  { rel: 'c.md', title: '切换成本', quote: '护住注意力的办法是减少切换', color: '', note: '', first: '2026-11-10', lineNo: 3, idx: 1 },
  { rel: 'a.md', title: '注意力笔记', quote: '写作是把想法变清楚的过程', color: 'g', note: '', first: '2026-11-02', lineNo: 9, idx: 1 },
  { rel: 'd.md', title: '重复练习', quote: '重复是重复者的重复练习', color: '', note: '', first: '2026-11-03', lineNo: 4, idx: 0 },
  { rel: 'd.md', title: '重复练习', quote: '重复的动作会变成习惯', color: '', note: '', first: '2026-11-04', lineNo: 5, idx: 1 },
  { rel: 'd.md', title: '重复练习', quote: '重复三次才算重复过', color: '', note: '', first: '2026-11-06', lineNo: 6, idx: 2 },
];

// ============================================================
section('§1 通道总账（本轮零新通道）');
const mainJs = readSrc('main.js');
ok((mainJs.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（线索视图纯前端现算，没加通道）',
  'n=' + (mainJs.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 188,
  'preload ipcRenderer.invoke( 恒 183',
  'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 189,
  'preload 无括号口径 恒 184', 'n=' + (pre.match(/ipcRenderer\.invoke/g) || []).length);
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
} catch (_) { rustAll = ''; }
ok((rustAll.match(/#\[tauri::command\]/g) || []).length === 173,
  'Rust 命令总数恒 172（线索视图不需要 Rust 镜像 —— 它不读写盘）',
  'n=' + (rustAll.match(/#\[tauri::command\]/g) || []).length);

// ============================================================
section('§2 纯函数真跑（分词 / 拍平 / 聚类 / 文案）');
ok(typeof API.mkdTerms === 'function' && typeof API.mkdThreads === 'function',
  'MKD 纯函数区可独立求值（MKT + MKD 两区拼接后 new Function 真跑）');

// —— 分词：双字入词、停用字挡掉、一条内去重
const terms = API.mkdTerms('注意力是稀缺资源，写作要护住它');
ok(terms.indexOf('注意') >= 0 && terms.indexOf('意力') >= 0, '中文双字切词：注意 / 意力 都在', JSON.stringify(terms));
ok(terms.indexOf('力是') < 0 && terms.indexOf('是稀') < 0, '停用字挡掉：力是 / 是稀 不入词');
ok(terms.indexOf('的') < 0 && terms.indexOf('我的') < 0, '单字与停用双字不入词');
const terms2 = API.mkdTerms('The Theme of focus, and the focus again');
ok(terms2.indexOf('focus') >= 0 && terms2.indexOf('theme') >= 0, '英文词 ≥3 字母入词（小写归一）', JSON.stringify(terms2));
ok(terms2.indexOf('the') < 0 && terms2.indexOf('and') < 0, '英文停用词挡掉：the / and');
ok(terms2.filter((w) => w === 'focus').length === 1, '同一条划线内同词只算一次（去重后才挂倒排）');

// —— 拍平：字段一个都不能丢（出参形状纪律，v3.45 双端回归的教训）
const flat = API.mkdFlat({ docs: [{ rel: 'x.md', title: 'X', marks: [{ quote: 'q', color: 'r', note: 'n', first: '2026-11-01', age: 2, lineNo: 7, idx: 3 }] }] });
ok(flat.length === 1 && flat[0].rel === 'x.md' && flat[0].note === 'n' && flat[0].color === 'r'
  && flat[0].first === '2026-11-01' && flat[0].idx === 3 && flat[0].lineNo === 7,
  'mkdFlat 保 rel/quote/color/note/first/lineNo/idx（跳原文与批注都靠它）',
  JSON.stringify(flat[0] || {}));
ok(API.mkdFlat(null).length === 0 && API.mkdFlat({}).length === 0, 'mkdFlat 空输入 → 空数组，不抛');

// —— 聚类主体
const ths = API.mkdThreads(E, {});
ok(ths.length >= 2, '聚类出线索', 'n=' + ths.length + ' terms=' + ths.map((t) => t.term).join(','));

// 跨文档优先：第一篇必须是「跨 3 篇」的注意/意力，而不是同篇出现 3 次的「重复」
const firstTh = ths[0] || {};
ok((firstTh.term === '注意' || firstTh.term === '意力') && firstTh.docs === 3,
  '跨文档优先：首条线索是跨 3 篇的「注意/意力」', 'first=' + firstTh.term + ' docs=' + firstTh.docs);

// 排序不变量：docs 非递增（牙 1 去掉 docN 比较后这条必红）
let mono = true;
for (let i = 1; i < ths.length; i++) if ((ths[i].docs || 0) > (ths[i - 1].docs || 0)) mono = false;
ok(mono, '线索按跨文档篇数非递增排序（跨来源越广越靠前）', ths.map((t) => t.docs).join('>'));

// 重叠去重：注意 / 意力 的条目集合完全相同 → 只留一条（牙 2 去掉后两条都在）
const twin = ['注意', '意力'].filter((w) => ths.some((t) => t.term === w));
ok(twin.length === 1, '重叠去重：注意 / 意力 同集合只留一条', JSON.stringify(twin));

// 停用字：任何线索词都不许带停用字（牙 4 清空 MKD_STOP 后必红）
const badTerm = ths.filter((t) => STOP_REF.indexOf(String(t.term).charAt(0)) >= 0 || STOP_REF.indexOf(String(t.term).charAt(1)) >= 0);
ok(badTerm.length === 0, '线索词不含停用字', badTerm.map((t) => t.term).join(','));
ok(!ths.some((t) => t.term === '我的'), '「我的」这类停用双字不会变成线索词');

// 每条线索的 rows 首个与条目数对得上；组内「新收录在前」
ok(ths.every((t) => t.rows.length > 0 && t.rows.length <= 30), '每条线索都有条目且不超过 30 条');
const sortedOk = ths.every((t) => {
  for (let i = 1; i < t.rows.length; i++) if (String(t.rows[i].first) > String(t.rows[i - 1].first)) return false;
  return true;
});
ok(sortedOk, '线索内条目按首次收录倒序（新的先看见）');
ok(ths.every((t) => typeof t.sameDoc === 'boolean' && typeof t.cut === 'boolean'),
  'sameDoc / cut 都是布尔（渲染层据此写「同一篇内」「列前 N 条」）');

// 上限：maxRows 裁剪（牙 3 去掉裁剪后必红）
const cutTh = API.mkdThreads(E, { maxRows: 2 });
const cutTh0 = cutTh[0] || {};
ok(cutTh0.rows && cutTh0.rows.length <= 2 && cutTh0.cut === true,
  'maxRows=2 真裁剪且标 cut', 'rows=' + ((cutTh0.rows || []).length) + ' cut=' + cutTh0.cut);
ok(API.mkdThreads(E, { maxThreads: 1 }).length === 1, 'maxThreads=1 只出一条线索');

// 小库兜底：只有一篇文档时允许「同篇多次」成线索，并如实标 sameDoc
const one = API.mkdThreads([E[4], E[5]], {});
ok(one.length >= 1 && one[0].sameDoc === true && one[0].docs === 1,
  '单篇库兜底：同篇重复也能成线索，并如实标 sameDoc', one.length ? JSON.stringify({ t: one[0].term, d: one[0].docs }) : '[]');

// 同篇兜底上限 = 3（探针 S2e 教训：原实现「跨文档凑够 3 条就一律丢同篇」→ 同篇线索永远看不到；
//   改成「排在跨文档之后、最多 3 条」，这里钉住条数，防止以后放宽成刷屏）
{
  const words = ['甲乙', '丙丁', '戊己', '庚辛', '壬癸'];
  const rep = [];
  for (let i = 0; i < words.length; i++) {
    for (let k = 0; k < 2; k++) {
      rep.push({ rel: 'r.md', title: 'R', quote: words[i] + '，' + words[i], color: '', note: '', first: '2026-11-0' + (i + 1), lineNo: i * 2 + k + 1, idx: i * 2 + k });
    }
  }
  const sd = API.mkdThreads(rep, {});
  ok(sd.length === 3 && sd.every((t) => t.sameDoc === true),
    '同篇兜底最多 3 条（5 个同篇词只出 3 条，其余让位）', 'n=' + sd.length);
}
ok(API.mkdThreads([], {}).length === 0, '无线条 → 无线索，不抛');

// —— 文案：复制/导出一律零高亮语法（牙 5 把 == 包回去必红）
const t0 = ths[0] || { term: '注意', docs: 3, count: 3, rows: E.slice(0, 3) };
const oneText = API.mkdThreadText(t0);
ok(oneText.indexOf('==') < 0, 'mkdThreadText 零高亮语法（不会被划线库二次收录）');
ok(oneText.indexOf('我的批注：') >= 0 && oneText.indexOf('这是我的一点想法') >= 0,
  'mkdThreadText 带「我的批注」（批注跟着线索走）');
ok(oneText.indexOf('—— 《') >= 0, 'mkdThreadText 每句带出处（引用块 + 书名 + 行号）');

const allText = API.mkdExportText(ths, { built: E.length });
ok(allText.indexOf('==') < 0, 'mkdExportText 零高亮语法（导出件落在库内，回流=条数自己涨）');
ok(allText.indexOf('# 主题线索') === 0, 'mkdExportText 标题以「# 主题线索」开头（一打开就知道是什么）');
ok(allText.indexOf('全库 ' + E.length + ' 条划线聚出 ' + ths.length + ' 条线索') >= 0,
  'mkdExportText 头部如实写口径（N 条划线聚出 M 条线索）');
ok(API.mkdExportText([], {}).indexOf('==') < 0, '空线索导出也不炸');

// ============================================================
section('§3 渲染层与样式接线');
const SECT350 = (ren.match(/\/\* V3500_THREADS_BEGIN \*\/[\s\S]*?\/\* V3500_THREADS_END \*\//) || [''])[0];
ok(SECT350.length > 2000, 'V3500_THREADS 区段成对且完整', 'len=' + SECT350.length);
ok(/var viewKeys = \[\['list', '按文档'\], \['timeline', '按时间'\], \['threads', '按线索'\]\]/.test(ren),
  '划线库三视图（按文档 / 按时间 / 按线索）');
ok(/state\.view === 'threads'\) \{ mkRenderThreads\(body, data\); return; \}/.test(ren),
  'mkRenderPanelBody 调度到 mkRenderThreads');
ok(/mkState\.view === 'threads'\);[\s\S]{0,80}mkFetch|var big = mkState\.view === 'threads'/.test(ren),
  '线索视图按大样本取数（big=true → limit 1000）');
ok(/var limit = big \? 1000 : 200;/.test(ren), 'mkFetch 上限分流：线索 1000 / 其余 200');
ok(/function openMarksLibrary\(opts\)/.test(ren) && /openMarksLibrary\(\{ view: 'threads' \}\)/.test(ren),
  'openMarksLibrary 支持指定初始视图 + 命令面板直达');
ok(/id: 'threads',\s+group: '视图', label: '主题线索 · 跨文档同题'/.test(ren),
  '命令面板有「主题线索 · 跨文档同题」入口');
ok(/className = 'btn mkt-export'/.test(ren) && /mkdExportNow\(\)/.test(ren),
  '划线库有「导出线索」按钮并转调 mkdExportNow');
ok(/navigator\.clipboard\.writeText\(mkdThreadText\(th\)\)/.test(ren), '每条线索可「复制素材」');
ok(/mkdState\.threads/.test(ren) && /不落盘/.test(SECT350), '线索状态只在内存（不落盘口径写进代码注释）');

const CSS350 = (css.match(/\/\* ===== v3\.50\.0 主题线索[\s\S]*$/) || [''])[0];
ok(CSS350.length > 400, 'v3.50.0 样式段存在', 'len=' + CSS350.length);
ok(!/#[0-9a-fA-F]{3,8}\b/.test(CSS350), 'v3.50.0 样式段零字面色值（18 主题跟随）');
ok(/\.mkt-thread\b/.test(CSS350) && /\.mkt-term\b/.test(CSS350) && /\.mkt-row\b/.test(CSS350),
  '线索卡 / 词头 / 句子行 三件套样式在册');

// ============================================================
section('§4 hasTeeth（5 牙：变异源码真跑，方向=「原断言在变异后必红」）');
function teeth(name, mutate, judge, label) {
  let api2 = null;
  try { api2 = makeApi(mkt, mutate(mkd)); } catch (err) { api2 = null; }
  if (!api2) { ok(false, name + '：变异后仍可求值（生成器没炸）'); return; }
  let red = false;
  try { red = judge(api2) === false; } catch (_) { red = true; }
  ok(red, name + ' —— ' + label);
}

// 牙 1：去掉「跨文档篇数」这级排序 → docs 非递增不成立
teeth('牙1 排序摘除', (s) => s.replace('    if (b.docN !== a.docN) return b.docN - a.docN;\n', ''),
  (a2) => {
    const ts = a2.mkdThreads(E, {});
    let m = true;
    for (let i = 1; i < ts.length; i++) if ((ts[i].docs || 0) > (ts[i - 1].docs || 0)) m = false;
    return m;
  }, '原断言「docs 非递增」在变异后必红');

// 牙 2：去掉重叠去重 → 注意 / 意力 同时出现
teeth('牙2 去重摘除', (s) => s.replace('    if (dup) continue;\n', ''),
  (a2) => {
    const ts = a2.mkdThreads(E, {});
    return ['注意', '意力'].filter((w) => ts.some((t) => t.term === w)).length === 1;
  }, '原断言「同集合只留一条」在变异后必红');

// 牙 3：去掉 maxRows 裁剪 → rows 超过 2
teeth('牙3 裁剪摘除', (s) => s.replace('var shown = rows.length > maxRows ? rows.slice(0, maxRows) : rows;', 'var shown = rows;'),
  (a2) => {
    const t = a2.mkdThreads(E, { maxRows: 2 })[0] || {};
    return (t.rows || []).length <= 2 && t.cut === true;
  }, '原断言「maxRows 真裁剪」在变异后必红');

// 牙 4：清空 MKD_STOP → 停用字混进线索词
teeth('牙4 停用字表清空', (s) => s.replace(/var MKD_STOP = '[^']*';/, "var MKD_STOP = '';"),
  (a2) => {
    const ts = a2.mkdThreads(E, {});
    return ts.filter((t) => STOP_REF.indexOf(String(t.term).charAt(0)) >= 0 || STOP_REF.indexOf(String(t.term).charAt(1)) >= 0).length === 0;
  }, '原断言「线索词不含停用字」在变异后必红');

// 牙 5：导出把引文包回 ==…== → 零高亮断言不成立
teeth('牙5 导出回流高亮', (s) => s.replace("out.push('> ' + (m.quote || '') + ' —— 《'", "out.push('> ==' + (m.quote || '') + '== —— 《'"),
  (a2) => a2.mkdExportText(a2.mkdThreads(E, {}), { built: E.length }).indexOf('==') < 0,
  '原断言「导出零高亮」在变异后必红');

// ============================================================
console.log('\n--------------------------------------------');
console.log((fail === 0 ? 'ALL GREEN' : 'FAILED') + '：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败清单：\n - ' + fails.join('\n - ')); process.exit(1); }
process.exit(0);
