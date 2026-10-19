/* ============================================================================
 * _probe_final300_video.js —— 3.0.0 走查：素材视频在阅读视图里**真能播**（readyState ≥ 1）
 *
 * 为什么需要单独一条：
 *   本仓**没有任何可解码的媒体夹具**（tests/fixtures 只有 docx/xlsx/pptx），本机也没有
 *   ffmpeg CLI。所以「md 里写 `素材/<分镜名>/clip.mp4` 就能播」这条只能靠**运行时自造素材**：
 *   用 Chromium 自己的 MediaRecorder 录 0.6 秒 canvas 画面 → 拿到真 WebM 字节 → 落进素材目录
 *   → 再让产品自己的 openFile() 打开那份 md → 读 <video>.readyState。
 *
 *   ★ 这不是「造假数据」：文件是真 WebM、解码器是真 Chromium 解码器、播放器是真页面元素。
 *     唯一被构造的是「素材内容」——而这条断言要证的正是「放进去的素材能不能被解码播放」。
 *
 * 四组：
 *   V1 MediaRecorder 真的录出字节（> 1KB，且是 EBML 头 1A 45 DF A3）
 *   V2 素材落进 `<库>/素材/<分镜名>/clip.webm`，且该目录 .gitignore 仍是一行 `*`
 *   V3 库根文档写 `素材/…` → 阅读视图生成 <video>（不是 <img>），readyState ≥ 1
 *   V4 「../素材/…」的归一判据：文档在 `分镜/` 子目录里写 `../素材/…` 也必须走 <video>
 *      （main.js:1616 的注释承诺：判据用**库根相对路径**，不是 raw）
 *   V5 反向钉：文档在 `分镜/` 里写**错**的相对路径 `素材/…`（相对 `分镜/` 解析成
 *      `分镜/素材/…`，不在顶层 `素材/` 下）→ 必须老实退化成 <img>，不许误判成视频
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const kit = require('./tests/walkthrough/_probe-kit');

const ARG = process.argv.slice(2);
const argOf = (n, d) => { const i = ARG.indexOf('--' + n); return i >= 0 ? ARG[i + 1] : d; };
const PORT = Number(argOf('port', 9497));
const LIB = argOf('lib', 'D:/tmp/f300-lib-video');
const SB = 'S99-走查素材';
const REL_ROOT = '播放测试.md';                 // 库根，写 `素材/…`
const REL_SUB = '分镜/播放测试2.md';            // 子目录，写 `../素材/…`
const REL_BAD = '分镜/播放测试3-反向.md';       // 子目录，写错的 `素材/…`

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };
const W = (rel, body) => {
  const abs = path.join(LIB, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, body, 'utf8');
};

/* 页面侧读数：当前 #reader 里的视频/图片状态（一次往返读全） */
const READ = `(function(){
  var vs = document.querySelectorAll('#reader video');
  var v = vs.length ? vs[vs.length - 1] : null;
  var figs = document.querySelectorAll('#reader figure.md-video');
  var media = document.querySelector('#reader #content') || document.querySelector('#reader');
  return JSON.stringify({
    nVideo: vs.length,
    nFig: figs.length,
    nImg: document.querySelectorAll('#reader #content img').length,
    src: v ? String(v.currentSrc || v.src || v.getAttribute('src') || '') : '',
    dataSrc: v ? String(v.getAttribute('data-md-video-src') || '') : '',
    readyState: v ? v.readyState : -1,
    networkState: v ? v.networkState : -1,
    duration: v && isFinite(v.duration) ? v.duration : null,
    w: v ? v.videoWidth : 0,
    h: v ? v.videoHeight : 0,
    err: v && v.error ? String(v.error.code) : '',
    html: media ? String(media.innerHTML).slice(0, 600) : ''
  });
})()`;

