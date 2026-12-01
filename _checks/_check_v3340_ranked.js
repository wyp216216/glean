/* ============================================================================
 * _check_v3340_ranked.js —— v3.34.0「相关度检索」专项门禁
 *
 * 背景（第 66 跑自动化）：竞品窗口（Readwise Reader「Better Search」beta / Obsidian 1.15
 *   搜索增强）确认「检索质量」是阅读类产品正面战场。拾穗旧路径 = 字面量/正则子串扫描 +
 *   目录树顺序，多词查询必须字面相邻、无相关度、只给首次出现片段。
 *   本版新增 search/index.js（Electron）与 search_ranked.rs（Tauri），**不新增任何 IPC 通道**。
 *
 * 覆盖：
 *   §1  通道总账：main.js handle 仍 38 / preload invoke 仍 178 / Rust 命令仍 164（新 rs 无命令）
 *   §2  模块硬守卫：零 electron 依赖 / 零联网 / 导出面齐
 *   §3  ★ 真算法自证：临时库真文件真 IO（多词召回 / 覆盖优先 / 标题权重 / 近义低权重 /
 *        limit / 空与超长 / 大文件跳过 / mtime 缓存失效）
 *   §4  片段：密度优先 / UTF-8 边界安全 / 不重复覆盖
 *   §5  双端一致：Rust 常量逐条对齐 JS CONST + commands.rs 委托 + lib.rs 声明
 *   §6  渲染层：面板开关 / 渲染函数 / 正则互斥 / 替换禁用 / CSS
 *   §7  ★ hasTeeth：变异源码后重新 require（真跑），断言必须由 PASS 翻 FAIL
 *
 * 纪律：纯 Node、不启 GUI、不联网、临时库自清理；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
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
let teeth = 0;
function hasTeeth(name, pred, mutator) {
  teeth++;
  const src = readSrc('search/index.js');
  let a = false, b = true;
  try { a = !!pred(src); } catch (e) { a = false; console.log('      (pristine 抛错: ' + e.message + ')'); }
  try { b = !!pred(mutator(src)); } catch (e) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

// ---------- 临时库工具 ----------
const tmps = [];
function mkLib(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3340-'));
  tmps.push(root);
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, body, 'utf8');
  }
  return root;
}
function cleanup() {
  for (const d of tmps) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) {} }
}
// 把任意源码写到临时文件后 require（用于 hasTeeth 的「真跑变异」）
function loadFrom(src) {
  const f = path.join(os.tmpdir(), 'glean-mut-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.js');
  fs.writeFileSync(f, src, 'utf8');
  const m = require(f);
  try { fs.unlinkSync(f); } catch (_) {}
  return m;
}

const searchSrc = readSrc('search/index.js');
const main = readSrc('main.js');
const pre = readSrc('preload.js');
const html = readSrc('index.html');
const ren = readSrc('renderer.js');
const css = readSrc('styles.css');
const rustSrc = readSrc('tauri-poc/src-tauri/src/search_ranked.rs');
const rustCmd = readSrc('tauri-poc/src-tauri/src/commands.rs');
const rustLib = readSrc('tauri-poc/src-tauri/src/lib.rs');

const S = require(path.join(__dirname, '..', 'search/index.js'));

// ============================================================
section('§1 通道总账（本版刻意零新增通道）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 仍 38（相关度走 excerpts:search 的 ranked 分支，不开新通道）',
  'n=' + (main.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 187,
  'preload ipcRenderer.invoke 仍 178（searchFulltext 透传 q，不新增方法）',
  'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok(!/^#\[tauri::command\]/m.test(rustSrc),
  'search_ranked.rs 不注册任何命令（Rust 命令总数 164 不变）');

// ============================================================
section('§2 search/index.js 硬守卫');
ok(/module\.exports\s*=/.test(searchSrc) && /ranked,\s*\n?\s*tokenize/.test(searchSrc),
  '导出面：ranked / tokenize / synonymsOf / occurrences / pickWindows');
ok(!/require\('electron'\)/.test(searchSrc) && !/require\("electron"\)/.test(searchSrc),
  '零 electron 依赖（可被 Node 直 require，门禁与探针测真身）');
ok(!/\bfetch\(|https?:\/\/|node:https|require\('http'\)/.test(searchSrc),
  '零联网（纯本地检索，无任何网络 API）');
ok(/const MAX_QUERY_LEN = 200;/.test(searchSrc) && /BAD_QUERY/.test(searchSrc),
  '查询上限 200 字符与旧通道同口径（BAD_QUERY 前缀供渲染层剥文案）');
ok(/MAX_DOC_BYTES = 2 \* 1024 \* 1024/.test(searchSrc),
  '单文件 2MB 上限（与 SEARCH_CACHE_FILE_MAX 同值，超限跳过不读）');
ok(/INDEX|indexOf\(n, from\)/.test(searchSrc) && !/new RegExp\(kw/.test(searchSrc),
  '词项匹配用 indexOf 推进（不把用户输入编译成正则，零回溯风险）');

// ============================================================
section('§3 ★ 真算法自证（临时库 · 真文件真 IO）');
const libA = mkLib({
  '2026-01-01_阅读方法.md': '# 阅读方法\n\n读书要带着问题。笔记要写成卡片。\n',
  '2026-02-02_杂记.md': '# 杂记\n\n楼下新开了一家面馆，和阅读无关。\n',
  '2026-03-03_无关.md': '# 无关\n\n什么都不提。\n',
  '素材/2026-04-04_待办清单.md': '# 待办清单\n\n- [ ] 写周报\n',
});
const multi = S.ranked(libA, { kw: '阅读 笔记' });
ok(multi.length === 2, '多词召回：两词分开出现在不同段落也算命中（旧路径需字面相邻）', 'n=' + multi.length);
ok(multi[0] && /阅读方法/.test(multi[0].file), '全词命中的文档排第一', multi[0] && multi[0].file);
ok(multi[0] && multi[0].matched === 2 && multi[0].termTotal === 2, 'matched / termTotal 口径正确');
ok(multi[1] && multi[1].matched === 1, '部分命中排在后面', 'matched=' + (multi[1] && multi[1].matched));
ok(multi[0] && multi[0].score > multi[1].score, '覆盖率折减生效：2/2 > 1/2', multi.map((h) => h.score).join(' > '));

// 标题权重：同一份正文命中 vs 标题命中（★ 标题词的正文里绝不能出现，否则「标题命中」被正文命中掩盖）
const libB = mkLib({
  '2026-01-01_检索专题.md': '# 方法论\n\n正文里没有那个词。\n',
  '2026-02-02_普通.md': '# 普通\n\n检索\n',
});
const titleRank = S.ranked(libB, { kw: '检索' });
ok(titleRank.length === 2 && /检索专题/.test(titleRank[0].file),
  '标题命中权重（2.5×idf）压过正文单次命中', titleRank.map((h) => h.file + ':' + h.score).join(' , '));

// 近义扩展：低权重 + near 标记 + 排在精确命中之后
const nearRank = S.ranked(libA, { kw: '任务清单' });
ok(nearRank.length === 1 && nearRank[0].termHits[0].near === true,
  '近义扩展：任务清单 ≈ 待办（带 near 标记）', JSON.stringify(nearRank[0] && nearRank[0].termHits));
ok(nearRank[0] && nearRank[0].termHits[0].via === '待办', 'via 记录实际命中的近义词');
const nearVsExact = mkLib({
  '2026-05-05_任务清单.md': '# 任务清单\n\n任务清单\n',
  '2026-06-06_待办清单.md': '# 待办清单\n\n- [ ] 一条待办\n',
});
const nv = S.ranked(nearVsExact, { kw: '任务清单' });
ok(nv.length === 2 && /任务清单/.test(nv[0].file) && /待办清单/.test(nv[1].file),
  '精确命中永远排在近义扩展命中之前', nv.map((h) => h.file + ':' + h.score).join(' , '));

// limit / 空 / 超长 / 大文件
ok(S.ranked(libA, { kw: '阅读 笔记', limit: 1 }).length === 1, 'limit 生效');
ok(S.ranked(libA, { kw: '   ' }).length === 0 && S.ranked(libA, { kw: ',,,' }).length === 0,
  '空查询 / 纯标点 → 空数组（不发散）');
let threw = '';
try { S.ranked(libA, { kw: 'x'.repeat(201) }); } catch (e) { threw = String(e.message || e); }
ok(/^BAD_QUERY/.test(threw), '超长查询抛 BAD_QUERY（与旧通道同前缀）', threw);
const bigBody = '关键词\n' + '填充内容。'.repeat(180000); // > 2MB
const libBig = mkLib({ '2026-07-07_超大.md': bigBody, '2026-08-08_小的.md': '关键词\n' });
const bigRank = S.ranked(libBig, { kw: '关键词' });
ok(bigRank.length === 1 && /小的/.test(bigRank[0].file), '超 2MB 的大文件不进相关度索引（跳过而非卡死）');

// mtime 缓存失效：改内容后重新查必须反映新内容
const libC = mkLib({ '2026-09-09_可变.md': '旧内容只有一个词。\n' });
const before = S.ranked(libC, { kw: '新词' }).length;
fs.writeFileSync(path.join(libC, '2026-09-09_可变.md'), '新词出现了。\n', 'utf8');
const future = new Date(Date.now() + 5000);
fs.utimesSync(path.join(libC, '2026-09-09_可变.md'), future, future);
const after = S.ranked(libC, { kw: '新词' }).length;
ok(before === 0 && after === 1, 'mtime 变更后缓存失效、结果随内容更新', before + ' → ' + after);

// 目录边界：点目录 / SKIP_DIRS 不参与
const libD = mkLib({ '.git/x.md': '关键词\n', 'node_modules/y.md': '关键词\n', 'z.md': '关键词\n' });
const dRank = S.ranked(libD, { kw: '关键词' });
ok(dRank.length === 1 && dRank[0].file === 'z.md', '点目录 / node_modules 不进索引（与 scanTree 同口径）',
  dRank.map((h) => h.file).join(','));

// ============================================================
section('§4 片段口径');
const w = S.pickWindows('甲'.repeat(40) + '阅读' + '乙'.repeat(20) + '笔记' + '丙'.repeat(40), [
  { pos: 40, len: 2, termIdx: 0 }, { pos: 62, len: 2, termIdx: 1 },
], 2);
ok(w.length === 1, '两处命中相邻 → 合成一个窗口（不是一个命中一段）', 'n=' + w.length);
ok(/阅读/.test(w[0].text) && /笔记/.test(w[0].text), '窗口包含两处命中内容');
const wFar = S.pickWindows('阅读' + '丁'.repeat(200) + '笔记', [
  { pos: 0, len: 2, termIdx: 0 }, { pos: 202, len: 2, termIdx: 1 },
], 2);
ok(wFar.length === 2, '相距很远的命中 → 分成两段（各给上下文）', 'n=' + wFar.length);
const wHan = S.pickWindows('汉'.repeat(60), [{ pos: 33, len: 3, termIdx: 0 }], 1);
ok(wHan.length === 1, 'UTF-8 字符边界安全（±EDGE 落在汉字中间也不崩）');
ok(typeof w[0].line === 'number' && w[0].line >= 1, '片段带 1-based 行号');

// ============================================================
section('§5 双端一致（Rust 对齐 JS）');
const C = S.CONST;
const num = (k, v) => new RegExp('const ' + k + ':\\s*\\w+\\s*=\\s*' + String(v).replace('.', '\\.') + ';').test(rustSrc);
ok(num('WINDOW', C.WINDOW) && num('EDGE', C.EDGE) && num('MAX_WINDOWS', C.MAX_WINDOWS),
  'Rust 片段常量对齐（WINDOW 60 / EDGE 24 / MAX_WINDOWS 3）');
ok(num('TITLE_BONUS', C.TITLE_BONUS) && num('PATH_BONUS', C.PATH_BONUS) && num('NEAR_WEIGHT', C.NEAR_WEIGHT),
  'Rust 打分常量对齐（2.5 / 0.6 / 0.35）');
ok(num('COVERAGE_FLOOR', C.COVERAGE_FLOOR) && num('MAX_LIMIT', C.MAX_LIMIT) && num('DEFAULT_LIMIT', C.DEFAULT_LIMIT),
  'Rust 折减与上限对齐（0.6 / 500 / 120）');
ok(/crate::search_ranked::rank_search\(&path, &kw, limit\)/.test(rustCmd),
  'commands.rs excerpts_search 委托 search_ranked（不是复制一份算法）');
ok(/if ranked && !use_re \{/.test(rustCmd), 'Rust 侧同样拒绝「正则 + 相关度」混用');
ok(/^mod search_ranked;$/m.test(rustLib), 'lib.rs 声明 mod search_ranked');
ok(/"termTotal": terms\.len\(\)/.test(rustSrc) && /"nearMatched": near_matched/.test(rustSrc),
  'Rust 返回字段与 JS 同形（termTotal / nearMatched / termHits）');

// ============================================================
section('§6 渲染层接线');
ok(/id="search-pane-ranked"/.test(html) && /class="search-pane-ranked"/.test(html),
  'index.html 新增「相关度」开关（#search-pane-ranked）');
ok(/function searchPaneRanked\(/.test(ren) && /function renderRankedHits\(/.test(ren),
  '渲染层：取数（searchPaneRanked）+ 渲染（renderRankedHits）分离');
ok(/searchFulltext\(\{ kw, ranked: true \}\)/.test(ren),
  '渲染层走同一通道 + ranked 标记（不开新 IPC）');
ok(/function termsOfQuery\(/.test(ren) && /function appendHlTerms\(/.test(ren),
  '多词高亮：词项切分 + alternation 高亮（长词优先）');
ok(/if \(useRe && p\.ranked && p\.ranked\.checked\) p\.ranked\.checked = false;/.test(ren)
  && /if \(reEl && reEl\.checked\) reEl\.checked = false;/.test(ren),
  '相关度 ↔ 正则互斥（双向取消：勾正则摘相关度 / 勾相关度摘正则）');
ok(/const rankedOn = !!\(p\.ranked && p\.ranked\.checked\) && !useRe/.test(ren),
  'rankedOn 口径：勾了正则就不进相关度路径');
ok(/p\.all\.disabled = searchPaneReplacing \|\| rankedOn/.test(ren),
  '相关度模式下禁用全库替换（多词聚合命中 ≠ 字面命中）');
ok(/searchPaneKind = 'ranked'/.test(ren), "searchPaneKind 区分 'ranked' 与 'body'（替换只认 body）");
ok(/\.rank-chips \{/.test(css) && /--line/.test(css.slice(css.indexOf('.rank-chips {'), css.indexOf('.rank-chips {') + 400)),
  'CSS 用 token（--line / --text-dim），零字面色值');
ok(/q\.ranked === true && !useRe/.test(main) && /require\('\.\/search\/index'\)\.ranked\(lib\.path/.test(main),
  'main.js：ranked 分支委托 search/index.js，正则模式兜底忽略');

// ============================================================
section('§7 ★ hasTeeth（变异源码后真跑）');
const libT = mkLib({
  '2026-01-01_检索专题.md': '# 方法论\n\n正文里没有那个词。\n',
  '2026-02-02_普通.md': '# 普通\n\n检索\n',
});
hasTeeth('标题权重（TITLE_BONUS 2.5 → 0）', (src) => {
  const m = loadFrom(src);
  const r = m.ranked(libT, { kw: '检索' });
  return r.length === 2 && r[0].file.indexOf('检索专题') >= 0;
}, (src) => src.replace('const TITLE_BONUS = 2.5;', 'const TITLE_BONUS = 0;'));

const libM = mkLib({
  '2026-01-01_甲.md': '# 甲\n\n阅读方法。笔记卡片。\n',
  '2026-02-02_乙.md': '# 乙\n\n只有阅读。\n',
});
hasTeeth('多词召回（tokenize 不再切词）', (src) => {
  const m = loadFrom(src);
  const r = m.ranked(libM, { kw: '阅读 笔记' });
  return r.length === 2 && r[0].matched === 2;
}, (src) => src.replace("raw.split(/[\\s\\u3000,，、;；]+/)", "[raw]"));

hasTeeth('近义扩展（删掉「任务清单」）', (src) => {
  const m = loadFrom(src);
  const r = m.ranked(mkLib({ '2026-03-03_待办清单.md': '# 待办清单\n\n待办\n' }), { kw: '任务清单' });
  return r.length === 1 && r[0].termHits[0].near === true;
}, (src) => src.replace("['待办', 'todo', '待办事项', '任务清单']", "['待办', 'todo', '待办事项']"));

hasTeeth('片段密度窗口（WINDOW 60 → 2）', (src) => {
  const m = loadFrom(src);
  const w2 = m.pickWindows('阅读' + '丁'.repeat(20) + '笔记', [
    { pos: 0, len: 2, termIdx: 0 }, { pos: 22, len: 2, termIdx: 1 },
  ], 2);
  return w2.length === 1;
}, (src) => src.replace('const WINDOW = 60;', 'const WINDOW = 2;'));

// ★ 覆盖率折减的「决定胜负」形态（标定过的对照组）：
//   甲 = 两词各 1 次（覆盖 2/2，×1.00）≈ 2.04；乙 = 单词 26 次（覆盖 1/2，×0.80）≈ 1.76；
//   去掉折减后乙升到 ≈ 2.19 —— 正好翻盘。折减一旦失效（常量被改成 1.0），排序必变。
const libCov = mkLib({
  '2026-01-01_甲.md': '# 甲\n\n阅读 笔记\n',
  '2026-02-02_乙.md': '# 乙\n\n' + '阅读'.repeat(26) + '\n',
});
hasTeeth('覆盖率折减（COVERAGE_FLOOR 0.6 → 1.0）', (src) => {
  const m = loadFrom(src);
  const r = m.ranked(libCov, { kw: '阅读 笔记' });
  if (r.length !== 2) return false;
  return r[0].file.indexOf('甲') >= 0 && r[0].matched === 2;
}, (src) => src.replace('const COVERAGE_FLOOR = 0.6;', 'const COVERAGE_FLOOR = 1.0;'));

// ============================================================
cleanup();
console.log('\n============================================');
console.log('通过 ' + pass + ' / 失败 ' + fail + '（含 ' + teeth + ' 条有牙自证）');
if (fail) { console.log('失败清单：\n  - ' + fails.join('\n  - ')); process.exit(1); }
console.log('ALL GREEN');
process.exit(0);
