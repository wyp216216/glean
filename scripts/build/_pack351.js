/* v3.5.0 正式版 打 asar + 核验 A（结构 / package.json / 白名单命中 / 静态与懒加载资源 / 依赖入口实体）

   位置说明：既有出包链的脚本都在 scripts/build/（_stage/_pkg/_zip/_extract_zip_asar），
   本脚本补上「打 asar + 核验 A」这一环（历史上是内联命令，没有留痕）。
   核验 B（require 链闭合）由 _check_asar_requires.js 承担，不在这里重复。

   核验 A 的口径（沿用 skill: electron-portable-package-verify 的「三层递进」）：
     · 顶层文件/目录齐备（asar 缺 package.json → 双击没反应、不建窗口、不写日志）
     · build.files **逐条** pattern 至少命中 1 个文件（多级 pattern 静默零命中的发现点）
     · index.html 引用的本地资源、源码里的本地资源路径（含运行时懒加载的
       lib/mermaid/mermaid.min.js —— 这类不走 require，闭包探针覆盖不到）都在包内
     · 每个依赖的「入口文件实体」都在包内（只进 files 列表不算数）
     · eb 默认忽略清单确实生效、LICENSE 保留、无 test 目录
   用法：node scripts/build/_pack351.js （先跑 _stage351.py）*/
'use strict';
const fs = require('fs');
const path = require('path');
const asar = require('@electron/asar');

const ROOT = path.resolve(__dirname, '..', '..');
const VER = '3.5.1';
const TOKEN = '351';   // 构建区路径 token（与产物名 app-351.asar 对应）
const STAGE = path.join(ROOT, 'build-tmp', 'stage351');
const OUT = path.join(ROOT, 'build-tmp', `app-${TOKEN}.asar`);

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}

