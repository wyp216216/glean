/* v2.13 M1.5：无头入口「直连」硬证据（临时，测后删）
   目的：不依赖 mcpProbe()（其下发参数 bug 待 ai/index.js 补丁），自己直接拉起被测入口做真握手。
   覆盖三种形态（正好是补丁后 probe 会下发的那一条 args = [appPathOf(), '--glean-mcp']）：
     A) ELECTRON_RUN_AS_NODE=1 <electron.exe> <项目目录> --glean-mcp
     B) <node.exe> <项目目录> --glean-mcp          （team-lead 纯 node 环境；即 patched probe 的等价调用）
     C) ELECTRON_RUN_AS_NODE=1 <electron.exe> <项目目录> --glean-cli list  （CLI 同源路径）
   用法：node _t_m15_direct.js
*/
'use strict';
const cp = require('child_process');
const path = require('path');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  \u2713 ' + l); } else { fail++; console.log('  \u2717 ' + l); } };

const PROJ = path.resolve(__dirname);
const ELECTRON = path.join(PROJ, 'node_modules', 'electron', 'dist', 'electron.exe');

// 拉子进程 → initialize + tools/list → 收集 \n 分帧 → 收尾（taskkill /F /T）
function handshake(cmd, args, env, ms) {
  return new Promise((resolve) => {
    const exe = cmd;
    const child = cp.spawn(exe, args, { env: Object.assign({}, process.env, env || {}), windowsHide: true });
    let buf = '', err = '';
    const frames = [];
    const done = (extra) => {
      try { if (process.platform === 'win32' && child.pid) cp.execFileSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' }); else child.kill('SIGKILL'); } catch { try { child.kill(); } catch {} }
      resolve(Object.assign({ frames, stderr: err }, extra));
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) { try { frames.push(JSON.parse(l)); } catch { /* 非 JSON */ } } }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { err += '\n[spawn error] ' + e.message; });
    setTimeout(() => { try { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n'); } catch {} }, 400);
    setTimeout(() => { try { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n'); } catch {} }, 700);
    const t = Date.now();
    const fin = () => {
      const init = frames.find((m) => m.id === 1);
      const tl = frames.find((m) => m.id === 2);
      done({
        ok: !!(init && init.result && init.result.protocolVersion),
        protocolVersion: init && init.result ? init.result.protocolVersion : null,
        tools: (tl && tl.result && tl.result.tools) || [],
        ms: Date.now() - t,
      });
    };
    setTimeout(fin, ms || 2500);
    setTimeout(fin, (ms || 2500) + 3000); // 兜底
  });
}

(async () => {
  console.log('\n=== A) dev 直连：<electron.exe> <项目目录> --glean-mcp（RUN_AS_NODE=1）===');
  let r = await handshake(ELECTRON, [PROJ, '--glean-mcp'], { ELECTRON_RUN_AS_NODE: '1' });
  console.log('  launch = ' + ELECTRON + ' ' + PROJ + ' --glean-mcp  ms=' + r.ms);
  console.log('  stderr = ' + JSON.stringify(r.stderr.slice(0, 200)));
  ok(r.ok === true, '★ A 握手成功 ok=true');
  ok(r.protocolVersion === '2024-11-05', '★ A protocolVersion=2024-11-05（实际 ' + r.protocolVersion + '）');
  ok(r.tools.length === 6, '★ A tools=6（实际 ' + r.tools.length + '）');

  console.log('\n=== B) 纯 node 直连：<node.exe> <项目目录> --glean-mcp（= 补丁后 probe 的等价调用）===');
  r = await handshake(process.execPath, [PROJ, '--glean-mcp'], {});
  console.log('  launch = ' + process.execPath + ' ' + PROJ + ' --glean-mcp  ms=' + r.ms);
  console.log('  stderr = ' + JSON.stringify(r.stderr.slice(0, 200)));
  ok(r.ok === true, '★ B 握手成功 ok=true（证明 patched probe 在纯 node 下必转绿）');
  ok(r.protocolVersion === '2024-11-05', '★ B protocolVersion=2024-11-05（实际 ' + r.protocolVersion + '）');
  ok(r.tools.length === 6, '★ B tools=6（实际 ' + r.tools.length + '）');

  console.log('\n=== C) CLI 同源路径：<electron.exe> <项目目录> --glean-cli list（RUN_AS_NODE=1）===');
  const cliOut = await new Promise((resolve) => {
    const c = cp.spawn(ELECTRON, [PROJ, '--glean-cli', 'list'], { env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }), windowsHide: true });
    let o = ''; let settled = false;
    const fin = () => { if (settled) return; settled = true; resolve(o); };
    c.stdout.setEncoding('utf8'); c.stdout.on('data', (d) => { o += d; });
    c.on('exit', () => setTimeout(fin, 80));
    setTimeout(() => { try { if (c.pid) cp.execFileSync('taskkill', ['/F', '/T', '/PID', String(c.pid)], { stdio: 'ignore' }); } catch {} fin(); }, 2500);
  });
  console.log('  CLI stdout = ' + JSON.stringify(cliOut.slice(0, 200)));
  ok(cliOut.split('\n').filter(Boolean).length > 0, '★ C --glean-cli list 有 stdout 输出（CLI 同源路径通）');

  console.log('\n==================================================================');
  console.log('断言：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log(fail === 0 ? '结果：ALL PASS' : '结果：FAIL');
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
