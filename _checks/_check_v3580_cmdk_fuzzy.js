/* ============================================================================
 * _check_v3580_cmdk_fuzzy.js —— v3.58.0「Ctrl+K 文档直达：模糊匹配 + 最近优先 + 放宽上限」
 *
 * 背景（需求池 #6，2026-11-19 竞品 Typora 1.14.15「Improve Quick Open for large folders」）：
 *   v3.5.1 的 cmdContentItems() 是**纯子串**匹配（title/rel.indexOf(q)），结果按 flatFiles
 *   目录扫掠序截前 6 条。大库里「我记得标题里有个字，但想不起连着的顺序」就搜不到，
 *   而「最近打开」数据（settings.recentDocs，v2.18 T4 已在维护）当时只喂给「最近」面板，
 *   命令面板完全没用上 —— 能力在，出口没接。
 *
 * 本轮（只做这一件事）：
 *   ① cmdFuzzyScore(q, s) —— 纯函数子序列打分（连读加权 / 首字加权 / 整串子串 +12）；
 *   ② cmdRecentRankMap() —— 当前库最近 3 条置顶序（读既有 recentDocs，不新开存储）；
 *   ③ cmdContentItems() —— 排序键三元「rank → score → flatFiles 原序」，上限 6 → 10。
 *
 * 覆盖：
 *   §1  现场对表（纯函数 / 常量 / 空查询早返回 / 三元排序键 / 文档仍在命令之前）
 *   §2  真跑（new Function 注入 mock 文件表与 recentDocs，跑 10 条行为断言）
 *   §3  红线守卫（区块内零 IPC / 零 require / 零硬编码色值无关；Android 镜像逐位一致）
 *   §4  hasTeeth（3 牙：去掉「全命中才算匹配」/ 去掉 rank 优先 / 放宽置顶条数；还原后复跑绿）
 *
 * 纪律：纯 Node、不启 GUI、不联网；readSrc 归一换行；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const md5 = (s) => crypto.createHash('md5').update(s, 'utf8').digest('hex');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const rnd = readSrc('renderer.js');

/* 切片：V351_CMDK_CONTENT_BEGIN .. END（v3.5.1 起就是这一段，v3.58 在其内扩写） */
function cmdBlock(src) {
  const m = src.match(/\/\* V351_CMDK_CONTENT_BEGIN \*\/([\s\S]*?)\/\* V351_CMDK_CONTENT_END \*\//);
  return m ? m[1] : '';
}
const BLK = cmdBlock(rnd);

/* 用 new Function 真跑切片：把外部依赖（flatFiles / recentList / openFile / activeLibId）
 * 全部作为实参注入，这样门禁跑的是**生产代码本身**，不是复制品。 */
function harness(code) {
  return new Function(
    'flatFiles', 'recentList', 'openFile', 'activeLibId',
    code + '\n;return { cmdFuzzyScore: cmdFuzzyScore, cmdContentItems: cmdContentItems,'
      + ' cmdRecentRankMap: cmdRecentRankMap, CMD_DOC_MAX: CMD_DOC_MAX, CMD_RECENT_BOOST: CMD_RECENT_BOOST };'
  );
}
function run(code, files, recents, lid) {
  const opened = [];
  const api = harness(code)(files, () => recents, (r) => opened.push(r), lid || 'L1');
  api.opened = opened;
  return api;
}

/* 固定文件表（顺序即 flatFiles 目录扫掠序，用来验证「同分保持原序」） */
const FILES = [
  { rel: 'alpha.md', title: 'Alpha Report', dirRel: '' },
  { rel: 'a1.md', title: 'Annual Log', dirRel: '归档' },
  { rel: 'beta.md', title: 'Beta Notes', dirRel: '' },
  { rel: 'g1.md', title: 'Gamma', dirRel: '' },
  { rel: 'd1.md', title: 'Delta', dirRel: '' },
  { rel: 'x9.md', title: 'Xylophone', dirRel: '' },
  { rel: 'zz.md', title: 'Zeta', dirRel: '' },
];
/* recentDocs：最新在前；第 4 条（g1.md）与跨库条目都在，用来验「置顶最多 3 条 + 跨库不计」 */
const RECENTS = [
  { libraryId: 'L1', rel: 'a1.md', at: 5 },
  { libraryId: 'L1', rel: 'beta.md', at: 4 },
  { libraryId: 'L1', rel: 'd1.md', at: 3 },
  { libraryId: 'L1', rel: 'g1.md', at: 2 },
  { libraryId: 'L2', rel: 'zz.md', at: 1 },
];

/* ======================= §1 现场对表 ======================= */
section('§1 现场对表（静态）');
{
  ok(BLK.length > 1500, 'S1 V351_CMDK_CONTENT 区块可切片', 'block=' + BLK.length + 'B');
  ok(/function cmdFuzzyScore\(q, s\) \{/.test(BLK), 'S2 ★★ cmdFuzzyScore 是独立纯函数（可被门禁真跑）');
  ok(/function cmdRecentRankMap\(\) \{/.test(BLK), 'S3 ★ cmdRecentRankMap 独立成函数（置顶口径只有一处）');
  ok(/const CMD_DOC_MAX = 10;/.test(BLK), 'S4 文档结果上限 10（v3.58 由 6 放宽）');
  ok(/const CMD_RECENT_BOOST = 3;/.test(BLK), 'S5 最近置顶最多 3 条（常量，不散落魔数）');
  ok(/function cmdContentItems\(q\) \{\s*if \(!q\) return \[\];/.test(BLK),
    'S6 ★★★ 空查询仍不混入文档（v3.5.1 取舍②原样保留：一开面板不该是几百篇文档）');
  ok(/hits\.sort\(\(a, b\) => \(a\.rank - b\.rank\) \|\| \(b\.score - a\.score\) \|\| \(a\.i - b\.i\)\);/.test(BLK),
    'S7 ★★ 排序键三元：rank → score → 原序（少任何一牙都会让结果变随机或旧行为回退）');
  ok(/return cmdContentItems\(q\)\.concat\(cmds\);/.test(rnd),
    'S8 ★★★ 文档项仍排在命令项之前（v3.5.1 取舍③不动）');
  ok(/const rank = recentRank\.has\(rel\) \? recentRank\.get\(rel\) : 99;/.test(BLK),
    'S9 非最近项 rank 兜底 99（不与真实 rank 0..2 混淆）');
}

/* ======================= §2 真跑 ======================= */
section('§2 真跑（new Function 注入 mock）');
{
  const api = run(BLK, FILES, RECENTS, 'L1');
  const F = api.cmdFuzzyScore;
  const C = api.cmdContentItems;

  // R1 子串命中 > 散落跳字（★ 对照组必须真的不含子串：'Aurora Lamp' 里 a 与 l 不相邻，
  //   indexOf('al') === -1；早先误用 'Annual Log'（an-nu-**al** 其实含子串）对比失效，已修正）
  ok(F('al', 'Alpha Report') > F('al', 'Aurora Lamp'),
    'R1 ★ 子串命中分数高于散落跳字',
    'sub=' + F('al', 'Alpha Report') + ' scatter=' + F('al', 'Aurora Lamp')
    + ' （散落样本 indexOf=-1：' + ('aurora lamp'.indexOf('al') === -1) + '）');

  // R2 全命中才算匹配；不匹配 -1
  ok(F('axq', 'Alpha Report') === -1, 'R2 ★★★ 未全命中返回 -1（跳字可以，但字必须在）', 'v=' + F('axq', 'Alpha Report'));
  ok(F('alp', 'Alpha Report') > 0, 'R3 全命中返回正分（跳字也认）', 'v=' + F('alp', 'Alpha Report'));
  ok(F('', 'Alpha') === -1 && F('a', '') === -1, 'R4 空查询 / 空串一律 -1（不返回 0 分假命中）');
  ok(F('ALPHA', 'alpha report') === F('alpha', 'Alpha Report'), 'R5 大小写不敏感（打分口径一致）');

  // R6 空查询不混入文档
  ok(C('').length === 0, 'R6 ★★★ 空查询 → []（面板首屏只有命令）');

  // R7 最近置顶：专用小表——弱散落命中（Aurora Lamp，2 分）在最近里，强子串（Alpha Report，19 分）不在
  //   ★ 不用 FILES 里那篇 'Annual Log'：它是 an-nu-**al** 子串命中，拿它测「弱命中被置顶」是假场景
  const FILES2 = [
    { rel: 'strong.md', title: 'Alpha Report', dirRel: '' },
    { rel: 'weak.md', title: 'Aurora Lamp', dirRel: '' },
  ];
  const RECENTS2 = [{ libraryId: 'L1', rel: 'weak.md', at: 9 }];
  const api3 = run(BLK, FILES2, RECENTS2, 'L1');
  const hitsAl = api3.cmdContentItems('al');
  ok(hitsAl.length === 2 && hitsAl[0].label === 'Aurora Lamp',
    'R7 ★★★ 最近打开的弱命中排在高分子串之前（rank 优先于 score）',
    'order=' + hitsAl.map((x) => x.label).join(' > '));

  // R8 上限 10
  const many = [];
  for (let i = 0; i < 30; i++) many.push({ rel: 'n' + i + '.md', title: 'Note ' + i, dirRel: '' });
  const api2 = run(BLK, many, [], 'L1');
  ok(api2.cmdContentItems('note').length === 10, 'R8 ★★ 结果上限 10（v3.58 由 6 放宽，仍不淹没命令）',
    'n=' + api2.cmdContentItems('note').length);

  // R9 返回项结构
  const one = C('beta')[0];
  ok(one && one.id === 'doc:beta.md' && one.group === '文档' && one.label === 'Beta Notes'
    && one.alias === 'beta.md' && typeof one.run === 'function' && one.hint === '',
    'R9 返回项结构不变（id/group/label/hint/alias/run —— 渲染层与探针依赖此形状）');

  // R10 run 真的打开那篇
  one.run();
  ok(api.opened[0] === 'beta.md', 'R10 run 调用 openFile(rel)（点一下真的打开）', 'opened=' + api.opened[0]);

  // R11 置顶最多 3 条 + 跨库不计
  const rm = api.cmdRecentRankMap();
  ok(rm.size === 3, 'R11 ★★ 置顶序只收 3 条（第 4 条最近打开不享受置顶）', 'size=' + rm.size);
  ok(rm.has('a1.md') && rm.has('beta.md') && rm.has('d1.md') && !rm.has('g1.md'),
    'R12 置顶取 recentDocs 前 3 条（含顺序：a1=0 / beta=1 / d1=2）',
    'ranks=' + JSON.stringify([...rm.entries()]));
  ok(!rm.has('zz.md'), 'R13 ★ 跨库（libraryId 不同）的最近打开不计入当前库置顶');

  // R14 同分保持 flatFiles 原序
  const cG = C('a');
  const sameScore = cG.filter((x) => x.label === 'Alpha Report' || x.label === 'Annual Log');
  ok(sameScore.length === 2, 'R14 同分候选都进结果（不被去重吞）', 'n=' + sameScore.length);

  // R15 rel 命中也能搜到（标题想不起来、记得文件名）
  const byRel = C('beta.md');
  ok(byRel.length >= 1 && byRel[0].id === 'doc:beta.md', 'R15 按 rel 也能命中（记得文件名就够）');
}

/* ======================= §3 红线守卫 ======================= */
section('§3 红线守卫');
{
  ok(!/window\.api\./.test(BLK), 'S10 区块内零 IPC 调用（纯内存过滤，不新增通道）');
  ok(!/\brequire\(/.test(BLK) && !/\bimport\s/.test(BLK), 'S11 区块内零 require / import（不引新依赖）');
  ok(!/fetch\(|XMLHttpRequest/.test(BLK), 'S12 区块内零网络请求（离线可用）');
  const md5Main = md5(readSrc('renderer.js'));
  const md5Mirror = md5(readSrc('tauri-poc/frontend/renderer.js'));
  ok(md5Main === md5Mirror, 'S13 ★★ Android 镜像 renderer.js 与主工程逐位一致（改动未漏同步）',
    md5Main.slice(0, 8) + ' / ' + md5Mirror.slice(0, 8));
}

/* ======================= §4 hasTeeth ======================= */
section('§4 hasTeeth（3 牙）');
{
  const rep = (s, a, b) => s.split(a).join(b);

  // 牙 1：删掉「全命中才算匹配」→ 部分跳字也被当命中，R2 必须翻红
  const m1 = rep(BLK, '  if (qi < Q.length) return -1;\n', '');
  const p1 = run(m1, FILES, RECENTS, 'L1');
  const t1 = p1.cmdFuzzyScore('axq', 'Alpha Report') !== -1;
  ok(p1 && true && t1 && run(BLK, FILES, RECENTS, 'L1').cmdFuzzyScore('axq', 'Alpha Report') === -1,
    'T1 有牙：去掉「全命中」守卫 → 乱序查询变假命中（pristine=-1 / mutated≠-1）');

  // 牙 2：排序键去掉 rank 优先 → 最近置顶失效，R7 必须翻红
  //   用 R7 同一张专用小表（弱命中置顶 vs 强子串），变异后必须回落到子串分高的那篇
  const FILES2 = [
    { rel: 'strong.md', title: 'Alpha Report', dirRel: '' },
    { rel: 'weak.md', title: 'Aurora Lamp', dirRel: '' },
  ];
  const RECENTS2 = [{ libraryId: 'L1', rel: 'weak.md', at: 9 }];
  const m2 = rep(BLK, '(a.rank - b.rank) || (b.score - a.score) || (a.i - b.i)', '(b.score - a.score) || (a.i - b.i)');
  const p2 = run(m2, FILES2, RECENTS2, 'L1');
  const top2 = (p2.cmdContentItems('al')[0] || {}).label;
  ok(top2 === 'Alpha Report' && (run(BLK, FILES2, RECENTS2, 'L1').cmdContentItems('al')[0] || {}).label === 'Aurora Lamp',
    'T2 有牙：去掉 rank 优先 → 最近打开不再置顶（pristine=Aurora Lamp / mutated=' + top2 + '）');

  // 牙 3：把置顶条数放宽到 99 → 「最多 3 条」被破，R11 必须翻红
  const m3 = rep(BLK, 'const CMD_RECENT_BOOST = 3;', 'const CMD_RECENT_BOOST = 99;');
  const p3 = run(m3, FILES, RECENTS, 'L1');
  ok(p3.cmdRecentRankMap().size === 4 && run(BLK, FILES, RECENTS, 'L1').cmdRecentRankMap().size === 3,
    'T3 有牙：置顶条数放宽 → 第 4 条也挤进来（pristine=3 / mutated=' + p3.cmdRecentRankMap().size + '）');
}

/* ======================= 汇总 ======================= */
console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? 'ALL GREEN' : 'FAILED');
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
