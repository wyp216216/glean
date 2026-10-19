/* ============================================================================
 * _probe_b8c_walkthrough.js —— 批 8c CDP 真机走查（B1 自然周空态 / B2 会议行动项入口）
 *
 * 为什么必须有这一轮：8c 的门禁全是**纯函数 + 源码级**判据，下面两类事实它咬不到 ——
 *   ① `.rp-empty` 到底有没有**真的显示出来**（rect > 0），「看上周」点了之后**真的**换了区间；
 *   ② 右键菜单里到底有没有那一项、点了之后**真的**没发请求 / 真的发了**这一只**工具。
 *   批 7c 的「首屏永远显示 0」就是门禁全绿、走查才抓到 —— 同类风险，同类验法。
 *
 * 九件事（主理人任务书逐条对应）：
 *   A1 `.rp-empty` 可见（width > 0，**不用 getComputedStyle 判 display**）
 *   A2 文案含「本周还没有改动」+「看上周」按钮存在且尺寸 > 0
 *   A3 此时**没有生成全空表**（无骨架文本 / 无 reportDraft / 库文件数不变）
 *   A4 点「看上周」→ 区间标签变「上周」、区间右端 = 本周一 00:00、列表里出现上周的文件
 *   A5 切回「本周」→ 空态位恢复、不残留
 *   B6 会议纪要右键 → 「抽取行动项…」可见（rect > 0）
 *   B7 非会议文档（日记，**有待办段但没有会议签名**）→ 拒绝文案**说出判定依据** + 零 ai:chat
 *   B8 成功路径用**注入接缝**（stub 渲染层单点收口 AI_SEAMS.chat；★ 不能写 window.api.aiChat ——
 *      contextBridge 暴露的对象是深冻结，页面侧赋值是**静默 no-op**，实测踩过）：
 *      opts 恰好一只工具 / 重拉待办 / 重渲 / 收尾
 *   B9 dirty 闸**前置拦截**：askConfirm（保存并继续）→ save → 才发请求；取消则零请求零写盘。
 *      ★ 原来这里断的是「提示了『请先保存』」——那是把一条**错误建议**当成了通过标准
 *      （工具已写盘时教用户保存 = 教用户拿旧缓冲区覆盖刚写入的行动项）。主理人退回后重写。
 *
 * ★ 取值纪律：同一事实只读一次；坐标一律取 rect，不猜。
 * ★ 环境纪律：只杀本批进程树（见 _launch_b8c.sh），端口 9441，profile/库全部隔离。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_b8c.sh。
 * ========================================================================== */
'use strict';
const path = require('path');
const fs = require('fs');

const ARG = process.argv.slice(2);
const argOf = (n) => { const i = ARG.indexOf(n); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9441);
const LIB = argOf('--lib') || '';

const kit = require(path.join(__dirname, 'tests', 'walkthrough', '_probe-kit'));
const T = kit.reporter();
const ok = T.ok;
const sleep = kit.sleep;
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };
const L = kit.library(LIB);

const MEET_REL = '会议/2026-11-03-周会.md';
const DIARY_REL = '日记/2026-11-02.md';

// 页面侧小工具（每次都重算，不依赖上次的读数）
const CLEAR_TOAST = "(function(){[].slice.call(document.querySelectorAll('.toast-item')).forEach(function(n){n.remove();}); return 1;})()";
const LAST_TOAST = "(function(){var t=[].slice.call(document.querySelectorAll('.toast-item'));"
  + "return t.length?String(t[t.length-1].textContent||''):'';})()";
