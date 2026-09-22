const fs = require('fs');
function strings(f) {
  const b = fs.readFileSync(f);
  const u = b.toString('utf16le');
  const set = new Set();
  // 提取可打印的 UTF-16LE 串（长度 3..80）
  const re = /[\x20-\x7e\u4e00-\u9fff]{3,80}/g;
  let m;
  while ((m = re.exec(u))) {
    const s = m[0];
    if (/Glean|拾穗|摘抄集|^2\.\d+\.\d+$|electron|Markdown/i.test(s)) set.add(s.trim());
  }
  return [...set];
}
for (const f of process.argv.slice(2)) {
  console.log('===== ' + f);
  const s = strings(f);
  console.log('  计数', s.length);
  s.slice(0, 40).forEach((x) => console.log('   ', JSON.stringify(x)));
}
