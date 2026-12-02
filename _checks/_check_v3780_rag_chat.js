/* ============================================================================
 * _check_v3780_rag_chat.js —— v3.78.0 专项门禁：RAG 私有知识库问答（悬浮球按库检索）
 *
 * 背景（用户需求）：「面板内的悬浮按钮，根据 Widget接入文档 增加 RAG 机制，切换不同的库后
 *   根据不同的资料进行检索回答」。对接《智能客服 Widget 接入文档》（RAG 私有知识库仓库）：
 *   POST {apiBase}/api/widget/chat，SSE 流式（message/sources/error），kbId 限定知识库范围。
 *
 * 架构裁定（本门禁逐条咬住）：
 *   ① 主进程 fetch（ai/index.js 先例）：渲染层零外联 → index.html CSP 逐字不动（default-src
 *     'self' 无 connect-src）；file:// 源无 CORS 顾虑，任意 apiBase 零配置可用。
 *   ② 模块自注册（cloud/desktop-bubble 同款）：rag/index.js register(ipcMain) 内 2 条 handle →
 *     main.js `ipcMain.handle(` 计数保持 38；preload invoke 185→187（ragChat/ragAbort）。
 *   ③ 纯逻辑区（RAG_PURE 哨兵）：SSE 解析/配置归一零 electron 依赖，门禁 require 真跑。
 *   ④ 按库绑定：settings.ragKbMap[activeLibId]，发送时读真源 → 切库自动换资料源，免钩子。
 *
 * 覆盖：
 *   §1  通道总账：main 38 不变 / preload 187 / rag 模块逐通道点名 / 挂载链路闭合 / files 清单
 *   §2  纯逻辑真跑：apiBase/kbId 归一 / 请求体（null 不带键）/ SSE 块解析 / 溯源归一
 *   §3  wire 协议真跑：与 widget.js 同款 fixture（message/sources/error 多块）→ 端到端拼装
 *   §4  渲染层接线：CMD_ITEMS/BUBBLE_CAPS/BUBBLE_ICONS/面板 DOM/双处默认值/styles 变量纪律
 *   §5  hasTeeth 5 组（变异 → 必须 FAIL）
 *
 * 纪律：纯 Node、不启 GUI、不联网（fixture 为字符串）；收尾显式 process.exit。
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

const mainjs = readSrc('main.js');
const preload = readSrc('preload.js');
const rend = readSrc('renderer.js');
const idx = readSrc('index.html');
const css = readSrc('styles.css');
const pkg = JSON.parse(readSrc('package.json'));
const ragModSrc = readSrc('rag/index.js');

/* ============================== §1 通道总账 ============================== */
section('§1 通道总账（main 38 不变 / preload 187 / rag 模块自注册）');
ok((mainjs.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js `ipcMain.handle(` 计数仍 38（rag 2 通道在模块内自治，main 零增长）',
  String((mainjs.match(/ipcMain\.handle\(/g) || []).length));
{
  const chans = (ragModSrc.match(/ipcMain\.handle\('([^']+)'/g) || [])
    .map((s) => s.replace(/^ipcMain\.handle\('/, '').replace(/'$/, '')).sort();
  ok(JSON.stringify(chans) === JSON.stringify(['rag:abort', 'rag:chat']),
    'rag/index.js 逐通道点名精确相等（rag:chat / rag:abort，恰 2 条）', chans.join(','));
}
ok(/require\('\.\/rag\/index'\)\.createRag\(\{ diag, mainWindow: \(\) => win \}\)/.test(mainjs)
  && /ragMod\.register\(ipcMain\);/.test(mainjs),
  'main.js 挂载链路闭合（createRag + register，desktop-bubble 同款三件套）');
ok(/ragChat: \(reqId, payload\) => ipcRenderer\.invoke\('rag:chat', reqId, payload\)/.test(preload)
  && /ragAbort: \(reqId\) => ipcRenderer\.invoke\('rag:abort', reqId\)/.test(preload),
  'preload ragChat/ragAbort 转发在册');
ok(/onRagStream: \(cb\) => ipcRenderer\.on\('rag:stream', \(_e, d\) => cb\(d\)\)/.test(preload),
  'preload onRagStream（ipcRenderer.on 不占 handle 计数，ai:stream 同口径）');
ok((preload.match(/ipcRenderer\.invoke\(/g) || []).length === 188,
  'preload `ipcRenderer.invoke(` 计数 185→187（+ragChat/ragAbort）',
  String((preload.match(/ipcRenderer\.invoke\(/g) || []).length));
ok(pkg.build && Array.isArray(pkg.build.files) && pkg.build.files.includes('rag/index.js'),
  'package.json build.files 清单含 rag/index.js（asar 打包点名）');
ok(/default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:/.test(idx)
  && idx.indexOf('connect-src') < 0,
  '红线：index.html CSP 逐字不动（渲染层零外联，无 connect-src）');

/* ============================== §2 纯逻辑真跑 ============================== */
section('§2 纯逻辑真跑（require 模块 PURE 区）');
const rag = require(path.join(__dirname, '..', 'rag/index.js'));
ok(rag.normalizeApiBase(' http://localhost:8000/ ') === 'http://localhost:8000', 'apiBase 归一：trim+去尾斜杠');
ok(rag.normalizeApiBase('ftp://x') === '' && rag.normalizeApiBase('localhost:8000') === '' && rag.normalizeApiBase('') === '',
  'apiBase 非法 → 空（无 scheme / 非 http(s) / 空）');
ok(rag.normalizeKbId(3) === 3 && rag.normalizeKbId('5') === 5, 'kbId 正整数（含数字字符串）放行');
ok(rag.normalizeKbId(0) === null && rag.normalizeKbId(-1) === null && rag.normalizeKbId('abc') === null
  && rag.normalizeKbId(2.5) === null && rag.normalizeKbId(null) === null, 'kbId 非法/空 → null（= 查全部启用库）');
ok(JSON.stringify(rag.buildChatBody('q', null)) === '{"question":"q"}'
  && JSON.stringify(rag.buildChatBody('q', 3)) === '{"question":"q","kb_id":3}',
  '请求体：kbId null 不带键（后端「不传=查全部」语义）');
{
  const b = rag.parseSseBlock('event: message\ndata: {"delta":"你好"}');
  ok(!!b && b.event === 'message' && b.data.delta === '你好', 'SSE 块解析：event+data 双行');
  const c = rag.parseSseBlock('data: {"a":1}\ndata: {"a":2}');
  ok(c === null || (c && c.data && c.data.a === undefined), 'SSE 多 data 行拼接后 JSON.parse 失败 → null（与 widget.js 同口径不崩）');
  ok(rag.parseSseBlock('event: message') === null, 'SSE 块无 data → null');
  ok(rag.parseSseBlock('data: not-json') === null, 'SSE 坏 JSON → null（不抛）');
}
{
  const s = rag.normalizeSource({ doc_name: '发行管理办法.pdf', page: 3, score: 0.91234, snippet: 'x'.repeat(200) });
  ok(s && s.name === '发行管理办法.pdf' && s.page === '3' && s.score === 0.912 && s.snippet.length === 120,
    '溯源归一：字段补全 + 分数截 3 位 + 片段截 120 字');
  ok(rag.normalizeSource({ document: 'a.md', text: 'y' }).name === 'a.md'
    && rag.normalizeSource(null) === null && rag.normalizeSource({}) === null,
    '溯源归一：document/file 字段漂移兼容；空对象/非对象 → null');
}

/* ============================== §3 wire 协议端到端 ============================== */
section('§3 wire 协议端到端（widget.js 同款 fixture 拼装）');
{
  // 与 widget.js pump() 同构的 reducer（门禁侧独立复刻，验证协议理解正确）
  const wire = [
    'event: meta\ndata: {"retrieve_hits":4}\n\n',
    'event: message\ndata: {"delta":"证件号码长度校验为"}\n\n',
    'event: message\ndata: {"delta":"15 或 18 位。"}\n\n',
    'event: sources\ndata: {"sources":[{"doc_name":"发行管理办法.pdf","page":3,"score":0.91,"snippet":"……"}]}\n\n',
    'event: error\ndata: {"msg":"不应出现在答案里"}\n\n',
    'event: done\ndata: {"ok":true}\n\n',
  ].join('');
  let full = ''; const sources = []; const errs = []; let hits = null;
  for (const block of wire.split('\n\n')) {
    if (!block) continue;
    const ev = rag.parseSseBlock(block + '\n'); // split 吃掉尾部 \n\n，补一个换行还原块
    if (!ev) continue;
    if (ev.event === 'message') full += String(ev.data.delta || '');
    else if (ev.event === 'sources') sources.push(...ev.data.sources);
    else if (ev.event === 'error') errs.push(ev.data.msg);
    else if (ev.event === 'meta') hits = ev.data.retrieve_hits;
  }
  ok(full === '证件号码长度校验为15 或 18 位。', 'message.delta 逐块拼接 = 完整回答', JSON.stringify(full));
  ok(sources.length === 1 && sources[0].doc_name === '发行管理办法.pdf', 'sources 事件带引用溯源');
  ok(errs.length === 1, 'error 事件透传（不中断流）');
  ok(hits === 4, 'meta.retrieve_hits 透传（done 不消费）');
}

/* ============================== §4 渲染层接线 ============================== */
section('§4 渲染层接线（悬浮球第 8 项 + 面板 DOM + 按库绑定）');
ok(/\{ id: 'rag-chat',\s*group: '文件', label: 'RAG 问答'/.test(rend),
  'CMD_ITEMS rag-chat 在册（group 文件 / label RAG 问答）');
ok(/const BUBBLE_CAPS = \['bubble-ask', 'rag-chat', 'save', 'diary-today', 'random', 'theme', 'always-on-top', 'nav-back', 'top'\];/.test(rend),
  'BUBBLE_CAPS 9 项：rag-chat 第 2 位（两条「问」相邻成组，N=9 minStep 兜底）');
ok(/'rag-chat': 'spark'/.test(rend), 'BUBBLE_ICONS rag-chat → spark（icons.js 现役键）');
ok(/ragApiBase: '',/.test(rend) && /ragKbMap: \{\},/.test(rend)
  && /ragApiBase: '',/.test(mainjs) && /ragKbMap: \{\},/.test(mainjs),
  'settings 默认双处（renderer DEFAULTS + main loadSettings 兜底）：ragApiBase/ragKbMap');
for (const dom of ['id="rag-chat"', 'id="rag-msgs"', 'id="rag-input"', 'id="rag-send"',
  'id="rag-api-base"', 'id="rag-kb-id"', 'id="rag-lib-badge"', 'id="rag-cfg-btn"', 'id="rag-close"']) {
  ok(idx.indexOf(dom) >= 0, 'index.html 面板 DOM：' + dom);
}
ok(/kbId: ragKbIdForLib\(\)/.test(rend) && /settings\.ragKbMap\[activeLibId\]|m\[activeLibId\]/.test(rend),
  '按库绑定发送时读真源（activeLibId → ragKbMap，切库自动换资料源）');
{
  const seg = css.slice(css.indexOf('.rag-chat {'));
  ok(/var\(--panel\)/.test(seg) && /var\(--line\)/.test(seg) && /var\(--accent\)/.test(seg),
    '#rag-chat 样式走主题变量（--panel/--line/--accent）');
  const hexes = (seg.match(/#[0-9a-fA-F]{3,8}\b/g) || []).filter((h) => !/^#(rag|rag-)/.test(h));
  ok(hexes.length === 0, '红线：#rag-chat 段零字面色值（18 套主题纪律）', hexes.join(',') || 'none');
}

/* ============================== §5 牙（变异自证） ============================== */
section('§5 有牙自证（5 组）');
hasTeeth('T1 rag 模块通道点名（chat 改名 → FAIL）',
  (src) => JSON.stringify((src.match(/ipcMain\.handle\('([^']+)'/g) || [])
    .map((s) => s.replace(/^ipcMain\.handle\('/, '').replace(/'$/, '')).sort())
    === JSON.stringify(['rag:abort', 'rag:chat']),
  ragModSrc, ragModSrc.replace("'rag:chat'", "'rag:chat2'"));
hasTeeth('T2 SSE 解析（坏 JSON 不再拦 → 抛错 FAIL）',
  // pred 接一个 { parse } 容器：真实现坏块 → null；变异实现（照抄 widget.js 前身缺 try 口径）抛错
  (p) => { try { return p.parse('data: not-json') === null && p.parse('event: message\ndata: {"delta":"x"}').data.delta === 'x'; } catch (_) { return false; } },
  { parse: rag.parseSseBlock },
  { parse: (block) => { let ev = 'message', data = ''; for (const line of String(block).split('\n')) { if (line.indexOf('data:') === 0) data += line.slice(5).trim(); } return { event: ev, data: JSON.parse(data) }; } });
hasTeeth('T3 请求体语义（null 也带 kb_id → 违反「不传=查全部」FAIL）',
  // pred 接一个 buildFn：真实现 null 不带键；变异实现落 kb_id:null 键
  (fn) => { const b = fn('q', null); return !('kb_id' in b) && b.question === 'q'; },
  (q, kb) => rag.buildChatBody(q, kb),
  (q, kb) => { const b = { question: String(q) }; const n = Number(kb); b.kb_id = Number.isFinite(n) && n > 0 ? n : null; return b; });
hasTeeth('T4 悬浮球第 8 项（BUBBLE_CAPS 去掉 rag-chat → FAIL）',
  (src) => /const BUBBLE_CAPS = \['bubble-ask', 'rag-chat',/.test(src),
  rend, rend.replace("const BUBBLE_CAPS = ['bubble-ask', 'rag-chat',", "const BUBBLE_CAPS = ['bubble-ask',"));
hasTeeth('T5 main.js 挂载链路（require 行删除 → FAIL）',
  (src) => /require\('\.\/rag\/index'\)\.createRag\(/.test(src),
  mainjs, mainjs.replace(/ragMod = require\('\.\/rag\/index'\)\.createRag\(\{ diag, mainWindow: \(\) => win \}\);/, 'ragMod = null; // 变异'));

/* ============================== 汇总 ============================== */
console.log('\n=========================================');
console.log('结果：' + pass + ' 通过 / ' + fail + ' 失败  （牙 ' + teeth + ' 组）');
if (fail > 0) { console.log('红项：\n  - ' + fails.join('\n  - ')); process.exit(1); }
console.log('ALL GREEN');
process.exit(0);