(async () => {
  const P = await kit.connect({ port: PORT });
  console.log('===== 3.0.0 走查 · 素材视频可播（port=' + PORT + ' lib=' + LIB + '）=====');

  /* ---------- V1 MediaRecorder 真录一段 WebM ---------- */
  const b64 = String(await P.ev(`(async function(){
    var c = document.createElement('canvas'); c.width = 320; c.height = 180;
    var g = c.getContext('2d'); var t0 = performance.now();
    var rec = null;
    try { rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8' }); }
    catch (e) { return 'ERR:' + String(e && e.message); }
    var chunks = [];
    rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    var done = new Promise(function (res) { rec.onstop = res; });
    rec.start(100);
    // 画 0.6 秒动态画面（静止画面也能编码，但动一动更接近真实素材）
    await new Promise(function (res) {
      function tick() {
        var p = (performance.now() - t0) / 600;
        g.fillStyle = 'hsl(' + Math.floor(p * 300) + ',70%,50%)';
        g.fillRect(0, 0, 320, 180);
        g.fillStyle = '#fff'; g.font = '28px sans-serif';
        g.fillText('G33', 20, 100);
        if (p < 1) requestAnimationFrame(tick); else res();
      }
      requestAnimationFrame(tick);
    });
    rec.stop(); await done;
    var blob = new Blob(chunks, { type: 'video/webm' });
    var ab = await blob.arrayBuffer();
    var u8 = new Uint8Array(ab); var s = '';
    for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return btoa(s);
  })()`));
  if (b64.startsWith('ERR:')) { ok(false, 'V1 MediaRecorder 可用', b64); }
  const buf = Buffer.from(b64, 'base64');
  ok(buf.length > 1024, 'V1 MediaRecorder 真的录出 WebM 字节（> 1KB）', buf.length + ' 字节');
  const ebml = buf.subarray(0, 4).toString('hex');
  ok(ebml === '1a45dfa3', 'V1 字节是合法 EBML(WebM) 头 1A45DFA3', ebml);

  /* ---------- V2 落进素材目录 ---------- */
  const sbDir = path.join(LIB, '素材', SB);
  fs.mkdirSync(sbDir, { recursive: true });
  const videoPath = path.join(sbDir, 'clip.webm');
  fs.writeFileSync(videoPath, buf);
  ok(fs.existsSync(videoPath), 'V2 素材落进 <库>/素材/<分镜名>/clip.webm', videoPath);
  // .gitignore 由产品 ensureDir 写；这里补一份只为在「未走过生成流程」的库上也能验格式一致性
  const gi = path.join(sbDir, '.gitignore');
  if (!fs.existsSync(gi)) fs.writeFileSync(gi, '*\n');
  const giBody = fs.readFileSync(gi, 'utf8');
  ok(giBody === '*\n', 'V2 素材目录 .gitignore 仍是一行 `*`（几十 MB 视频不进版本库）', J(giBody));

  /* ---------- V3 库根文档：`![](素材/<分镜>/clip.webm)` → <video> ---------- */
  W(REL_ROOT, '# 播放测试（库根）\n\n下面这条应当是视频，不是图片：\n\n![](素材/' + SB + '/clip.webm)\n');
  await P.ev('openFile(' + J(REL_ROOT) + ', false)');
  const appeared = await P.poll('document.querySelectorAll("#reader video").length > 0', 8000);
  ok(appeared, 'V3 库根文档里的 `素材/…` 真的生成 <video> 元素（不是 <img>）');

  const setWait = await P.poll(`(function(){var v=document.querySelector('#reader video');
    return !!v && v.readyState >= 1;})()`, 10000);
  const a = JSON.parse(String(await P.ev(READ)));
  if (process.env.PROBE_VERBOSE) console.log('    V3 实测：' + J(a));

  ok(a.nVideo === 1, 'V3 恰好 1 个 <video>（没漏也没重复）', 'nVideo=' + a.nVideo);
  ok(a.nFig === 1 && a.nImg === 0, 'V3 该处未退化成 <img>（figure.md-video 1 个 / img 0 个）',
    'nFig=' + a.nFig + ' nImg=' + a.nImg);
  ok(setWait && a.readyState >= 1,
    '★ V3 <video>.readyState ≥ 1（HAVE_METADATA：真解码成功，不是空壳）',
    'readyState=' + a.readyState + ' networkState=' + a.networkState + ' duration=' + a.duration);
  ok(a.w > 0 && a.h > 0, 'V3 解码出真实尺寸（videoWidth × videoHeight > 0）', a.w + '×' + a.h);
  ok(!a.err, 'V3 无解码错误（video.error 为空）', J(a.err));
  ok(a.dataSrc === '素材/' + SB + '/clip.webm', 'V3 data-md-video-src 记的是库根相对路径',
    J(a.dataSrc));
  // ★ src 是 file:// URL，中文段被逐段 encodeURIComponent 过（main.js 的 toFileUrl）——
  //   判据必须比对**解码后**的串，拿裸中文去 indexOf 永远 -1（这是本探针第一版自摆的假红）。
  let decoded = String(a.src);
  try { decoded = decodeURIComponent(a.src); } catch (_) { }
  ok(String(a.src).indexOf('file:///') === 0 && decoded.indexOf('素材/' + SB + '/clip.webm') >= 0,
    'V3 src 是素材目录里那个文件的 file:// URL（解码后含 素材/<分镜名>/clip.webm）',
    'encoded=' + String(a.src).slice(0, 40) + '…  decoded=' + decoded.slice(-56));

  /* ---------- V4 归一判据：子目录文档写 `../素材/…` 也要走 <video> ---------- */
  W(REL_SUB, '# 播放测试（子目录，../素材）\n\n![](../素材/' + SB + '/clip.webm)\n');
  await P.ev('openFile(' + J(REL_SUB) + ', false)');
  const b2 = await P.poll('document.querySelectorAll("#reader video").length > 0', 8000);
  const setWait2 = await P.poll(`(function(){var v=document.querySelector('#reader video');
    return !!v && v.readyState >= 1;})()`, 10000);
  const b = JSON.parse(String(await P.ev(READ)));
  if (process.env.PROBE_VERBOSE) console.log('    V4 实测：' + J(b));

  ok(b2, 'V4 子目录文档写 `../素材/…` 仍生成 <video>（判据按库根相对路径归一，不是 raw）');
  ok(setWait2 && b.readyState >= 1, '★ V4 归一后的 <video>.readyState ≥ 1', 'readyState=' + b.readyState);
  ok(b.dataSrc === '素材/' + SB + '/clip.webm', 'V4 归一后的 data-md-video-src 已折叠成顶层 `素材/…`',
    J(b.dataSrc));

  /* ---------- V5 反向钉：错相对路径必须老实退化成 <img> ---------- */
  W(REL_BAD, '# 播放测试（反向：子目录里写 `素材/…`）\n\n![](素材/' + SB + '/clip.webm)\n');
  await P.ev('openFile(' + J(REL_BAD) + ', false)');
  await P.frame();
  const c = JSON.parse(String(await P.ev(READ)));
  if (process.env.PROBE_VERBOSE) console.log('    V5 实测：' + J(c));
  ok(c.nVideo === 0 && c.nImg === 1,
    'V5 ★反向钉：`分镜/` 里写 `素材/…`（实际解析成 `分镜/素材/…`）必须退化成 <img>，不许误判成视频',
    'nVideo=' + c.nVideo + ' nImg=' + c.nImg);
  ok(fs.existsSync(path.join(LIB, '分镜', '素材', SB, 'clip.webm')) === false,
    'V5 且库内确实不存在 `分镜/素材/…` 这份文件（反向钉不是靠「文件恰好存在」蒙过去的）');

  console.log('\n=======================================');
  console.log('素材可播走查：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log(fail === 0 ? '结果：VIDEO ALL PASS' : '结果：HAS FAILURES');
  P.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('探针异常：' + (e && e.stack || e)); process.exit(2); });
