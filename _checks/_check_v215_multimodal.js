// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v215_multimodal.js —— v2.15 M4「多模态：OCR + 文生图」专项门禁
 *
 * 覆盖：
 *   A main.js `ipcMain.handle(` 计数仍 === 38（2 条通道挂 ai-ext/index.js 内 register）
 *   B package.json build.files 白名单含 "ai-ext/**"
 *   C preload.js 暴露 aiOcr / aiImage
 *   D 纯函数真值：endpointOf / imageUrlOf / buildOcrMessages / buildImageBody / parseDataUrl / base64Bytes / 错误文案
 *   E ai-ext 绝不写盘（无 fs.writeFileSync 等写语义）；且无空 catch {}
 *   F **真值单测**（临时配置 + 假 fetch）：ai:ocr vision 消息格式 / 图片过大 / ai:image b64_json 与 url 双路径
 *   G「有牙」自证 ≥ 5 处（原样 PASS / 变异 FAIL）
 *
 * 纪律（沿用 _check_v214_*.js）：纯 Node 可跑、不启 GUI、不联网（fetch 桩替换）；关键否定断言配有牙自证；
 *   收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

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

const MAIN = readSrc('main.js');
const PRE = readSrc('preload.js');
const EXT = readSrc('ai-ext/index.js');
const PKG = readSrc('package.json');

