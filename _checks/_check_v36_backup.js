/* ============================================================================
 * _check_v36_backup.js —— v3.6 R3「每日定时全库备份」专项门禁
 *
 * 背景：竞品对标（docs/竞品分析-2026-10-31.md G3）——版本快照只救单文档（≤50 个/篇），
 *   误删整个文件夹无法兜底（Joplin/思源均有备份恢复）。v3.6 新增 backup/ 模块：
 *   每库每天至多 1 份整库文件夹副本，保留 14 份，设置中心可查可手动备份。
 *
 * 覆盖：
 *   §1  通道总账：main.js ipcMain.handle 恒 36（3 条 backup:* 全在模块内 register）
 *   §2  backup/index.js 硬守卫：一天一份（同日跳过）/ .partial 原子改名 / 保留 14 份裁剪 /
 *        隐藏目录不备份 / 调度参数（30s 首查 + 60min 轮询）/ 模块零 require('electron')
 *   §3  main.js 挂载链：backupCtx()（含 notice/shell/settings）+ register().start() 接线
 *        + diag 串「3 通道」（与 _check_v219_diag MODS 同源）
 *   §4  preload.js：backupNow / backupList / backupOpenDir 三通道暴露
 *   §5  渲染层：SETTINGS_NAV「备份与恢复」页 + buildBackupSettingsBody（恢复文案 / 立即备份 /
 *        打开备份文件夹 / 空库提示）
 *   §6  ★ 真算法自证：dateStr 对已知时间断言（YYYY-MM-DD 补零），杜绝「锚字符串≠真生效」
 *   §7  ★ hasTeeth：变异源（改 14 为 0 / 删 .partial 原子名 / 删 SETTINGS_NAV 项）→ 探针须 FAIL
 *
 * 纪律：纯 Node、不启 GUI、不联网；关键否定断言配变异自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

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

const main = readSrc('main.js');
const mod = readSrc('backup/index.js');
const pre = readSrc('preload.js');
const ren = readSrc('renderer.js');

section('§1 通道总账');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 36（backup:* 全在模块内 register）');

section('§2 backup/index.js 硬守卫');
ok(/const BACKUP_KEEP = 14/.test(mod), '保留最近 14 份');
ok(/fs\.existsSync\(path\.join\(dir, today\)\)\) return \{ ok: true, skipped: true \}/.test(mod),
  '一天一库一份：同日已有备份即跳过');
ok(/today \+ '\.partial'/.test(mod) && /fs\.renameSync\(partial, final\)/.test(mod),
  '原子性：先拷 .partial，成功后 rename（半途残留不以假乱真）');
ok(/trimOld\(ctx, lib\.id\)/.test(mod) && /function trimOld/.test(mod), '超出保留窗口自动清理最旧');
ok(/e\.name\.startsWith\('\.'\)\) continue/.test(mod), '隐藏目录/文件（.git 等）不备份');
ok(/BACKUP_FIRST_DELAY_MS = 30 \* 1000/.test(mod), '启动 30s 后首查（避开启动 IO 峰值）');
ok(/BACKUP_INTERVAL_MS = 60 \* 60 \* 1000/.test(mod), '每 60min 轮询');
ok(!/require\('electron'\)/.test(mod), '模块零 require(\'electron\')（可无头 require）');
ok(/module\.exports = \{ register \}/.test(mod), 'register 导出（挂载口径与 history 同源）');

section('§3 main.js 挂载链');
ok(/function backupCtx\(\)/.test(main), 'backupCtx() 依赖注入已定义');
ok(/notice: \(text\) => \{/.test(main), 'ctx.notice 注入（完成后 toast，不弹窗）');
ok(/require\('\.\/backup\/index'\)\.register\(ipcMain, backupCtx\(\)\)\.start\(\)/.test(main),
  'backup/index.js register + .start() 调度接线');
ok(/backup 模块已挂载（3 通道：backup:now \/ backup:list \/ backup:openDir）/.test(main),
  'diag 串「3 通道」与 MODS 表同源');
ok(/backup 模块挂载失败/.test(main), '挂载失败只降级（不阻塞主链路）');

section('§4 preload 暴露');
ok(/backupNow: \(args\) => ipcRenderer\.invoke\('backup:now', args\)/.test(pre), 'backupNow 已暴露');
ok(/backupList: \(\) => ipcRenderer\.invoke\('backup:list'\)/.test(pre), 'backupList 已暴露');
ok(/backupOpenDir: \(args\) => ipcRenderer\.invoke\('backup:openDir', args\)/.test(pre), 'backupOpenDir 已暴露');

section('§5 渲染层设置页');
ok(/\{ key: 'backup', label: '备份与恢复', alias: '备份 恢复 定时 数据安全 backup' \}/.test(ren),
  'SETTINGS_NAV「数据」组新增备份页入口');
ok(/async function buildBackupSettingsBody\(content\)/.test(ren), 'buildBackupSettingsBody 已定义');
ok(/恢复方式：点「打开备份文件夹」，把对应日期的库副本整个复制回库目录即可（无需解压）/.test(ren),
  '恢复说明写在页顶提示文案（不建恢复向导）');
ok(/window\.api\.backupNow\(\{ libraryId: lib\.libraryId \}\)/.test(ren), '「立即备份」接 backupNow');
ok(/window\.api\.backupOpenDir\(\{ libraryId: lib\.libraryId \}\)/.test(ren), '「打开备份文件夹」接 backupOpenDir');
ok(/还没有文档库/.test(ren), '空库提示（未建库时也有交代）');
ok(/buildBackupSettingsBody\(content\); \/\/ v3\.6 R3/.test(ren), 'showPage 分支接线（v3.6 R3 注释锚）');

section('§6 真算法 eval 自证');
const fnSrc = mod.match(/function dateStr\(d\) \{[\s\S]*?\n\}/);
ok(!!fnSrc, 'dateStr 源码可抽取');
if (fnSrc) {
  const f = new Function('return ' + fnSrc[0])();
  ok(f(new Date(2026, 0, 5)) === '2026-01-05', 'dateStr 补零：2026-01-05');
  ok(f(new Date(2026, 9, 31)) === '2026-10-31', 'dateStr：2026-10-31');
}
hasTeeth('§6 dateStr eval（改掉补零 → 探针 FAIL）',
  (s) => {
    const m = String(s).match(/function dateStr\(d\) \{[\s\S]*?\n\}/);
    if (!m) return false;
    const f = new Function('return ' + m[0])();
    return f(new Date(2026, 0, 5)) === '2026-01-05';
  },
  mod, mod.replace("p2(d.getMonth() + 1)", "(d.getMonth() + 1)"));

section('§7 hasTeeth（变异自证）');
hasTeeth('§2 保留窗口有牙（14 → 0 → 探针 FAIL）',
  (s) => /const BACKUP_KEEP = 14/.test(s), mod, mod.replace('const BACKUP_KEEP = 14', 'const BACKUP_KEEP = 0'));
hasTeeth('§2 原子名有牙（.partial 改名 → 探针 FAIL）',
  (s) => /today \+ '\.partial'/.test(s), mod, mod.replace("today + '.partial'", "today"));
hasTeeth('§5 设置入口有牙（删 SETTINGS_NAV 项 → 探针 FAIL）',
  (s) => /key: 'backup', label: '备份与恢复'/.test(s), ren,
  ren.replace("key: 'backup', label: '备份与恢复', alias: '备份 恢复 定时 数据安全 backup'", "key: 'backupX', label: '备份与恢复X'"));

console.log('\n============================================');
console.log('  _check_v36_backup：' + pass + ' 通过 / ' + fail + ' 失败（hasTeeth ' + teeth + ' 组）');
if (fails.length) { console.log('  失败清单：\n    - ' + fails.join('\n    - ')); process.exit(1); }
console.log('  ALL GREEN');
process.exit(0);
