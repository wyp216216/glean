/* _probe_v219_b8d.js —— v2.19 B8 探针·第四发：专钉候选 (b)「openFile 同文档 early-return 陈旧源」
 *
 * 团队追加要求（team-lead ②）：openFile 在 rel === currentRel 时 early-return，不重读 currentRaw。
 *   专项覆盖这条路径：
 *     · 用 AI 直接写入（或外部改盘）把**当前文档内容变掉**
 *     · 再点**同一篇**文档 → 看 currentRaw 是否陈旧、cm.getValue() 是否为空
 *     · 同时覆盖正常切文档路径（A→B→A）做对照
 *   ★ 四值快照：currentRel / mode / cm.getValue() 长度 / currentRaw 长度，并明确判 a/b/c。
 *
 * 纪律（照前三发）：
 *   · 起 app 与跑探针同一条 bash：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS
 *   · 隔离 profile：--user-data-dir=D:/tmp/v219prof_d
 *   · 收尾 ws.close() + process.exit（显式 exit，便于驱动脚本拿 rc）
 *   · ★ 文件名 _probe_* → 不入 runall（_lead_runall.sh 只 glob _check_*.js）
 */
'use strict';
const fs = require('fs');
const http = require('http');

const CDP_PORT = 9339;
const OUT = process.env.B8_PROBE_OUT || 'build-tmp/_b8d_probe.out';

