/* ============================================================================
 * _check_eol.js —— v3.0.0 行尾守卫（新增守卫，无对应实现；批 6a 事故沉淀）
 *
 * 为什么需要它（真实事故，2026-10 批 6a）：
 *   工具落盘把 11 个文本文件整份写成 CRLF，而 .gitattributes 是 `* text=auto eol=lf`。
 *   git diff 会把行尾归一化 → **看起来只改了几行**；但磁盘上是 CRLF，于是所有用
 *   `'...\n...'` 字面拼接的变异锚全部命中不了 → `mutated === pristine` → 一批老门禁
 *   集体变红，且「本该红却没红」与「本该绿却红」混在一起，极难判读（一次 28 个门禁红）。
 *
 * 本门禁钉三件事：
 *   A 前提：.gitattributes 仍声明 `eol=lf`（守卫的前提本身也要被钉，否则守卫静默失效）
 *   B 现状：全部 git 跟踪的文本文件**零 CRLF**（纯 LF / 空文件放行；.cmd/.bat 是合法 CRLF 例外）
 *   C 有牙：检测函数真能分出 LF / CRLF / 混合（字符串级 3 处牙 + 磁盘级反向钉）
 *
 * 纪律：只读 git 清单 + 只读文件；临时 fixture 一律写 os.tmpdir()，**不许留在仓库根**。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

const ROOT = __dirname;
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);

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

// ---------- 判定工具（与门禁自身无耦合，纯函数，可被变异） ----------
/**
 * 行尾判定。
 * @returns {'lf'|'crlf'|'mixed'|'none'}  none = 无换行的单行/空文件（放行）
 */
function eolOf(text) {
  const s = String(text == null ? '' : text);
  const crlf = (s.match(/\r\n/g) || []).length;
  const lf = (s.match(/\n/g) || []).length;
  if (crlf === 0 && lf === 0) return 'none';
  if (crlf === 0) return 'lf';
  if (crlf === lf) return 'crlf';
  return 'mixed';
}

// ---------- 清单：git 跟踪的文本文件 ----------
const TEXT_EXT = ['.js', '.mjs', '.cjs', '.json', '.html', '.htm', '.css', '.md', '.sh', '.py', '.yml', '.yaml'];
const CRLF_OK_EXT = ['.cmd', '.bat'];   // .gitattributes 明确 eol=crlf 的合法例外

let TRACKED = [];
try {
  TRACKED = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 })
    .split('\n').map((s) => s.trim()).filter(Boolean);
} catch (e) { TRACKED = []; }

const extOf = (p) => {
  const b = String(p).split('/').pop();
  const i = b.lastIndexOf('.');
  return i < 0 ? '' : b.slice(i).toLowerCase();
};
const TEXTS = TRACKED.filter((f) => TEXT_EXT.indexOf(extOf(f)) >= 0);
const BAT = TRACKED.filter((f) => CRLF_OK_EXT.indexOf(extOf(f)) >= 0);

// ==========================================================================
section('A. 前提：.gitattributes 仍声明 eol=lf（守卫的前提也要被钉住）');
// ==========================================================================
{
  const GA = readSrc('.gitattributes');
  ok(!!GA, 'A1 .gitattributes 存在（否则全仓行尾无约束）');
  ok(/\* text=auto eol=lf/.test(GA), 'A2 ★ 通配规则 `* text=auto eol=lf` 仍在（本轮事故的判据来源）');
  ok(/\*\.sh text eol=lf/.test(GA) && /\*\.py text eol=lf/.test(GA),
    'A3 shell / python 显式 eol=lf（脚本在 CI 里被行尾搞坏过）');
  ok(/\*\.cmd text eol=crlf/.test(GA) && /\*\.bat text eol=crlf/.test(GA),
    'A4 ★ .cmd / .bat 保留 eol=crlf（cmd.exe 对 LF 容错差，合法例外，本门禁不误报）');
}

