/* v2.13 M1.5：打包态无头入口「真机」验证（临时，测后删）
   目的：用便携版 Glean.exe（RUN_AS_NODE）+ 现打的最小 asar（含 M1.5 源码）真跑一次 MCP 握手，
        证明新 shim 形态 `"<exe>" "<...>\app.asar" --glean-mcp` 能加载入口并完成 initialize+tools/list。
   用法：node _t_m15_packaged.js
*/
'use strict';
const cp = require('child_process');
const path = require('path');
const fs = require('fs');

const PKG = path.join('build-tmp', 'pkg290', 'Glean-便携版-2.9.0');
const EXE = path.join(PKG, 'Glean.exe');
const ASAR = path.resolve('build-tmp', '_m15_app.asar');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  \u2713 ' + l); } else { fail++; console.log('  \u2717 ' + l); } };

const child = cp.spawn(EXE, [ASAR, '--glean-mcp'], {
  env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }),
  windowsHide: true,
});
console.log('  launch = ' + EXE + ' ' + ASAR + ' --glean-mcp（ELECTRON_RUN_AS_NODE=1）pid=' + child.pid);

let buf = '';
const lines = [];
child.stdout.setEncoding('utf8');
child.stdout.on('data', (d) => {
  buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) lines.push(l); }
});
let err = '';
child.stderr.setEncoding('utf8');
child.stderr.on('data', (d) => { err += d; });
child.on('error', (e) => { err += '\n[spawn error] ' + e.message; });

function kill() {
  try {
    if (process.platform === 'win32') cp.execFileSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' });
    else child.kill('SIGKILL');
  } catch { try { child.kill(); } catch {} }
}

const t = Date.now();
function done() {
  const r1 = lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const init = r1.find((m) => m.id === 1);
  const tl = r1.find((m) => m.id === 2);
  console.log('  stderr = ' + JSON.stringify(err.slice(0, 300)));
  console.log('  frames = ' + JSON.stringify(r1));
  ok(!!init && init.result && init.result.protocolVersion === '2024-11-05', '★ 打包态 initialize 握手成功（2024-11-05）');
  ok(!!tl && Array.isArray(tl.result && tl.result.tools) && tl.result.tools.length === 6, '★ 打包态 tools/list 返回 6 工具');
  ok(!/Cannot find module 'electron'/.test(err), '★ 无「Cannot find module electron」（入口不再触碰 Electron）');
  console.log('  ms=' + (Date.now() - t));
  kill();
  console.log('\n==================================================================');
  console.log('断言：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log(fail === 0 ? '结果：ALL PASS' : '结果：FAIL');
  process.exit(fail === 0 ? 0 : 1);
}

// 简单握手节拍：等 400ms 让 server 起来 → 发 initialize → 再 200ms 发 tools/list → 1.2s 收尾
setTimeout(() => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n'), 400);
setTimeout(() => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n'), 700);
setTimeout(done, 1800);
setTimeout(() => { console.log('  [总超时兜底]'); done(); }, 6000);
