'use strict';
/* ============================================================================
 * _check_v371_samples.js —— v3.7 P1-1：精选文库一键导入门禁
 *
 * 验证：
 *   A 精选文库随包内置且非空（>=5 篇，均带标题/作者元数据，Glean 可读）
 *   B 一键导入：importSample({}) 把全部样本复制进当前库
 *   C 幂等：已存在的篇目跳过，绝不覆盖用户已改写的内容（零破坏原文）
 *   D 按篇名导入：glean import --sample <篇名> 恰好复制 1 篇
 *   E 越库防护：传入带 ../ 的越界名不会复制出库（absOf 双重拦截）
 *
 * 纪律：用 os.tmpdir() 临时库镜像，绝不碰用户真实数据；临时夹具用完即删。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createGleanTools } = require(path.join(__dirname, '..', 'tools/glean-tools'));

const ROOT = path.join(__dirname, "..");
const SAMPLE_DIR = path.join(ROOT, 'samples');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const tmpLib = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-sample-lib-'));
const gt = createGleanTools({ activeLib: () => ({ id: 'tmp', name: '测试库', path: tmpLib }), settings: {}, diag: () => {} });

section('A 精选文库随包内置');
ok(fs.existsSync(SAMPLE_DIR), 'samples/ 目录存在');
let sampleFiles = [];
try { sampleFiles = fs.readdirSync(SAMPLE_DIR).filter((f) => /\.md$/i.test(f)); } catch (_) {}
ok(sampleFiles.length >= 5, 'samples/ 含 >=5 篇古典名篇', 'count=' + sampleFiles.length);
ok(sampleFiles.length > 0 && sampleFiles.every((f) => {
  const c = fs.readFileSync(path.join(SAMPLE_DIR, f), 'utf8');
  return /^\s*#\s+/.test(c) && /作者/.test(c);
}), '每篇均带标题与作者元数据（Glean 可读）');

section('B 一键导入：复制进库');
const r1 = gt.importSample({});
ok(r1.ok === true, 'importSample({}) 返回 ok', JSON.stringify({ copied: r1.copied.length, total: r1.total }));
ok(r1.copied.length === sampleFiles.length, '首次导入复制全部 ' + sampleFiles.length + ' 篇', 'copied=' + r1.copied.length);
ok(r1.copied.length > 0 && r1.copied.every((f) => fs.existsSync(path.join(tmpLib, f))), '复制后的文件确实落在库内');

section('C 幂等：已存在则跳过（不覆盖、不重复）');
const probe = r1.copied[0];
fs.writeFileSync(path.join(tmpLib, probe), '# 用户已改写的内容\n\n不应被覆盖\n', 'utf8');
const r2 = gt.importSample({});
ok(r2.ok === true, '二次导入仍 ok');
ok(r2.copied.length === 0, '二次导入复制数为 0（全部跳过）', 'copied=' + r2.copied.length);
ok(r2.skipped.length === sampleFiles.length, '全部标记为已跳过', 'skipped=' + r2.skipped.length);
ok(fs.readFileSync(path.join(tmpLib, probe), 'utf8').indexOf('不应被覆盖') >= 0, '用户已改内容未被覆盖（零破坏原文）');

section('D 按篇名导入');
const nameOne = sampleFiles[1].replace(/\.md$/i, '');
const tmpLib2 = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-sample-lib2-'));
const gt2 = createGleanTools({ activeLib: () => ({ id: 't2', name: 't2', path: tmpLib2 }), settings: {}, diag: () => {} });
const r3 = gt2.importSample({ name: nameOne });
ok(r3.ok === true && r3.copied.length === 1, '按篇名导入恰好 1 篇', nameOne);
ok(fs.existsSync(path.join(tmpLib2, sampleFiles[1])), '指定篇名文件落库');

section('E 越库防护（零写出库外）');
const r4 = gt.importSample({ name: '../escape.md' });
ok(r4.ok === false || (r4.ok === true && r4.copied.length === 0), '传入越界名不会复制出库', JSON.stringify(r4));

try { fs.rmSync(tmpLib, { recursive: true, force: true }); } catch (_) {}
try { fs.rmSync(tmpLib2, { recursive: true, force: true }); } catch (_) {}

console.log('\n----------------------------------------');
console.log('精选文库门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