// ==========================================================================
section('B. 现状：全部 git 跟踪的文本文件零 CRLF（纯 LF / 空文件放行）');
// ==========================================================================
let badList = [];
let mixedList = [];
let scanned = 0;
{
  ok(TEXTS.length > 100, 'B1 git 清单可读且规模合理（文本文件数）', 'n=' + TEXTS.length);
  for (const rel of TEXTS) {
    let s;
    try { s = fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch (_) { continue; }
    scanned++;
    const st = eolOf(s);
    if (st === 'crlf') badList.push(rel);
    else if (st === 'mixed') mixedList.push(rel);
  }
  ok(scanned === TEXTS.length, 'B2 清单内每个文件都真读到（没读到的文件不算通过）', scanned + '/' + TEXTS.length);
  ok(badList.length === 0, 'B3 ★★ 零个「整份 CRLF」文件（事故形态：git diff 看不出来，变异锚全失效）',
    badList.length ? badList.slice(0, 8).join(' / ') : 'none');
  ok(mixedList.length === 0, 'B4 ★ 零个「混合行尾」文件（比整份 CRLF 更阴，同一文件里两套锚）',
    mixedList.length ? mixedList.slice(0, 8).join(' / ') : 'none');
  // 反面：.cmd/.bat 若被改成 LF 不会被上面抓到 —— 这里只作事实记录，不判红（无此类文件时跳过）
  ok(Array.isArray(BAT), 'B5 .cmd / .bat 例外清单可枚举（当前）', 'n=' + BAT.length);
}

// ==========================================================================
section('C. 有牙：检测函数真能分辨 LF / CRLF / 混合（变异检测函数本身，不是变异样本）');
// ==========================================================================
{
  // ★ 牙要咬「判别力」而不是「样本」：把本文件里的 eolOf 原文取出来单独求值，
  //   再改坏它的某个 return 分支 —— 若改坏后仍能判对，说明这条断言恒真（假牙）。
  const SELF = readSrc('_check_eol.js');
  /**
   * 按「结束锚」从 SELF 里切出 eolOf 函数体。抽成函数是为了能被门禁自身变异（C5/C6 两条牙）。
   * ★ 这个函数的存在本身就是教训：切片器写死 `indexOf('\n}', i)` 时，一旦 eolOf 内部出现
   *   嵌套块（`if (...) { ... }` 换行写），截断点会落在嵌套块末尾 —— 切到的不是完整函数体。
   */
  function selfRegion(self, endAnchor) {
    const a = String(self == null ? '' : self);
    const i2 = a.indexOf('function eolOf(');
    const j2 = i2 >= 0 ? a.indexOf(endAnchor, i2) : -1;
    return (i2 >= 0 && j2 > i2) ? a.slice(i2, j2 + 2) : '';
  }
  /**
   * 「切到的是完整函数体」的三条不变量（互相独立，任一条不满足即不完整）：
   *   ① 花括号配平 ② 结尾真的是函数尾的 `}` ③ 四个 return 分支全在
   * ★ ③ 最直接：它不管你怎么截，只要漏了一条 return 就说明截断了。
   * ★ 实测记录（改前）：把结束锚从 `'\n}'` 改早成 `'\n  if'` 时，C0 仍然绿（len=162，非空且含函数头），
   *   而 C1/C2/C3 三条牙集体变红 —— 所以这个洞的真实症状是**误导性假红**（红的标签指着「检测报不准」，
   *   真因却是「变异面残缺」），不是静默假绿。补上下面三条后，同样变异下 C0 直接红并说清原因。
   */
  function regionComplete(reg) {
    const s = String(reg == null ? '' : reg);
    if (!s || s.indexOf('function eolOf(') < 0) return false;
    if ((s.match(/\{/g) || []).length !== (s.match(/\}/g) || []).length) return false;
    if (!s.trimEnd().endsWith('}')) return false;
    const RETURNS = ["return 'none';", "return 'lf';", "return 'crlf';", "return 'mixed';"];
    return RETURNS.every((k) => s.indexOf(k) >= 0);
  }
  const END_ANCHOR = '\n}';
  const EOL_REGION = selfRegion(SELF, END_ANCHOR);
  const loadEol = (src) => new Function(src + '\nreturn eolOf;')();

  ok(!!EOL_REGION && /function eolOf\(/.test(EOL_REGION), 'C0 能取到 eolOf 原文（牙的变异面存在）', 'len=' + EOL_REGION.length);
  const IB = (EOL_REGION.match(/\{/g) || []).length;
  const RB = (EOL_REGION.match(/\}/g) || []).length;
  ok(IB === RB,
    'C0b ★ 切片花括号配平（不配平 = 切到的不是完整函数体）', '{=' + IB + ' }=' + RB);
  ok(EOL_REGION.trimEnd().endsWith('}'),
    'C0c ★ 切片收尾真的是函数尾 `}`（早截断的典型症状：结尾停在某个语句中间）',
    JSON.stringify(EOL_REGION.trimEnd().slice(-24)));
  ok(["return 'none';", "return 'lf';", "return 'crlf';", "return 'mixed';"].every((k) => EOL_REGION.indexOf(k) >= 0),
    'C0d ★★ 切片含全部四个 return 分支（少一条即证明截断了；这条最直接，不依赖截断方式）',
    ["return 'none';", "return 'lf';", "return 'crlf';", "return 'mixed';"].filter((k) => EOL_REGION.indexOf(k) < 0).join(',') || 'all');

  hasTeeth('C1 检测能报出整份 CRLF',
    (s) => { const f = loadEol(s); return f('a\r\nb\r\nc\r\n') === 'crlf' && f('a\nb\nc\n') === 'lf'; },
    EOL_REGION, repAll(EOL_REGION, "if (crlf === lf) return 'crlf';", "if (crlf === lf) return 'lf';"));

  hasTeeth('C2 检测能报出混合行尾',
    (s) => { const f = loadEol(s); return f('a\r\nb\nc\n') === 'mixed' && f('a\nb\n') === 'lf'; },
    EOL_REGION, repAll(EOL_REGION, "return 'mixed';", "return 'lf';"));

  hasTeeth('C3 检测不把纯 LF 误报成 CRLF（否则守卫天天狼来了）',
    (s) => { const f = loadEol(s); return f('a\nb\nc\n') === 'lf' && f('') === 'none'; },
    EOL_REGION, repAll(EOL_REGION, "if (crlf === 0) return 'lf';", "if (crlf === 0) return 'crlf';"));

  hasTeeth('C4 「零 CRLF」原始正则真的有判别力（B 段用的就是这一条）',
    (s) => (s.match(/\r\n/g) || []).length === 0,
    'const a = 1;\nconst b = 2;\n', 'const a = 1;\r\nconst b = 2;\r\n');

  // ★ C5~C7：把「切片器早截断」做成常驻牙。没有这三条，那个洞只能靠手工实验才发现，
  //   而且实验完就忘 —— 常驻牙保证它每次跑门禁都被咬一遍。
  hasTeeth('C5 切片少最后一条 return（早截断的等价症状）→ 完整性判定必红',
    (reg) => regionComplete(reg),
    EOL_REGION, EOL_REGION.replace(/return 'mixed';[\s\S]*$/, ''));

  hasTeeth('C6 切片缺尾部 `}`（花括号不配平）→ 完整性判定必红',
    (reg) => regionComplete(reg),
    EOL_REGION, EOL_REGION.replace(/\}\s*$/, ''));

  // ★ C7 就是把手工实验（结束锚 `'\n}'` 改成 `'\n  if'`）固化成常驻断言：
  //   变异的是**锚**，不是样本 —— 它证明「真截断路径」也会被判出来，而不只是
  //   「我手工切一段残缺字符串也能判出来」。
  hasTeeth('C7 结束锚改早（\'\n}\' → \'\n  if\'）→ 完整性判定必红',
    (anchor) => regionComplete(selfRegion(SELF, anchor)),
    END_ANCHOR, '\n  if');
}

// ==========================================================================
section('D. 反向钉（磁盘级）：造一个 CRLF fixture → 必须被同一条扫描逻辑报出来');
// ==========================================================================
{
  let TMP = '';
  try {
    TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-eol-'));
    const good = path.join(TMP, 'good.md');
    const bad = path.join(TMP, 'bad.md');
    const mix = path.join(TMP, 'mix.md');
    fs.writeFileSync(good, '# 标题\n\n正文\n', 'utf8');
    fs.writeFileSync(bad, '# 标题\r\n\r\n正文\r\n', 'utf8');
    fs.writeFileSync(mix, '# 标题\r\n\r\n正文\n', 'utf8');

    const scanOne = (abs) => eolOf(fs.readFileSync(abs, 'utf8'));
    ok(scanOne(good) === 'lf', 'D1 真磁盘文件的纯 LF 判为 lf');
    ok(scanOne(bad) === 'crlf', 'D2 ★★ 真磁盘文件的整份 CRLF 被判出（守卫不是恒绿）');
    ok(scanOne(mix) === 'mixed', 'D3 ★ 真磁盘文件的混合行尾被判出');

    fs.unlinkSync(bad);
    fs.unlinkSync(mix);
    const left = fs.readdirSync(TMP).filter((f) => /\.md$/.test(f));
    ok(left.length === 1 && left[0] === 'good.md',
      'D4 清理后只剩 LF fixture（判定不依赖被删文件，红/绿可复现）', left.join(','));
  } catch (e) {
    ok(false, 'D 段运行期异常：' + ((e && e.message) || String(e)));
  } finally {
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { }
  }
  // ★ 临时文件绝不落仓库根：本门禁结束时仓库根不得出现 glean-eol-* / *.eol-tmp
  const junk = [];
  try {
    for (const f of fs.readdirSync(ROOT)) if (/^glean-eol-|\.eol-tmp$/.test(f)) junk.push(f);
  } catch (_) { }
  ok(junk.length === 0, 'D5 仓库根无门禁残留临时文件（fixture 只写 os.tmpdir）', junk.join(',') || 'none');
}

// ==========================================================================
section('E. 哨兵：门禁 readSrc 必须做换行归一（防「未来某天门禁突然集体假绿/假红」）');
// ==========================================================================
/* 这一段钉的不是当前 bug，是**防未来的哨兵**（v3.0 外壳批次 B-3）。
 *
 * 由来：上一轮我在 7 个门禁里给 readSrc 加了 `.replace(/\r\n/g, '\n')`，当时以为是在修
 * 一个 CRLF 缺陷。事后实测（见 E1）：仓库里所有 .js 源文件**都是纯 LF、零 CRLF** ——
 * 也就是说那 7 处归一当前并没有修掉任何真实故障，它挡住的是下面这条未来路径：
 *
 *   `region()` / `regionRaw()` 这类切片器的锚是 `'\n}\n'` 这种**带 LF 的整串**。
 *   一旦文件变成 CRLF，`indexOf` 找不到锚 → 兜底「切到文件尾」→ 谓词判到邻居代码上 →
 *   门禁开始出现「本该红却绿／本该绿却红」的混合症状（上轮实测：workscene 62/5、
 *   rail11 66/1 假绿、scene_switch R09 三颗牙全假绿 —— 一次红 4 个门禁，极难判读）。
 *   加一行归一，把这条路径从「未来某天集体爆」变成「永远不会发生」。
 *
 * 所以这里断言的是**哨兵在位**，不是「修好了某个 CRLF」：
 *   E1 被测对象现状 = 纯 LF（说明哨兵当前处于「待命」而非「服役」状态，不谎报功劳）
 *   E2 每个门禁的 readSrc 都带归一（哨兵不会被后人顺手删掉）
 */
{
  // ---- E1 现状：renderer.js（切片最密集、上轮出事的那个文件）确实是纯 LF ----
  let rRaw = '';
  try { rRaw = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8'); } catch (_) { rRaw = ''; }
  const rCrlf = (rRaw.match(/\r\n/g) || []).length;
  const eolState = eolOf(rRaw);
  ok(rRaw.length > 0, 'E1 读到 renderer.js（被测对象存在）', 'len=' + rRaw.length);
  ok(rCrlf === 0 && eolState === 'lf',
    'E1 ★ renderer.js 当前是纯 LF（哨兵在待命，不是在服役 —— 别把它当 bug 修复报功劳）',
    'CRLF=' + rCrlf + ' eol=' + eolState);

  // ---- E2 哨兵在位：**本轮动过的门禁**必须归一换行 ----
  //   ★★★ 口径必须读清，别把这条当成「全仓已达标」：
  //     实测（写这段时的真实数字）：切 renderer.js 的门禁共 62 个，其中带归一的只有 9 个，
  //     **53 个没有**。这是存量缺口，不是本轮能吞下的范围 —— 本轮只动了 8 个门禁
  //     （7 个 + _check_eol.js 自己），所以本条只钉「本轮动的这批」。
  //     ★ v3.0 外壳批次：新增 _check_v301_shell.js（切 renderer.js 的 COLS_MIN_WIDTH，已带归一）
  //       → 总数 62 → 63，已归一 9 → 10；缺口 53 → 53 不变（新门禁本身不在缺口里）。
  //     ★ REQ-S05 批次：新增 _check_v302_s05.js（切 renderer.js 的 toggleGitPanel / CMD_ITEMS，已带归一）
  //       → 总数 63 → 64，已归一 10 → 11；缺口不变（新门禁本身不在缺口里）。
  //       （E2b 实测随队友已带归一的门禁一同浮动：当前 未归一 64 / 切 renderer 52 / 已归一 11）
  //     把断言写成 62 个全绿 = 要么造假，要么就得顺手改 53 个别人的文件（未授权的大范围改动）。
  //     正确做法：本条钉本轮范围 → 缺口如实记录（E2b）→ 上报为独立整改项。
  //   ★ 为什么风险只算「切 renderer.js」：它是 900KB+ 的巨型文件、切片最密集，
  //     上轮 CRLF 事故爆的就是它（7 个门禁同时假绿/假红）。
  const EXEMPT = [];   // ★ 豁免清单**必须为空**：留豁免就等于留绕过口子
  // 本轮改动/新建、且切 renderer.js 的门禁（范围固定成清单，新增门禁要自己进这张表）
  const THIS_ROUND = [
    '_check_v3_scene.js', '_check_v3_scene_switch.js', '_check_v3_libscene.js',
    '_check_v3_scene_diff.js', '_check_v3_office_export.js', '_check_v3_scene_fallback.js',
    '_check_v3_workscene.js', '_check_v3_rail11.js',
    '_check_v301_shell.js',   // v3.0 外壳批次新增（切 renderer.js 的 COLS_MIN_WIDTH）
    '_check_v302_s05.js',     // v3.0 外壳批次 REQ-S05 新增（切 renderer.js 的 toggleGitPanel / CMD_ITEMS）
    '_check_v31_wysiwyg.js',  // v3.1 REQ #7 新增（切 renderer.js 的 WYSIWYG 接线 / 11 个写入口守卫）
    '_check_v31_aiwrite.js',  // v3.1 批次二 REQ #8/#11 新增（切 renderer.js 的 aiAppendDiff / 审阅条 / 分段纯函数）
    '_check_v31_feedback.js', // v3.1 批次二 REQ #9 新增（切 renderer.js 的 pendingTick / 就地查询 / 静默守卫）
    '_check_v31_workbench.js', // v3.1 批次二 REQ #12 新增（切 renderer.js 的 STUDIO_PAGES / setView 接线 / CMD_ITEMS）
    '_check_v31_aiside.js',   // v3.1 批次三 REQ #14② 新增（切 renderer.js 的 aiPaneSide / 拖拽换边阈值）
    '_check_v31_askbox.js',   // v3.1 批次三 REQ #16 新增（切 renderer.js 的 showAskbox / 翻边定位 / 发送链路）
    '_check_v31_cards3d.js',  // v3.1 批次四 REQ #17 新增（切 renderer.js 的 c3dApply / c3dOnMove 指针倾斜）
    '_check_v31_plusmenu.js', // v3.1 批次五 REQ #13 新增（切 renderer.js 的 buildPlusMenu / openAiPlusMenu 调用菜单）
    '_check_v31_b8.js',       // v3.1 批次八走查新增（切 renderer.js 的 syncStudioMain 双调用点 / 预览常显 + styles.css 主区全宽 + 零缝）
    '_check_v32_query.js',    // v3.2 批次四 REQ-D01 新增（切 main.js 的 excerpts:search 注册段 + renderer.js 的查询面板三道闸/多命中渲染）
    '_check_v33_a1.js',       // v3.3 批次一 REQ #1 新增（切 renderer.js 的 .wysiwyg-editing 进/出档类接线 + applyContentWidth 未动）
    '_check_v33_b1.js',       // v3.3 批次二 REQ #15 新增（B1-1 数据层 + B1-2 视图段：renderTodo 零 todoScan / 五档 / 设置三键）
    '_check_v32_mindmap_edit.js', // v3.2 REQ #12 新增（切 renderer.js 的脑图编辑五段：状态锚定 / flush 写盘 / 交互拦截 / 关窗）
    '_check_v33_rd.js',       // v3.3 REQ #2 新增（切 renderer.js 的二进制分流 / isWritable 只读闸 / renderBinaryCurrent 三路 / 样式段）
    '_check_v355_onboarding.js', // v3.5.5 新增（切 renderer.js 断言首启动引导动画：onboarded 默认 / openOnboarding / ONBOARDING_STEPS eval / 触发注入 / 命令面板入口）
    '_check_v355_bubble_click.js', // v3.5.5 新增（切 renderer.js 断言悬浮球「点击不收环」修复：bubbleHoverOpened 声明 / onBubbleClick 守卫 / mouseenter 置位 / 收环重置 / 3 处变异 hasTeeth）
    '_check_v36_backlinks.js', // v3.6 R1 新增（切 renderer.js 断言反向链接区段：buildToc 两分支补判 / 竞态防护 / openFile 收口 / 静默守卫 / 4 处变异 hasTeeth）
    '_check_v36_backup.js',    // v3.6 R3 新增（切 renderer.js 断言设置中心备份页：SETTINGS_NAV 项 / buildBackupSettingsBody / 恢复文案 / 3 处变异 hasTeeth）
    '_check_v37_sharecard.js', // v3.7 P1-3 新增（切 renderer.js 断言摘录卡分享文案：buildShareCardText eval 真跑 / copyShareCard 剪贴板 / 命令面板入口 / 2 处变异 hasTeeth）
    '_check_v38_shareimg.js',  // v3.8 P1-3 第二刀（切 renderer.js 断言摘录卡长图 PNG + 随机漫步：splitCardLines/buildShareCardModel/pickRandomEntry eval 真跑 / 双端存盘通道 / 3 处变异 hasTeeth）
    '_check_v39_graph.js',     // v3.9 F1 新增（切 renderer.js 断言全库图谱：relScope 分流 / appendRelScopeToggle / relLibOption / linksGraph 通道 / 2 处变异 hasTeeth）
    '_check_v310_writetrend.js', // v3.10 F2 新增（切 renderer.js 断言写作产出趋势：openWriteTrend / writeTrendKpiRow eval 真跑 / CMD 条目 / 2 处变异 hasTeeth）
    '_check_v383_import_gui.js', // v3.8.3 P1-1 新增（切 renderer.js 断言精选文库 GUI 一键导入：CMD 条目 import-sample / doImportSample / 空库 CTA import-sample-cta）
    '_check_v384_browse.js', // v3.8.4 新增（切 renderer.js 断言搜索面板「浏览全部文档」回路钮：helper / flushThenView('list') 单源 / 空态+零命中两挂载点 / railHidden 不回胖）
    '_check_v385_listfix.js', // v3.8.5 新增（切 renderer.js 断言结构视图档位对齐根修：STRUCT_TABS_OK / persist docs + applyCollapse 手动收口 / doclist 停留不跳档 / 浏览钮走 onRailTabClick('doclist') / 3 处变异 hasTeeth）
    '_check_v386_doclist_rail.js', // v3.8.6 新增（切 renderer.js 断言记录场景恢复「文档列表」rail 首位：daily/collect railOrder+精确补集 / case doclist→setView('list') / 2 处变异 hasTeeth）
  ];
  const ALL_CHECKS = TRACKED.filter((f) => /(^|\/)_check_[^/]*\.js$/.test(f));
  const normRe = /replace\(\s*\/\\r\\n\/g\s*,\s*['"]\\n['"]\s*\)/;
  const touchesRenderer = (s) => /readSrc\(\s*['"]renderer\.js['"]\s*\)/.test(s);
  const noNorm = [];
  const missing = [];
  let rendererChks = 0;
  for (const rel of ALL_CHECKS) {
    if (EXEMPT.indexOf(rel) >= 0) continue;
    if (touchesRenderer(readSrc(rel))) rendererChks++;
    if (THIS_ROUND.indexOf(rel) < 0) continue;
    let s = '';
    try { s = fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch (_) { s = ''; }
    if (!s) { missing.push(rel + '(读不到)'); continue; }
    if (!touchesRenderer(s)) { missing.push(rel + '(未切 renderer)'); continue; }  // 清单写错也要能被看见
    if (!normRe.test(s)) noNorm.push(rel);
  }
  ok(ALL_CHECKS.length > 20, 'E2 门禁清单可枚举且规模合理', '总数=' + ALL_CHECKS.length);
  ok(EXEMPT.length === 0, 'E2 ★★ 豁免清单为空（有豁免 = 留了绕过口子）', 'exempt=' + EXEMPT.length);
  ok(missing.length === 0,
    'E2 本轮清单内每个门禁都真实存在且确实切 renderer.js（清单写错 = 这条在保护空气）',
    missing.join(' / ') || 'all ' + THIS_ROUND.length + ' ok');
  ok(noNorm.length === 0,
    'E2 ★★★ 本轮动过的 ' + THIS_ROUND.length + ' 个门禁都做 replace(/\\r\\n/g, \'\\n\')（防切片锚失效后集体假绿）',
    noNorm.length ? '缺归一 ' + noNorm.length + ' 个：' + noNorm.join(' / ') : 'all ok');
  // ★ 口径：这个数只做「事实记录 + E2b 分母」，不是能力门。新增门禁若切 renderer.js 就必须跟着涨。
  //   64 → 65（v3.1 加 _check_v31_wysiwyg.js，它读 renderer.js 断言 WYSIWYG 接线）。
  //   65 → 66（v3.1 批次二加 _check_v31_aiwrite.js，它读 renderer.js 断言 #8/#11 写入链路）。
  //   66 → 67（v3.1 批次二加 _check_v31_feedback.js，它读 renderer.js 断言 #9 弱反馈三条规则）。
  //   67 → 68（v3.1 批次二加 _check_v31_workbench.js，它读 renderer.js 断言 #12 工作台接线）。
  //   68 → 70（v3.1 批次三加两个门禁，各读 renderer.js 断言 #14② 换位 / #16 就近问答框）。
  //   70 → 71（v3.1 批次四加 _check_v31_cards3d.js，读 renderer.js 断言 #17 卡片 3D 的指针倾斜）。
  //   71 → 72（v3.1 批次五加 _check_v31_plusmenu.js，读 renderer.js 断言 #13 调用菜单四分组接线）。
  //   72 → 73（v3.1 批次七加 _check_v31_b7.js，读 renderer.js 断言场景弹窗占位 + 创作工作台主页）。
  //   73 → 74（v3.2 批次三加 _check_v32_b3.js，读 renderer.js 断言 REQ-C01~C07 七条布局/交互接线）。
  //   74 → 75（v3.2 批次四加 _check_v32_query.js，读 renderer.js 断言 REQ-D01 查询面板三道闸与多命中渲染）。
  //   75 → 76（v3.3 批次一加 _check_v33_a1.js，读 renderer.js 断言 REQ #1 编辑态载体类进/出档接线 + applyContentWidth 未动）。
  //   76 → 77（v3.3 批次二加 _check_v33_b1.js，B1-2 视图段起读 renderer.js 断言 renderTodo 零 todoScan / 五档 / 设置三键）。
  //   跌回去 = 有门禁丢了被测对象（或被静默删除），涨上去 = 必须显式改这里并说明来由。
  //   77 → 78（v3.2 REQ #12 加 _check_v32_mindmap_edit.js，读 renderer.js 断言脑图编辑五段：
  //     状态锚定 mindmapDoc / flush 写盘只认 mindmapDoc.rel / MTIME_CHANGED 不写 / 复选框与格式拦截 / 关窗拦截）。
  //   78 → 79（v3.3 REQ #2 加 _check_v33_rd.js，读 renderer.js 断言多类型阅读：
  //     二进制分流在 isWritable 之前 / isWritable 对 binary 恒 false / renderBinaryCurrent 三路 / 老格式提示 / 样式零字面色值）。
  //   79 → 80（v3.4 加 _check_v34_a.js，读 renderer.js 断言 REQ#3 列表滤图 / REQ#4#5 切台回首页 /
  //     REQ#6 app:notice 载荷两种形态的消费分支 / REQ#8 空态文案与三图键名）。
  //     ★ 补记于 2026-10-22：该门禁加进来时漏改这里（当时全量读数为 116/0 是**误读**，
  //       eol 那条其实已经红），本轮 v3.4 提醒真跑复跑全量时才暴露 —— 新增门禁务必当场跑 eol。
  //   80 → 81（V3.6 批3 加 _check_v360_visual.js，读 renderer.js 断言 R2 语义令牌 / R1 列表字阶 /
  //     R3 满幅阅读动线 / R4 Ctrl+E 二值往返）。
  //   81 → 82（批3 收口复验抓漏：V3.6 批2 的 _check_v36_r5.js 同样切 renderer.js，上一轮重基线漏计 ——
  //     批2 提交信息自称「门禁 0 失败」但 E2 实为红，又一次证明自述必须独立复跑）。
  //   82 → 83（v3.5.1 加 _check_v351.js，读 renderer.js 断言外部打开三链路 / 命令面板内容直达 /
  //     先写后归 / 方向手势 / 忆）。★ 当轮跑全量时该文件还没入库（TRACKED 取自 git），
  //     所以当时仍读到 82 且 E2 全绿 —— 提交后复跑才涨到 83。属记账滞后，不是门禁口径变了。
  //   83 → 84（v3.5.4 加 _check_v354.js，读 renderer.js 断言 wysUserEdited 假 dirty 修复：
  //     isTrusted 置位 / 归一化静默回写分流 / 进出档生命周期 / 真编辑不回归）。
  //   84 → 85（v3.5.4 加 _check_v354_recall_stats.js，读 renderer.js 断言忆·复习统计面板：
  //     命令面板入口 / 列表钮 / 样式三件套 / 真算法 eval 自证 + 3 处变异 hasTeeth）。
  //   85 → 86（v3.5.5 加 _check_v355_onboarding.js，读 renderer.js 断言引导动画：SETTINGS_DEFAULTS.onboarded 默认 false /
  //     首次触发注入 / 命令面板重看入口 / ONBOARDING_STEPS eval 真数据 / 3 处变异 hasTeeth）。
  //   86 → 87（v3.5.5 加 _check_v355_bubble_click.js，读 renderer.js 断言悬浮球「点击不收环」修复：bubbleHoverOpened 声明 /
  //     onBubbleClick 守卫 / mouseenter 置位 / 收环重置 / 3 处变异 hasTeeth）。
  //   87 → 88（v3.6 R1 加 _check_v36_backlinks.js，读 renderer.js 断言反向链接区段：buildToc 两分支补判 /
  //     竞态防护 relAtReq / openFile 收口 / 取数失败静默 / 4 处变异 hasTeeth）。
  //   88 → 89（v3.6 R3 加 _check_v36_backup.js，读 renderer.js 断言设置中心备份页：SETTINGS_NAV 项 /
  //     buildBackupSettingsBody / 恢复文案 / 立即备份·打开备份文件夹接线 / 3 处变异 hasTeeth）。
  //   89 → 90（v3.7 P1-3 加 _check_v37_sharecard.js，读 renderer.js 断言摘录卡分享文案：
  //     buildShareCardText eval 真跑格式 / copyShareCard 剪贴板写 + execCommand 兜底 / 命令面板分享卡入口 / 2 处变异 hasTeeth）。
  //   90 → 91（v3.8 P1-3 第二刀加 _check_v38_shareimg.js，读 renderer.js 断言摘录卡长图 PNG + 随机漫步：
  //     splitCardLines 切行不丢字 / buildShareCardModel 与文案同口径 / pickRandomEntry 排除当前与 PDF /
  //     双端存盘通道（Tauri export_save_bytes + Electron export:mindmap）/ 3 处变异 hasTeeth）。
  //   ★ 口径补正：本跑实测 git ls-files 权威计数为 95（非 93）。v3.9/v3.10 两批门禁随仓时漏改此处（已知漏计反模式），
  //     本跑先把口径纠正到真实数，再记本批 +1：93（旧基线）→ 94（v3.9/v3.10 漏计补正）→ 95（v3.8.3 P1-1 加 _check_v383_import_gui.js）。
  //   95 的门禁读 renderer.js 断言精选文库 GUI 一键导入：CMD_ITEMS 条目 import-sample / doImportSample / 空库 CTA import-sample-cta / Tauri fetch+writeFile 接线 / 3 处算法有牙）。
  //   95 → 96（v3.8.4 加 _check_v384_browse.js：搜索面板「浏览全部文档」回路钮，场景化改动2 的可见兜底）。
  //   96 → 97（v3.8.5 加 _check_v385_listfix.js：结构视图档位对齐根修——tree→docs、list→docs/doclist、
  //     覆盖面板档 persist docs + applyCollapse 手动收口；浏览钮换 onRailTabClick('doclist')）。
  //   97 → 98（v3.8.6 加 _check_v386_doclist_rail.js：记录场景恢复「文档列表」rail 首位——
  //     若云老师「选完文档库下面没有点出文档的按钮」产品裁决，daily/collect 档位+接线+2 变异）。
  //   98 → 99（v3.9.1 加 _check_v391_note.js：P2-1 Phase2 碎片速记写回——读 renderer 只为断言
  //     doExportReadonly 渲染入口不被破坏（fs 直读），门禁本体不切 renderer 内容）。
  //   99 → 100（v3.9.2 加 _check_v392_fnlib.js 时 E2 漏记，v3.9.3 全量核数暴露——功能存储目录
  //     引擎六函数断言 fs 直读 renderer.js。补记口径，非本轮新增。）
  ok(rendererChks === 100,
    'E2 事实记录：切 renderer.js 的门禁总数（用于 E2b 缺口口径）', 'n=' + rendererChks);

  // ---- E2b 存量缺口如实记录（**不判红**，避免用「本轮范围」冒充「全仓已达标」）----
  const staleAll = [];
  const staleRenderer = [];
  for (const rel of ALL_CHECKS) {
    let s = '';
    try { s = fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch (_) { continue; }
    if (s.indexOf('readSrc') < 0) continue;
    if (normRe.test(s)) continue;
    if (!/\n\}\n|\.indexOf\(\s*['"]\\n|sliceMark|regionRaw/.test(s)) continue;
    staleAll.push(rel);
    if (touchesRenderer(s)) staleRenderer.push(rel);
  }
  ok(true,
    'E2b ★ 存量缺口如实记录（含跨行切片但未归一；独立整改项，本门禁只备案不判红）',
    '未归一' + staleAll.length + ' 个，其中切 renderer 的 ' + staleRenderer.length
    + ' 个 / 切 renderer 共 ' + rendererChks + ' 个 → 已归一 ' + (rendererChks - staleRenderer.length) + ' 个');

  // ---- E3 牙：把切 renderer.js 的门禁的归一删掉 → E2 的判据必须翻红 ----
  const probe = '_check_v3_scene_switch.js';
  let probeSrc = '';
  try { probeSrc = fs.readFileSync(path.join(ROOT, probe), 'utf8'); } catch (_) { probeSrc = ''; }
  ok(touchesRenderer(probeSrc), 'E3 牙的取样文件确实切 renderer.js（否则牙咬空）', probe);
  hasTeeth('E2 归一无牙（删掉 replace(/\\r\\n/g) 即红）',
    (s) => touchesRenderer(s) ? normRe.test(s) : false,
    probeSrc, repAll(probeSrc, ".replace(/\\r\\n/g, '\\n')", ''));
}

// ==========================================================================
function finish() {
  console.log('\n----------------------------------------');
  if (fail) {
    if (badList.length) console.log('CRLF 文件（逐个修成 LF）：\n  - ' + badList.join('\n  - '));
    if (mixedList.length) console.log('混合行尾文件：\n  - ' + mixedList.join('\n  - '));
    console.log('FAILED(' + fail + '):\n  - ' + fails.join('\n  - '));
  }
  console.log('TOTAL pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
}
finish();
