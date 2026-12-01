/* ============================================================================
 * _check_v36_search_index.js —— v3.6 R2「全文搜索 mtime 增量索引」专项门禁
 *
 * 背景：竞品对标（docs/竞品分析-2026-10-31.md G2）——旧 excerpts:search 每次请求逐文件
 *   readFileSync、上限 60 文件，大库「搜不到 + 搜得慢」。v3.6 改为按库 mtime 缓存：
 *   未变文件直接复用内容，只有变更/新增的才重读，消失的出缓存；文件数上限 60 → 5000。
 *   ★ 搜索语义零变化（正则扫描、命中结构、行号游标是渲染层与既有门禁的既定契约）。
 *
 * 覆盖：
 *   §1  SEARCH_CACHE 按库隔离 + 失效三律（未变保留 / 变更重读占位 / 消失剔除）
 *   §2  上限滚版：MAX_FILES 60 → 5000；MAX_HITS 1000 / 关键词 200 字符不变（契约不漂）
 *   §3  缓存护栏：单文件 >2MB 不进缓存（SEARCH_CACHE_FILE_MAX）
 *   §4  语义不漂：useRe / BAD_REGEX / BAD_QUERY / 单向行号游标（禁止 O(n²) 切前缀数换行）
 *   §5  ★ hasTeeth：变异源（删失效剔除 / 改 5000 回 60 / 删 useRe）→ 探针须 FAIL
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
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const main = readSrc('main.js');
const SEG = main.slice(main.indexOf('// ---------- v3.6 R2：全文搜索 mtime 索引缓存'), main.indexOf('// ---------- v2.8 #4 待办聚合'));

section('§1 缓存结构与失效三律');
ok(/const SEARCH_CACHE = new Map\(\)/.test(SEG), 'SEARCH_CACHE 声明存在');
ok(/SEARCH_CACHE\.set\(lib\.id, m\)/.test(SEG), '缓存按 libraryId 隔离（切库换缓存）');
ok(/hit\.mtimeMs === st\.mtimeMs\) continue/.test(SEG), '未变：缓存保留（零读盘）');
ok(/mtimeMs: st\.mtimeMs, raw: null/.test(SEG), '变更/新增：占位重读');
ok(/if \(!seen\.has\(k\)\) cache\.delete\(k\)/.test(SEG), '消失的文件同步出索引');

section('§2 上限滚版与契约不漂');
ok(/const MAX_FILES = 5000/.test(SEG), 'MAX_FILES 60 → 5000（mtime 索引兜底后放大覆盖面）');
ok(/MAX_HITS = 1000/.test(SEG), 'MAX_HITS 1000 不变（契约）');
ok(/BAD_QUERY: 关键词\/正则过长（上限 200 字符）/.test(SEG), '关键词 200 字符上限不变（契约）');
ok(/BAD_REGEX: /.test(SEG), '非法正则不吞（BAD_REGEX 抛回，契约）');
ok(/const useRe = q\.regex === true/.test(SEG), 'useRe 双模式口径保留（普通/正则）');

section('§3 缓存护栏');
ok(/SEARCH_CACHE_FILE_MAX = 2 \* 1024 \* 1024/.test(SEG), '单文件 >2MB 不进缓存（防内存膨胀）');
ok(/st\.size <= SEARCH_CACHE_FILE_MAX\) cache\.set\(abs/.test(SEG), '缓存写入有大小闸');

section('§4 语义不漂');
ok(/raw\.charCodeAt\(i\) === 10\) curLine\+\+/.test(SEG), '单向行号游标保留（O(n)，禁 O(n²) 切前缀）');
ok(/matchAll\(re\)/.test(SEG), 'matchAll 逐命中收集保留（命中结构契约）');
ok(/snippets\.push\(\{/.test(SEG) && /before: raw\.slice/.test(SEG) && /after: raw\.slice/.test(SEG),
  'snippets 明细结构保留（line/index/length/text/before/after）');

section('§5 hasTeeth（变异自证）');
hasTeeth('§1 失效剔除有牙（删剔除循环 → 探针 FAIL）',
  (s) => /if \(!seen\.has\(k\)\) cache\.delete\(k\)/.test(s.slice(s.indexOf("ipcMain.handle('excerpts:search'"))),
  main, main.replace('if (!seen.has(k)) cache.delete(k)', 'if (false) cache.delete(k)'));
hasTeeth('§2 上限有牙（5000 回 60 → 探针 FAIL）',
  (s) => /const MAX_FILES = 5000/.test(s), main, main.replace('const MAX_FILES = 5000', 'const MAX_FILES = 60'));
hasTeeth('§2 useRe 有牙（删声明 → 探针 FAIL）',
  (s) => /const useRe = q\.regex === true/.test(s), main, main.replace('const useRe = q.regex === true', ''));

console.log('\n============================================');
console.log('  _check_v36_search_index：' + pass + ' 通过 / ' + fail + ' 失败（hasTeeth ' + teeth + ' 组）');
if (fails.length) { console.log('  失败清单：\n    - ' + fails.join('\n    - ')); process.exit(1); }
console.log('  ALL GREEN');
process.exit(0);
