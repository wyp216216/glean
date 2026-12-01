/* ============================================================================
 * _check_v215_gitui.js —— v2.15 第 5.3 件专项门禁：库内 Git 提交 / 推送面板
 *
 * 覆盖（renderer.js / index.html / styles.css）：
 *   A 数据源四通道（gitStatus / gitCommit / gitPush / gitLog）+ 失败分支 + 无空 catch + 零 openModal
 *   B 状态区：isRepo=false 给说明（非错误态）；改动计数按数组长度（v215GitCounts）
 *   C 提交区：输入框 + 提交钮；无改动 / 空信息 → disabled（v215CommitGate）
 *   D 推送区 + 可读错误
 *   E 历史区：只读、最近 20 条
 *   F 提交 / 推送成功后刷新状态区 + 历史区（await refreshGit）
 *   G 纯逻辑 v215GitCounts / v215CommitGate（实跑）
 *   H index.html + CSS（仅变量）
 *   I 有牙自证（原样 PASS / 变异 FAIL）
 *
 * 纪律：纯 Node 可跑；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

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
function sliceBetween(src, a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = src.indexOf(b, i + a.length);
  return j < 0 ? src.slice(i) : src.slice(i, j);
}
function emptyCatches(src) {
  const out = [];
  const re = /catch\s*(?:\([^)]*\))?\s*\{/g;
  let m;
  while ((m = re.exec(src))) {
    let i = m.index + m[0].length, depth = 1, body = '';
    while (i < src.length && depth > 0) {
      const c = src[i];
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) break; }
      body += c; i++;
    }
    if (!body.trim()) out.push('@' + m.index);
  }
  return out;
}
const J = (x) => JSON.stringify(x);

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const CSS = readSrc('styles.css');
const PURE_BEGIN = '/* v2.15_M3_PURE_BEGIN */';
const PURE_END = '/* v2.15_M3_PURE_END */';
function pureOf(src) {
  const a = src.indexOf(PURE_BEGIN), b = src.indexOf(PURE_END);
  if (a < 0 || b <= a) throw new Error('pure region not found');
  return new Function(src.slice(a + PURE_BEGIN.length, b) + '\nreturn { v215GitCounts, v215CommitGate };')();
}
const region = sliceBetween(R, 'let gitStatusCache = null;', '// v2.1 §13.2');
const regionOf = (s) => sliceBetween(s, 'let gitStatusCache = null;', '// v2.1 §13.2');

console.log('===== v2.15 第 5.3 件门禁：库内 Git 提交 / 推送面板 =====');

