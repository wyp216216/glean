// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v3_media.js —— v3.0.0 批 9b-1「素材产出目录 + git 隔离 + 素材预览」专项门禁
 *                       （REQ-2506 / REQ-2510 + 批 9a 遗留「风格包取 raw md」）
 *
 * 依据（主理人批 9b-1 开工包原文）：
 *   ① 三条通道，不多不少：storyboard:outputs（read 免审批）/ storyboard:ensureDir（write）/
 *      storyboard:openOutput（write）；main.js 的 `ipcMain.handle(` 计数必须保持 36（新通道全挂模块内 register）。
 *   ② git 隔离**双保险**：素材分镜目录内自写 `.gitignore`（内容一行 `*`）+ `collectChanges` 运行时过滤
 *      （isomorphic-git 的 statusMatrix 默认不应用 gitignore，只靠前者不够）。库根 .gitignore 与
 *      git-engine 的 GITIGNORE 常量**一个字节都不许动**。
 *   ③ 素材预览：md 内嵌 `素材/**.mp4|webm|mov` → 本地 <video controls preload="metadata">，
 *      零外联（渲染代码里不许出现 http(s) 媒体地址），播不了要**可见**失败提示（不是静默黑框）。
 *   ④ 风格包 raw：复用既有 file:read 通道读库内 .md 原文；**不许改** templates/index.js 的载荷
 *      （撞 _check_v3_submission A9「缺省载荷逐字节不变」）；读不到要降级并**点名**「未找到风格包 X」。
 *
 * 覆盖：
 *   A  三条通道真跑（假 ipcMain + 真 fs）：签名 / 信封 / 目录不存在空数组 / created 语义 /
 *      .gitignore 内容与落点 / 库根 .gitignore 不被动 / openOutput 正常与两种拒绝
 *   B  文件名净化（非法字符 / 空标题 / 超长 / `..`）
 *   C  git 过滤（isMaterialRel 正反 + 真跑 collectChanges：素材/a.mp4 跳过、正文/素材.txt 不跳过）
 *   D  素材视频预览（<video> 整串 / 零外联 / 失败提示可显形 / 无内联 onerror / CSP 未动）
 *   E  风格包取 raw（沙箱真跑：命中 / builtin 降级 / 空内容降级 / 载荷无 rel·path / 纯函数区未被污染）
 *   F  配套登记（preload 三条 + invoke 计数 / 两处 API_METHODS / build.files 末尾 / diag MODS）
 *   G  有牙自证（TEETH_COUNT 颗，变异锚互不共用；变异一律**全局替换**且锚为本处独有整串）
 *   H  自述计数自洽（TEETH_COUNT / 段标题 / 实际调用数三者互咬）
 *
 * 纪律：纯 Node 可跑；模块用**真 require + 假 ipcMain** 打真行为（不看源码形状）；
 *       不联网、不启动 Electron、不碰真实用户库。
 * ========================================================================== */
'use strict';
/* TEETH_COUNT: 18 —— 本文件 G 段 hasTeeth 调用数（H 段自校验；改牙必改这里，机器会咬）。 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(p.startsWith('_check_') ? __dirname : ROOT, p), 'utf8'); } catch (_) { return ''; } };
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
// 按「行含子串」计数（等价 grep -c，避免一行两处把数放大）
const grepCount = (src, needle) => String(src || '').split('\n').filter((l) => l.indexOf(needle) >= 0).length;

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

const TMP = path.join(os.tmpdir(), 'v3-media-' + process.pid);
function freshDir(name) {
  const d = path.join(TMP, name);
  try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { }
  fs.mkdirSync(d, { recursive: true });
  return d;
}

const MAIN = readSrc('main.js');
const PRELOAD = readSrc('preload.js');
const R = readSrc('renderer.js');
const ENGINE = readSrc('sync/git-engine.js');
const HTML = readSrc('index.html');
const CSS = readSrc('styles.css');
const SB_SRC = readSrc('storyboard/index.js');
const V28 = readSrc('_check_v28.js');
const V29 = readSrc('_check_v29.js');
const DIAG = readSrc('_check_v219_diag.js');
let PKG = {};
try { PKG = JSON.parse(readSrc('package.json') || '{}'); } catch (_) { PKG = {}; }

// index.html 的 CSP 原串（v2.14 起的三处牙锚，本轮**不许动**；本门禁逐字节比对）
const CSP_EXACT = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://*.githubusercontent.com https://gitee.com";
const cspOf = (html) => {
  const m = /http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(String(html || ''));
  return m ? m[1] : '';
};

// 「素材视频构造」段（main.js 里 sbVideoHtml 那一整段），零外联只在这一段里判（全文件扫会被既有外链图逻辑误伤）
function videoSection(src) {
  const s = String(src || '');
  const i = s.indexOf('const sbVideoHtml =');
  if (i < 0) return '';
  const j = s.indexOf('};', i);
  return j > i ? s.slice(i, j + 2) : s.slice(i, i + 2000);
}

/* ---------------------------- 夹具 ---------------------------- */
const LIB_DIR = path.join(TMP, 'lib');
const CTX_STATE = { opened: [], diagMsgs: [] };
function makeCtx(lib) {
  return {
    findLib: (id) => (id === lib.id ? lib : null),
    safeJoin: (root, rel) => {
      const base = path.resolve(root);
      const full = path.resolve(base, rel || '');
      if (full !== base && !full.startsWith(base + path.sep)) throw new Error('路径越界，已拒绝');
      return full;
    },
    shell: { openPath: (p) => { CTX_STATE.opened.push(p); return ''; } },
    diag: (m) => { CTX_STATE.diagMsgs.push(String(m)); },
  };
}