// ============================================================
section('A. main.js ipcMain.handle 计数仍 === 38');
// ============================================================
const handleCount = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
ok(handleCount === 38, 'A1 ★ main.js `ipcMain.handle(` 计数 === 38', 'count=' + handleCount);
hasTeeth('A handle 计数', (src) => (src.match(/ipcMain\.handle\(/g) || []).length === 38,
  MAIN, MAIN + "\nipcMain.handle('evil:new', () => {});\n");
ok(EXT.indexOf("ipcMain.handle('ai:ocr'") >= 0 && EXT.indexOf("ipcMain.handle('ai:image'") >= 0,
  'A2 ai-ext/index.js 注册 ai:ocr + ai:image 两通道');
ok(MAIN.indexOf("ipcMain.handle('ai:ocr'") < 0 && MAIN.indexOf("ipcMain.handle('ai:image'") < 0,
  'A3 反向：main.js 内无 ai:ocr / ai:image（通道未污染 main.js）');
ok(/require\('\.\/ai-ext\/index'\)\.register\(ipcMain/.test(MAIN), 'A4 main.js 挂载 require("./ai-ext/index").register(ipcMain, …)');
ok(MAIN.indexOf('ai-ext 模块已挂载（2 通道）') >= 0, 'A5 挂载成功 diag 文案存在');
ok(MAIN.indexOf('ai-ext 模块挂载失败（OCR/文生图不可用）') >= 0, 'A6 挂载失败 diag 文案（降级，不阻塞）');

// ============================================================
section('B. package.json build.files 含 "ai-ext/**"');
// ============================================================
let PKGJ = null;
try { PKGJ = JSON.parse(PKG); } catch (_) { PKGJ = null; }
ok(((PKGJ && PKGJ.build && PKGJ.build.files) || []).indexOf('ai-ext/**') >= 0, 'B1 ★ build.files 含 "ai-ext/**"');
hasTeeth('B build.files 白名单', (src) => {
  let j = null; try { j = JSON.parse(src); } catch (_) { return false; }
  return ((j.build && j.build.files) || []).indexOf('ai-ext/**') >= 0;
}, PKG, PKG.replace('"ai-ext/**",', ''));

// ============================================================
section('C. preload.js 暴露 2 方法');
// ============================================================
ok(/aiOcr:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('ai:ocr',\s*args\)/.test(PRE), 'C1 preload.aiOcr → ai:ocr（args 透传）');
ok(/aiImage:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('ai:image',\s*args\)/.test(PRE), 'C2 preload.aiImage → ai:image（args 透传）');
hasTeeth('C preload aiOcr 透传', (src) =>
  /aiOcr:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('ai:ocr',\s*args\)/.test(src),
  PRE, PRE.replace("aiOcr: (args) => ipcRenderer.invoke('ai:ocr', args)", ''));

// ============================================================
section('D. 纯函数真值');
// ============================================================
let M = null;
try { M = require(path.join(__dirname, '..', 'ai-ext/index')); } catch (_) { M = null; }
ok(!!M, 'D0 成功 require ai-ext/index');
if (M) {
  ok(M.endpointOf('https://api.openai.com') === 'https://api.openai.com/v1/chat/completions',
    'D1 endpointOf 裸域名 → 补 /v1/chat/completions');
  ok(M.endpointOf('http://localhost:11434/v1') === 'http://localhost:11434/v1/chat/completions',
    'D2 endpointOf 带 /v1 → 补 /chat/completions');
  ok(M.imageUrlOf('https://api.openai.com') === 'https://api.openai.com/v1/images/generations',
    'D3 ★ imageUrlOf 裸域名 → /v1/images/generations');
  ok(M.imageUrlOf('https://api.openai.com/v1') === 'https://api.openai.com/v1/images/generations',
    'D4 ★ imageUrlOf 带 /v1 → /images/generations');
  ok(M.imageUrlOf('https://api.openai.com/v1/images/generations') === 'https://api.openai.com/v1/images/generations',
    'D5 imageUrlOf 完整端点 → 原样');

  const msgs = M.buildOcrMessages('data:image/png;base64,AAAA');
  ok(Array.isArray(msgs) && msgs.length === 1 && msgs[0].role === 'user' && Array.isArray(msgs[0].content)
    && msgs[0].content.length === 2
    && msgs[0].content[0].type === 'text' && typeof msgs[0].content[0].text === 'string'
    && msgs[0].content[1].type === 'image_url'
    && msgs[0].content[1].image_url.url === 'data:image/png;base64,AAAA',
    'D6 ★★ buildOcrMessages：vision 消息格式（text + image_url.url）正确');
  ok(/不要翻译、不要解释、不要包裹代码围栏/.test(M.buildOcrMessages('x')[0].content[0].text),
    'D7 OCR 指令文案含「不要翻译/不要解释/不要包裹代码围栏」');

  const body = M.buildImageBody('dall-e-3', '一只猫');
  ok(body.model === 'dall-e-3' && body.prompt === '一只猫' && body.n === 1 && body.size === '1024x1024',
    'D8 ★★ buildImageBody：{model,prompt,n:1,size:1024x1024}');

  ok(M.IMAGE_MAX_BYTES === 4 * 1024 * 1024, 'D9 IMAGE_MAX_BYTES === 4MB');
  ok(M.parseDataUrl('data:image/png;base64,AAAA').bytes === 3, 'D10 parseDataUrl 体积 = 3（AAAA→3字节）');
  ok(M.parseDataUrl('data:image/png;base64,AAA=').bytes === 2 && M.parseDataUrl('data:image/png;base64,AA==').bytes === 1,
    'D11 parseDataUrl 处理 = padding');
  ok(M.parseDataUrl('not-a-dataurl') === null && M.parseDataUrl('data:image/png,AAAA') === null,
    'D12 parseDataUrl 拒非 base64 / 非 dataURL');
  ok(/支持视觉的模型/.test(M.describeOcrHttpError(400, 'vision not supported')),
    'D13 ★ 视觉不支持 → 可读文案含「支持视觉的模型」');
  ok(/文生图/.test(M.describeImageHttpError(404, '')) && /HTTP 500/.test(M.describeImageHttpError(500, 'boom')),
    'D14 ★ 文生图 404 → 可读指引；其余 → HTTP <code>');
}
ok(/a\.libraryId && typeof ctx\.findLib === 'function'/.test(EXT) && /ctx\.findLib\(a\.libraryId\)/.test(EXT),
  'D15 ★ 支持 { libraryId, rel } 定位库（findLib 优先，回落 activeLib）');
hasTeeth('D imageUrlOf 拼 /images/generations', (src) =>
  /'\/images\/generations'/.test(src), EXT, EXT.replace(/\/images\/generations/g, '/image-gen-x'));

// ============================================================
section('E. ai-ext 绝不写盘 + 无空 catch');
// ============================================================
ok(!/fs\.(writeFileSync|writeFile|mkdirSync|appendFileSync|rmSync|unlinkSync|rmdirSync)\b/.test(EXT),
  'E1 ★★ ai-ext/index.js 无任何写盘语义（fs.writeFileSync/mkdirSync/... 皆无）');
hasTeeth('E 绝不写盘（注入写盘即翻红）', (src) =>
  !/fs\.(writeFileSync|writeFile|mkdirSync|appendFileSync|rmSync|unlinkSync|rmdirSync)\b/.test(src),
  EXT, EXT + '\nconst _x = () => fs.writeFileSync("a", "b");\n');
const EMPTY_CATCH = /catch\s*(\([^)]*\))?\s*\{\s*\}/;
ok(!EMPTY_CATCH.test(EXT), 'E2 ★ 无空 catch {}（每个 catch 均 diag 或 return 错误）');
hasTeeth('E 无空 catch（注入空 catch 即翻红）', (src) => !EMPTY_CATCH.test(src),
  EXT, EXT + '\ntry { void 0; } catch {}\n');

// ============================================================
section('F. 真值单测：ai:ocr / ai:image（假 fetch）');
// ============================================================
(async () => {
  let tmp = null;
  try { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v215-mmd-')); } catch (_) { tmp = null; }
  fs.writeFileSync(path.join(tmp, 'ai-config.json'), JSON.stringify({
    provider: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b', keyEncrypted: '', keyAlgo: 'safeStorage',
  }), 'utf-8');
  const handlers = {};
  const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
  // safeJoin 桩：与 main.js 同语义（越出 root 即抛）——否则 F16 越界用例测不出东西
  const safeJoinStub = (root, rel) => {
    const base = path.resolve(root);
    const full = path.resolve(base, rel || '');
    if (full !== base && !full.startsWith(base + path.sep)) throw new Error('路径越界，已拒绝');
    return full;
  };
  let mod = null;
  try { mod = require(path.join(__dirname, '..', 'ai-ext/index')); mod.register(ipcMain, { userDataDir: () => tmp, safeStorage: null, activeLib: () => null, findLib: (id) => (id === 'lib1' ? { id: 'lib1', path: tmp } : null), safeJoin: safeJoinStub, diag: () => {} }); }
  catch (e) { mod = null; }
  ok(!!mod && !!handlers['ai:ocr'] && !!handlers['ai:image'], 'F0 register 后拿到 ai:ocr / ai:image 两 handler');

  const realFetch = global.fetch;
  let calls = [];
  try {
    // F1 视觉不支持 → 可读错误
    global.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: false, status: 400, text: async () => 'vision not supported', json: async () => ({}) }; };
    let r = await handlers['ai:ocr']({}, { dataUrl: 'data:image/png;base64,AAAA' });
    ok(r && r.ok === false && /支持视觉的模型/.test(r.error), 'F1 ★ 视觉不支持 → 可读错误', JSON.stringify(r));

    // F2 正常识别：请求打到 chat/completions，body 为 vision 消息
    calls = [];
    global.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '图片里的文字' } }] }) }; };
    r = await handlers['ai:ocr']({}, { dataUrl: 'data:image/png;base64,AAAA' });
    ok(r && r.ok === true && r.text === '图片里的文字', 'F2 ★★ ai:ocr 正常返回文本', JSON.stringify(r));
    const sent = JSON.parse(calls[0].opts.body);
    ok(calls[0].url === 'http://localhost:11434/v1/chat/completions', 'F3 ★ 请求 URL = endpointOf(baseUrl)', calls[0].url);
    ok(Array.isArray(sent.messages) && sent.messages[0].content[1].type === 'image_url'
      && sent.messages[0].content[1].image_url.url === 'data:image/png;base64,AAAA',
      'F4 ★★ 请求体含 vision image_url 消息');
    ok(!calls[0].opts.headers.Authorization, 'F5 ollama 免 key：请求不带 Authorization');

    // F6 图片过大 → 拒（>4MB）
    const bigB64 = 'A'.repeat(Math.ceil(4 * 1024 * 1024 * 4 / 3) + 8);
    calls = [];
    r = await handlers['ai:ocr']({}, { dataUrl: 'data:image/png;base64,' + bigB64 });
    ok(r && r.ok === false && /图片过大/.test(r.error), 'F6 ★★ 图片 >4MB → 拒（图片过大）', JSON.stringify(r));
    ok(calls.length === 0, 'F7 过大图片根本不发请求', 'calls=' + calls.length);

    // F8 文生图 b64_json 路径
    calls = [];
    global.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200, json: async () => ({ data: [{ b64_json: 'QUJD' }] }) }; };
    r = await handlers['ai:image']({}, { prompt: '一只猫' });
    ok(r && r.ok === true && r.dataUrl === 'data:image/png;base64,QUJD', 'F8 ★★ 文生图 b64_json → dataUrl', JSON.stringify(r));
    ok(calls[0].url === 'http://localhost:11434/v1/images/generations', 'F9 ★★ 文生图端点 = /v1/images/generations', calls[0].url);
    const ibody = JSON.parse(calls[0].opts.body);
    ok(ibody.prompt === '一只猫' && ibody.n === 1 && ibody.size === '1024x1024', 'F10 请求体 {prompt,n:1,size:1024x1024}', JSON.stringify(ibody));

    // F11 文生图 url 路径 → 主进程 fetch 转 base64
    calls = [];
    global.fetch = async (url, opts) => {
      calls.push({ url });
      if (/images\/generations/.test(url)) return { ok: true, status: 200, json: async () => ({ data: [{ url: 'http://img.local/a.png' }] }) };
      return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([65, 66, 67]).buffer, headers: { get: () => 'image/png' } };
    };
    r = await handlers['ai:image']({}, { prompt: '一只狗' });
    ok(r && r.ok === true && r.dataUrl === 'data:image/png;base64,QUJD', 'F11 ★★ 文生图 url → 主进程 fetch 回 base64', JSON.stringify(r));
    ok(calls.length === 2 && /img\.local\/a\.png/.test(calls[1].url), 'F12 第二步真去 fetch 了图片 url', JSON.stringify(calls.map((c) => c.url)));

    // F13 空 prompt → 拒
    global.fetch = async () => { throw new Error('不应被调用'); };
    r = await handlers['ai:image']({}, { prompt: '   ' });
    ok(r && r.ok === false && /请输入图片描述/.test(r.error), 'F13 空 prompt → 拒', JSON.stringify(r));

    // F14 库内图路径 { libraryId, rel } → 读出 dataURL 后走 vision
    fs.writeFileSync(path.join(tmp, 'a.png'), Buffer.from([137, 80, 78, 71]), 'utf-8');
    calls = [];
    global.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'OK' } }] }) }; };
    r = await handlers['ai:ocr']({}, { libraryId: 'lib1', rel: 'a.png' });
    ok(r && r.ok === true && r.text === 'OK', 'F14 ★★ ai:ocr 支持 { libraryId, rel } 读库内图', JSON.stringify(r));
    const mb = JSON.parse(calls[0].opts.body);
    ok(/^data:image\/png;base64,/.test(mb.messages[0].content[1].image_url.url), 'F15 库内图被读成 data:image/png;base64,…');
    // F16 越界 rel → 拒（safeJoin）
    r = await handlers['ai:ocr']({}, { libraryId: 'lib1', rel: '../secret.png' });
    ok(r && r.ok === false && /路径越界/.test(r.error), 'F16 ★ 越界 rel → 拒（路径越界）', JSON.stringify(r));
  } catch (e) {
    ok(false, 'F 真值段抛异常：' + ((e && e.message) || e));
  } finally {
    global.fetch = realFetch;
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  }

  // ============================================================
  console.log('\n============================================');
  console.log('  v2.15 M4 多模态门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处）');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  process.exit(fail === 0 ? 0 : 1);
})();