(async () => {
  // ---------- 打 asar ----------
  if (!fs.existsSync(STAGE)) { console.error('staging 目录不存在：' + STAGE); process.exit(2); }
  if (!fs.existsSync(path.join(STAGE, 'package.json'))) { console.error('staging 缺 package.json'); process.exit(2); }
  await asar.createPackage(STAGE, OUT);
  const size = fs.statSync(OUT).size;
  console.log(`===== 打包 ${path.relative(ROOT, OUT)}  ${(size / 1048576).toFixed(1)} MB =====`);

  const list = asar.listPackage(OUT).map((p) => p.replace(/\\/g, '/'));
  const files = list.filter((p) => !p.endsWith('/'));
  const rels = new Set(files.map((p) => p.slice(1)));
  const top = files.filter((p) => /^\/[^/]+$/.test(p)).map((p) => p.slice(1));
  // ★ @electron/asar 的 listPackage 只列文件、不列目录条目 → 目录集合必须从文件路径推导
  const topDirs = new Set(files.filter((p) => p.slice(1).includes('/')).map((p) => p.slice(1).split('/')[0]));

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

  // ---------- 1. 顶层结构 ----------
  const mustTopFiles = ['package.json', 'main.js', 'preload.js', 'mcp-server.js', 'index.html', 'renderer.js', 'styles.css'];
  const missTop = mustTopFiles.filter((n) => !top.includes(n));
  ok(missTop.length === 0, '顶层必备文件齐备（7 项）', missTop.length ? '缺 ' + missTop.join(',') : '');

  // ★ v3.0 正式版：办公 / 长篇创作 / 分镜 / 场景四块都是 v3.0 新增的顶层目录，且都在
  //   package.json build.files 白名单里（93 条，末尾 storyboard/** scene/**）—— 只是本保护网
  //   没跟上。build.files 是**纯白名单无兜底**，新目录漏登记会静默 404，故此处一并点名。
  const mustDirs = ['fonts', 'lib', 'sync', 'ai', 'db', 'history', 'templates', 'tools', 'prompts', 'git', 'ai-ext', 'workbench',
    'office', 'novel', 'storyboard', 'scene', 'node_modules'];
  const missDir = mustDirs.filter((n) => !topDirs.has(n));
  ok(missDir.length === 0, '顶层必备目录齐备（17 项）', missDir.length ? '缺 ' + missDir.join(',') : '');

  // ---------- 2. package.json 本体 ----------
  let inner = null;
  try { inner = JSON.parse(asar.extractFile(OUT, 'package.json').toString('utf8')); } catch (e) { inner = null; }
  ok(!!inner, 'asar 内可读出 package.json（缺它 → 双击不建窗口）');
  ok(inner && inner.version === VER, 'asar 内版本号 = ' + VER, inner ? '实际 ' + inner.version : '');
  ok(inner && inner.main === 'main.js', 'asar 内 main 指向 main.js', inner ? '实际 ' + inner.main : '');
  ok(inner && inner.productName === 'Glean', 'asar 内 productName = Glean', inner ? '实际 ' + inner.productName : '');
  ok(asar.extractFile(OUT, 'main.js').length > 1000, 'main.js 实体非空');

  // ---------- 3. 白名单逐 pattern 命中 ----------
  const hitMiss = [];
  for (const pat of pkg.build.files) {
    if (pat.includes('*')) {
      const p = pat.replace(/\\/g, '/').replace(/\/\*\*$/, '/');
      const n = [...rels].filter((r) => r === p.replace(/\/$/, '') || r.startsWith(p)).length;
      if (n === 0) hitMiss.push(pat + '(0)');
    } else if (!rels.has(pat)) {
      hitMiss.push(pat + '(缺)');
    }
  }
  ok(hitMiss.length === 0, `build.files 全部 ${pkg.build.files.length} 条 pattern 至少命中 1 个文件`, hitMiss.join(' '));

  // 多级 pattern 关键文件逐个点名（这六类在上一版包里完全不存在）
  const multiLevel = [
    ['lib/codemirror/lib/codemirror.js', 'CodeMirror 内核'],
    ['lib/codemirror/addon/edit/closebrackets.js', 'CM 附加功能'],
    ['lib/turndown/turndown.js', 'turndown HTML→md（WYSIWYG 保存链）'],
    ['lib/mermaid/mermaid.min.js', 'mermaid 懒加载库'],
    ['node_modules/katex/dist/katex.min.css', 'KaTeX 样式'],
    ['node_modules/isomorphic-git/index.js', 'isomorphic-git 入口'],
    ['node_modules/marked/lib/marked.cjs', 'marked 入口'],
    ['node_modules/highlight.js/lib/index.js', 'highlight.js 入口'],
    ['node_modules/node-sqlite3-wasm/dist/node-sqlite3-wasm.js', 'sqlite wasm 入口'],
    ['node_modules/node-sqlite3-wasm/dist/node-sqlite3-wasm.wasm', 'sqlite wasm 实体'],
    ['tools/registry.js', '工具注册表'],
    ['tools/net-tools.js', '联网工具'],
    ['history/index.js', '版本快照模块'],
    ['git/index.js', '库内 Git 模块'],
    ['ai-ext/index.js', '多模态模块'],
    ['workbench/index.js', '固定工作台模块'],
  ];
  const mlMiss = multiLevel.filter(([r]) => !rels.has(r)).map(([r, n]) => `${n}[${r}]`);
  ok(mlMiss.length === 0, `多级 pattern 关键文件实体在包内（${multiLevel.length} 项点名）`, mlMiss.join(' '));

  // ---------- 4. index.html 引用的本地资源 ----------
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const refs = new Set();
  for (const m of html.matchAll(/(?:src|href)\s*=\s*"([^"]+)"/g)) {
    const u = m[1];
    if (/^(https?:|data:|#|mailto:)/.test(u)) continue;
    refs.add(u.replace(/^\.\//, ''));
  }
  const refMiss = [...refs].filter((r) => !rels.has(r));
  ok(refMiss.length === 0, `index.html 引用的本地资源全部在包内（${refs.size} 项）`, refMiss.join(' '));

  // ---------- 5. 源码里的本地资源路径（含运行时懒加载，require 探针覆盖不到） ----------
  const assetRefs = new Set();
  for (const f of ['renderer.js', 'preload.js', 'main.js', 'mcp-server.js']) {
    const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of s.matchAll(/['"]((?:lib|fonts|node_modules|templates)\/[^'"]+\.(?:js|css|mjs|cjs|json|woff2?|otf|ttf))['"]/g)) {
      assetRefs.add(m[1]);
    }
  }
  const assetMiss = [...assetRefs].filter((r) => !rels.has(r));
  ok(assetMiss.length === 0, `源码内本地资源路径全部在包内（${assetRefs.size} 项，含懒加载）`, assetMiss.join(' '));

  // ---------- 6. 依赖入口实体 ----------
  function entryOf(pj) {
    if (pj.exports) {
      const e = pj.exports;
      if (typeof e === 'string') return e;
      let cur = e['.'] || e;
      if (typeof cur === 'string') return cur;
      if (cur && typeof cur === 'object') {
        const seq = [cur.require, cur.node, cur.default, cur.import];
        for (const x of seq) if (typeof x === 'string') return x;
        for (const k of Object.keys(cur)) if (typeof cur[k] === 'string') return cur[k];
      }
    }
    return pj.main || 'index.js';
  }
  const nmDirs = [...new Set([...rels]
    .filter((r) => r.startsWith('node_modules/') && r.split('/').length > 2)
    .map((r) => r.split('/')[1]))].sort();
  const entryMiss = [];
  for (const d of nmDirs) {
    const pjRel = `node_modules/${d}/package.json`;
    if (!rels.has(pjRel)) { entryMiss.push(d + '(无 package.json)'); continue; }
    // ★ 不用 asar.extractFile 读嵌套 package.json：本机 @electron/asar 把嵌套路径写成
    //   "\node_modules\x\package.json"（反斜杠形态），extractFile 用 '/' 形态查不到。
    //   存在性判据走 asar 列表（rels），入口内容从 staging 目录读（二者同源、逐字节一致）。
    let pj; try { pj = JSON.parse(fs.readFileSync(path.join(STAGE, pjRel), 'utf8')); } catch (e) { entryMiss.push(d + '(package.json 坏)'); continue; }
    const e = entryOf(pj).replace(/^\.\//, '');
    const cand = [e, e + '.js', e.replace(/\.js$/, '') + '/index.js', 'index.js'];
    if (!cand.some((c) => rels.has(`node_modules/${d}/${c}`))) {
      entryMiss.push(`${d}[entry=${e}]`);
    }
  }
  ok(entryMiss.length === 0, `包内 ${nmDirs.length} 个依赖的入口文件实体都在包内`, entryMiss.join(' '));

  // ---------- 7. 主进程功能模块入口 ----------
  const modEntries = ['ai/index.js', 'ai/agents.js', 'ai/host-boot.js',
    // v2.19 A 线新增 ai 模块（落 ai/** glob，随包；点名防白名单漏拷）
    'ai/compact.js', 'ai/session.js', 'ai/trace.js',
    'db/db.js', 'db/stats.js', 'sync/index.js',
    'sync/git-engine.js', 'history/index.js', 'tools/registry.js', 'tools/net-tools.js', 'tools/glean-tools.js',
    'git/index.js', 'ai-ext/index.js', 'workbench/index.js', 'prompts/index.js', 'templates/index.js', 'templates/builtin.js'];
  const modMiss = modEntries.filter((r) => !rels.has(r));
  ok(modMiss.length === 0, `主进程模块入口齐备（${modEntries.length} 项）`, modMiss.join(' '));

  // ---------- 8. eb 默认忽略清单生效 ----------
  const leak = [...rels].filter((r) => r.startsWith('node_modules/') && /(\.md|\.d\.ts|\.map)$/i.test(r));
  ok(leak.length === 0, 'node_modules 内无 *.md / *.d.ts / *.map 泄漏', leak.slice(0, 3).join(' '));
  const licCount = [...rels].filter((r) => r.startsWith('node_modules/') && /(^|\/)licen[cs]e/i.test(r)).length;
  ok(licCount > 0, 'LICENSE 类文件保留（再分发合规）', licCount + ' 个');

  // ---------- 9. 无测试目录 + 图标在包内 ----------
  const tdir = [...rels].filter((r) => /(^|\/)(test|tests|__tests__|example|examples)(\/)/i.test(r));
  ok(tdir.length === 0, '包内无 test/tests/example 目录', tdir.slice(0, 3).join(' '));
  // ★ v3.0：源码关键实现逐字节一致（office/pptxw.js 是 v3.0 最重的写侧实现；
  //   tools/glean-tools.js 是 MCP 工具集唯一真源）—— 只看「在包内」不够，要验内容没被截断
  const deepPairs = [['office/pptxw.js', 'PPTX 写侧'], ['tools/glean-tools.js', 'MCP 工具集']];
  const deepMiss = deepPairs.filter(([r]) => {
    try { return !asar.extractFile(OUT, r).equals(fs.readFileSync(path.join(ROOT, r))); } catch (e) { return true; }
  }).map(([r, n]) => `${n}[${r}]`);
  ok(deepMiss.length === 0, `源码关键实现逐字节一致（${deepPairs.length} 项：PPTX 写侧 / MCP 工具集）`, deepMiss.join(' '));

  const icoInPack = rels.has('build/icon.ico');
  const icoSrc = fs.readFileSync(path.join(ROOT, 'build/icon.ico'));
  let icoSame = false;
  try { icoSame = asar.extractFile(OUT, 'build/icon.ico').equals(icoSrc); } catch (e) { icoSame = false; }
  ok(icoInPack && icoSame, 'build/icon.ico 在包内且与源文件逐字节一致（v2.8 #1 回归点）');

  console.log('\n文件总数：' + files.length + '（顶层文件 ' + top.length + '，顶层目录 ' + topDirs.size + '）');
  console.log(`核验 A：pass=${pass} fail=${fail}`);
  if (fail) console.log('FAILED: ' + fails.join(' | '));
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error('打包异常：' + e.stack); process.exit(2); });
