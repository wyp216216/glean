/* ============================================================================
 * _check_audit_coanchor.js —— 门禁「变异锚共锚」审计（v2.18 M3 窄批「门禁锚唯一化」）
 *
 * ★ 已纳入 `_lead_runall.sh`（`_check_*.js` glob 自动遍历）→ **共锚回流即全量红**。
 *
 * 用途：扫描门禁文件（默认全部 _check_*.js），提取每条牙的
 *       repAll(<src>, '<锚>', <repl>) 的第一个字符串参数（= 变异锚），
 *       统计「同一锚被 ≥2 条牙共用」的共锚，并按「注入型 / 替换型」分类。
 *
 * 判据（为何共锚有害）：
 *   · 替换/删除型变异会**抹掉锚串** → 其他共用该锚的牙 repAll 变 no-op
 *     → pristine === mutated → hasTeeth 自失败（红噪）。**必唯一**。
 *   · 注入型变异把锚串**保留**在结果里 → 其他牙仍能命中 → 无 no-op。
 *     可容忍；但若注入内容恰好命中他人谓词，仍可能牵连 → 建议一并唯一化。
 *
 * 用法：
 *   env -u ELECTRON_RUN_AS_NODE node _check_audit_coanchor.js                # 全部 _check_*.js（排除自身）
 *   env -u ELECTRON_RUN_AS_NODE node _check_audit_coanchor.js _check_v216_rail.js
 * 退出码：0 = 无可疑共锚（替换型）；1 = 有替换型共锚（可接 CI / 全量门禁）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const args = process.argv.slice(2);
const SELF = path.basename(__filename);
const files = args.length
  ? args
  : fs.readdirSync(__dirname).filter((f) => /^_check_.*\.js$/.test(f) && f !== SELF).sort();

// repAll(<src>, '<anchor>', …) —— 只取前两个参数（第 2 个 = 变异锚）
// 引号支持 ' 与 "；锚内可含另一种引号与转义 \n（源码里的字面两字符）
const RE = /repAll\(\s*[A-Za-z_$][\w$]*\s*,\s*(['"])([\s\S]*?)\1\s*,\s*/g;

function lineOf(src, idx) {
  return src.slice(0, idx).split('\n').length;
}

let totalAnchors = 0;
const warnings = [];
const report = [];

for (const f of files) {
  const p = path.join(__dirname, f);
  if (!fs.existsSync(p)) { console.log('SKIP(不存在): ' + f); continue; }
  const src = fs.readFileSync(p, 'utf8');
  const hits = [];
  RE.lastIndex = 0;
  let m;
  while ((m = RE.exec(src)) !== null) {
    const anchor = m[2];
    const ln = lineOf(src, m.index);
    // 取 repl 窗口（锚后 ≤400 字符），判断锚串是否被保留 → 注入型
    const tail = src.slice(m.index + m[0].length, m.index + m[0].length + 400);
    const keep = tail.includes(anchor);
    hits.push({ anchor, ln, keep });
  }
  totalAnchors += hits.length;

  // 同文件内按锚分组
  const byKey = new Map();
  for (const h of hits) {
    if (!byKey.has(h.anchor)) byKey.set(h.anchor, []);
    byKey.get(h.anchor).push(h);
  }
  const dups = [...byKey.entries()].filter(([, arr]) => arr.length > 1);
  for (const [anchor, arr] of dups) {
    const kind = arr.every((h) => h.keep) ? '注入型(可容忍)'
      : arr.some((h) => h.keep) ? '混合(可疑)' : '替换/删除型(有害)';
    const rec = {
      file: f, anchor, kind, lines: arr.map((h) => h.ln), n: arr.length,
      harmful: kind !== '注入型(可容忍)',
    };
    report.push(rec);
    if (rec.harmful) warnings.push(rec);
  }
}

console.log('\n========== 变异锚共锚审计 ==========');
console.log('扫描文件：' + files.length + ' 个；提取变异锚 ' + totalAnchors + ' 个');
if (!report.length) {
  console.log('✓ 未发现共锚（每个变异锚均只被一条牙使用）');
} else {
  for (const r of report) {
    console.log((r.harmful ? '✗ ' : '· ') + r.file + '  锚=' + JSON.stringify(r.anchor)
      + '  牙数=' + r.n + '  行=' + r.lines.join(',') + '  ' + r.kind);
  }
}
console.log('------------------------------------');
console.log('共锚组 ' + report.length + '，其中**有害（替换/删除或混合）** ' + warnings.length);
console.log('====================================');
process.exit(warnings.length === 0 ? 0 : 1);
