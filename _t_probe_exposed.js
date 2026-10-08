/* v2.13 M1.4 对照实验：mcp-server 侧 exposed 真值（injected io，绕开有问题的进程启动）
   证明：① exposed 缺省/true → 正常响应 6 工具；② exposed=false → 拒服务 + done(3)。
   运行：env -u ELECTRON_RUN_AS_NODE node _t_probe_exposed.js
*/
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  \u2713 ' + l); } else { fail++; console.log('  \u2717 ' + l); } };

const mcp = require('./mcp-server.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-exp-'));
fs.writeFileSync(path.join(tmp, 'a.md'), '# A\n\n内容\n');
const base = {
  version: 'test', activeLib: () => ({ id: 't', name: 'tmp', path: tmp }),
  findLib: () => ({ id: 't', name: 'tmp', path: tmp }),
  exePath: process.execPath, diag: () => {},
};

async function runMcpCase(label, settings) {
  const fakeIn = new PassThrough();
  const out = [];
  let exitCode = null;
  const errOut = [];
  const origErr = process.stderr.write.bind(process.stderr);
  process.stderr.write = (s) => { errOut.push(String(s)); return true; };
  mcp.runMcp(Object.assign({}, base, {
    settings, stdin: fakeIn, stdout: { write: (s) => { out.push(s); return true; } },
    done: (c) => { exitCode = c; },
  }));
  process.stderr.write = origErr;
  const send = (o) => fakeIn.write(JSON.stringify(o) + '\n');
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  await new Promise((r) => setTimeout(r, 200));
  const lines = out.join('').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } });
  const tools = (lines.find((l) => l && l.id === 2) || {}).result;
  console.log('  [' + label + '] exit=' + exitCode + ' 响应帧=' + lines.filter(Boolean).length
    + ' 工具数=' + (tools && tools.tools ? tools.tools.length : '-')
    + (errOut.length ? ' stderr=' + JSON.stringify(errOut.join('').trim().slice(0, 80)) : ''));
  return { exitCode, lines, tools, stderr: errOut.join('') };
}

(async () => {
  console.log('=== 对照 A：exposed 缺省（无 mcpServer 节）→ 应正常服务 ===');
  let a = await runMcpCase('缺省', {});
  ok(!!a.tools && a.tools.tools.length === 6, '缺省 → tools/list 返回 6 工具');
  ok(a.exitCode === null, '缺省 → 未触发 done（进入 stdio 循环）');

  console.log('=== 对照 B：exposed=false → 应拒服务 ===');
  let b = await runMcpCase('false', { mcpServer: { exposed: false } });
  ok(b.exitCode === 3, 'exposed=false → done(3) 非零退出（实际 ' + b.exitCode + '）');
  ok(/拒绝服务/.test(b.stderr), 'stderr 含「拒绝服务」');
  ok(b.lines.filter(Boolean).length === 0, 'exposed=false → 不产生任何响应帧');

  console.log('\n断言：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log(fail === 0 ? '结果：ALL PASS' : '结果：FAIL');
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
