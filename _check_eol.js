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
