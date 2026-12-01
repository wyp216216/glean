/* ============================================================================
 * _check_v3830_ai_source.js —— v3.83.0「AI 生成新文档正文首部来源行（#49）」专项门禁
 *
 * 背景（需求池 #49，思源 #21630 AI provenance 反照，2026-11-26 登记）：
 *   AI 归纳/月报生成的新文档此前正文无来源标注（摘录归纳只在末尾区段的括号里带源名，
 *   月报完全没有）。本轮按方案 1 给两类 AI 生成新文档的正文首部加「来源」引用行：
 *   ① AI 摘录归纳（renderer.js aiSummarizeExcerpts）：标题下 `> 来源：文档A、文档B`
 *      —— 源文档名去重保序、上限 8 个防超长，末尾「## 来源摘录」明细区段保持不动；
 *   ② AI 日记月报（renderer.js diaryMonthlyReport）：标题下 `> 来源：本月 N 篇日记（区间）`。
 *
 * 口径与红线：
 *   ① md 纯文本真源友好：引用行 human-readable，不搞 frontmatter / 块属性 / 剪贴板标识；
 *   ② 仅两条 AI 生成落盘路径受影响，手工文档与其余 writeFile 路径零打扰；
 *   ③ 无可列来源（全部摘录无 sourceDocId）→ 来源行整行缺席，不加空行；
 *   ④ 末尾「## 来源摘录」既有能力不退役；零新通道、零新依赖、styles.css 零改动；
 *   ⑤ Android 镜像 tauri-poc/frontend/renderer.js 与主工程逐位一致（md5 对表）。
 *
 * 覆盖：
 *   §1  现场对表（哨兵 / 纯函数 / 两处来源行拼接 / 既有明细区段仍在）
 *   §2  红线守卫（来源行字面恰 2 处 / 无块属性·frontmatter 化 / 镜像 md5）
 *   §3  真跑 aiDocSourceLine（去重 / 保序 / 上限 8 / 空输入 / 非数组）
 *   §4  hasTeeth（5 牙：去重被抽必红 / 上限被抽必红 / 摘录行被删必红 /
 *        月报行被删必红 / 镜像不同步必红；还原后复跑全绿）
 *
 * 纪律：纯 Node、不启 GUI、不联网；readSrc 归一换行；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const md5 = (s) => crypto.createHash('md5').update(s, 'utf8').digest('hex');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const r0 = readSrc('renderer.js');

// 哨兵段抽取（真跑用）
function extractSentinel(src) {
  const a = src.indexOf('// V3830_SOURCE_LINE_BEGIN');
  const b = src.indexOf('// V3830_SOURCE_LINE_END');
  if (a < 0 || b < 0 || b <= a) return null;
  return src.slice(a, b);
}
function runAiDocSourceLine(src) {
  const seg = extractSentinel(src);
  if (!seg) return null;
  try {
    const fn = new Function(seg + '\nreturn aiDocSourceLine;');
    return fn();
  } catch (_) { return null; }
}

// ============================================================
section('§1 现场对表（哨兵 / 纯函数 / 两处来源行 / 明细区段仍在）');
ok((r0.match(/V3830_SOURCE_LINE_BEGIN/g) || []).length === 1 &&
   (r0.match(/V3830_SOURCE_LINE_END/g) || []).length === 1,
  '★ 哨兵 V3830_SOURCE_LINE_BEGIN/END 各恰 1 处（真跑抽取边界清晰）');
ok(/function aiDocSourceLine\(names\) \{/.test(r0),
  '★ aiDocSourceLine 纯函数在场（零 IO，真跑主断言的对象）');
ok(/const srcLine = aiDocSourceLine\(chosen\.map\(\(x\) => \(x\.sourceDocId \? excerptSourceName\(x\.sourceDocId\) : ''\)\)\);/.test(r0),
  '★ 摘录归纳 srcLine 取名口径：有 sourceDocId 才取 excerptSourceName，无则空串');
const iTitle = r0.indexOf("const md = '# AI 摘录归纳（'");
const iSrc = r0.indexOf("+ srcLine +");
const iDetail = r0.indexOf("'\\n\\n## 来源摘录\\n\\n'");
ok(iTitle >= 0 && iSrc > iTitle && iDetail > iSrc,
  '★ 摘录归纳来源行在标题之后、末尾明细区段之前（首部来源，不是挪去末尾）',
  `title@${iTitle} srcLine@${iSrc} detail@${iDetail}`);
ok(r0.indexOf("## 来源摘录") >= 0,
  '末尾「## 来源摘录」明细区段保持不动（既有能力不退役）');
const iRepTitle = r0.indexOf("const md = '# 日记月报（'");
const iRepSrc = r0.indexOf('> 来源：本月 ');
ok(iRepTitle >= 0 && iRepSrc > iRepTitle,
  '★ 月报来源行在标题之后（> 来源：本月 N 篇日记（区间））',
  `title@${iRepTitle} src@${iRepSrc}`);
ok(/const dts = items\.map\(\(e\) => String\(e\.date \|\| ''\)\)\.filter\(Boolean\)\.sort\(\);/.test(r0) &&
   /dts\[0\] === dts\[dts\.length - 1\] \? dts\[0\] : dts\[0\] \+ ' ~ ' \+ dts\[dts\.length - 1\]/.test(r0),
  '★ 月报区间口径：日期收集后排序，单日/区间两态（不猜 diaryList 排序）');

// ============================================================
section('§2 红线守卫（字面恰 2 处 / 无块属性化 / 镜像 md5）');
ok((r0.match(/> 来源：/g) || []).length === 4,
  "全文件「> 来源：」字面恰 4 处（本轮新增 2：纯函数+月报；既有 2：剪藏来源行先例@webclipper + 注释文档）",
  'count=' + (r0.match(/> 来源：/g) || []).length);
ok(/\+\s*'\\n\\n> 来源：'\s*\+\s*who\s*\+\s*'（剪藏于/.test(r0),
  '既有剪藏来源行（> 来源：标题（剪藏于 …））逐字未动——本轮来源行口径与它同族');
ok(!/custom-/.test(r0),
  '无块属性化（思源 custom-sy-ai-source 口径判不追，md 纯文本真源红线）');
ok(!/frontmatter/i.test(r0.slice(r0.indexOf('V3830_SOURCE_LINE_BEGIN'), r0.indexOf('V3830_SOURCE_LINE_END') + 40)),
  '来源行不走 frontmatter（引用行 human-readable 口径）');
ok((r0.match(/await window\.api\.writeFile\(rel, md\)/g) || []).length === 3,
  '三条 AI/问答落盘路径的 writeFile 调用形状不变（摘录归纳/问整库/月报，只改 md 内容拼接，写盘链路零改动）',
  'count=' + (r0.match(/await window\.api\.writeFile\(rel, md\)/g) || []).length);
const mirror = readSrc('tauri-poc/frontend/renderer.js');
ok(md5(mirror) === md5(r0),
  'Android 镜像 tauri-poc/frontend/renderer.js 与主工程逐位一致（md5 对表）');

// ============================================================
section('§3 真跑 aiDocSourceLine（去重 / 保序 / 上限 8 / 空输入 / 非数组）');
{
  const f = runAiDocSourceLine(r0);
  ok(typeof f === 'function', '纯函数可从哨兵段真跑实例化');
  if (typeof f === 'function') {
    ok(f(['A', 'B', 'A']) === '> 来源：A、B\n\n', '真跑：去重保序（A,B,A → A、B）');
    ok(f([]) === '' && f(null) === '' && f(undefined) === '', '真跑：空输入返回空串（不产空来源行）');
    ok(f('str') === '' && f(9) === '', '真跑：非数组入参返回空串（防御）');
    ok(f(['', '  ', 'A']) === '> 来源：A\n\n', '真跑：空白项被剔除（trim 口径）');
    const nine = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];
    ok(f(nine) === '> 来源：a、b、c、d、e、f、g、h\n\n', '真跑：上限 8 个，第 9 个不列（防超长）');
    ok(f(['多文档名', '《书名》']) === '> 来源：多文档名、《书名》\n\n', '真跑：顿号连接（中文文案口径）');
  }
}

// ============================================================
section('§4 hasTeeth（5 牙：变异必红，还原复跑必绿）');
function toothStatic(name, mutate, check) {
  const mutated = mutate(r0);
  if (mutated === r0) { fail++; fails.push(name + '（变异体与原文件相同=假牙）'); console.log('  \u2717 ' + name + ' —— 假牙：变异串没命中'); return; }
  if (check(mutated)) { fail++; fails.push(name); console.log('  \u2717 ' + name + ' —— 变异后主断言仍绿，牙没咬住'); }
  else { pass++; console.log('  \u2713 ' + name + ' —— 变异被咬住（主断言红）'); }
}
// 牙1：去重逻辑被抽走 → 真跑去重断言必红
toothStatic('牙1 去重被抽走必红',
  (s) => s.replace('if (s && seen.indexOf(s) < 0 && seen.length < 8) seen.push(s);',
                   'if (s && seen.length < 8) seen.push(s);'),
  (m) => { const f = runAiDocSourceLine(m); return f && f(['A', 'B', 'A']) === '> 来源：A、B\n\n'; });
// 牙2：上限 8 被抽走 → 真跑上限断言必红
toothStatic('牙2 上限8被抽走必红',
  (s) => s.replace('seen.indexOf(s) < 0 && seen.length < 8', 'seen.indexOf(s) < 0'),
  (m) => { const f = runAiDocSourceLine(m); const nine = ['a','b','c','d','e','f','g','h','i']; return f && f(nine).indexOf('i') < 0; });
// 牙3：摘录归纳 srcLine 拼接被删 → 顺序断言必红
toothStatic('牙3 摘录归纳来源行被删必红',
  (s) => s.replace("+ srcLine + (out.text || '')", "+ (out.text || '')"),
  (m) => { const a = m.indexOf("const md = '# AI 摘录归纳（'"); const b = m.indexOf("+ srcLine +"); const c = m.indexOf("'\\n\\n## 来源摘录\\n\\n'"); return a >= 0 && b > a && c > b; });
// 牙4：月报来源行被删 → 静态断言必红
toothStatic('牙4 月报来源行被删必红',
  (s) => s.replace('> 来源：本月 ', '> 本月 '),
  (m) => { const a = m.indexOf("const md = '# 日记月报（'"); const b = m.indexOf('> 来源：本月 '); return a >= 0 && b > a; });
// 牙5：镜像侧变异（模拟忘跑 copy-frontend）
{
  const mirrorNow = readSrc('tauri-poc/frontend/renderer.js');
  const mutatedMirror = mirrorNow.replace('+ srcLine + (out.text || \'\')', "+ (out.text || '')");
  if (mutatedMirror === mirrorNow) { fail++; fails.push('牙5 镜像不同步必红（变异串没命中=假牙）'); console.log('  \u2717 牙5 —— 假牙：镜像侧变异串没命中'); }
  else if (md5(mutatedMirror) === md5(r0)) { fail++; fails.push('牙5 镜像不同步必红'); console.log('  \u2717 牙5 —— 变异后 md5 竟与主工程一致，牙没咬住'); }
  else { pass++; console.log('  \u2713 牙5 镜像不同步必红 —— 变异被咬住（md5 对表红）'); }
}

console.log('\n========================================');
console.log(`TOTAL: ${pass} pass / ${fail} fail`);
if (fail) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
process.exit(0);
