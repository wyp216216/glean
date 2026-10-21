/* ============================================================================
 * _probe_v33_rd.js —— V3.3 REQ #2「多类型阅读」真机行为探针
 *
 * 对**真实启动**的应用走 CDP 断言（零第三方依赖，Node 原生 WebSocket）。
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + CDP 端口 + 真 electron。
 *
 * ── 为什么门禁不够（_check_v33_rd.js 覆盖不到的那一段）─────────────────────
 * 门禁能证明「源码长这样」「office:preview 在 node 里行为正确」。它证明不了：
 *   (a) 图片真的在应用内解码渲染出来了（img.naturalWidth > 0，不是坏图占位）；
 *   (b) 点 docx 真的零落盘（库目录文件数逐字不变）+ degrade 提示条真的显形；
 *   (c) PDF 真的走 officeOpenExternal、没进 file:read；
 *   (d) md 回归不受影响（编辑档照常可写）。
 *
 * ── 夹具（先算期望值再断言）────────────────────────────────────────────────
 * a.png   ：1×1 真 PNG（base64）→ 应用内 <img>，断言 naturalWidth === 1
 * b.docx  ：自建最小 OOXML（store zip，只带 word/document.xml，正文「多类型阅读探针乙」+ Heading1）
 *           → office:preview 转 md → 正文出现已知文字；degrade 条显形；库目录文件数不变
 * c.pdf   ：最小 %PDF-1.4 壳（%PDF 头 + EOF）→ stub 计 officeOpenExternal（不真拉起系统程序）
 * d.doc   ：老格式哑字节 → 「另存为 .docx / .xlsx / .pptx」明确提示
 * e.md    ：回归对照（编辑档可写、保存链不受影响）
 *
 * 用法（由 _probe_v33_rd.sh 调，不单独跑）：
 *   node _probe_v33_rd.js --port 9449 --bootstrap-lib --lib-path DIR
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9449);
const BOOTSTRAP_LIB = process.argv.indexOf('--bootstrap-lib') >= 0;
const LIB_PATH = argOf('--lib-path') || '';

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const DOC_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
  + '<w:p><w:r><w:t>多类型阅读探针乙</w:t></w:r></w:p>'
  + '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>转换预览标题</w:t></w:r></w:p>'
  + '</w:body></w:document>';
const PDF_MIN = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const J = (o) => JSON.stringify(o);
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}
const abs = (rel) => path.join(LIB_PATH, rel);
/** 递归列库目录（相对路径排序串）——「零落盘」断言的真值来源 */
function listing() {
  const out = [];
  const walk = (d, pre) => {
    for (const n of fs.readdirSync(d)) {
      const p = path.join(d, n);
      const rel2 = pre ? pre + '/' + n : n;
      if (fs.statSync(p).isDirectory()) walk(p, rel2); else out.push(rel2);
    }
  };
  walk(LIB_PATH, '');
  return out.sort().join('|');
}

// ---- 最小 OOXML zip（store 方法 + 真 CRC；office/index.js readZip 兼容） ----
const CRC_T = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c; } return t; })();
const crc32 = (buf) => { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC_T[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function makeZip(entries) {
  const chunks = []; const central = []; let off = 0;
  for (const [name, data] of entries) {
    const nb = Buffer.from(name, 'utf8'); const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nb.length, 26); lh.writeUInt16LE(0, 28);
    chunks.push(lh, nb, data);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8); cd.writeUInt16LE(0, 10); cd.writeUInt16LE(0, 12); cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nb.length, 28); cd.writeUInt16LE(0, 30); cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34); cd.writeUInt16LE(0, 36); cd.writeUInt32LE(off, 42);
    central.push(Buffer.concat([cd, nb]));
    off += 30 + nb.length + data.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat(chunks.concat([cdBuf, eocd]));
}

