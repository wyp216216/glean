/* _check_asar220.js —— v2.2.0 asar 快速核验（临时脚本） */
'use strict';
const asar = require('@electron/asar');
const p = process.argv[2] || 'build-tmp/app-2.2.0.asar';
const top = asar.listPackage(p).map((x) => x.replace(/\\/g, '/')).filter((x) => x.split('/').length === 2);
const all = asar.listPackage(p).map((x) => x.replace(/\\/g, '/'));
const must = ['/package.json', '/main.js', '/preload.js', '/index.html', '/renderer.js', '/styles.css', '/fonts', '/sync', '/node_modules', '/node_modules/marked/package.json', '/node_modules/marked/lib/marked.cjs'];
const missing = must.filter((m) => !all.includes(m));
console.log(missing.length ? 'MISSING: ' + missing : 'OK 顶层 ' + top.length + ' 项 + marked/lib/marked.cjs 在包内');
const pkg = JSON.parse(asar.extractFile(p, 'package.json').toString('utf8'));
console.log('版本:', pkg.version, 'productName:', pkg.productName);
const mj = asar.extractFile(p, 'main.js').toString('utf8');
const rj = asar.extractFile(p, 'renderer.js').toString('utf8');
console.log('main 标记:', ['win.maximize', 'app:pick-background', 'parseTags', 'file:preview'].every((k) => mj.includes(k)) ? 'OK' : 'FAIL');
console.log('渲染层标记:', ['tagSelection', 'getDayCounts', 'previewFile', 'pickBackground'].every((k) => rj.includes(k)) ? 'OK' : 'FAIL');
const markedEntry = all.find((x) => x === '/node_modules/marked/package.json');
if (markedEntry) {
  // 坑：Windows 下 asar extractFile 嵌套路径要用 '\\' 分隔
  const markedPkg = JSON.parse(asar.extractFile(p, 'node_modules\\marked\\package.json').toString('utf8'));
  console.log('marked 在包内:', markedPkg.version, 'main:', markedPkg.main);
}
