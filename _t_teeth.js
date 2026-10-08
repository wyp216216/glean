/* 临时：有牙自证——逐条把实现改坏，确认 _check_v210 真翻红，再原样改回（跑完可删） */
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
    const out = execFileSync(process.execPath, [path.join(__dirname, '_check_v210.js')], {
      cwd: __dirname, encoding: 'utf8', stdio: 'pipe', timeout: 120000,
    });
    return { rc: 0, out: String(out) };
  } catch (e) {
    return { rc: e.status == null ? -1 : e.status, out: String((e.stdout || '') + (e.stderr || '')) };
  }
}

const CASES = [
  {
    id: 'S2/M1 扫描闸口改回 md-only（mcp-server.js:28）',
    file: 'mcp-server.js',
    from: '&& /\\.(md|markdown|txt)$/i.test(e.name)) {',
    to: '&& /\\.(md|markdown)$/i.test(e.name)) {',
    expect: 'M1/S2',
  },
  {
    id: 'S1-A .txt-view 块内塞硬编码色值（styles.css）',
    file: 'styles.css',
    from: '#content .txt-view {\n  white-space: pre-wrap;',
    to: '#content .txt-view {\n  border-color: #ff0000;\n  white-space: pre-wrap;',
    expect: '零硬编码色值',
  },
  {
    id: 'S1-B v2.10 段塞 transition（styles.css / .ai-ref-chip）',
    file: 'styles.css',
    from: '.ai-ref-chip {\n  display: inline-flex;',
    to: '.ai-ref-chip {\n  transition: opacity 0.2s ease;\n  display: inline-flex;',
    expect: '零动效',
  },
  {
    id: 'S5 v2.10 段塞回 12.5px 新字号（styles.css / .li-title）',
    file: 'styles.css',
    from: '.ai-lib-item .li-title { font-size: 12px;',
    to: '.ai-lib-item .li-title { font-size: 12.5px;',
    expect: 'S5',
  },
  {
    id: 'M2② 目录分支重新加回删除入口（renderer.js）',
    file: 'renderer.js',
    from: "    addCtxItem('新建文件夹', () => newFolder(node.rel));\n    addCtxItem('重命名', () => renameEntry(node.rel, node.name));\n  } else if (node.rel) {",
    to: "    addCtxItem('新建文件夹', () => newFolder(node.rel));\n    addCtxItem('重命名', () => renameEntry(node.rel, node.name));\n    addCtxItem('删除（移入回收站）', () => deleteEntry(node.rel), true);\n  } else if (node.rel) {",
    expect: 'M2②',
  },
  {
    id: 'M2① 摘掉 file:delete 的 isFile 守卫（main.js）',
    file: 'main.js',
    from: "      // v2.10 §四-11 / §七：仅允许删除文件（不做目录删除）——非文件直接拒绝，不进回收站\n      if (!fs.statSync(abs).isFile()) {\n        return { ok: false, error: '仅支持删除文件（目录请在文件管理器中处理）' };\n      }\n",
    to: '',
    expect: 'M2①',
  },
  {
    id: 'S7 file:create 改回 md-only（main.js:988）',
    file: 'main.js',
    from: "const fileName = /\\.(md|markdown|txt)$/i.test(v.name) ? v.name : v.name + '.md';\n      const abs = path.join(dirAbs, fileName);\n      if (fs.existsSync(abs)) return { ok: false, error: '同名文件已存在' };\n      const d = new Date();\n      const p2 = (n) => String(n).padStart(2, '0');\n      const stamp =",
    to: "const fileName = /\\.(md|markdown)$/i.test(v.name) ? v.name : v.name + '.md';\n      const abs = path.join(dirAbs, fileName);\n      if (fs.existsSync(abs)) return { ok: false, error: '同名文件已存在' };\n      const d = new Date();\n      const p2 = (n) => String(n).padStart(2, '0');\n      const stamp =",
    expect: 'S7',
  },
];

const lines = [];
for (const c of CASES) {
  const base = read(c.file);
  const h0 = md5(base);
  if (base.indexOf(c.from) < 0) { lines.push('!! 锚点未命中：' + c.id); continue; }
  const mutated = base.replace(c.from, c.to);
  if (mutated === base) { lines.push('!! 变异无效：' + c.id); continue; }
  write(c.file, mutated);
  const r = runCheck();
  write(c.file, base); // 立即改回
  const h1 = md5(read(c.file));
  const failed = r.out.split(/\r?\n/).filter((l) => /✗/.test(l)).map((l) => l.trim());
  const hit = failed.some((l) => l.indexOf(c.expect) >= 0);
  lines.push('### ' + c.id);
  lines.push('  改坏后 rc=' + r.rc + ' / 失败断言数=' + failed.length + ' / 命中 ' + c.expect + ' = ' + (hit ? 'YES' : 'NO'));
  failed.slice(0, 6).forEach((l) => lines.push('    ' + l));
  lines.push('  还原后文件一致=' + (h1 === h0) + ' (md5 ' + h0.slice(0, 8) + ')');
  lines.push('');
}

// 全部还原后再跑一次，必须全绿
const clean = runCheck();
lines.push('### 还原后复跑 _check_v210：rc=' + clean.rc + '  ' +
  (clean.out.split(/\r?\n/).filter((l) => /PASS=|FAIL=/.test(l)).join(' | ') || '(no summary)'));
lines.push('');
fs.writeFileSync(path.join(__dirname, '_t_teeth.txt'), lines.join('\n'), 'utf8');
console.log('done');
