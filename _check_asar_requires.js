/* asar 内 require 链闭合探针（v2.7 新增防线）
   背景：手工 staging 走的是 package.json build.files **白名单**，只列了 50 个包；
   electron-builder 自己算的全量生产依赖树是 52 个包。白名单一旦漏掉某个被（懒）加载的
   传递依赖，构建、单元测试、asar 结构核验全都发现不了 —— 只有真跑到那条分支才炸
   （同类前科：v2.2 #1 asar 缺 package.json，静默不建窗口，只有真启动才暴露）。
   做法：把 asar 解到临时目录，遍历包内每一个 .js，抽出 require() 说明符并**按原样**解析
   （不折叠成包名——math-intrinsics / dunder-proto 这类包没有根入口，只有 exports 子路径），
   强制要求解析结果落在包内。内置模块与 Electron 注入的 electron 模块排除。
   口径：
     · 运行时缺口 —— 从非测试文件引用且包内解析不到 → 必须修（退出码非 0）
     · 测试残留 —— 仅出现在 test.js / test/ 等测试文件里 → 只报告，不判失败
   用法：node _check_asar_requires.js [asar 路径] */
'use strict';
const asar = require('@electron/asar');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const os = require('os');

// ★ 默认目标：**自动选 build-tmp 下最新的 asar**。原来写死 'build-tmp/app-2.17.0.asar' ——
//   落后 10+ 版本的默认值等于没在跑（本探针是「改源码不会红」的冻结产物门，不跟版本就一直在验旧包）。
//   要认两类文件名：
//     · 2.x：版本号直接进名，app-2.19.1.asar
//     · 3.0 起：构建区走 token，app-300.asar（正式版）/ app-3000a7.asar（3.0.0-alpha.7 遗留包）
//   同版本相撞时 **app-300.asar 必须优先**（两者都代表 3.0.0，但 300 是新包）。
function pickLatestAsar() {
  const dir = 'build-tmp';
  try {
    const cands = fs.readdirSync(dir)
      .filter((f) => /^app-(2\.\d+\.\d+|300|3000a7)\.asar$/.test(f))
      .map((f) => {
        const tok = /^app-(300|3000a7)\.asar$/.test(f);
        const v = tok ? '3.0.0' : f.match(/app-(2\.\d+\.\d+)\.asar/)[1];
        return { f: f, v: v, rank: f === 'app-300.asar' ? 2 : 1 };
      })
      .sort((a, b) => {
        const pa = a.v.split('.').map(Number);
        const pb = b.v.split('.').map(Number);
        return (pb[0] - pa[0]) || (pb[1] - pa[1]) || (pb[2] - pa[2]) || (b.rank - a.rank);
      });
    if (cands.length) return path.join(dir, cands[0].f);
  } catch (e) { /* 目录不存在 → 回落 */ }
  return path.join(dir, 'app-300.asar');
}
const ASAR = process.argv[2] || pickLatestAsar();
console.log('===== asar require 链闭合探针 =====');
console.log('目标（' + (process.argv[2] ? '显式传参' : '自动选最新') + '）：' + ASAR);
// ★ 先判存在再 mkdtemp：否则目标缺失时会在 extractAll 里抛栈，且已经建出的临时目录得靠 finally 兜。
if (!fs.existsSync(ASAR)) {
  console.error('目标 asar 不在盘上：' + ASAR
    + '\n  先跑 scripts/build/_pack300.js 打出 app-300.asar（或显式传入已存在的 asar 路径）');
  process.exit(2);
}
// 临时解包目录必须用 mkdtempSync 拿**唯一**路径：
//   本仓工作流天然多 worktree 并行（主仓 + worktree 各自跑 _runall），
//   若用固定共享路径（os.tmpdir()/glean-asar-require-probe），两个实例会互相
//   rmSync 掉对方正在解包的目录 → ENOTEMPTY（errno -4051）随机红，极难归因。
//   mkdtempSync 每次返回唯一目录，天然免争用，且不再需要「先删旧目录」。
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-asar-require-probe-'));