// ---------- A ----------
section('A. 数据源四通道 + 失败分支 + 无空 catch + 零弹层');
ok(region.length > 2000, 'git 区已定位', 'len=' + region.length);
for (const c of ['await window.api.gitStatus()', 'await window.api.gitCommit(gitMsgDraft.trim())', 'await window.api.gitPush()', 'await window.api.gitLog()']) {
  ok(region.includes(c), '调用点：' + c, '');
}
ok(region.includes("gitPanelMsg = '提交失败：'"), '提交失败分支给可读文案', '');
ok(region.includes("gitPanelMsg = '推送失败：'"), '推送失败分支给可读文案', '');
ok(/catch \(e\) \{[\s\S]{0,120}gitPanelMsg = '推?送?状态?/.test(region) || /catch \(e\) \{[\s\S]{0,140}gitPanelMsg/.test(region), '异常分支给可读文案', '');
ok(emptyCatches(region).length === 0, 'git 区无空 catch', emptyCatches(region).join(','));
ok(!/openModal/.test(region), '零 openModal（浮层面板，非弹层）', '');

// ---------- B ----------
section('B. 状态区（isRepo=false 说明 · 改动计数按数组长度）');
ok(region.includes('if (!st.isRepo)'), '非仓库分支存在', '');
ok(region.includes('当前库还不是 Git 仓库，提交时会自动初始化'), '非仓库给说明（非错误态）', '');
ok(region.includes('v215GitCounts(st ? st.changes : null)'), '计数走纯函数', '');
ok(region.includes("['+' + counts.added, '~' + counts.modified, '-' + counts.deleted]"), '展示 +a ~m -d', '');
ok(region.includes("gitLine('领先 / 落后 origin：'"), 'ahead / behind 展示', '');

// ---------- C ----------
section('C. 提交区');
ok(region.includes("msg.id = 'git-msg'"), '提交信息输入框存在', '');
ok(region.includes("msg.placeholder = '提交信息，例：更新读书笔记'"), '占位提示给例子', '');
ok(region.includes("cbtn.id = 'git-commit'"), '提交按钮存在', '');
ok(region.includes('const gate = v215CommitGate(counts, gitMsgDraft);'), '提交闸门走纯函数', '');
ok(region.includes('cbtn.disabled = gitBusy || !gate.ok;'), '无改动 / 空信息 → disabled', '');

// ---------- D ----------
section('D. 推送区');
ok(region.includes("pbtn.id = 'git-push'"), '推送按钮存在', '');
ok(region.includes("pbtn.disabled = gitBusy;"), '忙碌时禁用', '');

// ---------- E ----------
section('E. 历史区（只读、最近 20）');
ok(region.includes('gitCommits.slice(0, 20)'), '最多 20 条', '');
ok(region.includes("sha.textContent = c.sha7 || ''"), '展示 sha7', '');
ok(region.includes("sub.textContent = c.subject || ''"), '展示 subject', '');
ok(region.includes("dt.textContent = gitShortDate(c.date)"), '展示 date', '');
ok(!/gitCommits[\s\S]{0,80}(promptsSave|writeFile|localStorage)/.test(region), '历史区只读（无写盘）', '');

// ---------- F ----------
section('F. 提交 / 推送成功后刷新');
ok((region.match(/await refreshGit\(\);/g) || []).length >= 2, '提交与推送后各刷新一次（≥2 处 await refreshGit）', 'count=' + (region.match(/await refreshGit\(\);/g) || []).length);
ok(region.includes('gitMsgDraft = \'\';'), '提交成功后清空草稿', '');

// ---------- G ----------
section('G. 纯逻辑 v215GitCounts / v215CommitGate（实跑）');
let P = null;
try { P = pureOf(R); } catch (e) { ok(false, '纯逻辑区抽取', e.message); }
if (P) {
  const c = P.v215GitCounts({ added: ['a', 'b'], modified: ['c'], deleted: [] });
  ok(c.added === 2 && c.modified === 1 && c.deleted === 0 && c.total === 3, '[纯逻辑] 计数按数组长度 + total', J(c));
  ok(P.v215GitCounts(null).total === 0, '[纯逻辑] null → 全 0', '');
  const g0 = P.v215CommitGate({ total: 0 }, 'msg');
  ok(g0.ok === false && g0.reason === '没有需要提交的改动', '[纯逻辑] 无改动 → 拒（说明原因）', J(g0));
  const g1 = P.v215CommitGate({ total: 1 }, '   ');
  ok(g1.ok === false && g1.reason === '请填写提交信息', '[纯逻辑] 空信息 → 拒', J(g1));
  ok(P.v215CommitGate({ total: 2 }, 'feat: x').ok === true, '[纯逻辑] 有改动 + 有信息 → 放行', '');
}

// ---------- H ----------
section('H. index.html + CSS（仅变量）');
ok(H.includes('id="btn-git"'), 'index.html：# btn-git 入口', '');
ok(H.includes('id="git-panel"'), 'index.html：# git-panel 容器', '');
for (const cls of ['.git-panel', '.git-sec', '.git-sec-title', '.git-line', '.git-log-item', '.git-empty']) {
  ok(CSS.includes(cls), 'CSS：' + cls, '');
}
{
  const blk = sliceBetween(CSS, '/* ---------- v2.15 M3：库内 Git 面板', '#insert-panel .ip-group');
  ok(!/#[0-9a-fA-F]{3,8}\b/.test(blk), 'M3 新增 CSS 无硬编码色值', '');
  ok(/var\(--(panel|line|text|text-dim|accent|danger|shadow|font-mono)\)/.test(blk), 'M3 新增 CSS 走变量', '');
  const fsizes = (blk.match(/font-size:\s*([\d.]+px)/g) || []).map((s) => s.replace(/font-size:\s*/, ''));
  ok(fsizes.length > 0 && fsizes.every((s) => ['15px', '13px', '12px', '11px', '10px'].indexOf(s) >= 0), '不新增字号（只 15/13/12/11/10px）', fsizes.join(','));
}

// ---------- I ----------
section('I. 有牙自证（原样 PASS / 变异 FAIL）');
hasTeeth('计数按数组长度（非对象）', (s) => {
  const a = s.indexOf(PURE_BEGIN), b = s.indexOf(PURE_END);
  const p = new Function(s.slice(a + PURE_BEGIN.length, b) + '\nreturn { v215GitCounts };')();
  return p.v215GitCounts({ added: ['a', 'b'], modified: [], deleted: [] }).added === 2;
}, R, R.replace('const n = function (a) { return Array.isArray(a) ? a.length : 0; };', 'const n = function (a) { return a ? 1 : 0; };'));
hasTeeth('提交闸门拦「无改动」', (s) => {
  const a = s.indexOf(PURE_BEGIN), b = s.indexOf(PURE_END);
  const p = new Function(s.slice(a + PURE_BEGIN.length, b) + '\nreturn { v215CommitGate };')();
  return p.v215CommitGate({ total: 0 }, 'msg').ok === false;
}, R, R.replace("if (!total) return { ok: false, reason: '没有需要提交的改动' };", 'if (false) return { ok: false };'));
hasTeeth('git 区零 openModal', (s) => !/openModal/.test(regionOf(s)),
  R, R.replace("  const sec1 = document.createElement('div'); sec1.className = 'git-sec';", "  openModal({ title: 'x' });\n  const sec1 = document.createElement('div'); sec1.className = 'git-sec';"));
hasTeeth('历史区最多 20 条', (s) => regionOf(s).includes('gitCommits.slice(0, 20)'),
  R, R.replace('gitCommits.slice(0, 20).forEach', 'gitCommits.forEach'));
hasTeeth('提交后刷新状态与历史', (s) => (regionOf(s).match(/await refreshGit\(\);/g) || []).length >= 2,
  R, R.replace('    gitBusy = false;\n    await refreshGit();\n  });\n  fld.appendChild(msg);', '    gitBusy = false;\n  });\n  fld.appendChild(msg);'));

// ---------- 收口 ----------
console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
