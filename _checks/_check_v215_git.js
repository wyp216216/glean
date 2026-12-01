// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v215_git.js —— v2.15 M3「库内 Git 提交/推送」专项门禁
 *
 * 覆盖：
 *   A main.js `ipcMain.handle(` 计数仍 === 38（4 条 git:* 通道挂 git/index.js 内 register）
 *   B package.json build.files 白名单含 "git/**"
 *   C preload.js 暴露 gitStatus / gitCommit / gitPush / gitLog
 *   D git/index.js 复用 sync/git-engine（不重复实现 spawn：无 require('child_process')、无 spawn(）
 *   E 提交信息清洗纯函数真值（折叠换行 / 限长 / 拒 '-' 开头 / 拒空）
 *   F **真值单测**（临时目录起真 git 仓库）：status → commit → 二次 commit(NO_CHANGES) → log
 *   G「有牙」自证 ≥ 5 处（原样 PASS / 变异 FAIL）
 *
 * 纪律（沿用 _check_v214_*.js）：纯 Node 可跑、不启 GUI、不联网（不触发 push 网络）；关键否定断言配有牙自证；
 *   收尾显式 process.exit。git 仓库用例依赖本机 git CLI（缺 git 时 F 段降级为 skip 并如实标注）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0, skip = 0;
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

const MAIN = readSrc('main.js');
const PRE = readSrc('preload.js');
const GIT = readSrc('git/index.js');
const ENGINE = readSrc('sync/git-engine.js');
const PKG = readSrc('package.json');

// ============================================================
section('A. main.js ipcMain.handle 计数仍 === 38');
// ============================================================
const handleCount = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
ok(handleCount === 38, 'A1 ★ main.js `ipcMain.handle(` 计数 === 38', 'count=' + handleCount);
hasTeeth('A handle 计数', (src) => (src.match(/ipcMain\.handle\(/g) || []).length === 38,
  MAIN, MAIN + "\nipcMain.handle('evil:new', () => {});\n");
['git:status', 'git:commit', 'git:push', 'git:log'].forEach((ch) => {
  ok(GIT.indexOf("ipcMain.handle('" + ch + "'") >= 0, 'A2 git/index.js 注册 ' + ch);
});
ok(MAIN.indexOf("ipcMain.handle('git:") < 0, 'A3 反向：main.js 内无 git:*（通道未污染 main.js）');
ok(/require\('\.\/git\/index'\)\.register\(ipcMain/.test(MAIN), 'A4 main.js 挂载 require("./git/index").register(ipcMain, …)');
ok(MAIN.indexOf('git 模块已挂载（4 通道）') >= 0, 'A5 挂载成功 diag 文案存在');
ok(MAIN.indexOf('git 模块挂载失败（Git 提交/推送不可用）') >= 0, 'A6 挂载失败 diag 文案（降级，不阻塞）');

// ============================================================
section('B. package.json build.files 含 "git/**"');
// ============================================================
let PKGJ = null;
try { PKGJ = JSON.parse(PKG); } catch (_) { PKGJ = null; }
ok(((PKGJ && PKGJ.build && PKGJ.build.files) || []).indexOf('git/**') >= 0, 'B1 ★ build.files 含 "git/**"');
hasTeeth('B build.files 白名单', (src) => {
  let j = null; try { j = JSON.parse(src); } catch (_) { return false; }
  return ((j.build && j.build.files) || []).indexOf('git/**') >= 0;
}, PKG, PKG.replace('"git/**",', ''));

// ============================================================
section('C. preload.js 暴露 4 方法');
// ============================================================
ok(/gitStatus:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('git:status'\)/.test(PRE), 'C1 preload.gitStatus → git:status');
ok(/gitCommit:\s*\(message\)\s*=>\s*ipcRenderer\.invoke\('git:commit',\s*\{\s*message\s*\}\)/.test(PRE), 'C2 preload.gitCommit → git:commit({message})');
ok(/gitPush:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('git:push'\)/.test(PRE), 'C3 preload.gitPush → git:push');
ok(/gitLog:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('git:log'\)/.test(PRE), 'C4 preload.gitLog → git:log');
hasTeeth('C preload gitCommit 透传', (src) =>
  /gitCommit:\s*\(message\)\s*=>\s*ipcRenderer\.invoke\('git:commit',\s*\{\s*message\s*\}\)/.test(src),
  PRE, PRE.replace('gitCommit: (message) => ipcRenderer.invoke(\'git:commit\', { message })', ''));

// ============================================================
section('D. 复用 sync/git-engine（不重复实现 spawn）');
// ============================================================
ok(/require\('\.\.\/sync\/git-engine'\)/.test(GIT), 'D1 ★ git/index.js require("../sync/git-engine")');
ok(!/require\('child_process'\)/.test(GIT), 'D2 ★ git/index.js 不 require("child_process")（不另起 spawn）');
ok(!/\bspawn\s*\(/.test(GIT) && !/execFile\s*\(/.test(GIT), 'D3 ★ git/index.js 内无 spawn(/execFile( 直接调用');
ok(/gitEngine\.cliCommitAll\(/.test(GIT) && /gitEngine\.cliPush\(/.test(GIT)
  && /gitEngine\.collectChanges\(/.test(GIT) && /gitEngine\.hasRepo\(/.test(GIT),
  'D4 ★ 提交/推送/状态/判断真源均走 gitEngine.*（cliCommitAll / cliPush / collectChanges / hasRepo）');
ok(/require\('\.\.\/sync\/gitcli'\)/.test(GIT), 'D5 少量读取走 sync/gitcli 的 spawnGit 封装（亦是复用，非重写）');
ok(/ensureRepo\b/.test(ENGINE) && /cliCommitAll\b/.test(ENGINE) && /cliPush\b/.test(ENGINE),
  'D6 git-engine.js 已对外导出复用函数（追加导出，零行为改动）');
ok(/if \(owner && repo && !remotes\.some/.test(ENGINE),
  'D7 ★ ensureRepo 仅在 owner && repo 时建 origin（本地初始化不再写出 undefined 坏远端）');
hasTeeth('D 复用 git-engine（摘掉 require 即翻红）', (src) =>
  /require\('\.\.\/sync\/git-engine'\)/.test(src) && !/require\('child_process'\)/.test(src) && !/\bspawn\s*\(/.test(src),
  GIT, GIT.replace(/require\('\.\.\/sync\/git-engine'\)/g, "require('../sync/xyz')"));

// ============================================================
section('E. 提交信息清洗纯函数真值');
// ============================================================
let GM = null;
try { GM = require(path.join(__dirname, '..', 'git/index')); } catch (_) { GM = null; }
ok(!!GM && typeof GM.sanitizeCommitMessage === 'function', 'E0 导出 sanitizeCommitMessage');
if (GM && typeof GM.sanitizeCommitMessage === 'function') {
  const f = GM.sanitizeCommitMessage;
  ok(f('  修复 同步  ').ok === true && f('  修复 同步  ').message === '修复 同步', 'E1 去首尾空白');
  ok(f('第一行\n第二行\r\n第三行').ok === true && f('第一行\n第二行\r\n第三行').message === '第一行 第二行 第三行',
    'E2 ★★ 换行折叠成单行（防多行注入）', JSON.stringify(f('第一行\n第二行\r\n第三行').message));
  ok(f('').ok === false && /不能为空/.test(f('').error), 'E3 空信息 → 拒');
  ok(f('   ').ok === false, 'E4 纯空白 → 拒');
  ok(f('--amend').ok === false && /不能以 - 开头/.test(f('--amend').error), 'E5 ★ 以 - 开头 → 拒（防被当 git 选项）');
  ok(f('a'.repeat(200)).ok === true, 'E6 200 字（边界）→ 过');
  ok(f('a'.repeat(201)).ok === false && /最多 200/.test(f('a'.repeat(201)).error), 'E7 201 字 → 拒');
  ok(f(null).ok === false && f(undefined).ok === false, 'E8 null/undefined → 拒');
}
hasTeeth('E 换行折叠（改回原样即翻红）', (src) =>
  /\.replace\(\/\[\\r\\n\]\+\/g, ' '\)/.test(src), GIT,
  GIT.replace(".replace(/[\\r\\n]+/g, ' ')", ''));

// ============================================================
section('F. 真值单测：临时 git 仓库 status → commit → NO_CHANGES → log');
// ============================================================
(async () => {
  // 探测本机 git CLI（缺则 F 段整体 skip）
  let hasGit = false;
  try { hasGit = cp.execSync('git --version', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().indexOf('git version') >= 0; }
  catch (_) { hasGit = false; }
  if (!hasGit) { skip++; console.log('  [F] SKIP：本机无 git CLI，真值仓库用例跳过'); }
  else {
    let tmp = null;
    try { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v215-git-')); } catch (_) { tmp = null; }
    const handlers = {};
    const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
    let mod = null;
    try { mod = require(path.join(__dirname, '..', 'git/index')); mod.register(ipcMain, { activeLib: () => ({ id: 'lib1', path: tmp }), diag: () => {} }); }
    catch (e) { mod = null; }
    ok(!!mod && !!handlers['git:status'] && !!handlers['git:commit'] && !!handlers['git:push'] && !!handlers['git:log'],
      'F0 register 后拿到 status/commit/push/log 四 handler');
    try {
      // F1 非仓库：status 返回 isRepo:false（不报错）
      let s = await handlers['git:status']({});
      ok(s && s.ok === true && s.isRepo === false, 'F1 ★ 非 git 仓库 → status.isRepo=false（不报错）', JSON.stringify(s));
      // F2 非仓库 push → 可读错误（不抛）
      let p = await handlers['git:push']({});
      ok(p && p.ok === false && typeof p.error === 'string' && p.error.length > 0, 'F2 非仓库 push → 可读错误', JSON.stringify(p));

      // 初始化仓库（复用 gitEngine.ensureRepo；本地，无远端）
      const gitEngine = require(path.join(__dirname, '..', 'sync/git-engine'));
      await gitEngine.ensureRepo({ dir: tmp, branch: 'main' });
      fs.writeFileSync(path.join(tmp, 'note.md'), '# hi\n\n内容\n', 'utf-8');

      // F3 status：isRepo true，改动含 note.md
      s = await handlers['git:status']({});
      const all = [].concat(s.changes.added, s.changes.modified, s.changes.deleted);
      ok(s && s.ok === true && s.isRepo === true && all.indexOf('note.md') >= 0,
        'F3 ★★ 建仓后 status 捕获到新增文件 note.md', JSON.stringify(s.changes));

      // F4 commit
      let c = await handlers['git:commit']({}, { message: 'v2.15 测试提交' });
      ok(c && c.ok === true && typeof c.sha7 === 'string' && /^[0-9a-f]{7}$/.test(c.sha7),
        'F4 ★★ git:commit 成功且返回 7 位 sha', JSON.stringify(c));

      // F5 二次 commit（无改动）→ NO_CHANGES
      let c2 = await handlers['git:commit']({}, { message: '再来一次' });
      ok(c2 && c2.ok === false && c2.code === 6003 && /没有需要提交的改动/.test(c2.error),
        'F5 ★ 无改动再 commit → 6003「没有需要提交的改动」', JSON.stringify(c2));

      // F6 空信息 → 拒绝
      let c3 = await handlers['git:commit']({}, { message: '   ' });
      ok(c3 && c3.ok === false && c3.code === 1001, 'F6 空提交信息 → 拒（1001）', JSON.stringify(c3));

      // F7 log：含刚才的提交
      let lg = await handlers['git:log']({});
      ok(lg && lg.ok === true && Array.isArray(lg.commits) && lg.commits.length >= 1
        && lg.commits[0].subject === 'v2.15 测试提交' && /^[0-9a-f]{7}$/.test(lg.commits[0].sha7),
        'F7 ★★ git:log 最近提交含本次提交（sha7/subject/date）', JSON.stringify(lg && lg.commits && lg.commits[0]));

      // F8 有本地提交但无远端 → push 可读错误（NOT_CONFIGURED 1002）
      let p2 = await handlers['git:push']({});
      ok(p2 && p2.ok === false && p2.code === 1002 && /未配置远端/.test(p2.error),
        'F8 ★ 无远端 push → 1002 可读错误（不抛裸异常）', JSON.stringify(p2));
    } catch (e) {
      ok(false, 'F 真值仓库段抛异常：' + ((e && e.message) || e));
    } finally {
      if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
    }
  }

  // ============================================================
  console.log('\n============================================');
  console.log('  v2.15 M3 Git 门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  process.exit(fail === 0 ? 0 : 1);
})();
