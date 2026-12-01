/* ============================================================================
 * _check_v3660_fence_skip.js —— v3.66.0 专项门禁：围栏代码块掩码（需求池 #21 遗留③，三处同源）
 *
 * 背景：v3.63.0 断链清单落地时口径是「不跳围栏，宁多勿漏」，登记为遗留③；v3.66.0 把三处
 *   一起改掉（v3.63 §2.2 承诺的「将来若要跳围栏，三处一起改」就此兑现）：
 *     ① links/index.js::computeBacklinks（反链）
 *     ② links/index.js::links:graph（关系图）
 *     ③ links/index.js::computeUnresolved（断链清单）
 *   三处共用 eachLinkMatch（fenceRangesOf 掩码）——断链不再报的，反链/关系图同样不认。
 *
 * 口径差异（刻意保留，本门禁钉住）：
 *   · 改名体检/改链（findRefsToRel / rewriteRefsToRel）**仍不跳围栏**——v3.62「宁多勿漏」：
 *     把代码块里的示例 [[旧名]] 随改名一起更新是好事，漏了才静默过期。
 *   · 掩码口径（GFM/CommonMark）：行首 ≤3 空格 + ≥3 个 ` 或 ~ 开启（可带 info 串）；只有同字符、
 *     长度 ≥ 开启长度、行内只有围栏 run 的行才闭合；未闭合围到文件尾。
 *   · 零开销路径：文件里没有 ``` / ~~~ 字面 → 掩码根本不算（fenceRangesOf 回 null）。
 *   · Rust 侧同源：tools_loop.rs::fence_ranges（exec_unresolved_links 消费）+ 同口径单测。
 *
 * 覆盖：
 *   §1  单一真源：掩码/扫描助手定义；三处消费 eachLinkMatch；改名体检/改链仍直跑正则（口径差异钉住）
 *   §2  ★ 真跑 computeUnresolved（临时库 fixture）：围栏内断链不报 / 围栏外照报 / 行号 / 零写盘
 *   §3  ★ 真跑 200 上限截断（截断路径换了实现方式——cb return false 提前终止——必须复验）
 *   §4  ★ 真跑 computeBacklinks：围栏内 [[b]] 不产生反链，围栏外照记
 *   §5  ★ 真跑 links:graph（fake ipcMain）：围栏内边不入图，围栏外边照记
 *   §6  Rust 同源静态钉：fence_ranges 定义 / exec 消费 / 同口径单测在册
 *   §7  ★ hasTeeth 5 组（变异 → 必须 FAIL）
 *
 * 纪律：纯 Node、不启 GUI、不联网；fixture 一律写 os.tmpdir()，收尾清理；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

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

const mod = readSrc('links/index.js');
const rustLoop = readSrc('tauri-poc/src-tauri/src/tools_loop.rs');

// ---------- fixture 库（真跑用；收尾清理） ----------
// a.md 覆盖：围栏外真实断链（歧义/不存在）· ```js 围栏内断链 + 围栏内可解析引用 ·
//           ~~~ 围栏内断链 · 含 ``` 字面但非围栏行（守卫路径）· 行号可断言
function makeLib() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3660-'));
  fs.mkdirSync(path.join(tmp, 'dup1'));
  fs.mkdirSync(path.join(tmp, 'dup2'));
  fs.writeFileSync(path.join(tmp, 'dup1', '同名.md'), '# 同名一\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'dup2', '同名.md'), '# 同名二\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'a.md'), [
    '# A',
    '',
    '正文 [[b]] 与 [[同名]] 与 [[不存在]]。',
    '',
    '```js',
    '示例 [[旧名]] 与 [[b]] 与 [[不存在2]]。',
    '```',
    '',
    '~~~',
    '围栏里的 [[旧名2]]。',
    '~~~',
    '',
    'abc ``` 这行含字面但不是围栏（缩进外普通行）。',
    '',
    '尾行 [[旧名3]]。',
    '',
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(tmp, 'b.md'), '# B\n\n被 [[a]] 引用。\n', 'utf8');
  return tmp;
}

function md5Tree(dir) {
  const out = {};
  for (const name of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    const st = fs.statSync(abs);
    out[name] = st.isDirectory() ? '(dir)' : crypto.createHash('md5').update(fs.readFileSync(abs)).digest('hex');
  }
  return out;
}

section('§1 单一真源（掩码/扫描助手 + 三处消费 + 口径差异钉住）');
ok(/function fenceRangesOf\(raw\) \{/.test(mod), 'fenceRangesOf 掩码函数已定义');
ok(/raw\.indexOf\('```'\) < 0 && raw\.indexOf\('~~~'\) < 0/.test(mod),
  '★ 零开销路径：文件无 ``` / ~~~ 字面 → 掩码根本不算（回 null 全放行）');
ok(/function eachLinkMatch\(raw, cb\) \{/.test(mod), 'eachLinkMatch 共享扫描已定义（三处同源的唯一入口）');
ok(/cb\(m\) === false/.test(mod), 'cb 返回 false 提前终止（断链清单截断路径）');
ok(/ranges\.length > 0 && m\.index >= ranges\[0\]\[0\]/.test(mod),
  '★ 空 ranges 守卫（含 ``` 字面但无合法开启行 → 不误入区间判定，不 TypeError）');
// 三处消费 eachLinkMatch；改名体检/改链仍直跑 LINK_TARGET_RE（宁多勿漏保留）
const blBody = (/function computeBacklinks[\s\S]*?\n\}/.exec(mod) || [''])[0];
const urBody = (/function computeUnresolved[\s\S]*?\n\}/.exec(mod) || [''])[0];
const gBody = (/ipcMain\.handle\('links:graph'[\s\S]*?diag\('links/.exec(mod) || [''])[0];
ok(blBody.indexOf('eachLinkMatch(raw') >= 0, '① computeBacklinks 消费 eachLinkMatch');
ok(urBody.indexOf('eachLinkMatch(raw') >= 0, '② computeUnresolved 消费 eachLinkMatch');
ok(gBody.indexOf('eachLinkMatch(raw') >= 0, '③ links:graph 消费 eachLinkMatch');
ok(!/LINK_TARGET_RE\.exec/.test(blBody) && !/LINK_TARGET_RE\.exec/.test(urBody) && !/LINK_TARGET_RE\.exec/.test(gBody),
  '三处不再各自直跑 LINK_TARGET_RE（旧口径「三处各扫各的」退役）');
ok(/function findRefsToRel[\s\S]*?LINK_TARGET_RE\.exec/.test(mod)
  && /function rewriteRefsToRel[\s\S]*?LINK_TARGET_RE\.exec/.test(mod),
  '★ 口径差异钉住：改名体检/改链仍直跑正则（v3.62 宁多勿漏——示例随改名一起更新，不跳围栏）');
ok(/v3\.66\.0（需求池 #21 遗留③）/.test(mod) && /宁多勿漏/.test(mod),
  '口径注释在文件头（将来有人改其中一处，先撞见这段话）');

section('§2 真跑 computeUnresolved（临时库 fixture）');
let libPath = '';
try { libPath = makeLib(); } catch (e) { ok(false, 'fixture 建库失败：' + (e && e.message)); }
if (libPath) {
  const before = md5Tree(libPath);
  const links = require(path.join(__dirname, '..', 'links/index.js'));
  const r = links.computeUnresolved(libPath, 'v3660');
  const keys = r.items.map((x) => x.from + ':' + x.line + ':' + x.target);
  ok(r.count === 3, '断链恰 3 处（同名歧义 / 不存在 / 旧名3），围栏内 3 处全跳', JSON.stringify(keys));
  ok(r.items.some((x) => x.target === '同名' && x.line === 3), '围栏外歧义照报（行号 3）');
  ok(r.items.some((x) => x.target === '不存在' && x.line === 3), '围栏外不存在照报');
  ok(r.items.some((x) => x.target === '旧名3' && x.line === 15), '围栏后正文照报（行号 15，闭合后区域不受牵连）');
  ok(!r.items.some((x) => x.target === '旧名'), '★ ```js 围栏内 [[旧名]] 不报');
  ok(!r.items.some((x) => x.target === '旧名2'), '★ ~~~ 围栏内 [[旧名2]] 不报');
  ok(!r.items.some((x) => x.target === '不存在2'), '★ 围栏内 [[不存在2]] 不报');
  ok(r.truncated === false, '未触上限 truncated=false');
  const after = md5Tree(libPath);
  ok(JSON.stringify(before) === JSON.stringify(after), '★ 零写盘：fixture 全树 md5 前后逐位一致');
}

section('§3 真跑 200 上限截断（cb return false 提前终止路径）');
const capDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3660cap-'));
{
  const lines = [];
  for (let i = 0; i < 205; i++) lines.push('缺 ' + i + ' [[没' + i + ']]');
  fs.writeFileSync(path.join(capDir, 'big.md'), lines.join('\n') + '\n', 'utf8');
  const links = require(path.join(__dirname, '..', 'links/index.js'));
  const r = links.computeUnresolved(capDir, 'v3660cap');
  ok(r.count === 200 && r.truncated === true, '205 处断链 → 清单 200 + truncated=true（换实现后截断仍准）',
    'count=' + r.count + ' truncated=' + r.truncated);
}

section('§4 真跑 computeBacklinks（围栏内引用不产生反链）');
if (libPath) {
  const links = require(path.join(__dirname, '..', 'links/index.js'));
  const bl = links.computeBacklinks(libPath, 'b.md', 'v3660bl');
  ok(bl.items.length === 1, 'b.md 反链恰 1 条（围栏外的正文 [[b]]）', JSON.stringify(bl.items.map((x) => x.from + ':' + x.line)));
  ok(bl.items.length === 1 && bl.items[0].from === 'a.md' && bl.items[0].line === 3,
    '反链来自围栏外正文（行号 3）；围栏内 [[b]] 不产生反链');
  ok(bl.items[0].snippet.indexOf('[[b]]') >= 0, 'snippet 照旧带原文上下文');
}

section('§5 真跑 links:graph（fake ipcMain，围栏内边不入图）');
if (libPath) {
  const links = require(path.join(__dirname, '..', 'links/index.js'));
  const handles = {};
  const fakeIpc = { handle: (ch, fn) => { handles[ch] = fn; } };
  const ctx = {
    findLib: (id) => ({ id: id || 'g1', path: libPath }),
    activeLib: () => ({ id: 'g1', path: libPath }),
    diag: () => {},
  };
  links.register(fakeIpc, ctx);
  ok(!!handles['links:backlinks'] && !!handles['links:graph'] && !!handles['links:unresolved'],
    'register 挂载 3 通道（fake ipcMain 真跑；v3.67.0 追加 links:unresolved）');
  const g = handles['links:graph'](null, { libraryId: 'g1' });
  const aNode = g.nodes.find((n) => n.rel === 'a.md');
  const bNode = g.nodes.find((n) => n.rel === 'b.md');
  ok(!!aNode && !!bNode, '两节点入图（都有边）');
  ok(!!aNode && aNode.outDegree === 1, '★ a.md 出度 1（围栏外 [[b]] 解析成功；围栏内 [[b]] 不计；[[同名]] 歧义 / [[不存在]] / [[旧名3]] 解析不出本就不入边）',
    aNode ? 'out=' + aNode.outDegree : '缺节点');
  ok(!!aNode && aNode.inDegree === 1 && !!bNode && bNode.outDegree === 1,
    'b.md→a.md 边照常入图（b.md 的 [[a]] 在围栏外）');
}

section('§6 Rust 同源静态钉');
{
  ok(/fn fence_ranges\(raw: &str\) -> Option<Vec<\(usize, usize\)>>/.test(rustLoop),
    'Rust fence_ranges 已定义（与 JS fenceRangesOf 同签名口径：None = 零开销路径）');
  ok(/let ranges = fence_ranges\(&raw\);/.test(rustLoop) && /rs\.iter\(\)\.any\(\|&\(a, b\)\| st >= a && st < b\)/.test(rustLoop),
    '★ exec_unresolved_links 消费 fence_ranges（区间内 capture 跳过）');
  ok(/fn fence_ranges_gfm_cases\(\)/.test(rustLoop) && /raw6|4 空格/.test(rustLoop),
    'Rust 同口径单测在册（含 4 空格缩进不开围栏 / 未闭合围到尾 / ~~~ 闭 ``` 不闭 等用例）');
  ok(/v3\.66\.0（#21 遗留③）/.test(rustLoop), 'Rust 侧口径注释同源（改一处先撞见）');
}

section('§7 ★ hasTeeth（变异 → 必须 FAIL）');
{
  const mutateLoad = (src, tag) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3660mut-'));
    const f = path.join(dir, 'links-mut-' + tag + '.js'); // 唯一文件名防 require 缓存假牙（v3590 教训）
    fs.writeFileSync(f, src, 'utf8');
    try { delete require.cache[f]; return require(f); } finally { /* 进程即退，不清理 */ }
  };
  const fenceFixture = () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3660ft-'));
    fs.writeFileSync(path.join(tmp, 'x.md'), '前 [[a]]\n```\n[[b]]\n```\n后 [[c]]\n', 'utf8');
    return tmp;
  };
  const countOf = (L, dir, id) => { try { return L.computeUnresolved(dir, id).count; } catch (_) { return -1; } };

  // T1 掩码整体失效 → 围栏内断链被报出（pristine 2 = 围栏外 a/c；变异 3 = a/b/c 全报）
  hasTeeth('掩码真跑（fenceRangesOf 恒回 null → 围栏内断链被报出）',
    (src) => {
      const d = fenceFixture();
      try { return countOf(mutateLoad(src, 't1'), d, 'm1') === 2; } finally { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) {} }
    },
    mod,
    mod.replace('function fenceRangesOf(raw) {', 'function fenceRangesOf(raw) { if (true) return null; // 变异'));

  // T2 闭合判定松绑（去掉「行内只有围栏 run」）→ ```js 行提前闭合 → 边界位移
  //   pristine 期望恰 ['out2','real']（in1/mid 在围栏内，L5 ``` 闭合后 out2/real 在外）；
  //   变异下 ```js 提前闭栅 → mid 误放行、L5 ``` 重新开栅未闭合吞掉 out2/real → 恰 ['mid']。
  hasTeeth('闭合判定真跑（trim 条件去掉 → 带 info 串的行也算闭合 → 边界位移）',
    (src) => {
      const d = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3660t2-'));
      fs.writeFileSync(path.join(d, 'y.md'), '```\n[[in1]]\n```js\n[[mid]]\n```\n[[out2]]\n[[real]]\n', 'utf8');
      try {
        const L = mutateLoad(src, 't2');
        const r = L.computeUnresolved(d, 'm2');
        return JSON.stringify(r.items.map((x) => x.target)) === JSON.stringify(['out2', 'real']);
      } finally { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) {} }
    },
    mod,
    mod.replace("line.trim() === mm[1]", "true // 变异：不验闭合行纯净"));

  // T3 空 ranges 守卫 → 删守卫后含 ``` 字面但非围栏的文件 TypeError（count -1）
  hasTeeth('空 ranges 守卫真跑（删守卫 → 含 ``` 字面非围栏文件崩）',
    (src) => {
      const d = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3660t3-'));
      fs.writeFileSync(path.join(d, 'z.md'), 'abc ``` def\n[[断链Z]]\n', 'utf8');
      try { return countOf(mutateLoad(src, 't3'), d, 'm3') === 1; } finally { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) {} }
    },
    mod,
    mod.replace('ranges && ranges.length > 0 && m.index >= ranges[0][0]', 'ranges && m.index >= ranges[0][0] // 变异：删守卫'));

  // T4 三处接线（只改三个消费点调用名，定义保留 → 调用点 ReferenceError）
  //   pristine 期望 2（同 fenceFixture：围栏外 a/c 断链，围栏内 b 跳过）；变异 -1（真跑崩）。
  hasTeeth('三处同源接线（消费点 eachLinkMatch 改名 → 真跑崩）',
    (src) => {
      const d = fenceFixture();
      try { return countOf(mutateLoad(src, 't4'), d, 'm4') === 2; } finally { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) {} }
    },
    mod,
    mod.split('eachLinkMatch(raw, (m) =>').join('eachLinkMatchGONE(raw, (m) =>'));

  // T5 Rust 静态：fence_ranges 消费被改名 → exec 脱钩（v3.75.0 重基线：exec_orphan_docs
  //   加入后消费点 2 处；v3.81.0 再加 exec_backlinks → 现 3 处。变异必须全量替换——
  //   只换第一处会留下别处合法调用，牙假活）
  hasTeeth('Rust 同源接线（fence_ranges 调用点改名 → exec 脱钩）',
    (rs) => /let ranges = fence_ranges\(&raw\);/.test(rs),
    rustLoop,
    rustLoop.split('let ranges = fence_ranges(&raw);').join('let ranges = None; // 变异'));
}

if (libPath) { try { fs.rmSync(libPath, { recursive: true, force: true }); } catch (_) {} }
try { fs.rmSync(capDir, { recursive: true, force: true }); } catch (_) {}

console.log('\n============================================');
console.log('v3.66.0 围栏掩码门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 组）');
if (fail > 0) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? 'ALL GREEN' : 'FAILED');
process.exit(fail === 0 ? 0 : 1);