let code = 0;
try {
  asar.extractAll(ASAR, TMP);

// 收集包内所有 .js
const jsFiles = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.js')) jsFiles.push(p);
  }
})(TMP);

// Electron 运行时注入的模块（不在包内，由 Electron 提供）
const RUNTIME_PROVIDED = new Set(['electron']);
// 内置模块判据：Module.builtinModules 列的是 'crypto' / 'path' 这种不带前缀的形态，
// 而 Node 14.18+ 允许 `require('node:crypto')`。v2.10.0 出包重基线时 node-sqlite3-wasm
// 用 node: 前缀引用 crypto/path → 原判据误报为「运行时缺口」。这里剥掉 node: 前缀再判。
const isBuiltin = (s) => Module.builtinModules.includes(s.replace(/\/$/, '').replace(/^node:/, ''));
// 测试残留判据：文件自身位于 test 目录，或文件名形如 test.js / *.test.js / *.spec.js
const isTestFile = (f) => {
  const rel = path.relative(TMP, f).replace(/\\/g, '/');
  return /(^|\/)(test|tests|__tests__|spec|specs)\//.test(rel) || /(^|\/)(test|.*\.(test|spec))\.js$/.test(rel);
};

const BARE_RE = /\brequire\s*\(\s*(['"])([^'"]+)\1\s*\)/g;
const refs = new Map(); // spec -> Set(引用文件)
for (const f of jsFiles) {
  const src = fs.readFileSync(f, 'utf8');
  let m;
  while ((m = BARE_RE.exec(src))) {
    const spec = m[2];
    if (spec.startsWith('.') || spec.startsWith('/')) continue;
    if (isBuiltin(spec)) continue;
    if (RUNTIME_PROVIDED.has(spec.split('/')[0])) continue;
    if (!refs.has(spec)) refs.set(spec, new Set());
    refs.get(spec).add(f);
  }
}

const insideTmp = (p) => p && path.resolve(p).toLowerCase().startsWith(path.resolve(TMP).toLowerCase());
const hardMissing = [], testOnlyMissing = [];
for (const [spec, files] of [...refs.entries()].sort()) {
  // ★ 必须按「引用文件所在目录」逐条解析：Node 的向上查找会先看就近的嵌套
  //   node_modules（如 call-bind/node_modules/call-bind-apply-helpers）。
  //   用包根做 paths 会把这类正常嵌套依赖误报为缺失。
  const unresolvedFrom = [];
  for (const f of files) {
    let resolved = null;
    try { resolved = require.resolve(spec, { paths: [path.dirname(f)] }); } catch (_) { resolved = null; }
    if (!insideTmp(resolved)) unresolvedFrom.push(f);
  }
  if (unresolvedFrom.length === 0) continue;
  const onlyTest = unresolvedFrom.every(isTestFile);
  (onlyTest ? testOnlyMissing : hardMissing).push({
    spec, files: unresolvedFrom.slice(0, 2),
  });
}

console.log('扫描 .js 文件：' + jsFiles.length + ' 个');
console.log('包外裸模块引用：' + refs.size + ' 个');
if (hardMissing.length) {
  console.log('✗ 运行时缺口（' + hardMissing.length + '）：');
  hardMissing.forEach((x) => console.log('    - ' + x.spec + '  ← ' + x.files.map((f) => path.relative(TMP, f).replace(/\\/g, '/')).join(', ')));
} else {
  console.log('✓ 运行时引用全部可在包内解析（require 链闭合）');
}
if (testOnlyMissing.length) {
  console.log('· 测试文件残留引用（' + testOnlyMissing.length + '，不影响运行）：' + testOnlyMissing.map((x) => x.spec).join(', '));
}
console.log('=======================================');
console.log(hardMissing.length === 0 ? '结果：ALL RESOLVED' : '结果：MISSING ' + hardMissing.length);
  code = hardMissing.length === 0 ? 0 : 1;
} finally {
  // 自清理本人唯一目录（try/finally 保证异常路径也清理，不留垃圾）
  fs.rmSync(TMP, { recursive: true, force: true });
}
process.exit(code);
