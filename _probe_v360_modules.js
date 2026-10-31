/* ============================================================================
 * _probe_v360_modules.js —— v3.6 新模块行为探针（零 GUI：links / backup 纯 Node 直跑）
 *
 * 为什么存在：_check_v36_*.js 是静态锚断言 + eval 自证；本探针把两个新模块当作真实
 *   ipcMain handler 跑一遍（stub ctx + 临时目录真文件），验证行为级正确性：
 *   A. links:backlinks —— 真建库（A 引 B、B 引 C、C 引 C 自引用、歧义名）→ 反链结果逐条断言
 *   B. backup —— 真备份临时库 → 目录副本逐文件核 + 同日跳过 + 超限裁剪（14→保留 12）
 *
 * 纪律：纯 Node（不 require electron 模块本体，stub ipcMain）；收尾清理全部临时目录。
 * 用法：node _probe_v360_modules.js
 * ========================================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v360-probe-'));

// ---------- A. links:backlinks ----------
section('A. links:backlinks 行为级（真实 handler + 临时库）');
{
  const libDir = path.join(TMP, 'lib');
  fs.mkdirSync(path.join(libDir, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(libDir, 'a.md'), '# A\n\n去 [[b]] 看看，也可以看 [[b|别名写法]]。\n');
  fs.writeFileSync(path.join(libDir, 'b.md'), '# B\n\n提到 [[a]] 和 [[sub/c]]。\n');
  fs.writeFileSync(path.join(libDir, 'sub', 'c.md'), '# C\n\n自引用 [[C]] 不算数，但 [[a]] 引用我。\n');
  fs.writeFileSync(path.join(libDir, '同名.md'), '# 同名一\n');
  fs.mkdirSync(path.join(libDir, 'x'), { recursive: true });
  fs.writeFileSync(path.join(libDir, 'x', '同名.md'), '# 同名二\n\n两个同名 → 歧义目标不认。\n');

  const CAP = {};
  const ipcStub = { handle: (name, fn) => { CAP[name] = fn; } };
  const mod = require('./links/index.js');
  mod.register(ipcStub, {
    activeLib: () => null,
    findLib: (id) => (id === 'L1' ? { id: 'L1', path: libDir } : null),
    diag: () => {},
  });
  ok(typeof CAP['links:backlinks'] === 'function', 'links:backlinks handler 已注册');

  const rb = CAP['links:backlinks'](null, { libraryId: 'L1', rel: 'b.md' });
  ok(rb.items.length === 1 && rb.items[0].from === 'a.md', 'B 被 A 引用（同一引用者去重：[[b]] + [[b|别名]] 只记 1 条）',
    'items=' + rb.items.length);
  ok(rb.items[0].snippet.indexOf('[[b]]') >= 0, '反链条目带锚文本上下文', rb.items[0].snippet.slice(0, 24));
  ok(rb.items[0].line === 3, '行号 1-based（第 3 行）', 'line=' + rb.items[0].line);

  const ra = CAP['links:backlinks'](null, { libraryId: 'L1', rel: 'a.md' });
  ok(ra.items.length === 2 && ra.items.some((i) => i.from === 'b.md') && ra.items.some((i) => i.from === 'sub/c.md'),
    'A 被 B 与 sub/c 引用（路径写法 [[sub/c]] 也解析；rel 分隔符恒为 /）', ra.items.map((i) => i.from).join(','));

  const rc = CAP['links:backlinks'](null, { libraryId: 'L1', rel: 'sub/c.md' });
  ok(rc.items.length === 1 && rc.items[0].from === 'b.md', 'C 的自引用不计（[[C]] 只留下 B → C）', 'n=' + rc.items.length);

  const rt = CAP['links:backlinks'](null, { libraryId: 'L1', rel: 'x/同名.md' });
  ok(rt.items.length === 0, '同名歧义目标不认（x/同名.md 不因 [[同名]] 误收）');

  // 缓存行为：改文件 → 重查结果更新；删文件 → 出索引
  fs.writeFileSync(path.join(libDir, 'new.md'), '# 新\n\n也来一篇 [[b]]。\n');
  const rb2 = CAP['links:backlinks'](null, { libraryId: 'L1', rel: 'b.md' });
  ok(rb2.items.length === 2 && rb2.items.some((i) => i.from === 'new.md'), 'mtime 索引：新增文件进反链（变更可感知）', 'n=' + rb2.items.length);
  fs.unlinkSync(path.join(libDir, 'new.md'));
  const rb3 = CAP['links:backlinks'](null, { libraryId: 'L1', rel: 'b.md' });
  ok(rb3.items.length === 1, 'mtime 索引：删除文件出反链', 'n=' + rb3.items.length);
}

// ---------- B. backup 行为级 ----------
section('B. backup 行为级（真实 handler + 临时库）');
{
  const libDir = path.join(TMP, 'libB');
  fs.mkdirSync(path.join(libDir, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(libDir, 'a.md'), '# A\n');
  fs.writeFileSync(path.join(libDir, 'notes', 'n1.md'), '# N1\n');
  fs.mkdirSync(path.join(libDir, '.git'), { recursive: true });
  fs.writeFileSync(path.join(libDir, '.git', 'HEAD'), 'ref: fake\n'); // 隐藏目录不应进备份

  const CAP = {};
  const ipcStub = { handle: (name, fn) => { CAP[name] = fn; } };
  const notices = [];
  const userData = path.join(TMP, 'userdata');
  const mod = require('./backup/index.js');
  const reg = mod.register(ipcStub, {
    userDataDir: () => userData,
    findLib: (id) => (id === 'L2' ? { id: 'L2', name: '测试库', path: libDir } : null),
    settings: { libraries: [{ id: 'L2', name: '测试库', path: libDir }] },
    shell: { openPath: async () => '' },
    notice: (t) => notices.push(t),
    diag: () => {},
  });
  ok(typeof CAP['backup:now'] === 'function' && typeof reg.start === 'function', 'backup 三通道 + start 调度已注册');

  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const today = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());

  const r1 = CAP['backup:now'](null, { libraryId: 'L2' });
  ok(r1.ok && r1.files === 2, '手动备份：2 个可见文件（.git 隐藏内容不计）', 'files=' + r1.files);
  ok(fs.existsSync(path.join(userData, 'backups', 'L2', today, 'notes', 'n1.md')), '备份目录结构 <userData>/backups/<库>/<日期>/ 真实落盘');
  ok(fs.readFileSync(path.join(userData, 'backups', 'L2', today, 'a.md'), 'utf8') === '# A\n', '备份内容与源逐字节一致');
  ok(notices.length === 1 && notices[0].indexOf('测试库') >= 0, '完成后 notice 提示（带库名）', notices[0]);

  // 同日自动备份跳过（手动 force 例外已在 r1 验证）
  fs.writeFileSync(path.join(libDir, 'b.md'), '# B\n');
  const reg2 = mod.register({ handle: () => {} }, {
    userDataDir: () => userData,
    findLib: (id) => (id === 'L2' ? { id: 'L2', name: '测试库', path: libDir } : null),
    settings: { libraries: [{ id: 'L2', name: '测试库', path: libDir }] },
    shell: { openPath: async () => '' },
    notice: () => {},
    diag: () => {},
  });
  reg2.tick();
  const dayDir = path.join(userData, 'backups', 'L2', today);
  ok(!fs.existsSync(path.join(dayDir, 'b.md')), '同日自动 tick 不重复备份（今天已备 → 新文件不进当日份）');

  // 手动 force 覆盖当日
  const r2 = CAP['backup:now'](null, { libraryId: 'L2' });
  ok(r2.ok && fs.existsSync(path.join(dayDir, 'b.md')), '手动备份覆盖当日（force 后新文件在）');

  // 超限裁剪：造 16 天目录 → trim 到 14
  const root = path.join(userData, 'backups', 'L2');
  const mk = (i) => {
    const dd = new Date(d.getTime() - i * 86400000);
    return dd.getFullYear() + '-' + p2(dd.getMonth() + 1) + '-' + p2(dd.getDate());
  };
  const days = new Set();
  for (let i = 0; i < 16; i++) { const n = mk(i); days.add(n); fs.mkdirSync(path.join(root, n), { recursive: true }); }
  reg2.tick(); // 今天已有（跳过），但 trimOld 会跑
  const remain = fs.readdirSync(root).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n));
  ok(remain.length === 14 && remain.indexOf(today) >= 0, '保留窗口 14 份：16 → 14（最旧被裁，今天保留）', 'n=' + remain.length);

  // backup:list
  const lst = CAP['backup:list'](null, {});
  ok(lst.libs.length === 1 && lst.libs[0].last === today && lst.libs[0].count === 14,
    'backup:list 报最近备份日期与份数', JSON.stringify(lst.libs[0]));
}

// ---------- 清理 ----------
console.log('\n---------- 清理 ----------');
try { fs.rmSync(TMP, { recursive: true, force: true }); ok(true, '临时目录已清理', TMP); }
catch (e) { ok(false, '临时目录清理失败（残留 ' + TMP + '）', e.message); }

console.log('\n============================================');
console.log('  _probe_v360_modules：' + pass + ' 通过 / ' + fail + ' 失败');
if (fails.length) { console.log('  失败清单：\n    - ' + fails.join('\n    - ')); process.exit(1); }
console.log('  ALL GREEN');
process.exit(0);
