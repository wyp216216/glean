/* v2.4 功能自检：markmap 转换 / MCP 协议 / CLI / diary 解析 / wiki 解析 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

(async () => {
  console.log('--- F2 markmap transform（node 模拟浏览器 globals）---');
  {
    const sandbox = {
      window: {},
      document: { createElement: () => ({ setAttribute() {}, appendChild() {}, style: {} }), head: { appendChild() {} } },
      navigator: { userAgent: 'node' },
      console,
      setTimeout, clearTimeout,
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    for (const f of ['lib/markmap/markmap-lib.js']) {
      vm.runInContext(fs.readFileSync(f, 'utf8'), sandbox, { filename: f });
    }
    const mm = sandbox.markmap;
    ok(!!mm && !!mm.Transformer, 'markmap-lib IIFE 挂载 window.markmap.Transformer');
    const t = new mm.Transformer([]); // 与 renderer 一致：空插件集（katex/prism 会走 CDN）
    const { root } = t.transform('# 标题\n## 一级\n- 甲\n- 乙\n## 二级\n\n[[减肥笔记]]\n\n```js\nconst a=1;\n```\n');
    ok(root && root.children && root.children.length === 2, 'transform 出 2 个二级节点');
    const texts = JSON.stringify(root);
    ok(texts.includes('&#x7532;') && texts.includes('&#x4e59;'), '列表叶子在树中（实体编码）');
  }

  console.log('--- F3/F4 MCP + CLI（临时库）---');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-mcp-test-'));
  // 日期动态化：CLI diary --append 走 todayISO()，写死日期会随跨天失败（自身脆弱，非产品缺陷）
  const _p2 = (n) => String(n).padStart(2, '0');
  const _now = new Date();
  const TODAY = _now.getFullYear() + '-' + _p2(_now.getMonth() + 1) + '-' + _p2(_now.getDate());
  const Y = String(_now.getFullYear());
  const YM = Y + '-' + _p2(_now.getMonth() + 1);
  const WD = '日一二三四五六'[_now.getDay()];
  const DAY_DIR = path.join(tmp, '日记', Y, YM);
  const DAY_FILE = path.join(DAY_DIR, TODAY + '.md');
  fs.mkdirSync(DAY_DIR, { recursive: true });
  fs.writeFileSync(path.join(tmp, '减肥笔记.md'), '# 减肥笔记\n\n今天是 ' + TODAY + '，体重打卡。\n');
  fs.writeFileSync(DAY_FILE, '# ' + TODAY + ' 周' + WD + '\n\n## 今日\n\n跑步 5 公里。\n');

  const mcp = require(path.join(__dirname, '..', 'mcp-server.js'));
  let cliExit = null;
  const payload = {
    version: '2.4.0-test',
    activeLib: () => ({ id: 't', name: 'tmp', path: tmp }),
    findLib: () => ({ id: 't', name: 'tmp', path: tmp }),
    settings: {},
    exePath: process.execPath,
    diag: () => {},
    done: (code) => { cliExit = code; },
  };

  // CLI list
  {
    const chunks = [];
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = (s) => { chunks.push(s); return true; };
    mcp.runCli(payload, ['--glean-cli', 'list']);
    process.stdout.write = orig;
    const outTxt = chunks.join('');
    ok(outTxt.includes('减肥笔记.md') && outTxt.includes('日记/' + Y + '/' + YM + '/' + TODAY + '.md'), 'CLI list 列出库内文档（含日记）');
  }
  // CLI search（正文）
  {
    const chunks = [];
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = (s) => { chunks.push(s); return true; };
    mcp.runCli(payload, ['--glean-cli', 'search', '体重打卡']);
    process.stdout.write = orig;
    ok(chunks.join('').includes('减肥笔记.md'), 'CLI search 搜正文命中');
  }
  // CLI diary --append
  {
    const chunks = [];
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = (s) => { chunks.push(s); return true; };
    mcp.runCli(payload, ['--glean-cli', 'diary', '--append', '晚间复盘：无糖奶茶']);
    process.stdout.write = orig;
    const diary = fs.readFileSync(DAY_FILE, 'utf-8');
    ok(diary.includes('无糖奶茶') && diary.includes('记录'), 'CLI diary --append 只追加不覆盖');
    ok(diary.includes('跑步 5 公里'), '原有内容未被破坏');
  }
  // CLI read 按标题寻址
  {
    const chunks = [];
    const orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = (s) => { chunks.push(s); return true; };
    mcp.runCli(payload, ['--glean-cli', 'read', '减肥笔记']);
    process.stdout.write = orig;
    ok(chunks.join('').includes('体重打卡'), 'CLI read 按标题寻址');
  }

  // MCP 协议：initialize / tools/list / tools/call（io 注入，不动真实 stdio）
  {
    const { PassThrough } = require('stream');
    const fakeIn = new PassThrough();
    const outChunks = [];
    const fakeOut = { write: (s) => { outChunks.push(s); return true; } };
    mcp.runMcp(Object.assign({}, payload, { stdin: fakeIn, stdout: fakeOut }));
    const send = (o) => fakeIn.write(JSON.stringify(o) + '\n');
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_diary', arguments: {} } });
    send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'append_diary', arguments: { content: 'AI 记录测试' } } });
    await new Promise((r) => setTimeout(r, 300));
    const lines = outChunks.join('').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } });
    const r1 = lines.find((l) => l && l.id === 1);
    const r2 = lines.find((l) => l && l.id === 2);
    const r3 = lines.find((l) => l && l.id === 3);
    const r4 = lines.find((l) => l && l.id === 4);
    ok(r1 && r1.result && r1.result.serverInfo && r1.result.serverInfo.name === 'glean', 'initialize 握手');
    // v3.0 批 8c（REQ-2401）：工具集 6 → 7（新增 meeting_extract_actions，第二个只追加写入口）
    // v3.0 批 9b-2（REQ-2507）：工具集 7 → 8（新增 storyboard_generate，分镜卡 → 平台提示词编译器）
    // v3.38.0（M5.59）：工具集 8 → 10（+reading_progress_get/set，MCP 阅读进度读/置）
    // v3.42.0（M5.63）：工具集 10 → 11（+marks_list，MCP 划线库）
    // v3.63.0（需求池 #21 遗留②）：工具集 11 → 12（+unresolved_links，断链只读清单）
    // v3.75.0（需求池 #3 剩余①）：工具集 12 → 13（+orphan_docs，孤岛只读清单）
    // v3.81.0（需求池 #3 剩余②）：工具集 13 → 14（+backlinks，反链只读清单）
    // v3.86.0（需求池 #3 补充候选收尾）：工具集 14 → 15（+append_section，标题小节追加）
    ok(r2 && r2.result && r2.result.tools && r2.result.tools.length === 15, 'tools/list 返回 15 个工具'
      + '（批 8c +meeting / 批 9b-2 +storyboard / v3.38.0 +reading_progress 两只 / v3.42.0 +marks_list / v3.63.0 +unresolved_links / v3.75.0 +orphan_docs / v3.81.0 +backlinks / v3.86.0 +append_section）');
    ok(r2 && r2.result && r2.result.tools && r2.result.tools.some((t) => t.name === 'reading_progress_get')
      && r2.result.tools.some((t) => t.name === 'reading_progress_set'), 'tools/list 含 reading_progress_get/set');
    ok(r3 && r3.result && JSON.stringify(r3.result).includes(TODAY + '.md'), 'tools/call list_diary');
    ok(r4 && r4.result && JSON.stringify(r4.result).includes('已追加'), 'tools/call append_diary');
  }

  console.log('==================================================================');
  console.log('断言：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log(fail === 0 ? '结果：ALL PASS' : '结果：FAIL');
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
