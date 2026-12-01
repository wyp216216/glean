/* Glean 便携版 3.0.0 出包产物链核验（第 54 条 genuine 门禁）

   为什么要单独一条：出包链的每一步验证脚本（_pack300.js / _extract_zip_asar300.py /
   _execheck300.js）都是**出包那一刻**手工跑的；一旦下次改了源码重新出包，没人保证
   这四份产物（zip / build-tmp asar / pkg 目录 / dist 副本）还彼此一致。
   本脚本把这条链变成**只读、可重复、随全量门禁一起跑**的常规门禁。

   口径（遵守本项目「冻结快照门禁改源码不会红」的纪律）：
     · 只断言**产物内部自洽**（zip ↔ 打包产物 ↔ 便携版目录 ↔ dist 副本 的 md5/条目/版本）
     · 不与活源码做新鲜度比对 —— 唯一例外是 build/icon.ico 的 md5（沿用 _check_v28.js 口径）
     · 产物不在盘上时**整体 SKIP**（不算失败），与 _check_v28.js / _check_asar2x0.js 一致
   用法：node _check_pkg300.js [zip 路径] */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const asar = require('@electron/asar');

const VER = '3.0.0';
const TOKEN = '300';   // 构建区目录 token（正式版 token = 300，对应产物 app-300.asar）
const ARC = `Glean-便携版-${VER}`;
const ZIP = process.argv[2] || path.join('dist', `${ARC}.zip`);
const ASAR = path.join('build-tmp', `app-${TOKEN}.asar`);
const PKGDIR = path.join('build-tmp', 'pkg300', ARC);
const DISTDIR = path.join('dist', ARC, ARC);
const EXTRACTED = path.join('build-tmp', 'verify300', 'app.asar');

let pass = 0, fail = 0, skip = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function sk(label, why) { skip++; console.log('  \u2298 ' + label + '  [SKIP] ' + why); }