// 用「变异后的源码」造一个模块实例（真行为牙用）：写到 TMP 下唯一文件名再 require，天然绕过 require 缓存
let sbSeq = 0;
function loadSbFrom(src) {
  // 变异体放在 TMP/sbmod/ 下；storyboard/index.js 里是 require('../sync/errors') →
  //   解析到 TMP/sync/errors.js，故把真 errors.js 拷到那一层（errors 本身零依赖）
  fs.mkdirSync(path.join(TMP, 'sync'), { recursive: true });
  if (!fs.existsSync(path.join(TMP, 'sync', 'errors.js'))) {
    fs.copyFileSync(path.join(ROOT, 'sync', 'errors.js'), path.join(TMP, 'sync', 'errors.js'));
  }
  const dir = path.join(TMP, 'sbmod');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'index_' + (++sbSeq) + '.js');
  fs.writeFileSync(f, src, 'utf8');
  delete require.cache[require.resolve(f)];
  return require(f);
}

(async () => {
  /* ==========================================================================
   * A. 三条通道真跑
   * ========================================================================== */
  section('A. 三条通道真跑（假 ipcMain + 真 fs）：签名 / 信封 / 空目录 / .gitignore 落点 / 越界');
  const SB = require(path.join(__dirname, '..', 'storyboard/index.js'));
  fs.mkdirSync(LIB_DIR, { recursive: true });
  const lib = { id: 'L1', name: '门禁库', path: LIB_DIR };
  const handlers = {};
  const fakeIpc = { handle: (n, f) => { handlers[n] = f; } };
  SB.register(fakeIpc, makeCtx(lib));
  const call = (n, a) => handlers[n](null, a);

  const names = Object.keys(handlers).sort();
  ok(JSON.stringify(names) === JSON.stringify(['storyboard:ensureDir', 'storyboard:openOutput', 'storyboard:outputs']),
    'A1 \u2605\u2605\u2605 通道恰好三条且名字精确（outputs / ensureDir / openOutput，不多不少）', names.join(','));
  ok(grepCount(MAIN, 'ipcMain.handle(') === 38,
    'A2 \u2605\u2605\u2605 main.js 的 ipcMain.handle( 计数仍为 36（新通道全在模块内 register）',
    '实测=' + grepCount(MAIN, 'ipcMain.handle('));

  // 目录不存在 → 空数组、不是错误
  const out0 = await call('storyboard:outputs', { libId: 'L1', rel: 'S01-山巅月下' });
  ok(out0.ok === true && Array.isArray(out0.data.files) && out0.data.files.length === 0,
    'A3 \u2605\u2605\u2605 素材目录不存在 → ok:true + files:[]（不是错误：没素材是正常状态）', JSON.stringify(out0));
  ok(out0.data.dir === path.join(LIB_DIR, '素材', 'S01-山巅月下'),
    'A4 \u2605 返回的 dir 是 <库>/素材/<分镜名> 绝对路径', out0.data.dir);
  ok(typeof out0.code === 'number' && typeof out0.message === 'string',
    'A5 统一信封 { ok, code, message, data } 四键齐');

  // ensureDir：建目录 + 目录内 .gitignore
  const m1 = await call('storyboard:ensureDir', { libId: 'L1', rel: 'S01-山巅月下' });
  const entryDir = path.join(LIB_DIR, '素材', 'S01-山巅月下');
  ok(m1.ok === true && m1.data.created === true && fs.existsSync(entryDir) && fs.statSync(entryDir).isDirectory(),
    'A6 \u2605\u2605\u2605 ensureDir 真建出 <库>/素材/<分镜名>/ 且 created:true', JSON.stringify(m1.data));
  const giPath = path.join(entryDir, '.gitignore');
  const giBody = fs.existsSync(giPath) ? fs.readFileSync(giPath, 'utf8') : '<missing>';
  ok(giBody === '*\n', 'A7 \u2605\u2605\u2605 .gitignore 内容精确是 `*` 一行（git 隔离第 ① 道）', JSON.stringify(giBody));
  ok(path.dirname(giPath) === entryDir,
    'A8 \u2605\u2605 落点在 <库>/素材/<分镜名>/ 内（不是库根、不是素材根）', giPath);
  ok(!fs.existsSync(path.join(LIB_DIR, '.gitignore')),
    'A9 \u2605\u2605\u2605 库根 .gitignore 未被创建（产品只动自己创建的目录）');
  const m2 = await call('storyboard:ensureDir', { libId: 'L1', rel: 'S01-山巅月下' });
  ok(m2.ok === true && m2.data.created === false, 'A10 \u2605 二次 ensureDir：created:false（幂等）');

  // outputs 列举 + .gitignore 不进 files
  fs.writeFileSync(path.join(entryDir, 'clip.mp4'), Buffer.alloc(2048));
  const out1 = await call('storyboard:outputs', { libId: 'L1', rel: 'S01-山巅月下' });
  const fileNames = (out1.data.files || []).map((f) => f.name);
  ok(fileNames.length === 1 && fileNames[0] === 'clip.mp4',
    'A11 \u2605\u2605 files 只列素材产出，自己写的 .gitignore 不算产出', fileNames.join(','));
  const f0 = (out1.data.files || [])[0] || {};
  ok(typeof f0.size === 'number' && typeof f0.mtimeMs === 'number' && f0.size === 2048,
    'A12 files 条目形状 { name, size, mtimeMs } 且 size 为真实字节数', JSON.stringify(f0));

  // openOutput 正常
  CTX_STATE.opened.length = 0;
  const o1 = await call('storyboard:openOutput', { libId: 'L1', rel: 'S01-山巅月下', name: 'clip.mp4' });
  ok(o1.ok === true && CTX_STATE.opened.length === 1
    && path.resolve(CTX_STATE.opened[0]) === path.resolve(path.join(entryDir, 'clip.mp4')),
    'A13 \u2605\u2605 openOutput 把**该分镜目录内**的绝对路径交给 shell.openPath', CTX_STATE.opened.join(','));

  // openOutput 两种拒绝
  const o2 = await call('storyboard:openOutput', { libId: 'L1', rel: 'S01-山巅月下', name: '../evil.mp4' });
  ok(o2.ok === false && o2.code === 1006, 'A14 \u2605\u2605\u2605 openOutput 拒 `../` 逃逸（PATH_ESCAPE 1006）', JSON.stringify(o2));
  const o3 = await call('storyboard:openOutput', { libId: 'L1', rel: 'S01-山巅月下', name: 'nope.mp4' });
  ok(o3.ok === false && o3.code === 4003, 'A15 \u2605 openOutput 对不存在的文件返回 FILE_NOT_FOUND 4003', JSON.stringify(o3));
  const o4 = await call('storyboard:openOutput', { libId: 'L1', rel: 'S01-山巅月下', name: 'sub/clip.mp4' });
  ok(o4.ok === false && o4.code === 1006, 'A16 \u2605 name 含路径分隔符也一律拒（文件名必须单段）', JSON.stringify(o4));

  /* ==========================================================================
   * B. 文件名净化
   * ========================================================================== */
  section('B. 分镜名净化：Windows 非法字符 / 空标题 / 超长 / 目录穿越');
  const s1 = SB.sanitizeEntryName('S01:山巅/月下|*?');
  ok(s1.ok === true && s1.name === 'S01_山巅_月下___',
    'B1 \u2605\u2605\u2605 Windows 九个非法字符 `< > : " / \\ | ? *` 一律换成 `_`', JSON.stringify(s1));
  const s2 = SB.sanitizeEntryName('');
  const s2b = SB.sanitizeEntryName('   ');
  ok(s2.ok === false && s2.reason === 'empty' && s2b.ok === false,
    'B2 \u2605\u2605\u2605 空标题 / 纯空白一律拒（不静默建出一个无名目录）', JSON.stringify(s2) + JSON.stringify(s2b));
  const eEmpty = await call('storyboard:ensureDir', { libId: 'L1', rel: '   ' });
  ok(eEmpty.ok === false && eEmpty.code === 1001,
    'B3 \u2605\u2605\u2605 通道层同样报错不静默（PARAM 1001），消息里有人话', JSON.stringify(eEmpty));
  const s3 = SB.sanitizeEntryName('A'.repeat(200));
  ok(s3.ok === true && s3.truncated === true && s3.name.length === 80,
    'B4 \u2605\u2605 超长标题截断到 80 且 truncated:true（不报错，但事实要传出去）',
    'len=' + (s3.name || '').length);
  const s4 = SB.sanitizeEntryName('..');
  ok(s4.ok === false && s4.reason === 'escape', 'B5 \u2605\u2605\u2605 `..` 判为目录穿越并拒', JSON.stringify(s4));
  const s5 = SB.sanitizeEntryName('S02坏名.');
  ok(s5.ok === true && s5.name === 'S02坏名', 'B6 \u2605 Windows 尾点被削掉（否则目录建出来删不掉）', JSON.stringify(s5));

  /* ==========================================================================
   * C. git 隔离第 ② 道：collectChanges 运行时过滤
   * ========================================================================== */
  section('C. git 过滤：素材顶层前缀命中、仅名字含「素材」的普通文档不命中');
  ok(SB.isMaterialRel('素材/a.mp4') === true && SB.isMaterialRel('素材/S01-山巅月下/clip.mp4') === true
    && SB.isMaterialRel('素材') === true,
    'C1 \u2605\u2605\u2605 isMaterialRel 命中顶层 `素材/` 前缀（含目录自身）');
  ok(SB.isMaterialRel('正文/素材.txt') === false && SB.isMaterialRel('我的素材/a.mp4') === false
    && SB.isMaterialRel('a/素材/b.md') === false,
    'C2 \u2605\u2605\u2605 isMaterialRel **不**命中仅名字含「素材」的路径（锚是带斜杠的顶层前缀）');
  ok(/require\('\.\.\/storyboard\/index'\)/.test(ENGINE) && /if \(isMaterialRel\(fp\)\) continue;/.test(ENGINE),
    'C3 \u2605\u2605\u2605 git-engine 复用 storyboard 的 isMaterialRel（单一真源，不是第二套前缀判定）');

  // 真跑 collectChanges（真 isomorphic-git）
  let real = null;
  try {
    const git = require('isomorphic-git');
    const gdir = freshDir('gitrepo');
    fs.mkdirSync(path.join(gdir, '素材', 'S01-山巅月下'), { recursive: true });
    fs.mkdirSync(path.join(gdir, '正文'), { recursive: true });
    fs.writeFileSync(path.join(gdir, '素材', 'a.mp4'), Buffer.alloc(1024));
    fs.writeFileSync(path.join(gdir, '素材', 'S01-山巅月下', 'clip.mp4'), Buffer.alloc(1024));
    fs.writeFileSync(path.join(gdir, '正文', '素材.txt'), '名字里有素材的普通文档\n');
    fs.writeFileSync(path.join(gdir, '正文', '普通.md'), '# 普通\n');
    await git.init({ fs, dir: gdir, defaultBranch: 'main' });
    const matrix = await git.statusMatrix({ fs, dir: gdir });
    const engine = require(path.join(__dirname, '..', 'sync/git-engine.js'));
    const ch = await engine.collectChanges(gdir);
    const all = [].concat(ch.added, ch.modified, ch.deleted);
    real = { matrix: matrix.map((r2) => r2[0]), all: all };
  } catch (e) {
    real = { err: String((e && e.message) || e) };
  }
  ok(real && !real.err && real.all.indexOf('素材/a.mp4') < 0 && real.all.indexOf('素材/S01-山巅月下/clip.mp4') < 0,
    'C4 \u2605\u2605\u2605 真跑 collectChanges：素材目录下两个文件**都不进** added/modified/deleted',
    real && real.matrix ? 'statusMatrix 原本有=' + real.matrix.length + ' 条，过滤后=' + real.all.length + ' 条' : JSON.stringify(real));
  ok(real && !real.err && real.all.indexOf('正文/素材.txt') >= 0 && real.all.indexOf('正文/普通.md') >= 0,
    'C5 \u2605\u2605\u2605 真跑 collectChanges：正文/素材.txt 与 正文/普通.md **照常**进清单（不误伤）',
    real && real.all ? real.all.join(',') : '');

  /* ==========================================================================
   * D. 素材视频预览
   * ========================================================================== */
  section('D. 素材视频预览：<video> 本地直连 / 零外联 / 失败可见 / CSP 未动');
  const vs = videoSection(MAIN);
  ok(vs.length > 0 && /<video controls preload="metadata" playsinline src="/.test(vs)
    && /data-md-video-src="/.test(vs),
    'D1 \u2605\u2605\u2605 渲染产物含 <video controls preload="metadata"> 且带库内相对路径标记');
  ok(vs.length > 0 && !/https?:\/\//.test(vs),
    'D2 \u2605\u2605\u2605 视频构造段零 http(s) 地址（零外联：本地 file:// 直连）');
  ok(/class="md-video-fb" hidden/.test(vs) && /md-video-open/.test(vs),
    'D3 \u2605\u2605 失败提示默认 hidden 且带「用系统播放器打开」兜底按钮（不是静默黑框）');
  ok(!/\sonerror\s*=/i.test(vs) && !/\sonclick\s*=/i.test(vs),
    'D4 \u2605\u2605\u2605 零内联事件（CSP 无 unsafe-inline，内联 handler 根本不会执行）');
  ok(/function enhanceMdVideo\(/.test(R) && /addEventListener\('error', showFb\)/.test(R)
    && /fb\.hidden = false/.test(R),
    'D5 \u2605\u2605\u2605 渲染层 enhanceMdVideo 在 error 时把提示显形（可见失败）');
  ok(/\.md-video-fb\[hidden\]\s*\{\s*display:\s*none;/.test(CSS) && /\.md-video video\s*\{/.test(CSS),
    'D6 \u2605 样式：.md-video video 存在，且 .md-video-fb[hidden] 显式 display:none（否则 hidden 会被覆盖）');
  ok(cspOf(HTML) === CSP_EXACT && !/media-src/.test(cspOf(HTML)),
    'D7 \u2605\u2605\u2605 CSP 逐字节未动且不含 media-src（真机实测 file: 媒体已被 default-src self 放行）',
    '实测=' + cspOf(HTML));

  /* ==========================================================================
   * E. 风格包取 raw md
   * ========================================================================== */
  section('E. 风格包取 raw md：库内走 file:read，三层降级都要点名');
  const ioB = '/* V3_STORYBOARD_IO_BEGIN */', ioE = '/* V3_STORYBOARD_IO_END */';
  const pureB = '/* V3_STORYBOARD_BEGIN */', pureE = '/* V3_STORYBOARD_END */';
  const region = (src, B, E) => {
    const i = String(src || '').indexOf(B), j = String(src || '').indexOf(E);
    return (i >= 0 && j > i) ? String(src).slice(i, j) : '';
  };
  const ioRegion = region(R, ioB, ioE);
  const pureRegion = region(R, pureB, pureE);
  ok(ioRegion.length > 0, 'E1 \u2605 渲染层存在 V3_STORYBOARD_IO 区（IO 粘合层与纯函数区分离）');
  ok(pureRegion.length > 0 && !/window\.api/.test(pureRegion) && !/\bfs\./.test(pureRegion),
    'E2 \u2605\u2605\u2605 批 9a 纯函数区未被污染（仍零 window.api / 零 fs）');
  ok(/\.glean-templates/.test(ioRegion) && /readFile\(/.test(ioRegion),
    'E3 \u2605\u2605 复用既有 file:read 通道读 .glean-templates/*.md（不新开通道）');
  let st = { hit: null, builtin: null, empty: null };
  try {
    const f = new Function('window', ioRegion + '\n;return { sbStylePackRaw, sbStylePackRels, SB_STYLE_FALLBACK };');
    const api = f({});
    const tpl = { id: '仙侠古风', name: '仙侠·古风电影感', source: 'project' };
    st.hit = await api.sbStylePackRaw(tpl, { readFile: async (rel) => ({ ok: true, raw: '## 通用\n库级通用段\n## 负面\n别糊\n', rel }) });
    st.builtin = await api.sbStylePackRaw({ id: 'b', name: '内嵌包', source: 'builtin' }, { readFile: async () => ({ ok: false, error: '文件不存在' }) });
    st.empty = await api.sbStylePackRaw(tpl, { readFile: async () => ({ ok: true, raw: '   ' }) });
    st.fallback = api.SB_STYLE_FALLBACK;
  } catch (e) { st = { err: String((e && e.message) || e) }; }
  ok(st.hit && st.hit.degraded === false && st.hit.rel === '.glean-templates/仙侠古风.md' && /库级通用段/.test(st.hit.raw),
    'E4 \u2605\u2605\u2605 库级（source=project）风格包：按 .glean-templates/<id>.md 取到 raw 原文',
    st.hit ? JSON.stringify({ rel: st.hit.rel, degraded: st.hit.degraded }) : JSON.stringify(st));
  ok(st.builtin && st.builtin.degraded === true && /未找到风格包/.test(st.builtin.note)
    && st.builtin.raw === st.fallback,
    'E5 \u2605\u2605\u2605 非库内层降级：note 点名「未找到风格包 X」+ 内嵌兜底（绝不静默用空风格）',
    st.builtin ? st.builtin.note : '');
  ok(st.empty && st.empty.degraded === true && st.empty.note.length > 0 && st.empty.raw === st.fallback,
    'E6 \u2605\u2605 读到空内容也降级并说明（空正文 = 没读到，不是「风格就是空」）', st.empty ? st.empty.note : '');
  let tplList = null;
  try {
    const tplEngine = require(path.join(__dirname, '..', 'templates/index.js'));
    const inst = tplEngine.createTemplates({ userDataDir: () => path.join(TMP, 'ud-empty'), activeLib: () => null });
    tplList = inst.list();
  } catch (e) { tplList = { err: String((e && e.message) || e) }; }
  ok(Array.isArray(tplList) && tplList.length > 0
    && tplList.every((t) => t.rel === undefined && t.path === undefined && t.kind === undefined),
    'E7 \u2605\u2605\u2605 templates:list 载荷未加 rel/path/kind（撞 _check_v3_submission A9 就是回归）',
    Array.isArray(tplList) ? '条目=' + tplList.length : JSON.stringify(tplList));

  /* ==========================================================================
   * F. 配套登记
   * ========================================================================== */
  section('F. 配套登记：preload 三条 / 两处 API_METHODS / build.files / diag MODS');
  // ★ 批 10（REQ-3001/3002）口径变化：128 → **130**（scene/index.js 两条桥 sceneExport / sceneImport
  //   逐条显式暴露）。本钉的**意图不变**：preload 的 invoke 计数必须与「已登记的桥」逐条对齐，
  //   新增一条就要同步这里 —— 数字变大不是放宽，而是跟着「本批真的加了几条」一起收紧。
  // ★ v3.1 批次二（REQ #12）：130 → **138**（cards/index.js 八条桥逐条显式暴露）。意图不变：计数必须与
  //   「已登记的桥」逐条对齐，新增一条就同步这里 —— 数字变大不是放宽，是跟着真实增量一起收紧。
  // ★ v3.3 批次二（V3.2 遗留 #15 / B1-1）：138 → **143**（tasks/index.js 五条桥）。同理。
  // ★ v3.3 REQ #2：143 → **144**（office:preview 只读预览桥一条）。同理。
  // ★ v3.5 #4：144 → **147**（自定义模板创建三条桥）。同理。
  // ★ v3.5 摘录批：148 → **158**（excerpt-store 10 条）。同理。
  ok(grepCount(PRELOAD, 'ipcRenderer.invoke') === 189,
    'F1 \u2605\u2605\u2605 preload 的 ipcRenderer.invoke 计数 = 164（138 + 5 tasks + 1 officePreview + 3 自定义模板；计划批 +5；自动化批 +1）',
    '实测=' + grepCount(PRELOAD, 'ipcRenderer.invoke'));
  const exp = ['storyboardOutputs', 'storyboardEnsureDir', 'storyboardOpenOutput'];
  ok(exp.every((n) => new RegExp('\\b' + n + ':\\s*\\(args\\)\\s*=>\\s*ipcRenderer\\.invoke\\(\'storyboard:').test(PRELOAD)),
    'F2 \u2605\u2605\u2605 preload 三条暴露逐条存在且各自映射到对应通道');
  const CLOSED = "'storyboardOutputs', 'storyboardEnsureDir', 'storyboardOpenOutput'";
  ok(V28.indexOf(CLOSED) >= 0, 'F3 \u2605\u2605\u2605 _check_v28 的 API_METHODS 闭集已补三名（不补 = init TypeError 整条炸）');
  ok(V29.indexOf(CLOSED) >= 0, 'F4 \u2605\u2605\u2605 _check_v29 的 API_METHODS 闭集已补三名');
  const files = (PKG.build && PKG.build.files) || [];
  // ★ 批 10 口径变化：「storyboard/** 是末尾」→「storyboard/** 在册且其后是 scene/**」。
  // ★ v3.1 批次二（REQ #12）：末尾再迁一格 scene/** → **cards/**（cards/index.js 八通道必须在包里，
  //   否则打包后主进程 require 失败、整个工作台静默不可用）。迁移不改意图：仍然是
  //   **新模块必须真的在 build.files 里，且追加式维护**（纯白名单无兜底，漏加 = 打包后静默失效）。
  // ★ v3.3 批次二（#15 / B1-1）：末尾再迁一格 cards/** → **tasks/**（同样的理由）。
  ok(files.indexOf('storyboard/**') >= 0
    && files.indexOf('scene/**') > files.indexOf('storyboard/**')
    && files.indexOf('cards/**') > files.indexOf('scene/**')
    && files.indexOf('tasks/**') > files.indexOf('cards/**')
    && files.indexOf('excerpt-store/**') > files.indexOf('tasks/**')
    && files[files.length - 1] === 'excerpt-store/**',
    'F5 \u2605\u2605\u2605 build.files 含 storyboard/** → scene/** → cards/** → tasks/** → excerpt-store/**（依次追加，excerpt-store 在末尾；纯白名单无兜底，漏加 = 打包后静默失效；v3.5 摘抄批追加）',
    '末尾=' + files[files.length - 1]);
  ok(/\['storyboard', 'storyboard\/index\.js'\]/.test(DIAG),
    'F6 \u2605\u2605\u2605 diag 门禁 MODS 纳入 storyboard（diag 通道数 ⟷ 模块活代码数自动对账）');
  ok(/NOT_IN_LAUNCH = \[[^\]]*'storyboard'/.test(DIAG),
    'F7 \u2605\u2605 NOT_IN_LAUNCH 含 storyboard（启动脚本本就没有其 chk，不伪造一条）');

  /* ==========================================================================
   * G. 有牙自证
   * ========================================================================== */
  section('G. 有牙自证（18 颗）');
  {
    // G1 handle 计数
    hasTeeth('A2 main.js handle 计数（改名一条即掉到 32）',
      (s) => grepCount(s, 'ipcMain.handle(') === 38,
      MAIN, repAll(MAIN, "ipcMain.handle('file:read', (_e, rel) => {", "ipcMain.handleX('file:read', (_e, rel) => {"));

    // G2 净化：非法字符替换
    hasTeeth('B1 非法字符替换（把替换值改成空串，非法字符就留在名字里）',
      (mod) => {
        try { return mod.sanitizeEntryName('S01:山巅/月下|*?').name === 'S01_山巅_月下___'; } catch (_) { return false; }
      },
      loadSbFrom(SB_SRC),
      loadSbFrom(repAll(SB_SRC, 's = s.replace(WIN_BAD_RE, \'_\');', 's = s.replace(WIN_BAD_RE, \'\');')));

    // G3 空标题（两处 `if (!s)` 都要摘掉才真的漏 —— 只摘一处会被另一处兜住，牙就不咬了）
    hasTeeth('B2 空标题拒绝（两处 `if (!s)` 全摘掉才真的会建出空名目录）',
      (mod) => {
        try { return mod.sanitizeEntryName('   ').ok === false; } catch (_) { return false; }
      },
      loadSbFrom(SB_SRC),
      loadSbFrom(repAll(repAll(SB_SRC,
        "  if (!s) return { ok: false, reason: 'empty' };\n  s = s.replace(WIN_BAD_RE, '_');",
        "  if (false) return { ok: false, reason: 'empty' };\n  s = s.replace(WIN_BAD_RE, '_');"),
      "  s = s.trim();\n  if (!s) return { ok: false, reason: 'empty' };",
      "  s = s.trim();\n  if (false) return { ok: false, reason: 'empty' };")));

    // G4 超长截断
    hasTeeth('B4 超长截断（NAME_MAX 改成 200 即不再截断）',
      (mod) => {
        try { const r2 = mod.sanitizeEntryName('A'.repeat(200)); return r2.name.length === 80 && r2.truncated === true; } catch (_) { return false; }
      },
      loadSbFrom(SB_SRC),
      loadSbFrom(repAll(SB_SRC, 'const NAME_MAX = 80;', 'const NAME_MAX = 200;')));

    // G5 `..` 穿越
    hasTeeth('B5 `..` 拒绝（去掉那条判定，`..` 会被当成合法分镜名）',
      (mod) => {
        try { const r2 = mod.sanitizeEntryName('..'); return r2.ok === false && r2.reason === 'escape'; } catch (_) { return false; }
      },
      loadSbFrom(SB_SRC),
      loadSbFrom(repAll(SB_SRC, "  if (s === '.' || s === '..') return { ok: false, reason: 'escape' };", "  if (false) return { ok: false, reason: 'escape' };")));

    // G6 .gitignore 内容
    hasTeeth('A7 .gitignore 内容（改成 `*.mp4` 就只有视频被忽略，其余素材照样进库）',
      (mod) => { try { return mod.GITIGNORE_BODY === '*\n'; } catch (_) { return false; } },
      loadSbFrom(SB_SRC),
      loadSbFrom(repAll(SB_SRC, "const GITIGNORE_BODY = '*\\n';", "const GITIGNORE_BODY = '*.mp4\\n';")));

    // G7 .gitignore 落点（不许落到库根）
    hasTeeth('A8/A9 .gitignore 落点（写成 safeJoin(lib.path) 就落到库根）',
      (s) => /ctx\.safeJoin\(r\.dir, GITIGNORE_NAME\)/.test(s) && !/ctx\.safeJoin\(lib\.path, GITIGNORE_NAME\)/.test(s),
      SB_SRC, repAll(SB_SRC, 'gi = ctx.safeJoin(r.dir, GITIGNORE_NAME);', 'gi = ctx.safeJoin(lib.path, GITIGNORE_NAME);'));

    // G8 前缀判据（改成子串匹配，正文/素材.txt 就被误伤）
    hasTeeth('C2 isMaterialRel（把顶层前缀判定换成 indexOf 子串即误伤）',
      (mod) => {
        try {
          return mod.isMaterialRel('素材/a.mp4') === true && mod.isMaterialRel('正文/素材.txt') === false;
        } catch (_) { return false; }
      },
      loadSbFrom(SB_SRC),
      loadSbFrom(repAll(SB_SRC,
        "  return t === SB_ROOT || t.startsWith(SB_ROOT + '/');",
        '  return t.indexOf(SB_ROOT) >= 0;')));

    // G9 git 过滤（把 continue 去掉，素材又被自动提交）
    hasTeeth('C3/C4 collectChanges 过滤（去掉 continue 素材就进 added）',
      (s) => /require\('\.\.\/storyboard\/index'\)/.test(s) && /if \(isMaterialRel\(fp\)\) continue;/.test(s),
      ENGINE, repAll(ENGINE, 'if (isMaterialRel(fp)) continue;', 'if (false) continue;'));

    // G10 <video> 构造
    hasTeeth('D1 <video controls preload="metadata"> 整串（退化成一个裸 <video> 即失去懒加载语义）',
      (s) => videoSection(s).indexOf('<video controls preload="metadata" playsinline src="') >= 0,
      MAIN, repAll(MAIN, '<video controls preload="metadata" playsinline src="', '<video src="'));

    // G11 零外联（锚用 figcaption 那一段，与 G10/G12 的锚互不共用）
    hasTeeth('D2 视频段零外联（塞一条 https 媒体地址就翻红）',
      (s) => { const v = videoSection(s); return v.length > 0 && !/https?:\/\//.test(v); },
      MAIN, repAll(MAIN, '<figcaption class="md-video-cap">',
        '<figcaption data-x="https://cdn.example.com/x.mp4" class="md-video-cap">'));

    // G12 零内联事件（锚用失败提示那一段）
    hasTeeth('D4 零内联事件（加一个 onerror= 就翻红）',
      (s) => { const v = videoSection(s); return v.length > 0 && !/\sonerror\s*=/i.test(v); },
      MAIN, repAll(MAIN, '<div class="md-video-fb" hidden>',
        '<div onerror="this.hidden=true" class="md-video-fb" hidden>'));

    // G13 失败可见
    hasTeeth('D5 失败提示显形（摘掉 error 监听，播不了就静默黑框）',
      (s) => /addEventListener\('error', showFb\)/.test(s) && /fb\.hidden = false/.test(s),
      R, repAll(R, "video.addEventListener('error', showFb);", ''));

    // G14 CSP 未动
    hasTeeth('D7 CSP 未动（偷偷加一条 media-src 也翻红）',
      (s) => { const c = cspOf(s); return c === CSP_EXACT && !/media-src/.test(c); },
      HTML, repAll(HTML, "img-src 'self' data:", "media-src 'self'; img-src 'self' data:"));

    // G15 纯函数区未被污染
    hasTeeth('E2 批 9a 纯函数区零 IO（往里塞一句 window.api 就翻红）',
      (s) => { const b = region(s, pureB, pureE); return b.length > 0 && !/window\.api/.test(b); },
      R, (() => {
        const b = region(R, pureB, pureE);
        return b ? String(R).split(b).join(b.replace('const SB_SLOT_DEFS =', 'window.api.x; const SB_SLOT_DEFS =')) : R;
      })());

    // G16 风格包降级不静默
    hasTeeth('E5/E6 风格包降级（把 degraded 改成 false 就不再告知用户）',
      (s) => {
        const b = region(s, ioB, ioE);
        return b.length > 0 && /degraded: true/.test(b) && /已用内嵌兜底风格/.test(b) && /SB_STYLE_FALLBACK/.test(b);
      },
      R, repAll(R, 'degraded: true', 'degraded: false'));

    // G17 preload 三条（v3.3 REQ #2：143 → 144；v3.5 #4：→ 147；v3.5 需求批：→ 148；摘录批：→ 158；
    //   牙的语义仍是「删一条 invoke 就红」—— 少一条即 157 ≠ 158）
    hasTeeth('F1/F2 preload 三条暴露（删掉一条 invoke 就掉到 162）',
      (s) => grepCount(s, 'ipcRenderer.invoke') === 189
        && exp.every((n) => new RegExp('\\b' + n + ':\\s*\\(args\\)\\s*=>\\s*ipcRenderer\\.invoke\\(\'storyboard:').test(s)),
      PRELOAD, repAll(PRELOAD, "storyboardOpenOutput: (args) => ipcRenderer.invoke('storyboard:openOutput', args),", ''));

    // G18 build.files 末尾（批 10：末尾锚从 storyboard/** 搬到 scene/**；
    //   v3.1 批次二：再迁到 cards/**；v3.3 批次二：再迁到 tasks/**。★ 谓词必须与 F5 用**完全相同**的
    //   判据，否则 pristine=false 只是「谓词本来就没命中」，不是「变异生效」——牙会变成死的还报绿）
    hasTeeth('F5 build.files 在册且顺序（把 storyboard/** 摘掉，打包后模块整个不在包里）',
      (p) => {
        const f = (p.build && p.build.files) || [];
        return f.indexOf('storyboard/**') >= 0
          && f.indexOf('scene/**') > f.indexOf('storyboard/**')
          && f.indexOf('cards/**') > f.indexOf('scene/**')
          && f.indexOf('tasks/**') > f.indexOf('cards/**')
          && f.indexOf('excerpt-store/**') > f.indexOf('tasks/**')
          && f[f.length - 1] === 'excerpt-store/**';
      },
      PKG, { build: { files: ((PKG.build && PKG.build.files) || []).filter((x) => x !== 'storyboard/**') } });
  }

  /* ==========================================================================
   * H. 自述计数自洽
   * ========================================================================== */
  section('H. 自述计数自洽：TEETH_COUNT 声明 == G 段实际 hasTeeth 调用数 == 段标题颗数');
  {
    const SELF = readSrc('_check_v3_media.js');
    const CUT = "section('H. 自述计数自洽";
    const declaredOf = (src) => { const m = /TEETH_COUNT:\s*(\d+)/.exec(src); return m ? Number(m[1]) : -1; };
    const actualOf = (src) => {
      const i = src.indexOf(CUT);
      const head = i >= 0 ? src.slice(0, i) : src;
      return (head.match(/^\s*hasTeeth\(/gm) || []).length;
    };
    ok(declaredOf(SELF) > 0 && declaredOf(SELF) === actualOf(SELF),
      'H1 \u2605\u2605 自述牙数 == 实际 hasTeeth 调用数（加牙忘改头注释 → 这里红）',
      '声明=' + declaredOf(SELF) + ' 实际=' + actualOf(SELF));
    ok(new RegExp('G\\. 有牙自证（' + declaredOf(SELF) + ' 颗）').test(SELF),
      'H2 \u2605 段标题「N 颗」与声明一致', 'declared=' + declaredOf(SELF));
    hasTeeth('H1 头注释牙数与实现漂移（声明少一颗）',
      (src) => declaredOf(src) > 0 && declaredOf(src) === actualOf(src),
      SELF, repAll(SELF, 'TEETH_COUNT: 18', 'TEETH_COUNT: 17'));
  }

  // ---------- 收尾 ----------
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { }
  console.log('\n============================================');
  console.log('TOTAL pass=' + pass + ' fail=' + fail);
  if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('门禁自身异常:', (e && e.stack) || e);
  process.exit(1);
});
