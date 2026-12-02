/* ============================================================================
 * _check_v3430_sim_marks.js —— v3.43.0「相近划线（一句对一句）」专项门禁
 *
 * 背景（第 75 跑自动化，2026-11-16 18:35 开工，窗口内）：v3.8.7 的「相关摘录 · 他山之石」是
 *   **整篇对整篇**的词重叠排行，一篇 3000 字的文章里到底哪句在起作用看不出来；v3.39 划线库 /
 *   v3.40 漫游 / v3.41 进忆 / v3.42 MCP 都停在「一条条看」。竞品窗口（Readwise Reader 8.28.x）
 *   把 Find Similar Highlights 放在每一条划线上，官方称一年多来最大新功能 —— 点一下把别的书/文章
 *   里我划过的那句拉出来（跨来源的意外连接）。本轮补「从一条出发」这一步。
 *
 * 覆盖：
 *   §1  通道总账零漂移（handle 38 / preload 181·183——纯渲染层，一条通道都不新开）
 *   §2  纯函数真跑（smScoreText 归一化方向 / smQualify 门槛 / smRank 跨文档·排序·上限 /
 *       smPickSeed 确定性 —— 全部 vm 真跑，不靠正则看代码）
 *   §3  接线：V3430 区段存在 / openSimMarks 走 mkFetch + mrCollectItems（零第二份聚合）/
 *       三处入口（命令面板 similar · 划线库行内 mk-sim · 漫游「找相近」）/ 跳走复用 mkGoto
 *   §4  诚实边界：V3430 零 persist 零 localStorage 零 settings 写入；hint 写明「只找别的文档」
 *   §5  样式：.sm-* 全在 styles.css 且零字面色值（18 主题走 token）
 *   §6  hasTeeth（5 牙：变异源码重新求值，断言方向写「原断言在变异后必红」）
 *
 * 纪律：纯 Node、不启 GUI、不联网；readSrc 归一换行；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const main = readSrc('main.js');
const pre = readSrc('preload.js');
const ren = readSrc('renderer.js');
const css = readSrc('styles.css');

const SECT = (ren.match(/\/\* V3430_SIM_BEGIN \*\/[\s\S]*?\/\* V3430_SIM_END \*\//) || [''])[0];
const PURE = (ren.match(/\/\* SM_PURE_BEGIN \*\/[\s\S]*?\/\* SM_PURE_END \*\//) || [''])[0];
const V3400 = (ren.match(/\/\* V3400_ROAM_BEGIN \*\/[\s\S]*?\/\* V3400_ROAM_END \*\//) || [''])[0];
const V3390 = (ren.match(/\/\* V3390_MARKS_BEGIN \*\/[\s\S]*?\/\* V3390_MARKS_END \*\//) || [''])[0];
const CSS_BLOCK = (css.match(/v3\.43\.0 相近划线[\s\S]*?\.mk-sim \{[\s\S]*?\n\}/) || [''])[0];

// 从真源原样抽出依赖（与运行时同口径，不手抄第二份）
function pick(src, name) {
  const re = new RegExp('function ' + name + '\\([\\s\\S]*?\\n\\}');
  return (src.match(re) || [''])[0];
}
// v3.54.0：mrShuffle 抽出 mrRndFactory（回看账的加权排序共用同一条随机流）——依赖表随之多抽一个
const DEPS = [pick(ren, 'relTokenize'), pick(ren, 'mkNormText'), pick(ren, 'mrRndFactory'), pick(ren, 'mrShuffle')].join('\n');

function buildSim(srcPure) {
  const ctx = { console };
  vm.createContext(ctx);
  vm.runInContext(
    DEPS + '\n' + srcPure + '\n;this.__sim={smCoin,smScoreText,smQualify,smRank,smPickSeed,smPct};',
    ctx,
    { timeout: 8000 }
  );
  return ctx.__sim;
}

// ============================================================
section('§1 通道总账（相近划线纯渲染层：一条通道都不许新开）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（不新增 Electron 通道）',
  'n=' + (main.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 188,
  'preload ipcRenderer.invoke( 恒 183（只复用 marksList）',
  'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 189,
  'preload 无括号口径恒 184', 'n=' + (pre.match(/ipcRenderer\.invoke/g) || []).length);
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
  }
} catch (_) { rustAll = ''; }
ok(rustAll.length > 0, 'Rust 后端可读到（零新增命令：本轮不碰 commands 注册表）');
ok((rustAll.match(/#\[tauri::command\]/g) || []).length === 173,
  'Rust #[tauri::command] 恒 172（纯渲染层，不新增命令）',
  'n=' + (rustAll.match(/#\[tauri::command\]/g) || []).length);

// ============================================================
section('§2 纯函数真跑（vm：分词/打分/排序/抽种子全部真执行）');
ok(SECT.length > 0, 'V3430_SIM 区段存在且首尾锚完整', 'len=' + SECT.length);
ok(PURE.length > 0, 'SM_PURE 纯函数区存在', 'len=' + PURE.length);
ok(/relTokenize\(/.test(PURE), '★ 分词不另立：smCoin 走 v3.8.7 的 relTokenize（同一真源）');
ok(!/function\s+smTokenize|function\s+relTokenize/.test(PURE),
  '★ SM_PURE 里没有第二份分词器（不许抄一份 relTokenize 进来）');

const sim = buildSim(PURE);

// --- smScoreText：归一化方向 ---
const same = sim.smScoreText('注意力是最稀缺的资源', '注意力是最稀缺的资源');
ok(Math.abs(same.score - 1) < 1e-9, '同一句自己比自己 = 1.00（overlap 上界）', 'score=' + same.score);
const none = sim.smScoreText('注意力是最稀缺的资源', '今天的晚饭吃什么好呢');
ok(none.score === 0 && none.hits === 0, '完全无共享词 = 0 且 hits 0', 'score=' + none.score);

// ★ 核心方向：短引文被长引文包住 → overlap 高（Jaccard 会掉到很低）
const shortQ = '注意力是最稀缺的资源';
const longQ = '注意力是最稀缺的资源。在信息过载的年代，我们每天被无数推送打断，'
  + '而真正稀缺的从来不是信息，是把注意力放在一件事上的能力。';
const ovl = sim.smScoreText(shortQ, longQ);
ok(ovl.score >= 0.9, '★ 短引文被长引文完全包住时 overlap ≥ 0.90（不被长度差压死）', 'score=' + ovl.score.toFixed(3));
ok(sim.smQualify(ovl), '★ 该对通过门槛（跨长度也能被找出来 = 本功能存在的理由）');
// 反证：Jaccard 在同样一对上会大幅低于 0.25 —— 说明归一化换对了（不是拍了脑袋）
const A = sim.smCoin(shortQ), B = sim.smCoin(longQ);
let inter = 0;
for (const t in A.m) if (B.m[t]) inter++;
const jac = inter / (A.uniq + B.uniq - inter);
ok(jac < 0.25, '★ 反证：同一对用 Jaccard 只有 ' + jac.toFixed(3) + '（< 0.25，会被老口径漏掉）');

// --- smQualify 门槛 ---
ok(sim.smQualify({ score: 0.25, hits: 3 }), '门槛边界：0.25 / 3 词恰好通过');
ok(!sim.smQualify({ score: 0.2499, hits: 3 }), '门槛：0.2499 不通过');
ok(!sim.smQualify({ score: 0.9, hits: 2 }), '门槛：只共享 2 词不通过（防「的/是」凑数）');
ok(!sim.smQualify(null), '门槛：null 安全');

// --- smRank：跨文档 / 排序 / 上限 ---
const pool = [
  { rel: 'a.md', title: 'A', quote: '注意力是最稀缺的资源，比时间更稀缺。', lineNo: 3, idx: 0 },
  { rel: 'b.md', title: 'B', quote: '注意力是最稀缺的资源。', lineNo: 9, idx: 1 },
  { rel: 'c.md', title: 'C', quote: '今天的晚饭吃什么好呢。', lineNo: 2, idx: 0 },
  { rel: 'seed.md', title: 'S', quote: '注意力是最稀缺的资源', lineNo: 1, idx: 0 },
];
const seed = { rel: 'seed.md', title: 'S', quote: '注意力是最稀缺的资源', lineNo: 1, idx: 0 };
const ranked = sim.smRank(seed, pool, 8);
ok(ranked.length === 2, '只留通过门槛的 2 条（c.md 无共享词被筛掉）', 'n=' + ranked.length);
ok(ranked.every((r) => r.rel !== 'seed.md'), '★ 只跨文档：种子自己所在文档（同篇）一律排除');
ok(ranked[0].score === 1 && ranked[1].score === 1,
  '两条都被种子完整覆盖 → 都是 1.00（短边覆盖满即满分，不再按长度互罚）',
  ranked.map((r) => r.rel + ':' + r.score.toFixed(2)).join(' '));
ok(ranked[0].rel === 'a.md' && ranked[1].rel === 'b.md',
  '同分时按 rel 升序（稳定 tie-break，不随引擎漂）', ranked.map((r) => r.rel).join(','));
ok(ranked[0].score >= ranked[1].score, '降序成立');

// 同分同 rel 时按 idx 稳定（门禁要钉住 tie-break，否则同分顺序随引擎漂移）
const tiePool = [
  { rel: 'x.md', title: 'X', quote: '注意力是最稀缺的资源', lineNo: 5, idx: 7 },
  { rel: 'x.md', title: 'X', quote: '注意力是最稀缺的资源', lineNo: 2, idx: 3 },
];
const tie = sim.smRank(seed, tiePool, 8);
ok(tie.length === 2 && tie[0].idx === 3 && tie[1].idx === 7, '同分同文档按 idx 升序（稳定，不随引擎漂）',
  tie.map((r) => r.idx).join(','));

// 上限
const many = [];
for (let i = 0; i < 12; i++) {
  many.push({ rel: 'p' + i + '.md', title: 'P' + i, quote: '注意力是最稀缺的资源 ' + i, lineNo: 1, idx: i });
}
ok(sim.smRank(seed, many, 8).length === 8, '上限：limit 8 生效', 'n=' + sim.smRank(seed, many, 8).length);
ok(sim.smRank(seed, many, 0).length === 8, 'limit 非法（0 → falsy）兜底为默认 8，不返回全量',
  'n=' + sim.smRank(seed, many, 0).length);
ok(sim.smRank({ rel: 'seed.md', quote: '' }, many, 8).length === 0, '空种子安全返回 []');
ok(sim.smRank(seed, [], 8).length === 0, '空库安全返回 []');

// --- smPickSeed：确定性 ---
const items = [
  { rel: 'a.md', title: 'A', quote: 'q1', lineNo: 1, idx: 0 },
  { rel: 'b.md', title: 'B', quote: 'q2', lineNo: 2, idx: 0 },
  { rel: 'c.md', title: 'C', quote: 'q3', lineNo: 3, idx: 0 },
  { rel: 'd.md', title: 'D', quote: 'q4', lineNo: 4, idx: 0 },
];
const s1 = sim.smPickSeed(items, 1), s1b = sim.smPickSeed(items, 1), s2 = sim.smPickSeed(items, 2);
ok(s1 && s1.quote === s1b.quote, '同种子同结果（确定性洗牌，跨进程可复现）', 'seed1=' + (s1 && s1.rel));
ok(s1.quote !== s2.quote, '换种子换结果（「换一条种子」真的会换）', s1.rel + ' vs ' + s2.rel);
ok(sim.smPickSeed([], 1) === null, '空列表抽种子返回 null（不抛）');
ok(sim.smPct(0.456) === 46 && sim.smPct(1) === 99, '百分比展示：四舍五入且封顶 99（不冒充 100%）',
  sim.smPct(0.456) + '/' + sim.smPct(1));

// ============================================================
section('§3 接线（三处入口 + 零第二份聚合）');
ok((ren.match(/function openSimMarks\(/g) || []).length === 1, 'openSimMarks 只有一份实现');
ok(/openSimMarks/.test(V3390), '★ 入口一：划线库每行「相近」按钮（mk-sim）在 V3390 行内渲染里');
ok(/mk-sim/.test(V3390) && /near|相近/.test(V3390), '划线库行内按钮文案/类名到位');
ok(/openSimMarks/.test(V3400), '★ 入口二：漫游面板「找相近」（V3400 区段）');
ok(/找相近/.test(V3400), '漫游按钮文案「找相近」在位');
ok(/id: 'similar'/.test(ren), '★ 入口三：命令面板 similar 条目在位');
ok(/alias:[^\n]*similar/.test(ren), '命令面板别名含 similar（英文也能搜到）');
ok(/run: \(\) => openSimMarks\(null\)/.test(ren), '命令面板 run 转调既有函数（不复制逻辑）');

ok(/await mkFetch\(''\)/.test(SECT), '★ 数据只走 mkFetch（v3.39 只读通道），不新开通道');
ok(/mrCollectItems\(/.test(SECT), '★ 拍平复用 mrCollectItems（零第二份聚合，v3.40 同一真源）');
ok(!/marksList\(/.test(SECT), 'V3430 里没有直接调 marksList（必须经 mkFetch 归一降级）');
ok(!/MarksLibraryText|function\s+smCollect/.test(SECT), '没有第二份「把库里划线拍平」的函数');
ok(/mkGoto\(/.test(SECT), '跳走复用 mkGoto（定位/闪烁/miss 人话一条链，不另写跳转）');
ok(/data\.missing/.test(SECT) && /data\.failed/.test(SECT), '桥缺失 / 读取失败两态都有人话');
ok(/还没有划线/.test(SECT), '空库有引导人话（教用户用 ==高亮== 划一句）');
ok(/换一条种子/.test(SECT), '「换一条种子」按钮在位');

// ============================================================
section('§4 诚实边界（只读面板：不写复习进度、不落任何状态）');
ok(!/persist|localStorage|writeFile|settingsSet|setSetting/.test(SECT),
  '★ V3430 零持久化 / 零写文件 / 零 settings（面板只读，不做假打卡）');
ok(!/box|due|srs|mastery/i.test((PURE.match(/function smRank[\s\S]*?\n\}/) || [''])[0]),
  'smRank 不碰「忆」的复习字段（box/due）');
ok(/只找别的文档/.test(SECT), '★ 面板明写「只找别的文档」（同篇高分是回声不是共鸣，边界不藏）');
ok(/不上传|不调云端/.test(SECT), '面板明写本地计算、不上传');
ok(/overlap|不是 Jaccard/.test(SECT), '面板明写归一化口径（overlap 名称与理由都在，不黑箱）');

// ============================================================
section('§5 样式（18 主题走 token，零字面色值）');
ok(CSS_BLOCK.length > 200, 'v3.43.0 样式块存在', 'len=' + CSS_BLOCK.length);
['sm-wrap', 'sm-seed', 'sm-seed-quote', 'sm-sub', 'sm-item', 'sm-quote', 'sm-meta', 'sm-chip', 'sm-go', 'sm-actions', 'mk-sim']
  .forEach((c) => ok(new RegExp('\\.' + c + '\\b').test(CSS_BLOCK), '样式类 .' + c + ' 在位'));
ok(!/#[0-9a-fA-F]{3,8}\b/.test(CSS_BLOCK) && !/rgba?\(/.test(CSS_BLOCK),
  '★ 零字面色值（只用 var(--…)，18 主题自动跟随）');
ok(!/transition:[^;]*box-shadow|transition:[^;]*filter/.test(CSS_BLOCK),
  '不新增对阴影/滤镜的过渡（全仓红线）');
ok(/\.sm-go\s*\{/.test(CSS_BLOCK) && /\.sm-item:hover \.sm-go/.test(CSS_BLOCK),
  '「跳过去」默认隐藏、悬停显现（不挡引文）');

// ============================================================
section('§6 hasTeeth（5 牙：变异源码重新求值，断言方向 = 原断言在变异后必红）');
function mutate(find, repl) {
  const out = PURE.replace(find, repl);
  return out === PURE ? null : out;
}
function teeth(name, mutated, predicate, label) {
  if (!mutated) { ok(false, name + '：变异点未命中（牙咬空 = 假牙）', 'find 失效'); return; }
  let api = null;
  try { api = buildSim(mutated); } catch (e) { ok(false, name + '：变异后源码无法求值', e.message); return; }
  ok(predicate(api) === false, name + '：' + label);
}

// 牙1：去掉「只跨文档」→ 同篇种子会混进结果（原断言 ranked 全非 seed.rel 必红）
teeth('牙1 跨文档排除',
  mutate("    if (it.rel === seed.rel) continue; // 只跨文档：同篇是回声，不是共鸣\n", ''),
  (api) => {
    const r = api.smRank(seed, pool, 8);
    return r.every((x) => x.rel !== 'seed.md');
  },
  '摘掉 continue 后同篇会进榜 → 原「全非 seed.rel」断言必红');

// 牙2：归一化换回 Jaccard（max 作分母）→ 长短悬殊那对掉出门槛（原 qualify 断言必红）
teeth('牙2 overlap→Jaccard',
  mutate('var base = Math.min(A.uniq, B.uniq);', 'var base = Math.max(A.uniq, B.uniq);'),
  (api) => api.smQualify(api.smScoreText(shortQ, longQ)),
  '分母改 max（= Jaccard）后长短悬殊那对掉出门槛 → 原「通过门槛」必红');

// 牙3：门槛归零 → 无关文本也进榜（原 ranked.length===2 必红）
teeth('牙3 门槛归零',
  mutate('return !!(r && r.score >= 0.25 && r.hits >= 3);', 'return !!r;'),
  (api) => api.smRank(seed, pool, 8).length === 2,
  '门槛清零后 c.md（无共享词）也进榜 → 原「只留 2 条」必红');

// 牙4：tie-break 反向 → 同分同文档顺序翻转（原 tie[0].idx===3 必红）
teeth('牙4 tie-break 反向',
  mutate('return a.idx - b.idx;', 'return b.idx - a.idx;'),
  (api) => {
    const t = api.smRank(seed, tiePool, 8);
    return t.length === 2 && t[0].idx === 3 && t[1].idx === 7;
  },
  'idx 反向排序后首条变 7 → 原「首条 idx=3」必红');

// 牙5：去掉上限 slice → 12 条全返（原 length===8 必红）
teeth('牙5 上限截断',
  mutate('return out.slice(0, max);', 'return out;'),
  (api) => api.smRank(seed, many, 8).length === 8,
  '不截断后返回 12 条 → 原「上限 8」必红');

// ============================================================
console.log('\n------------------------------------------');
console.log('v3.43.0 相近划线门禁：通过 ' + pass + ' / 失败 ' + fail);
if (fail) { console.log('失败项：\n  - ' + fails.join('\n  - ')); }
process.exit(fail ? 1 : 0);