console.log(`===== 出包产物链核验（${VER}）=====`);
console.log('  目标 zip：' + ZIP);
if (!fs.existsSync(ZIP)) {
  sk('出包产物链', '产物不在盘上（' + ZIP + '）—— 按本仓惯例记 SKIP，出包批次再跑');
  console.log(`\n产物链核验：pass=${pass} fail=${fail} skip=${skip}`);
  process.exitCode = 0;
} else {
  const md5 = (p) => crypto.createHash('md5').update(fs.readFileSync(p)).digest('hex');

  // ---------- 1. 四方 md5 对表（借出包同款 python 脚本，单一真源）----------
  let out = '';
  try {
    out = execFileSync('python', [path.join('scripts', 'build', `_extract_zip_asar${TOKEN}.py`)],
      { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  } catch (e) {
    out = String(e.stdout || '') + String(e.stderr || '');
  }
  const fourOk = /四方一致\s*:\s*True/.test(out);
  ok(fourOk, 'zip / 打包产物 / 便携版目录 / dist 副本 四方 app.asar md5 一致');
  if (!fourOk) console.log(out.split('\n').slice(-14).map((l) => '      ' + l).join('\n'));
  const exeOk = /exe 三处一致\s*:\s*True/.test(out);
  ok(exeOk, 'zip / 便携版目录 / dist 副本 三处 Glean.exe md5 一致');

  // ---------- 2. zip 内条目 ----------
  const zipNames = (() => {
    const py = 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print("\\n".join(z.namelist()))';
    return execFileSync('python', ['-c', py, ZIP], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })
      .split('\n').map((s) => s.replace(/\r$/, '')).filter(Boolean);   // ★ Windows 下 print 出 CRLF，不剥 \r 会让精确比对全部假红
  })();
  const filesInZip = zipNames.filter((n) => !n.endsWith('/'));
  ok(filesInZip.length > 100, `zip 内文件数合理（${filesInZip.length}）`);
  const mustEntries = [`${ARC}/Glean.exe`, `${ARC}/resources/app.asar`, `${ARC}/glean.cmd`,
    `${ARC}/glean-mcp.cmd`, `${ARC}/使用说明.txt`, `${ARC}/icudtl.dat`, `${ARC}/LICENSE.electron.txt`];
  const missE = mustEntries.filter((n) => !zipNames.includes(n));
  ok(missE.length === 0, 'zip 内必备条目齐备（7 项）', missE.join(' '));
  ok(zipNames.some((n) => n.startsWith(`${ARC}/locales/`)), 'zip 内 locales/ 随包');
  ok(zipNames.some((n) => n.startsWith(`${ARC}/outputs/`)), 'zip 内 outputs/ 样例库随包');
  ok(filesInZip.every((n) => n.startsWith(ARC + '/')), 'zip 内所有条目都在单一顶层目录下（解压不散架）');

  // ---------- 3. asar 本体 ----------
  if (!fs.existsSync(EXTRACTED)) {
    sk('asar 本体断言', '未解出 ' + EXTRACTED + '（四方对表脚本未跑成）');
  } else {
    const list = asar.listPackage(EXTRACTED).map((p) => p.replace(/\\/g, '/'));
    const rels = new Set(list.filter((p) => !p.endsWith('/')).map((p) => p.slice(1)));
    let inner = null;
    try { inner = JSON.parse(asar.extractFile(EXTRACTED, 'package.json').toString('utf8')); } catch (_) { inner = null; }
    ok(inner && inner.version === VER, `asar 内 package.json 版本 = ${VER}`, inner ? '实际 ' + inner.version : '读不出');
    ok(inner && inner.productName === 'Glean', 'asar 内 productName = Glean');
    ok(rels.has('main.js') && rels.has('preload.js') && rels.has('index.html'), 'asar 顶层入口三件套在');
    const newMods = ['tools/registry.js', 'tools/net-tools.js', 'history/index.js', 'git/index.js',
      'ai-ext/index.js', 'workbench/index.js', 'prompts/index.js', 'lib/mermaid/mermaid.min.js',
      'lib/codemirror/lib/codemirror.js', 'lib/turndown/turndown.js', 'node_modules/katex/dist/katex.min.css',
      // v2.18（M1–M11）新增模块：云端化 cloud/ 五件（M6/M7/M8）+ 悬浮球/多开/AI 活动栏落在既有文件
      'cloud/index.js', 'cloud/trust.js', 'cloud/verify.js', 'cloud/manifest.js', 'cloud/builtin.js',
      // v2.18 M9 二期【修订版】：桌面客户端图标五件（独立球窗）+ build/icon.png（球窗 HTML 引用，漏则打包后图标 404）
      'desktop-bubble/index.js', 'desktop-bubble.html', 'desktop-bubble.css', 'desktop-bubble.js',
      'desktop-bubble-preload.js', 'build/icon.png',
      // v2.19 A 线新增 ai 模块三件（落 ai/** glob；点名确认白名单真拷进来了）
      'ai/compact.js', 'ai/session.js', 'ai/trace.js',
      // v3.0（批 1–8）新增模块五件（office/** 落白名单 glob；点名确认真拷进来了）
      'office/index.js', 'office/ooxml.js', 'office/zipw.js', 'office/mdblocks.js', 'office/pptxw.js'];
    const missM = newMods.filter((r) => !rels.has(r));
    ok(missM.length === 0, `2.10–3.0 新能力入口都在包内（${newMods.length} 项点名）`, missM.join(' '));
    const leak = [...rels].filter((r) => r.startsWith('node_modules/') && /(\.md|\.d\.ts|\.map)$/i.test(r));
    ok(leak.length === 0, 'node_modules 内无 *.md / *.d.ts / *.map 泄漏', leak.slice(0, 2).join(' '));
    const tdir = [...rels].filter((r) => /(^|\/)(test|tests|__tests__|example|examples)(\/)/i.test(r));
    ok(tdir.length === 0, '包内无 test/tests/example 目录');
    if (fs.existsSync(path.join('build', 'icon.ico'))) {
      // v3.77.0 重基线：图标管线改版（scripts/icon.svg 亮色温和版重出 ico，活源 md5 随版本演进），
      //   冻结的 3.0.0 快照不跟随活源——回归本门「冻结快照改源码不会红」纪律：当期 asar 内图标
      //   md5 冻结为常量（37358f01…，2026-11-25 从快照实测提取）。活源图标一致性改由
      //   _check_v3770_tray_preview.js §3/T5 接管（SVG 单一管线 → build/png 八档 → tauri 字节同步）。
      const ICON_MD5_300 = '37358f01f463be1c33185a797821ada5';
      let iconMd5 = '';
      try { iconMd5 = crypto.createHash('md5').update(asar.extractFile(EXTRACTED, 'build/icon.ico')).digest('hex'); } catch (_) {}
      ok(iconMd5 === ICON_MD5_300, 'asar 内 build/icon.ico = 3.0.0 当期图标（md5 冻结快照）', iconMd5 || '提取失败');
    } else {
      sk('asar 内图标核对', 'build/icon.ico 不在盘上');
    }
    if (fs.existsSync(ASAR)) {
      ok(md5(EXTRACTED) === md5(ASAR), 'zip 解出的 asar == build-tmp 打包产物');
    } else {
      sk('与 build-tmp 打包产物比对', ASAR + ' 不在盘上');
    }
  }

  // ---------- 4. exe 元信息（UTF-16LE 扫字节，不依赖 PowerShell）----------
  const exeInDist = path.join(DISTDIR, 'Glean.exe');
  if (!fs.existsSync(exeInDist)) {
    sk('exe 元信息', '找不到 ' + exeInDist);
  } else {
    const u = fs.readFileSync(exeInDist).toString('utf16le');
    ok(u.includes('Glean\u0000'), 'exe 版本资源 ProductName = Glean');
    ok(u.includes(`${VER}\u0000`), `exe 版本资源含 ${VER}`);
    ok(!/3\.0\.0-alpha\.7\u0000/.test(u), 'exe 里没有上一版的预发布版本号残留');
    ok(fs.statSync(exeInDist).size > 150 * 1048576, 'exe 体积合理（>150MB，含完整 Electron 运行时）');
  }

  // ---------- 5. 使用说明 ----------
  const noteInDist = path.join(DISTDIR, '使用说明.txt');
  if (!fs.existsSync(noteInDist)) {
    sk('使用说明', '找不到 ' + noteInDist);
  } else {
    const t = fs.readFileSync(noteInDist, 'utf8');
    ok(t.includes(`Glean（拾穗）${VER} —— Markdown 文档管理编辑器（便携版）`), '说明头部版本 = ' + VER);
    ok(t.includes('3.0 版新增了什么'), '说明含本版（3.0）变更段');
    ok(t.includes('2.10 – 2.18 版新增了什么'), '说明保留上一版（2.10–2.18）变更段（累进）');
    ok(t.includes('2.8 / 2.9 版新增了什么'), '说明保留更早（2.8/2.9）变更段（累进）');
    ok(t.includes(`「${ARC}」文件夹`), '说明内文件夹名与本版一致');
    // ★ 防漏段：3.0.0 相对 alpha.7 的唯一实质变化是补进批 9 / 批 10 两段说明。
    //   只断「3.0 版新增了什么」这个段标题在位，是**证不了那两段真被写进去**的
    //   （标题早就在，删掉正文照样绿）。故按两段的核心关键词各钉一条。
    ok(t.includes('素材生成'), '说明含「素材生成」段（批 9 AI 素材生成，防漏段）');
    ok(t.includes('场景自建'), '说明含「场景自建」段（批 10 场景自建与分享，防漏段）');
    ok(t.split('\n').length > 600, '说明篇幅未缩水', t.split('\n').length + ' 行');
  }
}

console.log(`\n产物链核验：pass=${pass} fail=${fail} skip=${skip}`);
if (fail) console.log('FAILED: ' + fails.join(' | '));
process.exitCode = fail ? 1 : 0;