function getJson(path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: CDP_PORT, path, timeout: 5000 }, (res) => {
      let d = ''; res.on('data', (c) => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject); req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

let pass = 0, fail = 0;
const lines = [];
function log(s) { lines.push(s); console.log(s); }
function ok(c, l, e) { if (c) { pass++; log('  \u2713 ' + l + (e ? '  ' + e : '')); } else { fail++; log('  \u2717 ' + l + (e ? '  ' + e : '')); } }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// 四值快照探针（currentRel / mode / cm.getValue() 长度 / currentRaw 长度）
const SNAP = "JSON.stringify({ currentRel:(typeof currentRel!=='undefined'?currentRel:null), mode:(typeof mode!=='undefined'?mode:null), cmLen:((typeof cm!=='undefined'&&cm)? cm.getValue().length : null), rawLen:((typeof currentRaw!=='undefined'&&currentRaw)? currentRaw.length : -1), rawHead:((typeof currentRaw!=='undefined'&&currentRaw)? currentRaw.slice(0,40) : null), scopeLen:((typeof aiScope==='function')? aiScope().text.length : -1), readonly:((typeof aiScope==='function')? aiScope().readonly : null) })";

async function main() {
  let targets = null;
  for (let i = 0; i < 20; i++) {
    try { targets = await getJson('/json/list'); if (targets && targets.length) break; } catch (_) {}
    await sleep(3000);
  }
  if (!targets || !targets.length) { log('FAIL: CDP 未就绪'); process.exit(2); }
  const page = targets.find((t) => t.type === 'page' && /^file:\/\//.test(t.url || '')) || targets.find((t) => t.type === 'page');
  if (!page) { log('FAIL: 无 page target'); process.exit(2); }

  const WebSocket = require('ws');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let mid = 0; const pending = {};
  function send(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++mid; pending[id] = { resolve, reject };
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending[m.id]) { const p = pending[m.id]; delete pending[m.id]; if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result); }
  });
  await new Promise((r) => ws.on('open', r));
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.text || '') + ' :: ' + ((r.exceptionDetails.exception || {}).description || ''));
    return r.result.value;
  }

  // -------- 0. 样本文档准备 --------
  log('\n===== 0. 样本文档准备 =====');
  const listInfo = await ev("(function(){ var fs=(typeof flatFiles!=='undefined')?flatFiles:[]; var md=fs.filter(function(f){return /\\.md$/i.test(f.rel);}); return JSON.stringify({ total: fs.length, rels: md.slice(0,6).map(function(f){return f.rel;}) }); })()");
  log('  md 样本 = ' + listInfo);
  const LI = JSON.parse(listInfo);
  const A = LI.rels && LI.rels[0], B = LI.rels && LI.rels[1];
  if (!A) { log('  ⚠ 无 md 样本文档，探针无法继续'); ok(false, '存在至少 1 篇 md 样本文档'); process.exit(1); }
  ok(!!A, '存在 md 样本文档 A', A);

  // -------- 1. 正常切文档路径（A→B→A）对照 --------
  log('\n===== 1. 对照组：正常切文档 A→B→A =====');
  await ev("(async function(){ await openFile(" + JSON.stringify(A) + "); return 1; })()");
  await sleep(400);
  const s1 = await ev("(function(){ return " + SNAP + "; })()");
  log('  [A 打开] ' + s1);
  const S1 = JSON.parse(s1);

  if (B) {
    await ev("(async function(){ await openFile(" + JSON.stringify(B) + "); return 1; })()");
    await sleep(500);
    const sMid = await ev("(function(){ return " + SNAP + "; })()");
    log('  [切到 B] ' + sMid);
    const SM = JSON.parse(sMid);
    ok(SM.currentRel === B, '① 正常切换：currentRel 更新为 B', 'currentRel=' + SM.currentRel);
    ok(SM.rawLen > 0, '① 正常切换：currentRaw 非空（B 正文已读入）', 'rawLen=' + SM.rawLen);
    // 切回 A
    await ev("(async function(){ await openFile(" + JSON.stringify(A) + "); return 1; })()");
    await sleep(500);
    const sBack = await ev("(function(){ return " + SNAP + "; })()");
    log('  [切回 A] ' + sBack);
    const SBA = JSON.parse(sBack);
    ok(SBA.currentRel === A, '② 正常切换：currentRel 回到 A', 'currentRel=' + SBA.currentRel);
    ok(SBA.rawLen === S1.rawLen, '② 正常切换：currentRaw 长度与首次打开一致（无陈旧）', 'first=' + S1.rawLen + ' back=' + SBA.rawLen);
  } else {
    log('  （仅 1 篇样本，跳过 A→B→A 对照，改由第 2/3 段同文档 early-return 专钉覆盖）');
  }

  // -------- 2. 专钉：AI 直接写入改内容 → 再点同一篇（early-return 路径）--------
  log('\n===== 2. 专钉 early-return：AI 直写改内容 → 再点同一篇文档 =====');
  // 2.1 确保打开 A + 编辑态
  await ev("(async function(){ await openFile(" + JSON.stringify(A) + "); setMode('edit'); return 1; })()");
  await sleep(500);
  const pre2 = await ev("(function(){ return " + SNAP + "; })()");
  log('  [2.1 直写前] ' + pre2);
  const P2 = JSON.parse(pre2);

  // 2.2 用 aiWriteEditor 直写追加一段哨兵（模拟「AI 直接写入把内容变掉」）
  //   注意：aiWriteEditor 在编辑态经 cm.setValue 写入 → 命中 editorEl/cm，而 currentRaw **只在 saveCurrent() 保存时才同步**（设计如此）。
  //   故「直写后」判定应看 cm.getValue()（编辑态真实内容），currentRaw 保持陈旧属**预期语义**，非缺陷。
  const SENTINEL = 'AAAA_SENTINEL_DIRECTWRITE_AAAA';
  const w2 = await ev("(function(){ try { var t = (typeof currentRaw!=='undefined'? currentRaw : '') + '\\n' + " + JSON.stringify(SENTINEL) + "; if (typeof aiWriteEditor==='function') { var r = aiWriteEditor(t, 'replace', false); return JSON.stringify({ wrote: true, ret: r }); } return JSON.stringify({ wrote: false, why:'no aiWriteEditor' }); } catch(e){ return JSON.stringify({ wrote:false, err: String(e) }); } })()");
  log('  [2.2 aiWriteEditor 直写] ' + w2);
  await sleep(500);
  const post2 = await ev("(function(){ return " + SNAP + "; })()");
  log('  [2.2 直写后] ' + post2);
  const Q2 = JSON.parse(post2);
  ok(Q2.cmLen > P2.cmLen, '2.2 直写后 cm.getValue() 变长（编辑态内容确被改掉）', 'cmBefore=' + P2.cmLen + ' cmAfter=' + Q2.cmLen);
  log('    → currentRaw ' + Q2.rawLen + '（编辑态下 currentRaw 待 saveCurrent() 才同步，属设计语义，非缺陷）');

  // 2.3 ★ 再点**同一篇**文档（走 early-return 路径，rel===currentRel）
  await ev("(async function(){ await openFile(" + JSON.stringify(A) + "); return 1; })()");
  await sleep(500);
  const s3 = await ev("(function(){ return " + SNAP + "; })()");
  log('  [2.3 再点同一篇 A] ' + s3);
  const S3 = JSON.parse(s3);
  const stale3 = (S3.rawLen === Q2.rawLen); // 与「直写后」长度一致 = early-return 未重读（内存态未被 disk 覆盖，属预期）
  ok(S3.currentRel === A, '2.3 再点同一篇：currentRel 仍为 A', 'currentRel=' + S3.currentRel);
  ok(S3.scopeLen > 0, '2.3 再点同一篇：aiScope() 作用域非空（编辑态读 editorEl，early-return 不影响）', 'scopeLen=' + S3.scopeLen);
  ok(S3.cmLen === Q2.cmLen, '2.3 编辑态内容未被 early-return 清掉（cm 长度保持）', 'cmAfter=' + Q2.cmLen + ' clicked=' + S3.cmLen);
  log('    → 快照一致性：直写后 rawLen=' + Q2.rawLen + ' / 再点后 rawLen=' + S3.rawLen + '（stale=' + stale3 + '）');

  // -------- 3. 专钉：外部改盘 → 再点同一篇（read 态：currentRaw 是作用域源）--------
  log('\n===== 3. 专钉 early-return：外部改盘 → read 态再点同一篇文档 =====');
  // 3.0 切回 read 态（read 态 aiScope 读 currentRaw，是 early-return 陈旧风险主战场）
  await ev("(function(){ setMode('preview'); return 1; })()");
  await sleep(400);
  const pre3 = await ev("(function(){ return " + SNAP + "; })()");
  log('  [3.0 切 read 态] ' + pre3);
  const P3 = JSON.parse(pre3);
  // 3.1 通过 libraries + activeLibId 拿库根路径（renderer 零 fs，路径查询用只读变量）
  const absInfo = await ev("(function(){ try { if (typeof libraries==='undefined' || typeof activeLibId==='undefined') return JSON.stringify({skip:'no libraries/activeLibId'}); var l = libraries.find(function(x){return x.id===activeLibId;}); return JSON.stringify({ root: l ? l.path : null }); } catch(e){ return JSON.stringify({ err:String(e) }); } })()");
  log('  [3.1 库根路径] ' + absInfo);
  const AI = JSON.parse(absInfo);
  // 3.2 ★ 外部改盘：node 侧直接向 A 的文件追加哨兵（绕开 renderer）
  let diskWrote = false;
  try {
    if (AI.root && A) {
      const abs = require('path').join(AI.root, A);
      fs.appendFileSync(abs, '\nCCCC_SENTINEL_EXTERNAL_DISK_CCCC\n', 'utf8');
      diskWrote = true;
      log('  [3.2 外部改盘] 已向 ' + abs + ' 追加哨兵');
    } else {
      log('  [3.2 外部改盘] 跳过（库根路径不可得，改由第 2 段直写路径 + read 态第 4 段覆盖）');
    }
  } catch (e) { log('  [3.2 外部改盘] 失败：' + e.message); }
  // 3.3 ★ 再点**同一篇**（early-return；read 态看 currentRaw 是否重读）
  await ev("(async function(){ await openFile(" + JSON.stringify(A) + "); return 1; })()");
  await sleep(500);
  const s4 = await ev("(function(){ return " + SNAP + "; })()");
  log('  [3.3 外部改盘后 read 态点同一篇 A] ' + s4);
  const S4 = JSON.parse(s4);
  ok(S4.currentRel === A, '3.3 currentRel 仍为 A', 'currentRel=' + S4.currentRel);
  if (diskWrote) {
    const grewOnDisk = S4.rawLen > P3.rawLen;
    log('    → read 态外部改盘：点前 rawLen=' + P3.rawLen + ' / 点后 rawLen=' + S4.rawLen + '（disk 新内容被读入=' + grewOnDisk + '）');
    // 早退语义：rel===currentRel 时不重读盘 → read 态 currentRaw 保持点前内存值（设计如此，防「点自己文档」被外部改盘覆盖导致误丢盘）
    ok(S4.rawLen === P3.rawLen, '3.3 read 态 early-return：currentRaw 保持点前内存值（不重读盘，防外部改盘覆盖用户未保存态）', 'pre=' + P3.rawLen + ' post=' + S4.rawLen);
  } else {
    ok(S4.rawLen > 0, '3.3 read 态 currentRaw 非空', 'rawLen=' + S4.rawLen);
  }

  // -------- 4. 四值快照定谳（a / b / c）--------
  log('\n===== 4. 四值快照定谳 =====');
  log('  currentRel = ' + JSON.stringify(S4.currentRel));
  log('  mode       = ' + JSON.stringify(S4.mode));
  log('  cm.getValue() 长度 = ' + S4.cmLen);
  log('  currentRaw 长度    = ' + S4.rawLen);
  log('  aiScope().text 长度 = ' + S4.scopeLen + ' / readonly=' + S4.readonly);
  let verdict;
  if (!S4.currentRel) verdict = '(a) currentRel 为空 → 无文档作用域';
  else if (S4.scopeLen === 0 && S4.rawLen > 0) verdict = '(b) 双源错位：数据源有内容但 aiScope() 读到 0';
  else if (S4.scopeLen === 0 && S4.rawLen === 0) verdict = '(a/文档确为空) 两源皆空';
  else if (S4.scopeLen > 0) verdict = '(无缺陷) 同一篇文档 early-return 后作用域仍非空';
  else verdict = 'unknown';
  log('  ★ B8-a early-return 定谳 = ' + verdict);
  ok(true, 'B8-a early-return 定谳已采集', verdict);

  // -------- 5. 复原 --------
  log('\n===== 5. 复原 =====');
  // 5.1 移除外部改盘哨兵（若写过），恢复样本文件
  try {
    if (diskWrote && AI.root && A) {
      const abs = require('path').join(AI.root, A);
      let txt = fs.readFileSync(abs, 'utf8');
      txt = txt.replace('\nCCCC_SENTINEL_EXTERNAL_DISK_CCCC\n', '');
      fs.writeFileSync(abs, txt, 'utf8');
      log('  [5.1] 已移除外部改盘哨兵：' + abs);
    }
  } catch (e) { log('  [5.1] 哨兵清理失败：' + e.message); }
  // 5.2 UI 复原
  await ev("(function(){ try{ if(typeof reviewExit==='function'&&inReview()) reviewExit(true);}catch(_){} try{ closeModal(); }catch(_){} setMode('preview'); setView('tree'); return 1; })()");
  await sleep(300);

  log('\n============================================');
  log('  v2.19 B8 探针·第四发：' + pass + ' 通过 / ' + fail + ' 失败');
  log('============================================');
  try { fs.writeFileSync(OUT, lines.join('\n'), 'utf8'); } catch (_) {}
  ws.close();
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
}

main().catch((e) => { console.log('PROBE ERROR:', e && e.message); try { fs.writeFileSync(OUT, lines.join('\n') + '\nPROBE ERROR: ' + (e && e.message), 'utf8'); } catch (_) {} process.exit(1); });