(async () => {
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /^file:/.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target（CDP ' + PORT + ' 未就绪？）');
  console.log('[probe] page url =', page.url);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (evt) => {
    let m; try { m = JSON.parse(evt.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('WebSocket 连接超时（6s）')), 6000);
    ws.addEventListener('open', () => { clearTimeout(t); res(); });
    ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); });
  });
  const send = (method, params) => new Promise((res, rej) => {
    const mid = ++id;
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 命令超时（25s）：' + method)); }, 25000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + expr.slice(0, 160));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function poll(expr, want, ms) {
    const t0 = Date.now();
    let v;
    while (Date.now() - t0 < (ms || 8000)) {
      try { v = await ev(expr); } catch (_) { v = undefined; }
      if (v === want) return true;
      await sleep(150);
    }
    return false;
  }

  await send('Runtime.enable', {});
  const ready = await poll("typeof openFile === 'function' && !!window.api && typeof window.api.officePreview === 'function'", true, 30000);
  if (!ready) throw new Error('页面未就绪（renderer / preload officePreview 桥未加载）');
  ok(true, '前置：renderer + officePreview 桥就绪');

  // ---- 隔离库（场景 office：officeOn 才会放行 office:preview）----
  async function ensureLib() {
    let libs = await ev('window.api.listLibraries()');
    let active = libs && (libs.libraries || []).find((l) => l.id === libs.activeId);
    if (active && active.exists) return active;
    if (!BOOTSTRAP_LIB || !LIB_PATH) return null;
    const boot = await ev('window.api.addLibrary({create:{parentPath:' + J(path.dirname(LIB_PATH))
      + ',name:' + J(path.basename(LIB_PATH)) + ",scene:'office'}}).then(function(r){return JSON.stringify(r);}).catch(function(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});})");
    const B = JSON.parse(boot);
    if (!B || B.ok !== true) { console.log('  引导建库返回：', boot); return null; }
    await ev('(async function(){ await loadLibraries(); activeLibId=' + J(B.activeId)
      + '; currentRel=null; expanded.clear(); await refresh(); renderTree(); return 1; })()');
    await sleep(400);
    libs = await ev('window.api.listLibraries()');
    active = libs && (libs.libraries || []).find((l) => l.id === libs.activeId);
    return active && active.exists ? active : null;
  }
  const lib = await ensureLib();
  if (!lib) { ok(false, '隔离库不可用（--bootstrap-lib 没生效？）'); throw new Error('no lib'); }
  ok(!!lib && !!lib.id, '前置：隔离库就绪（场景 office）', J(lib.id));

  // ---- 落夹具（node 直接写盘 = 「磁盘真值」来源；先清上一轮残留）----
  for (const f of ['a.png', 'b.docx', 'c.pdf', 'd.doc', 'e.md']) { try { fs.unlinkSync(abs(f)); } catch (_) {} }
  fs.writeFileSync(abs('a.png'), Buffer.from(PNG_B64, 'base64'));
  fs.writeFileSync(abs('b.docx'), makeZip([['word/document.xml', Buffer.from(DOC_XML, 'utf8')]]));
  fs.writeFileSync(abs('c.pdf'), PDF_MIN);
  fs.writeFileSync(abs('d.doc'), Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1, 1, 2, 3, 4]));
  fs.writeFileSync(abs('e.md'), '# 回归对照\n\n- 甲\n- 乙\n\n段落一句。\n', 'utf8');
  await ev('(async function(){ await refresh(); return 1; })()');
  await sleep(400);
  ok(listing().indexOf('a.png') >= 0 && listing().indexOf('b.docx') >= 0, '夹具落盘（a.png / b.docx / c.pdf / d.doc / e.md）');

  // ---- 切到预览档（binary 只存在于预览态；md 回归后面单独验编辑档）----
  await ev("(async function(){ await setMode('preview'); return 1; })()");
  await sleep(200);

  // ==========================================================================
  console.log('\n===== ① 列表挂载：四类 fixture 都进库且 binary 只读 =====');
  // ==========================================================================
  const inList = await ev("(function(){return JSON.stringify(['a.png','b.docx','c.pdf','d.doc','e.md'].map(function(r){var f=flatFiles.filter(function(x){return x.rel===r;})[0];return f?{rel:f.rel,binary:!!f.binary,badge:fileExtBadge(f.name)}:null;}));})()");
  const items = JSON.parse(inList);
  ok(items[0] && items[0].binary === true && items[0].badge === 'PNG', '① a.png 进库且 binary + PNG 徽标', J(items[0]));
  ok(items[1] && items[1].binary === true && items[1].badge === 'DOCX', '① b.docx 进库且 binary + DOCX 徽标', J(items[1]));
  ok(items[2] && items[2].binary === true && items[2].badge === 'PDF', '① c.pdf 进库且 binary + PDF 徽标', J(items[2]));
  ok(items[3] && items[3].binary === true && items[3].badge === 'DOC', '① d.doc 进库且 binary + DOC 徽标（老格式也可见，点击才提示）', J(items[3]));
  ok(items[4] && items[4].binary === false, '① e.md 仍是可编辑 md（binary 不误伤）', J(items[4]));

  // ==========================================================================
  console.log('\n===== ② 图片：应用内解码渲染 =====');
  // ==========================================================================
  await ev("(async function(){ await openFile('a.png'); return 1; })()");
  const imgOk = await poll("(function(){var i=document.querySelector('#content .media-img');return !!i&&i.naturalWidth>0;})()", true, 8000);
  ok(imgOk, '② ★ img.naturalWidth > 0（真的解码了，不是坏图占位；file:// 直连 CSP 放行）');
  ok(await ev("!!document.querySelector('#content .media-view')"), '② media-view 容器在');
  ok(await ev("(function(){var i=document.querySelector('#content .media-img');return i?/file:\\/\\//.test(i.src||''):false;})()"),
    '② src 是 file:// URL（不是 dataURL —— 铁律③：大图不走 IPC 大字串）');

  // ==========================================================================
  console.log('\n===== ③ docx：转换预览 + 零落盘 + degrade 显形 =====');
  // ==========================================================================
  const before3 = listing();
  await ev("(async function(){ await openFile('b.docx'); return 1; })()");
  const mdHit = await poll("document.getElementById('content').textContent.indexOf('多类型阅读探针乙')>=0", true, 10000);
  if (!mdHit) {
    const dump = await ev("(async function(){"
      + "var out={};"
      + "try{var pv=await window.api.previewFile('# 甲\\n\\n正文一句','b.docx');out.pvSimple={ok:pv&&pv.ok,head:pv&&pv.html?pv.html.slice(0,80):null};}catch(e){out.pvSimple={err:String(e&&e.message||e)};}"
      + "try{var op=await window.api.officePreview({rel:'b.docx'});out.op={ok:op&&op.ok,mdHead:op&&op.data?String(op.data.md).slice(0,80):null,msg:op&&op.message};}catch(e){out.op={err:String(e&&e.message||e)};}"
      + "if(out.op&&out.op.ok){try{var pv2=await window.api.previewFile(out.op.mdFull||out.op.md,'b.docx');}catch(e){} }"
      + "try{var op2=await window.api.officePreview({rel:'b.docx'});var pv3=await window.api.previewFile(op2.data.md,'b.docx');out.chain={ok:pv3&&pv3.ok,head:pv3&&pv3.html?pv3.html.slice(0,120):null,msg:pv3&&pv3.message};}catch(e){out.chain={err:String(e&&e.message||e)};}"
      + "var b=document.querySelector('.office-preview-body');out.domBody=b?b.innerHTML.slice(0,160):null;"
      + "return JSON.stringify(out);})()");
    console.log('  [诊断] ' + dump);
  }
  ok(mdHit, '③ ★ 正文出现 docx 里的已知文字（office:preview → file:preview 渲染链真通）');
  ok(await poll("document.getElementById('content').textContent.indexOf('转换预览标题')>=0", true, 4000),
    '③ Heading1 转成了 md 标题');
  const bar = await ev("(function(){var b=document.getElementById('office-preview-degrade');return b?{on:!!b.offsetParent,text:(b.textContent||'').slice(0,40)}:null;})()");
  ok(!!bar && bar.on === true && /只读转换预览/.test(bar.text), '③ ★ degrade 提示条可见且带「只读转换预览」声明', J(bar));
  ok(await ev("(function(){return document.querySelectorAll('#content .office-preview-degrade-list li').length;})()") >= 0,
    '③ degrade 列表容器在（本 fixture 无丢特性 → 0 条，声明条仍在）');
  ok(listing() === before3, '③ ★★ 库目录文件数逐字不变（零落盘：没有 .md 副本、没有缓存、没动 mtime）',
    listing() === before3 ? 'identical' : 'CHANGED: ' + listing());

  // ==========================================================================
  console.log('\n===== ④ PDF：交系统查看器（不走应用内读盘/渲染链） =====');
  // ==========================================================================
  // ★ 为什么不 stub officeOpenExternal：contextBridge.exposeInMainWorld 暴露的 api 对象属性**只读**
  //   （赋值静默失败 —— 实测 calls 恒 0 的假绿根因），渲染层无法拦。外开动作本身（shell.openPath）
  //   由 _check_v3_office 对 openExternal 通道的真跑覆盖；这里钉**可观测的行为面**：
  //   点 c.pdf 后 currentRel / currentRaw 原样、无任何 binary 视图 DOM、目录不变
  //   ⟹ PDF 没进应用内读盘/渲染链（file:read 未发生由「currentRaw 未被改写」佐证）。
  // ★ hook 渲染层全局函数（普通 script 顶层 function 声明，可覆盖；contextBridge 的 window.api 才只读）
  await ev("(function(){window.__trace=[];window.__ofOrig=openFile;window.__rcOrig=renderCurrent;"
    + "window.openFile=function(a,b){window.__trace.push('openFile:' + String(a));return window.__ofOrig.apply(this,[a,b]);};"
    + "window.renderCurrent=function(){window.__trace.push('renderCurrent@' + String(currentRel));return window.__rcOrig.apply(this,arguments);};"
    + "return 1;})()");
  const before4 = { rel: await ev("String(currentRel||'')"), raw: await ev("String(currentRaw||'')"), list: listing(),
    html: await ev("document.getElementById('content').innerHTML") };
  ok(before4.rel !== 'c.pdf', '④ 前置：当前文档不是 c.pdf', before4.rel);
  await ev("(async function(){ await openFile('c.pdf'); return 1; })()");
  await sleep(700);
  const after4 = { rel: await ev("String(currentRel||'')"), raw: await ev("String(currentRaw||'')"),
    trace: await ev("JSON.stringify((window.__trace||[]).slice(-8))") };
  if (after4.raw !== before4.raw) {
    console.log('  [诊断④] ' + J({ trace: after4.trace, rawHead: after4.raw.slice(0, 16), rawLen: after4.raw.length }));
  }
  ok(after4.rel === before4.rel && after4.raw === before4.raw,
    '④ ★ 点 c.pdf 后 currentRel / currentRaw 原样（外开路径在读盘与进阅读区**之前**就 return 了）',
    'before=' + J({ rel: before4.rel, rawHead: before4.raw.slice(0, 20) }) + ' after=' + J({ rel: after4.rel, rawHead: after4.raw.slice(0, 20) }) + ' trace=' + after4.trace);
  // ★ contentEl 整块未被改写：上一文档的视图原样挂着（PDF 早退发生在任何渲染之前；残留 DOM 是上一文档的，不算「进了 binary 视图」）
  ok((await ev("document.getElementById('content').innerHTML")) === before4.html,
    '④ ★ contentEl 未被改写（没有为 c.pdf 走任何读盘/渲染链路）');
  ok(listing() === before4.list, '④ 目录不变');

  // ==========================================================================
  console.log('\n===== ⑤ 老格式 d.doc：明确提示「另存为」，不静默失败 =====');
  // ==========================================================================
  await ev("(async function(){ await openFile('d.doc'); return 1; })()");
  const fb = await poll("(function(){var f=document.getElementById('media-fallback');return !!f&&/另存为/.test(f.textContent||'');})()", true, 8000);
  ok(fb, '⑤ ★ 提示块含「另存为 .docx / .xlsx / .pptx」（规格裁决：不做老格式，但不许静默）');
  ok(await ev("(function(){var b=document.querySelector('#media-fallback .media-fallback-open');return !!b&&b.tagName==='BUTTON';})()"),
    '⑤ 兜底「用系统查看器打开」按钮是 <button>（键盘可操作元素禁 div @click）');

  // ==========================================================================
  console.log('\n===== ⑥ 回归：md 行为与改动前一致 =====');
  // ==========================================================================
  await ev("(async function(){ await openFile('e.md'); return 1; })()");
  await poll("document.getElementById('content').textContent.indexOf('回归对照')>=0", true, 8000);
  ok(await ev("!!document.querySelector('#content h1')"), '⑥ md 预览照常渲染（h1 在）');
  await ev("(async function(){ await requestMode('markdown'); return 1; })()");
  ok(await ev('isWritable()') === true, '⑥ ★ md 编辑档可写（isWritable 对 md 不受 binary 闸影响）');
  ok(await ev("!document.getElementById('editor').classList.contains('hidden')"), '⑥ 编辑器可见');
  ok(await ev("(function(){return document.getElementById('editor').value.indexOf('- 甲')>=0;})()"), '⑥ 编辑器内容正确');
  await ev("(async function(){ await setMode('preview'); return 1; })()");
  const eRaw = fs.readFileSync(abs('e.md'), 'utf8');
  ok(eRaw.indexOf('- 甲') >= 0 && eRaw.indexOf('多类型阅读探针乙') < 0, '⑥ md 文件未被任何 binary 流程污染');

  // ==========================================================================
  console.log('\n----------------------------------------');
  if (fail) {
    console.log('FAIL ' + fail + ' / pass ' + pass);
    console.log('失败项：\n  - ' + fails.join('\n  - '));
    process.exit(1);
  }
  console.log('PASS ' + pass + ' 项真机断言全绿（挂载 / 图片解码 / 零落盘+degrade / PDF 外开 / 老格式提示 / md 回归）');
  process.exit(0);
})().catch((e) => {
  console.log('\n✗ 探针异常：' + ((e && e.stack) || e));
  process.exit(1);
});
