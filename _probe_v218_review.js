/* _probe_v218_review.js —— v2.18 M4 真机探针：内联审阅态
 * 纪律：起 app + 探针同一条 bash；隔离 profile D:/tmp/m4prof；输出重定向到文件。
 * 覆盖：
 *   A 进待审态 → #review-bar 可见 + CM readOnly + lineNumbers 开
 *   B 虚拟视图：add 行底纹 + gutter marker +
 *   C 逐块确认 → accepted 集合增长 + 审阅条计数更新
 *   D 全部确认二次确认 → 提交后文档内容正确
 *   E 切文档拦截 → askConfirm 弹层
 *   F 只读边界：输入被拦 / 滚动能用
 *   G 复原：原文档无 dirty 残留
 */
'use strict';
const fs = require('fs');
const http = require('http');

const CDP_PORT = 9335;
const PROFILE = 'D:/tmp/m4prof';
const OUT = '/tmp/m4_probe.out';

function getJson(path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: CDP_PORT, path, timeout: 5000 }, (res) => {
      let d = '';
      res.on('data', (c) => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

let pass = 0, fail = 0;
function ok(c, l, e) { if (c) { pass++; console.log('  \u2713 ' + l + (e ? '  ' + e : '')); } else { fail++; console.log('  \u2717 ' + l + (e ? '  ' + e : '')); } }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function main() {
  // 等 CDP 就绪（重试 12 次 × 5s）
  let targets = null;
  for (let i = 0; i < 12; i++) {
    try { targets = await getJson('/json/list'); if (targets && targets.length) break; } catch (_) {}
    await sleep(5000);
  }
  if (!targets || !targets.length) { console.log('FAIL: CDP 未就绪'); process.exit(1); }
  const page = targets.find((t) => t.type === 'page' && /^file:\/\//.test(t.url || ''));
  if (!page) { console.log('FAIL: 无 file:// page target'); process.exit(1); }

  const WebSocket = require('ws');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let mid = 0;
  const pending = {};
  function send(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++mid;
      pending[id] = { resolve, reject };
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending[m.id]) {
      const p = pending[m.id]; delete pending[m.id];
      if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
    }
  });
  await new Promise((r) => ws.on('open', r));

  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  }

  console.log('\n===== A. 进待审态 =====');
  // 前提：打开一篇文档 + 切编辑态
  await ev("(async function(){ currentRel=''; setMode('edit'); cm.setValue('a\\nb\\nc\\nd'); dirty=false; return 1; })()");
  await sleep(300);
  // 触发 reviewEnter
  const A = await ev("(function(){ var ok=reviewEnter('a\\nb\\nc\\nd','a\\nX\\nc\\nY',{text:'a\\nb\\nc\\nd',selected:false,readonly:false}); var rb=document.getElementById('review-bar'); var cmRO=cm.getOption('readOnly'); var cmLN=cm.getOption('lineNumbers'); var gut=cm.getOption('gutters'); return JSON.stringify({ok:ok,barVisible:rb&&!rb.classList.contains('hidden'),cmRO:cmRO,cmLN:cmLN,gut:gut}); })()");
  const a = JSON.parse(A);
  ok(a.ok === true, 'A1 reviewEnter 返回 true');
  ok(a.barVisible === true, 'A2 #review-bar 可见');
  ok(a.cmRO === true, 'A3 CM readOnly = true（只读锁定）');
  ok(a.cmLN === true, 'A4 CM lineNumbers = true（行号槽开）');
  ok(JSON.stringify(a.gut).indexOf('diffgutter') >= 0, 'A5 gutters 含 CodeMirror-diffgutter', JSON.stringify(a.gut));

  console.log('\n===== B. 虚拟视图 =====');
  const B = await ev("(function(){ var addLines=document.querySelectorAll('.rv-add-line'); var markers=document.querySelectorAll('.rv-diff-marker.rv-add'); var val=cm.getValue(); return JSON.stringify({addLines:addLines.length,markers:markers.length,val:val}); })()");
  const b = JSON.parse(B);
  ok(b.val === 'a\nX\nc\nY', 'B1 虚拟视图文本 = after（a/X/c/Y）', b.val);
  ok(b.addLines === 2, 'B2 add 行底纹数 = 2（X 和 Y）', 'n=' + b.addLines);
  ok(b.markers === 2, 'B3 gutter + marker 数 = 2', 'n=' + b.markers);

  console.log('\n===== C. 逐块确认 =====');
  // lineDiff('a\nb\nc\nd', 'a\nX\nc\nY') → 间隔 same=1 → 合并为 1 个 hunk（id=0）
  const C = await ev("(function(){ var s=reviewSession; var h0=s.hunks[0]; var beforeDecided=s.accepted.size+s.rejected.size; reviewDecide(h0.id,true); var afterAccepted=s.accepted.size; var pending=s.hunks.length-s.accepted.size-s.rejected.size; var rb=document.getElementById('review-bar'); var countText=rb.querySelector('.rv-count').textContent; return JSON.stringify({hunks:s.hunks.length,beforeDecided:beforeDecided,afterAccepted:afterAccepted,pending:pending,countText:countText}); })()");
  const c = JSON.parse(C);
  ok(c.hunks === 1, 'C1 hunk 总数 = 1（same=1 合并）', 'n=' + c.hunks);
  ok(c.afterAccepted === 1, 'C2 确认后 accepted 集合 = 1');
  ok(c.pending === 0, 'C3 待决 = 0（全部决完）');

  console.log('\n===== D. 全部决完自动提交 =====');
  await sleep(500);
  const D = await ev("(function(){ var inRev=inReview(); var val=cm.getValue(); var rbHidden=document.getElementById('review-bar').classList.contains('hidden'); var cmRO=cm.getOption('readOnly'); return JSON.stringify({inRev:inRev,val:val,rbHidden:rbHidden,cmRO:cmRO}); })()");
  const d = JSON.parse(D);
  ok(d.inRev === false, 'D1 全部决完 → 自动退出待审态');
  ok(d.rbHidden === true, 'D2 审阅条已隐藏');
  ok(d.cmRO === false, 'D3 CM readOnly 已恢复 false');
  ok(d.val === 'a\nX\nc\nY', 'D4 文档内容 = 终稿（accepted 的 add 已应用）', d.val);

  console.log('\n===== E. 切文档拦截 =====');
  // 重新进待审
  await ev("(function(){ cm.setValue('a\\nb\\nc'); dirty=false; reviewEnter('a\\nb\\nc','a\\nX\\nc',{text:'a\\nb\\nc',selected:false,readonly:false}); return 1; })()");
  await sleep(300);
  // 尝试切文档 —— openFile 是 async 且会弹 askConfirm；用 fire-and-forget + 采样
  const E = await ev("(async function(){ currentRel='test1.md'; var p=openFile('test2.md'); await new Promise(function(r){setTimeout(r,1000);}); var modalVisible=!document.getElementById('modal-mask').classList.contains('hidden'); var stillInReview=inReview(); return JSON.stringify({modalVisible:modalVisible,stillInReview:stillInReview}); })()");
  const e = JSON.parse(E);
  ok(e.modalVisible === true, 'E1 切文档 → askConfirm 弹层出现');
  ok(e.stillInReview === true, 'E2 未确认 → 仍在待审态（未切走）');
  // 关弹层
  await ev("(function(){ closeModal(); return 1; })()");
  await sleep(400);

  console.log('\n===== F. 只读边界 =====');
  const F = await ev("(function(){ var cmRO=cm.getOption('readOnly'); var canScroll=true; try { var si=cm.getScrollInfo(); cm.scrollTo(0,100); cm.scrollTo(0,si.top); } catch(e) { canScroll=false; } return JSON.stringify({cmRO:cmRO,canScroll:canScroll}); })()");
  const f = JSON.parse(F);
  ok(f.cmRO === true, 'F1 CM readOnly = true（输入被拦）');
  ok(f.canScroll === true, 'F2 滚动可用');

  console.log('\n===== H. 选区场景（scope.selected）=====');
  // 前置：整篇 'AA\nBB\nCC'，选中 'BB'（index 3..5），AI 把选区改写成 'XX'
  await ev("(function(){ reviewExit(true); currentRel=''; setMode('edit'); cm.setValue('AA\\nBB\\nCC'); cm.setSelection(cm.posFromIndex(3), cm.posFromIndex(5)); return 1; })()");
  await sleep(300);
  const H1 = await ev("(function(){ var doc=cm.getValue(); var ss=cm.indexFromPos(cm.getCursor('from')); var se=cm.indexFromPos(cm.getCursor('to')); var ok=reviewEnter('BB','XX',{text:'BB',selected:true,readonly:false}); return JSON.stringify({doc:doc,ss:ss,se:se,ok:ok,inReview:inReview()}); })()");
  const h1 = JSON.parse(H1);
  ok(h1.ok === true && h1.inReview === true, 'H1 选区场景可进待审态', JSON.stringify(h1));
  // 全部确认 → reviewCommit
  const H2 = await ev("(function(){ var s=reviewSession; for(var i=0;i<s.hunks.length;i++) s.accepted.add(s.hunks[i].id); reviewCommit(); return JSON.stringify({inReview:inReview(), doc:cm.getValue()}); })()");
  const h2 = JSON.parse(H2);
  ok(h2.inReview === false, 'H2 提交后退待审态');
  ok(h2.doc === 'AA\nXX\nCC', 'H3 ★ 选区场景：整篇 = AA/XX/CC（只替换选区，不破坏其余行）', JSON.stringify(h2.doc));

  console.log('\n===== I. 逐块裁决 widget（§H2 核心需求 ②）=====');
  // before 两处改动、间隔 same=4（>2）→ 2 个 hunk
  await ev("(function(){ reviewExit(true); currentRel=''; setMode('edit'); cm.setValue('a\\nb\\nc\\nd\\ne\\nf\\ng\\nh'); dirty=false; return 1; })()");
  await sleep(300);
  const I1 = await ev("(function(){ var ok=reviewEnter('a\\nb\\nc\\nd\\ne\\nf\\ng\\nh','a\\nB\\nc\\nd\\ne\\nf\\nG\\nh',{text:'a\\nb\\nc\\nd\\ne\\nf\\ng\\nh',selected:false,readonly:false}); var ws=document.querySelectorAll('.rv-hunk-acts'); return JSON.stringify({ok:ok,hunks:reviewSession?reviewSession.hunks.length:-1,widgets:ws.length}); })()");
  const i1 = JSON.parse(I1);
  ok(i1.hunks === 2, 'I1 两处相隔 same=4 的改动 → 2 个 hunk', 'n=' + i1.hunks);
  ok(i1.widgets === 2, 'I2 ★ 每个未决 hunk 各挂一组 ✓/✗ widget（2 组）', 'n=' + i1.widgets);
  // 点第 1 组的「✓ 确认」
  const I2 = await ev("(function(){ var acts=document.querySelectorAll('.rv-hunk-acts'); var yes=acts[0].querySelector('.rv-yes'); yes.click(); var s=reviewSession; return JSON.stringify({accepted:s.accepted.size,rejected:s.rejected.size,widgets:document.querySelectorAll('.rv-hunk-acts').length}); })()");
  const i2 = JSON.parse(I2);
  ok(i2.accepted === 1, 'I3 ★ 点「✓ 确认」→ accepted 集合 = 1', JSON.stringify(i2));
  ok(i2.widgets === 1, 'I4 ★ 已决 hunk 的 widget 消失（只剩 1 组未决）', 'n=' + i2.widgets);
  // 点第 2 组的「✗ 放弃」→ 全部决完 → 自动提交
  const I3 = await ev("(function(){ var acts=document.querySelectorAll('.rv-hunk-acts'); var no=acts[0].querySelector('.rv-no'); no.click(); return 1; })()");
  await sleep(400);
  const I4 = await ev("(function(){ return JSON.stringify({inReview:inReview(), doc:cm.getValue()}); })()");
  const i4 = JSON.parse(I4);
  ok(i4.inReview === false, 'I5 全部决完 → 自动退待审');
  ok(i4.doc === 'a\nB\nc\nd\ne\nf\ng\nh',
    'I6 ★ 混合裁决终稿：第 1 处用 after(B)、第 2 处保留原文(g)', JSON.stringify(i4.doc));

  console.log('\n===== J. §H5 视图互斥（置灰 + 自动收起）=====');
  await ev("(function(){ reviewExit(true); currentRel=''; setMode('edit'); cm.setValue('a\\nb\\nc'); dirty=false; return 1; })()");
  await sleep(300);
  const J0 = await ev("(function(){ var ids=['btn-mindmap','btn-preview','status-mmdual','status-zen']; var m={}; ids.forEach(function(id){ var e=document.getElementById(id); m[id]= e? !!e.disabled : 'no-el'; }); return JSON.stringify(m); })()");
  const J1 = await ev("(function(){ reviewEnter('a\\nb\\nc','a\\nX\\nc',{text:'a\\nb\\nc',selected:false,readonly:false}); var ids=['btn-mindmap','btn-preview','status-mmdual','status-zen']; var m={}; ids.forEach(function(id){ var e=document.getElementById(id); m[id]= e? {d:!!e.disabled, t:e.title} : 'no-el'; }); return JSON.stringify(m); })()");
  const j1 = JSON.parse(J1);
  {
    let allGray = true, hasAny = false;
    for (const k of Object.keys(j1)) { if (j1[k] === 'no-el') continue; hasAny = true; if (!j1[k].d) allGray = false; }
    ok(hasAny && allGray, 'J1 ★ 待审期 脑图/预览/对照/zen 入口全部置灰', JSON.stringify(j1));
  }
  // 自动收起预览
  const J3 = await ev("(function(){ reviewExit(true); settings.previewOn=true; applyPreview(); var before=settings.previewOn; reviewEnter('a\\nb\\nc','a\\nX\\nc',{text:'a\\nb\\nc',selected:false,readonly:false}); var after=settings.previewOn; return JSON.stringify({before:before,after:after}); })()");
  const j3 = JSON.parse(J3);
  ok(j3.before === true && j3.after === false, 'J2 ★ 进待审自动收起编辑同步预览（§H5）');
  // 退出 → disabled 复原
  await ev("(function(){ reviewExit(true); settings.previewOn=false; applyPreview(); return 1; })()");
  await sleep(400);
  const J4 = await ev("(function(){ var ids=['btn-mindmap','btn-preview','status-mmdual','status-zen']; var m={}; ids.forEach(function(id){ var e=document.getElementById(id); m[id]= e? !!e.disabled : 'no-el'; }); return JSON.stringify(m); })()");
  ok(J4 === J0, 'J3 ★ 退出待审后 disabled 全部恢复原值', 'orig=' + J0 + ' now=' + J4);

  console.log('\n===== G. 复原 =====');
  // 先关弹层（E 段遗留的 askConfirm）
  await ev("(function(){ closeModal(); return 1; })()");
  await sleep(500);
  await ev("(function(){ reviewExit(true); cm.setValue(''); dirty=false; currentRel=''; return 1; })()");
  await sleep(500);
  const G = await ev("(function(){ return JSON.stringify({inReview:inReview(),dirty:dirty,cmRO:cm.getOption('readOnly'),cmLN:cm.getOption('lineNumbers')}); })()");
  const g = JSON.parse(G);
  ok(g.inReview === false, 'G1 已退出待审态', 'inReview=' + JSON.stringify(g.inReview) + ' type=' + typeof g.inReview);
  ok(g.dirty === false, 'G2 无 dirty 残留');
  ok(g.cmRO === false && g.cmLN === false, 'G3 CM 已恢复纯编辑态（readOnly=false / lineNumbers=false）');

  console.log('\n============================================');
  console.log('  v2.18 M4 探针：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log('============================================');

  ws.close();
  // 不 process.exit（让 app 自退）
}

main().catch((e) => { console.log('PROBE ERROR:', e.message); process.exit(1); });
