/* v3.5.0 exe 元信息与图标核验（rcedit 之后的独立复核，不依赖 rcedit 自述）

   为什么不用 PowerShell 的 (Get-Item exe).VersionInfo —— 某些执行环境下它能执行成功但
   不回显 stdout，容易误判成「没写进去」。这里直接扫 PE 里的 UTF-16LE 版本资源字符串，
   外加一条**图标实体**核验：把 build/icon.ico 的每个图像帧（ICONDIR 逐条）拿出来，
   在 exe 里做字节搜索 —— rcedit 会把图标帧原样写进 RT_ICON，命中即证明图标真的嵌进去了
   （只看 exe 体积变化是不够的，体积相同也可能没换图标）。
   用法：node scripts/build/_execheck370.js [exe 路径] */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const EXE = process.argv[2] || path.join(ROOT, 'build-tmp', 'pkg370', 'Glean-便携版-3.7.0', 'Glean.exe');
const ICO = path.join(ROOT, 'build', 'icon.ico');
const VER = '3.7.0';
const FILEVER = '3.7.0.0';   // rcedit --set-file-version 只吃数字段（正式版直填 3.5.0.0）
const DESC = 'Glean 拾穗 - Markdown 文档管理编辑器';

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}

console.log('===== exe 核验 ' + path.relative(ROOT, EXE) + ' =====');
const b = fs.readFileSync(EXE);
console.log('  体积 ' + (b.length / 1048576).toFixed(1) + ' MB');
const u = b.toString('utf16le');

// 版本资源里的键值在 UTF-16LE 里是「值\0 键\0…」交替排布，直接按「键名附近找目标串」判会更稳，
// 但最省事且够用的判据是：整串 UTF-16LE 解码后能搜到目标值，且键名也在。
ok(u.includes('ProductName'), '版本资源含 ProductName 键');
ok(u.includes('Glean\u0000'), 'ProductName 值 = Glean（UTF-16LE 实测）');
ok(u.includes(DESC), 'FileDescription 值正确：' + DESC);
ok(new RegExp(VER.replace(/\./g, '\\.') + '\\u0000').test(u), 'ProductVersion = ' + VER + '（UTF-16LE 实测）');
ok(new RegExp(FILEVER.replace(/\./g, '\\.') + '\\u0000').test(u), 'FileVersion = ' + FILEVER + '（rcedit 数字段）');
// ★ 残留判据一律用「完整旧版本串 + \u0000 终结符」：ProductVersion 现在是 `3.0.0\u0000`，
//   而 `'3.0.0-alpha.7'.indexOf('3.0.0') === 0` —— 拿裸串 `3.0.0` 判残留会自己撞自己。
ok(!/3\.0\.0-alpha\.7\u0000/.test(u), '预发布串 3.0.0-alpha.7 已不在资源里（防「忘了改」）');

// 图标实体：解析 ICONDIR，逐帧在 exe 里搜字节
const ico = fs.readFileSync(ICO);
const count = ico.readUInt16LE(4);
console.log('  icon.ico 含 ' + count + ' 帧');
let hit = 0, frames = 0;
for (let i = 0; i < count; i++) {
  const off = 6 + i * 16;
  const bytesInRes = ico.readUInt32LE(off + 8);
  const imageOffset = ico.readUInt32LE(off + 12);
  const frame = ico.subarray(imageOffset, imageOffset + bytesInRes);
  if (frame.length < 64) continue;
  frames++;
  // 取帧首 64 字节做指纹（PNG 帧首为 PNG 签名+IHDR；BMP 帧首为 BITMAPINFOHEADER）
  if (b.indexOf(frame.subarray(0, 64)) >= 0) hit++;
}
ok(frames > 0 && hit === frames, `icon.ico 全部 ${frames} 帧的字节指纹都能在 exe 里找到（图标真的写进去了）`, `命中 ${hit}/${frames}`);

// v3.5.0 出包修正：本机 rcedit（winCodeSign 2.6.0 缓存版）会重写全部字符串表 ——
//   旧断言「继承 electron.exe 原值」永远不可能再通过。改为显式写全后断言**更强的契约**：
//   OriginalFilename = Glean.exe / InternalName = Glean / CompanyName = Glean / 版权含 Glean。
ok(u.includes('Glean.exe\u0000'), 'OriginalFilename = Glean.exe（v3.5.0 显式写全）');
ok(/InternalName\u0000Glean/.test(u), 'InternalName = Glean（v3.5.0 显式写全）');
ok(/CompanyName\u0000{1,4}Glean/.test(u), 'CompanyName = Glean（v3.5.0 显式写全，容忍对齐填充 null）');
ok(u.includes('Copyright © 2026 Glean'), 'LegalCopyright 含 Glean（本机 rcedit 自动生成）');
const prevExe = path.join(ROOT, 'build-tmp', 'pkg2191', 'Glean-便携版-2.19.1', 'Glean.exe');
if (fs.existsSync(prevExe)) {
  const pu = fs.readFileSync(prevExe).toString('utf16le');
  const keys = ['ProductName', 'FileDescription', 'CompanyName', 'LegalCopyright', 'OriginalFilename', 'InternalName'];
  const prevOnly = keys.filter((k) => pu.includes(k) && !u.includes(k));
  ok(prevOnly.length === 0, '上一版 exe 里有的版本资源键，本版一个不少', prevOnly.join(','));
} else {
  console.log('  ⊘ 上一版 exe 不在盘上，跳过「键集合对比」');
}

console.log(`\nexe 核验：pass=${pass} fail=${fail}`);
if (fail) console.log('FAILED: ' + fails.join(' | '));
process.exitCode = fail ? 1 : 0;