// ★ poll() 返回的是**布尔**（等到条件为真），不是取值 —— 取值一律再 ev 一次，否则拿到的是 "true"
const toastAfter = async (ev, poll, ms) => {
  await poll("!!document.querySelector('.toast-item')", ms || 8000);
  return String(await ev(LAST_TOAST));
};
// 本地时区「本周一 00:00」的日期串（与 naturalStart 同口径，但这里独立算，不复用被测实现）
const MONDAY_STR = "(function(){var d=new Date();var off=(d.getDay()+6)%7;"
  + "var m=new Date(d.getFullYear(),d.getMonth(),d.getDate()-off,0,0,0,0);"
  + "var p=function(n){return String(n).padStart(2,'0');};"
  + "return m.getFullYear()+'-'+p(m.getMonth()+1)+'-'+p(m.getDate());})()";

(async () => {
  const P = await kit.connect({ port: PORT });
  const ev = P.ev, poll = P.poll, rectOf = P.rectOf;
  await P.send('Runtime.enable', {});

  {
    const href0 = String(await ev('location.href'));
    ok(/^file:/.test(href0), 'P0 location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:/.test(href0)) throw new Error('page 非 file:// → 中止');
  }

  const READY = "typeof refreshReportHint === 'function' && typeof reportWindow === 'function'"
    + " && typeof runMeetingExtract === 'function' && typeof meetingLooksLikeMinutes === 'function'"
    + " && typeof showReportEmptyHint === 'function' && !!editorEl && !!window.api.readFile";
  if (!(await poll(READY, 30000))) {
    console.log('\n[BLOCKED] 报告空态 / 会议入口相关函数未全部就绪');
    P.close(); process.exitCode = 3; return;
  }
  console.log('renderer 就绪（空态三函数 + 会议入口 + readFile 桥可达）');

  const baseMd5 = L.md5(MEET_REL);
  const baseMeetText = L.read(MEET_REL);   // 收尾要比「正文一个字没变」——不能拿读两次自比（永真）
  const nBase = Object.keys(L.snapshot()).filter((k) => /\.md$/.test(k)).length;
  ok(baseMd5.length === 32 && nBase === 2, 'P1 基线快照：2 篇 md，会议纪要 md5 已记（收尾要比）',
    'n=' + nBase + ' md5=' + baseMd5.slice(0, 8) + '…');

  /* ==================================================================
   * A. B1 自然周空态（本周 0 改动 —— fixture mtime 全在上周）
   * ================================================================== */
  console.log('\n========== A. B1「本周还没有改动」空态 ==========');
  {
    // 停在项目面板（settings.json 里 sideTab=project，启动即渲染）；没渲染就点一次 rail
    await ev("(function(){"
      + "if (document.querySelector('.rp-card')) return 1;"
      + "var t = document.querySelector('.rail-tab[data-tab=\"project\"]');"
      + "if (t) t.click(); return 1;"
      + "})()");
    const rendered = await poll("!!document.querySelector('.rp-card') && !!document.querySelector('.rp-empty')", 15000);
    ok(rendered, 'A0 项目面板渲染出报告卡与空态位（.rp-card + .rp-empty 都在 DOM）');

    const winNow = JSON.parse(String(await ev("JSON.stringify({v:document.querySelector('.rp-range').value,"
      + "files: reportPickFiles(flatFiles||[], reportWindow('week', Date.now()).from, reportWindow('week', Date.now()).to).length})")));
    ok(winNow.v === 'week' && winNow.files === 0,
      'A1a 区间档默认「本周」，且本周命中改动数 = 0（fixture mtime 全在上周）', J(winNow));

    const rc = await rectOf('.rp-empty');
    ok(rc.w > 0 && rc.h > 0, 'A1 ★★★ 空态位**真的显示出来**（getBoundingClientRect().width > 0，不是 display:none 的空壳）', J(rc));

    const txt = String(await ev("String(document.querySelector('.rp-empty-txt').textContent||'')"));
    ok(/本周还没有改动/.test(txt), 'A2a ★★ 文案含「本周还没有改动」（把空的原因说清，而不是给一张空表）', txt.slice(0, 40));

    const goRect = await rectOf('.rp-empty-go');
    const goText = String(await ev("String(document.querySelector('.rp-empty-go').textContent||'')"));
    ok(goRect.w > 0 && goRect.h > 0 && /看上周/.test(goText),
      'A2b ★★ 「看上周」按钮存在且尺寸 > 0（不是零尺寸占位）', J(goRect) + ' text=' + goText);

    // A3：此时没有生成全空表
    const draftNow = String(await ev('String(reportDraft === null ? "null" : "has")'));
    const edNow = String(await ev("String((editorEl && editorEl.value) || '')"));
    ok(draftNow === 'null' && edNow.indexOf('项目报告') < 0,
      'A3 ★★★ 此刻**没有生成全空表**（reportDraft 仍为 null、编辑器里没有「项目报告」文本）',
      'draft=' + draftNow + ' edHasReport=' + (edNow.indexOf('项目报告') >= 0));
    ok(Object.keys(L.snapshot()).filter((k) => /\.md$/.test(k)).length === nBase,
      'A3b ★ 库里文件数没变（空态不会顺手落一份空报告）', 'n=' + nBase);
  }

  /* ==================================================================
   * A4/A5「看上周」→ 换区间；切回「本周」→ 空态恢复
   * ================================================================== */
  console.log('\n========== A4/A5「看上周」换档 + 切回 ==========');
  {
    await ev(CLEAR_TOAST);
    await ev("document.querySelector('.rp-empty-go').click(); 1");
    const got = await poll("typeof reportDraft === 'string' && reportDraft.indexOf('上周') >= 0", 20000);
    ok(got, 'A4a ★★★ 点「看上周」→ 生成骨架（reportDraft 就位）');
    const draft = String(await ev('String(reportDraft || "")'));
    ok(/^# 项目报告（上周）/m.test(draft), 'A4b ★★★ 区间标签变成「上周」（标题即区间，用户一眼看到换档成功）',
      draft.split('\n')[0]);
    ok(draft.indexOf(MEET_REL) >= 0 && draft.indexOf(DIARY_REL) >= 0,
      'A4c ★★★ 列表里出现了上周改过的两篇（会议纪要 + 日记）—— 上周区间真的取到数据',
      'meet=' + (draft.indexOf(MEET_REL) >= 0) + ' diary=' + (draft.indexOf(DIARY_REL) >= 0));

    // 区间右端 = 本周一 00:00：从骨架的 `区间：A ~ B` 里取 B，与页面独立算出的本周一比较
    const mon = String(await ev(MONDAY_STR));
    const m = /区间：\d{4}-\d{2}-\d{2} ~ (\d{4}-\d{2}-\d{2})/.exec(draft);
    ok(!!m && m[1] === mon,
      'A4d ★★★ 上周区间右端 = **本周一**（半开区间上界；否则「上周」会把本周改动一起吞进来）',
      'draftTo=' + (m && m[1]) + ' monday=' + mon);

    // A5：切回「本周」→ 空态位恢复
    await ev("var s=document.querySelector('.rp-range'); s.value='week';"
      + "s.dispatchEvent(new Event('change',{bubbles:true})); 1");
    await sleep(400);
    const back = await rectOf('.rp-empty');
    const backTxt = String(await ev("String(document.querySelector('.rp-empty-txt').textContent||'')"));
    ok(back.w > 0 && back.h > 0 && /本周还没有改动/.test(backTxt),
      'A5 ★★★ 切回「本周」→ 空态位**恢复**（不留上一次的空白，也不残留「上周」提示）', J(back));

    // 反向：切到「本月」不该出这条提示（提示只属于「本周空」这一种情形）
    await ev("var s=document.querySelector('.rp-range'); s.value='month';"
      + "s.dispatchEvent(new Event('change',{bubbles:true})); 1");
    await sleep(300);
    const monHidden = String(await ev("String(document.querySelector('.rp-empty').hidden)"));
    ok(monHidden === 'true', 'A5b ★ 切到「本月」→ 空态位隐藏（不足月不打扰；提示只在「本周空」出现）',
      'hidden=' + monHidden);
    await ev("var s=document.querySelector('.rp-range'); s.value='week';"
      + "s.dispatchEvent(new Event('change',{bubbles:true})); 1");
  }

  /* ==================================================================
   * B. B2 会议纪要「抽取行动项」入口
   * ================================================================== */
  console.log('\n========== B. B2 右键入口 + 零 ai:chat 拒绝 + 注入接缝 ==========');

  // 通用：在树里按文件名右键，返回菜单项 rect（找不到 → miss）
  const menuRectOf = async (fileKey, label) => {
    const opened = await ev(`(function(){
      var rows = [].slice.call(document.querySelectorAll('#tree .node.file'));
      var row = null;
      for (var i=0;i<rows.length;i++){ if (String(rows[i].textContent||'').indexOf(${J(fileKey)}) >= 0) { row = rows[i]; break; } }
      if (!row) return 'no-row';
      var r = row.getBoundingClientRect();
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles:true, cancelable:true, view:window,
        button:2, clientX: Math.round(r.left + 12), clientY: Math.round(r.top + 6) }));
      return 'ok';
    })()`);
    if (String(opened) !== 'ok') return { miss: 1, why: String(opened) };
    await sleep(200);
    const info = JSON.parse(String(await ev(`(function(){
      var items = [].slice.call(document.querySelectorAll('#ctx-menu .ctx-item'));
      for (var i=0;i<items.length;i++){
        if (String(items[i].textContent||'').trim() === ${J(label)}) {
          var r = items[i].getBoundingClientRect();
          return JSON.stringify({ found:true, w:Math.round(r.width), h:Math.round(r.height), i:i });
        }
      }
      return JSON.stringify({ found:false, all: items.map(function(n){return String(n.textContent||'').trim();}) });
    })()`)));
    return info;
  };
  const clickMenuLabel = (label) => ev(`(function(){
    var items = [].slice.call(document.querySelectorAll('#ctx-menu .ctx-item'));
    for (var i=0;i<items.length;i++){
      if (String(items[i].textContent||'').trim() === ${J(label)}) { items[i].click(); return 'clicked'; }
    }
    return 'no-item';
  })()`);

  {
    const r6 = await menuRectOf('2026-11-03-周会', '抽取行动项…');
    ok(r6.found === true && r6.w > 0 && r6.h > 0,
      'B6 ★★★ 会议纪要右键菜单里有「抽取行动项…」且**可见**（rect > 0，没被遮挡/没被场景门控藏掉）', J(r6));
    await ev("hideCtxMenu(); 1");
  }

  // ---- B7：非会议文档 → 拒绝文案说出判定依据 + 零 ai:chat ----
  {
    await ev(CLEAR_TOAST);
    // 注入接缝：window.api 由 contextBridge 暴露 → **深冻结**（写 window.api.aiChat 是静默 no-op，
    //   实测踩到），故接缝落在渲染层单点收口 AI_SEAMS.chat 上。
    await ev("window.__pr = { aiChat: 0, opts: null };"
      + "window.__origSeam = AI_SEAMS.chat;"
      + "AI_SEAMS.chat = function(reqId, messages, opts){ window.__pr.aiChat++;"
      + " window.__pr.opts = opts || null; return Promise.resolve({ok:true, text:'（桩）'}); }; 1");
    const r7 = await menuRectOf('2026-11-02', '抽取行动项…');
    ok(r7.found === true, 'B7a 日记（非会议）右键也有该入口（入口不按类型藏，点了才判 —— 用户不会「找不到」）', J(r7));
    const clicked = String(await clickMenuLabel('抽取行动项…'));
    ok(clicked === 'clicked', 'B7b 点击菜单项（JS 派发 click）', clicked);
    const t7 = await toastAfter(ev, poll, 8000);
    ok(/不像会议纪要/.test(t7), 'B7c ★★★ 给出明确拒绝文案（不是静默无反应）', t7.slice(0, 40));
    ok(/判定依据/.test(t7) && /参与人/.test(t7) && /标签/.test(t7) && /议题/.test(t7),
      'B7d ★★★ 文案**说出了判定依据**（参与人表 / 会议标签 / 议题+决议，三种补齐方式齐全）'
      + ' —— 主理人裁决 2 要求的那一档', t7);
    const cnt7 = Number(await ev('window.__pr.aiChat'));
    ok(cnt7 === 0, 'B7e ★★★ **零 ai:chat**（非会议文档一个 token 都不花；注入接缝计数，不靠肉眼）', 'n=' + cnt7);
  }

  // ---- B8：成功路径（注入接缝）----
  console.log('\n---------- B8 成功路径（stub aiChat，不花 token） ----------');
  {
    await ev(CLEAR_TOAST);
    // 让 aiReady() 为真（配置齐备的「本地免 key 端点」形态）
    await ev("aiCfg = { provider:'probe', keyRequired:false, baseUrl:'http://127.0.0.1:1/v1',"
      + " model:'probe-model', hasKey:false, keyTail:'' }; 1");
    // 计数接缝：待办重拉 / 会议面板重渲 / 收尾
    await ev("window.__pr = { aiChat:0, opts:null, msgs:null, todo:0, rm:0, endRound:0 };"
      + "AI_SEAMS.chat = function(reqId, messages, opts){"
      + " window.__pr.aiChat++; window.__pr.opts = opts || null; window.__pr.msgs = messages || [];"
      + " return Promise.resolve({ ok:true, text:'已追加 2 条行动项（探针桩）' }); };"
      // 待办重拉的计数接缝：loadReportTodos 是顶层函数声明（可写全局），真机行为不变
      + "window.__origLoad = loadReportTodos;"
      + "loadReportTodos = function(f){ window.__pr.todo++; return window.__origLoad.call(null, f); };"
      + "window.__origRM = renderMeetingsPane;"
      + "renderMeetingsPane = function(){ window.__pr.rm++; };"
      + "window.__origEnd = aiToolEndRound;"
      + "aiToolEndRound = function(){ window.__pr.endRound++; return window.__origEnd.apply(null, arguments); }; 1");
    // 停在会议标签页（入口只在 meetings 档重渲会议面板）
    await ev("persist({ sideTab: 'meetings' }); 1");
    // 当前文档不是目标（走 else 分支：只给 toast）
    // ★ 先清掉 A4 留下的报告草稿态（reportDraft + dirty 会触发 guardDirty 询问框，把探针挂死）
    await ev('reportDraft = null; dirty = false; 1');
    await ev('openFile(' + J(DIARY_REL) + ')');
    await poll('currentRel === ' + J(DIARY_REL), 10000);

    const r8 = await menuRectOf('2026-11-03-周会', '抽取行动项…');
    ok(r8.found === true, 'B8a 重新打开菜单（会议纪要）', J(r8));
    const c8 = String(await clickMenuLabel('抽取行动项…'));
    const called = await poll('window.__pr.aiChat === 1', 15000);
    if (!called) {
      const dbg = JSON.parse(String(await ev("JSON.stringify({click: '" + c8 + "', aiChat: window.__pr.aiChat,"
        + "ready: aiReady(), sideTab: String(settings.sideTab), rel: String(currentRel),"
        + "toast: (function(){var t=[].slice.call(document.querySelectorAll('.toast-item'));"
        + "return t.length?String(t[t.length-1].textContent||''):'';})()})")));
      console.log('  [dbg B8] ' + J(dbg));
    }
    ok(called, 'B8b ★★ 真的发起了 ai:chat（成功后才有后面三条）', 'n=' + (await ev('window.__pr.aiChat')));

    const snap = JSON.parse(String(await ev('JSON.stringify({'
      + 'opts: window.__pr.opts, msgCount: (window.__pr.msgs||[]).length,'
      + 'userHasBody: (function(){var m=window.__pr.msgs||[];for(var i=0;i<m.length;i++){if(m[i].role==="user"&&String(m[i].content||"").indexOf("结论与决议")>=0)return true;}return false;})(),'
      + 'todo: window.__pr.todo, rm: window.__pr.rm, endRound: window.__pr.endRound,'
      + 'truncNote: (function(){var m=window.__pr.msgs||[];for(var i=0;i<m.length;i++){if(String(m[i].content||"").indexOf("正文已截断")>=0)return true;}return false;})(),'
      + 'draft: String(reportDraft===null?"null":"has")})')));

    const opts = snap.opts || {};
    const tools = Array.isArray(opts.tools) ? opts.tools : [];
    ok(opts.enableTools === true && tools.length === 1 && tools[0] === 'glean.meeting_extract_actions',
      'B8c ★★★ 下发 opts：enableTools=true 且 tools 数组**只有** glean.meeting_extract_actions（不多不少）',
      J({ enableTools: opts.enableTools, tools: tools }));
    ok(snap.userHasBody === true,
      'B8d ★★★ 正文随请求带上（渲染层 readFile 塞进 user 消息）—— 模型手里没有 read_note 也能看见纪要',
      'msgCount=' + snap.msgCount);
    ok(snap.todo >= 1 && snap.rm === 1 && snap.endRound === 1,
      'B8e ★★★ 回来后：重拉待办（loadReportTodos ≥ 1）+ 重渲会议面板（1 次）+ 收尾 aiToolEndRound（1 次）',
      J({ todo: snap.todo, rm: snap.rm, endRound: snap.endRound }));
    ok(snap.truncNote === false,
      'B8g ★★ 短文档**不触发**截断告知（user 消息里没有「正文已截断」—— 未超限不打扰）',
      'truncNote=' + snap.truncNote);
    const t8 = String(await ev(LAST_TOAST));
    ok(/已写入/.test(t8), 'B8f ★ 成功路径给出「已写入」提示（不打开该文档时也能知道结果）', t8);
  }

  // ---- B9：dirty 闸（前置拦截 —— 不静默写、更不教用户丢数据）----
  // ★ 主理人退回后重写：原来的断言是「提示了『请先保存』」，那是**把一条错误建议当成了通过标准**。
  //   工具已写盘时教用户保存 = 教用户拿旧缓冲区覆盖刚写入的行动项。现在断言的是正确行为本身：
  //   先 save 再 chat（顺序）、取消则零请求零写盘、失败/兜底文案指向真实后果。
  console.log('\n---------- B9 dirty 闸（askConfirm → save → chat；取消零写盘） ----------');
  {
    const SHOWN = "!document.getElementById('modal-mask').classList.contains('hidden')";
    const HIDE = "document.getElementById('modal-mask').classList.contains('hidden')";
    const MTITLE = "String(document.getElementById('modal-title').textContent||'')";
    const MOK = "String(document.getElementById('modal-ok').textContent||'')";

    // 序号接缝：钉「save 与 chat 谁先谁后」—— 顺序是这条缺陷的全部要害，不能用最终状态代替。
    //   save 是顶层 async function 声明（全局可写），替换安全；chat 仍走 AI_SEAMS 单点。
    await ev('window.__ord = [];'
      + 'window.__origSave = save;'
      + "save = async function(){ window.__ord.push('save'); return window.__origSave.apply(null, arguments); };"
      + 'window.__pr = { aiChat: 0 };'
      + "AI_SEAMS.chat = function(){ window.__ord.push('chat'); window.__pr.aiChat++;"
      + " return Promise.resolve({ ok: true, text: '（桩）' }); }; 1");

    // 打开会议纪要 → 模拟「用户正在编辑」（手动加一行 + 置 dirty）
    await ev('reportDraft = null; dirty = false; 1');
    await ev('openFile(' + J(MEET_REL) + ')');
    await poll('currentRel === ' + J(MEET_REL) + ' && !dirty', 10000);
    const HAND_EDIT = '- [ ] 用户在编辑器里手写的一行';
    await ev("editorEl.value = String(editorEl.value).replace(/\\n*$/, '\\n') + " + J(HAND_EDIT) + '; dirty = true; 1');
    const bufBefore = String(await ev('String(editorEl.value)'));

    // B9a：dirty + 触发 → 弹确认框、**零请求**
    await ev(CLEAR_TOAST);
    await ev('runMeetingExtract(' + J(MEET_REL) + '); 1');
    const up = await poll(SHOWN, 8000);
    ok(up, 'B9a-1 ★★★ dirty 时触发抽取 → 先弹确认框（不静默写、也不直接拒）');
    const mt = String(await ev(MTITLE));
    const mo = String(await ev(MOK));
    ok(/未保存改动/.test(mt) && /保存并继续/.test(mo),
      'B9a-2 ★★★ 确认框说清动作（标题「文档有未保存改动」/ 按钮「保存并继续」）', mt + ' | ' + mo);
    ok(Number(await ev('window.__pr.aiChat')) === 0,
      'B9a-3 ★★★ 用户还没确认 → **一个请求都没发**（先落盘再抽，不能反过来）',
      'aiChat=' + (await ev('window.__pr.aiChat')));

    // B9b：确认 → save 在前、chat 在后；磁盘 == 保存前的缓冲区
    await ev("document.getElementById('modal-ok').click(); 1");
    const called9 = await poll('window.__pr.aiChat === 1', 20000);
    ok(called9, 'B9b-1 ★★★ 确认后真的发起了请求', 'n=' + (await ev('window.__pr.aiChat')));
    const ord = String(await ev('window.__ord.join(",")'));
    ok(ord === 'save,chat',
      'B9b-2 ★★★ **先落盘再发请求**（调用序号 save → chat，不是看最终状态）', 'ord=' + ord);
    const st9 = JSON.parse(String(await ev('JSON.stringify({ dirty: !!dirty, rel: String(currentRel) })')));
    ok(st9.dirty === false, 'B9b-3 ★★ 保存后 dirty 归零（磁盘与缓冲区已对齐，写入才有地方落）', J(st9));
    const disk9 = L.read(MEET_REL);
    ok(disk9 === bufBefore,
      'B9b-4 ★★★ 磁盘内容 === 保存前的缓冲区（用户改动一个字没丢，工具的写入也不会被覆盖）',
      'disk=' + disk9.length + 'B buf=' + bufBefore.length + 'B');

    // B9c：取消 → 零请求、零写盘、改动原地保留
    await poll('currentRel === ' + J(MEET_REL) + ' && !dirty', 10000);
    await ev(CLEAR_TOAST);
    const md5Before9c = L.md5(MEET_REL);
    const chatBefore9c = Number(await ev('window.__pr.aiChat'));
    await ev('window.__ord = [];'
      + "editorEl.value = String(editorEl.value).replace(/\\n*$/, '\\n') + " + J('- [ ] 又改了一行') + '; dirty = true; 1');
    await ev('runMeetingExtract(' + J(MEET_REL) + '); 1');
    const up2 = await poll(SHOWN, 8000);
    await ev("document.getElementById('modal-cancel').click(); 1");
    await sleep(400);
    const t9c = await toastAfter(ev, poll, 5000);
    ok(up2 && /已取消/.test(t9c),
      'B9c-1 ★★★ 取消给出明确回执（不是静默什么都不做）', t9c.slice(0, 40));
    ok(Number(await ev('window.__pr.aiChat')) === chatBefore9c,
      'B9c-2 ★★★ 取消 → **零请求**（计数与取消前相同）',
      'n=' + (await ev('window.__pr.aiChat')));
    const md5After9c = L.md5(MEET_REL);
    const dirtyNow = String(await ev('!!dirty'));
    ok(md5After9c === md5Before9c && dirtyNow === 'true',
      'B9c-3 ★★★ 取消 → **零写盘**（md5 与取消前相同）且 dirty 仍为 true（改动原地保留）',
      'md5Same=' + (md5After9c === md5Before9c) + ' dirty=' + dirtyNow);

    // B9d：源码反向钉 —— 旧建议整串 0 次、新文案整串恰好 1 次（锚独有整串 + 脏锚自检）
    const SRC = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');
    const OLD_ADVICE = '请先保存再重新打开该文档';
    const NEW_ADVICE = '保存会覆盖本次写入';
    const oldCnt = SRC.split(OLD_ADVICE).length - 1;
    const newCnt = SRC.split(NEW_ADVICE).length - 1;
    ok(oldCnt === 0 && newCnt === 1,
      'B9d ★★★ 兜底文案反向钉：旧建议整串 0 次、新文案整串恰好 1 次（>1 即脏锚）',
      'old=' + oldCnt + ' new=' + newCnt);

    // 收尾：把 B9b 真写盘的那次改动恢复成基线（走查对库的净影响归零，C 段才能与基线比）
    await ev('dirty = false; 1');
    await ev('window.api.writeFile(' + J(MEET_REL) + ', ' + J(baseMeetText) + ')');
    await ev('openFile(' + J(MEET_REL) + ')');
    await poll('!dirty', 8000);
    ok(L.read(MEET_REL) === baseMeetText,
      'B9e ★★ 收尾把 B9b 写盘的内容恢复成基线（走查对库的净影响归零）',
      'same=' + (L.read(MEET_REL) === baseMeetText));
  }

  /* ==================================================================
   * C. 收尾：整库只允许「会议纪要的待办小节」变，别的一个字节都不许动
   * ================================================================== */
  console.log('\n========== C. 收尾（只动目标文件的待办小节） ==========');
  {
    // 还原接缝，避免影响后续读取
    await ev("if (window.__origSeam) AI_SEAMS.chat = window.__origSeam;"
      + "if (window.__origLoad) loadReportTodos = window.__origLoad;"
      + "if (window.__origRM) renderMeetingsPane = window.__origRM;"
      + "if (window.__origEnd) aiToolEndRound = window.__origEnd;"
      + "if (window.__origSave) save = window.__origSave; 1");
    const after = Object.keys(L.snapshot()).filter((k) => /\.md$/.test(k)).sort();
    ok(after.length === nBase, 'C1 ★★ 库里仍然只有 2 篇 md（走查没有偷偷新建文件）', J(after));
    const meetNow = L.read(MEET_REL);
    const diaryNow = L.read(DIARY_REL);
    ok(meetNow === baseMeetText && /^# 2026-11-03 产品周会/.test(meetNow),
      'C2 ★★ 会议纪要正文与基线**逐字节相同**（B9b 真写盘的那一笔已在 B9e 恢复；'
      + '桩替身不会真写行动项 —— 写盘只在真工具里）',
      'same=' + (meetNow === baseMeetText));
    ok(diaryNow.indexOf('买咖啡豆') >= 0 && diaryNow.indexOf('- [ ] 整理冻结清单') < 0,
      'C3 ★★★ 日记**一个字都没被写**（拒绝路径没落盘：非会议纪要写不进去）');
    ok(L.md5(MEET_REL) === baseMd5,
      'C4 ★★★ 会议纪要 md5 与基线相同（全程用桩 + B9e 恢复 → 走查对库的净影响为零）',
      L.md5(MEET_REL).slice(0, 8) + '…');
  }

  T.done(P);
})().catch((e) => {
  console.log('\n[PROBE ERROR] ' + (e && e.stack || e));
  process.exitCode = 2;
});
