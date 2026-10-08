/* 临时：有牙自证（v2.11 R-B4a）——逐条把实现改坏，确认 _check_v211 真翻红，再原样改回
   v2.11 硬化（2026-09-28）：harness 自身防呆——锚点未命中 / 改坏后 0 条翻红（死牙）/
   未咬住目标断言（弱牙）/ 还原指纹异常 / 收尾复跑非全绿，一律计入 FAIL 并让进程非 0 退出，
   避免「空牙」静默通过（本轮 R5 曾因补 id 导致锚点失效却仍 rc=0）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
const write = (f, s) => fs.writeFileSync(path.join(__dirname, f), s, 'utf8');

function runCheck() {
  try {
    const out = execFileSync(process.execPath, [path.join(__dirname, '_check_v211.js')], {
      cwd: __dirname, encoding: 'utf8', stdio: 'pipe', timeout: 120000,
    });
    return { rc: 0, out: String(out) };
  } catch (e) {
    return { rc: e.status == null ? -1 : e.status, out: String((e.stdout || '') + (e.stderr || '')) };
  }
}

const CASES = [
  {
    id: 'R1 默认尺寸 800 改错（renderer.js）',
    file: 'renderer.js',
    from: 'const AI_PANE_DEFAULT_W = 800;',
    to: 'const AI_PANE_DEFAULT_W = 720;',
    expect: 'R-B4a/默认尺寸',
  },
  {
    id: 'R2 尺寸上限 1400 改错（renderer.js）',
    file: 'renderer.js',
    from: 'const AI_PANE_MAX_W = 1400;',
    to: 'const AI_PANE_MAX_W = 9999;',
    expect: 'R-B4a/边界',
  },
  {
    id: 'R3 拖动期塞回过渡（styles.css）',
    file: 'styles.css',
    from: '.ai-pane.ai-resizing { transition: none; }',
    to: '.ai-pane.ai-resizing { transition: transform 200ms; }',
    expect: 'R-B4a/过渡',
  },
  {
    id: 'R4 摘掉 openFile 的作用域刷新（renderer.js）',
    file: 'renderer.js',
    from: "  if (aiPaneEl && aiPaneEl.classList.contains('open')) renderAiScope();\n}\n\nlet lastDocEnterAt = 0;",
    to: "}\n\nlet lastDocEnterAt = 0;",
    expect: 'R-B5/openFile',
  },
  {
    id: 'R5 摘掉右下角缩放手把（index.html）',
    file: 'index.html',
    from: '    <div class="ai-resize-handle" id="ai-resize-handle" title="拖动调整大小" aria-hidden="true"></div>\n',
    to: '',
    expect: 'R-B4a/手把',
  },
  {
    id: 'R6 顶部下界改回固定 24（renderer.js · 裁决1）',
    file: 'renderer.js',
    from: 'return Math.max(AI_PANE_MARGIN, h);',
    to: 'return AI_PANE_MARGIN;',
    expect: '改动1/JS',
  },
  {
    id: 'R7 缩放改回连位置一起夹（renderer.js · 裁决2）',
    file: 'renderer.js',
    from: ': clampAiPaneSize({ x: s.x, y: s.y, w: s.w + dx, h: s.h + dy }, vw, vh);',
    to: ': clampAiPaneRect({ x: s.x, y: s.y, w: s.w + dx, h: s.h + dy }, vw, vh, aiPaneTopMin());',
    expect: '改动2/接线',
  },
  {
    id: 'R8 摘掉吸附判定（renderer.js · R-B8）',
    file: 'renderer.js',
    from: "const near = (!aiGesture.undocked && next.x <= AI_DOCK_EDGE) ? 'left'\n    : (!aiGesture.undocked && next.x + next.w >= vw - AI_DOCK_EDGE) ? 'right' : null;",
    to: "const near = (false && !aiGesture.undocked && next.x <= AI_DOCK_EDGE) ? 'left'\n    : (false && !aiGesture.undocked && next.x + next.w >= vw - AI_DOCK_EDGE) ? 'right' : null;",
    expect: 'R-B8/JS',
  },
  {
    id: 'R9 摘掉停靠后的 ECharts 重排触发（renderer.js · R-B8）',
    file: 'renderer.js',
    from: 'paintAiDockRect();\n  ovResizeCharts(); // R-B8',
    to: 'paintAiDockRect();',
    expect: 'R-B8/resize链',
  },
  {
    id: 'R10 摘掉停靠态启动恢复接线（renderer.js · R-B8）',
    file: 'renderer.js',
    from: 'applyAiPaneDock();',
    to: '',
    expect: 'R-B8/持久化',
  },
];

const lines = [];
let failures = 0; // harness 自身判定的失败数（锚点未命中 / 死牙 / 弱牙 / 还原异常 / 复跑非绿）
const bad = []; // 点名：有问题的牙齿与原因

// 收尾核对用：记录本次会触碰的源文件初始指纹（防某颗牙把文件留在改坏态）
const pristine = new Map();
for (const c of CASES) if (!pristine.has(c.file)) pristine.set(c.file, md5(read(c.file)));

for (const c of CASES) {
  const base = read(c.file);
  const h0 = md5(base);
  // 硬化 1：锚点未命中 = FAIL（与普通断言失败同权，计失败数 + 非 0 退出）
  if (base.indexOf(c.from) < 0) {
    failures += 1;
    bad.push(c.id + '（锚点未命中）');
    lines.push('### ' + c.id);
    lines.push('  ✗ 死牙（FAIL）：锚点未命中——harness 找不到变异锚点，该牙形同虚设');
    lines.push('');
    continue;
  }
  const mutated = base.replace(c.from, c.to);
  if (mutated === base) {
    failures += 1;
    bad.push(c.id + '（变异无效）');
    lines.push('### ' + c.id);
    lines.push('  ✗ 死牙（FAIL）：变异无效——替换前后文本相同，未真正改坏实现');
    lines.push('');
    continue;
  }
  let r;
  try {
    write(c.file, mutated);
    r = runCheck();
  } finally {
    write(c.file, base); // 无论成败立即改回
  }
  const h1 = md5(read(c.file));
  const restored = h1 === h0;
  const failed = r.out.split(/\r?\n/).filter((l) => /\u2717/.test(l)).map((l) => l.trim());
  const hit = failed.some((l) => l.indexOf(c.expect) >= 0);
  // 硬化 2：改坏后必须至少 1 条断言翻红（0 条 = 死牙）；且必须咬住目标断言（未咬住 = 弱牙）
  const zeroFlip = failed.length === 0;
  if (zeroFlip) { failures += 1; bad.push(c.id + '（改坏后 0 条翻红 = 死牙）'); }
  if (!hit) { failures += 1; bad.push(c.id + '（未咬住目标断言 ' + c.expect + ' = 弱牙）'); }
  if (!restored) { failures += 1; bad.push(c.id + '（还原后文件不一致）'); }
  const verdict = zeroFlip ? '  ✗ 死牙' : hit ? '  ✓ 有牙' : '  ✗ 弱牙';
  lines.push('### ' + c.id);
  lines.push('  改坏后 rc=' + r.rc + ' / 失败断言数=' + failed.length + ' / 命中 ' + c.expect + ' = ' + (hit ? 'YES' : 'NO') + verdict);
  failed.slice(0, 6).forEach((l) => lines.push('    ' + l));
  lines.push('  还原后文件一致=' + restored + ' (md5 ' + h0.slice(0, 8) + ')' + (restored ? '' : '  ✗ FAIL'));
  lines.push('');
}

// 全部还原后再跑一次，必须全绿
const clean = runCheck();
const cleanSummary = clean.out.split(/\r?\n/).filter((l) => /PASS=|FAIL=/.test(l)).join(' | ') || '(no summary)';
const cleanGreen = clean.rc === 0 && /FAIL=0/.test(clean.out);
if (!cleanGreen) { failures += 1; bad.push('还原后复跑 _check_v211 非全绿'); }
lines.push('### 还原后复跑 _check_v211：rc=' + clean.rc + '  ' + cleanSummary + (cleanGreen ? '  ✓' : '  ✗ FAIL'));
lines.push('');

// 收尾：所有被触碰过的源文件必须回到初始指纹
for (const [f, h] of pristine) {
  const cur = md5(read(f));
  if (cur !== h) { failures += 1; bad.push(f + '（收尾指纹与初始不一致）'); }
  lines.push('### 源文件收尾指纹 ' + f + '：' + cur.slice(0, 8) + '（初始 ' + h.slice(0, 8) + '）' + (cur === h ? ' ✓' : '  ✗ FAIL'));
}
lines.push('');

// 硬化 1/2 汇总：锚点未命中 / 死牙 / 弱牙 / 还原异常 / 复跑非绿 一律 FAIL → 非 0 退出
lines.push('### 牙齿自检汇总：FAIL=' + failures + (failures === 0 ? '  全部有牙 ✓' : '  ✗ 有牙齿未通过'));
if (failures > 0) {
  lines.push('有问题牙齿（点名）：');
  bad.forEach((t) => lines.push('  ✗ ' + t));
}
lines.push('');
lines.push('TEETH_FAIL=' + failures);

const report = lines.join('\n');
fs.writeFileSync(path.join(__dirname, '_t_teeth_v211.txt'), report, 'utf8');
console.log(report);
process.exit(failures === 0 ? 0 : 1);
