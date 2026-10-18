/* ============================================================================
 * _probe_b6c_walkthrough.js —— 批 6c CDP 真机走查（T-20 写作台 / T-22 投稿目标）
 *
 * 这轮必须证明的四件事（门禁证明不了的）：
 *   ① **侧栏扫的是「这一章」的双链**：正文里三个 `[[ ]]` → 侧栏三条，其中没建卡的那条标
 *      「未建卡」，点它直接建卡且**卡名预填**、**建完仍停在本章**（收尾 = 回原文档）；
 *   ② **生成技能真落盘 + AI 面板当场可勾选**：写完盘不重启、不手动刷新，技能库里就有它，
 *      且 SKILL.md 的 frontmatter 精确三键、description 是一句有用的话（不是「人物：张三」）；
 *   ③ **R-09 的数字不糊弄**：面板上的「本章将注入 N 张卡片（约 C 字）」== 注入计划 == 侧栏已建卡条数；
 *   ④ **投稿四步不碰正文**：匹配 → 校验 → 清单 → 出包，跑完作品正文 md5 与开始时逐字节相同。
 *
 * 判可见性一律 getBoundingClientRect()（display:none 下 getComputedStyle 不返回 'none'）。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_b6c.sh。
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ARG = process.argv.slice(2);
const argOf = (name) => { const i = ARG.indexOf(name); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9393);
const LIB = argOf('--lib') || '';
const DOC_REL = '正文/第1卷/001-楔子.md';

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (o) => JSON.stringify(o);
const md5 = (rel) => {
  try { return crypto.createHash('md5').update(fs.readFileSync(path.join(LIB, rel))).digest('hex'); }
  catch (_) { return '(读取失败)'; }
};
// 磁盘侧「按名找卡」：确认建卡是真落盘，不是只改了内存
function cardsNamed(name) {
  const out = [];
  const walk = (abs) => {
    let ents = [];
    try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      const a = path.join(abs, e.name);
      if (e.isDirectory()) walk(a);
      else if (e.name.indexOf(name) >= 0) out.push(path.relative(LIB, a).replace(/\\/g, '/'));
    }
  };
  walk(path.join(LIB, '设定'));
  return out;
}

function getJson(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, { agent: false, timeout: 5000 }, (r) => {
      let d = '';
      r.on('data', (c) => (d += c));
      r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    });
    req.on('timeout', () => { req.destroy(new Error('连接 ' + url + ' 超时（5s）')); });
    req.on('error', rej);
  });
}

(async () => {
  let list = null, lastErr = null;
  for (let i = 0; i < 12 && !list; i++) {
    try { list = await getJson('http://127.0.0.1:' + PORT + '/json/list'); }
    catch (e) { lastErr = e; await sleep(5000); }
  }
  if (!list) throw lastErr || new Error('/json/list 多次超时');
  const page = (list || []).find((t) => t.type === 'page' && /^file:/.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target');
  console.log('page url =', page.url);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('WebSocket 连接超时（6s）')), 6000);
    ws.addEventListener('open', () => { clearTimeout(t); res(); });
    ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); });
  });
  const send = (method, params) => new Promise((res, rej) => {
    const mid = ++id;
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 超时（60s）：' + method)); }, 60000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + String(expr).slice(0, 160));
    }
    if (!r.result) throw new Error('CDP 无 result');
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function poll(expr, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 8000)) { let v; try { v = await ev(expr); } catch (_) { v = undefined; } if (v) return true; await sleep(150); }
    return false;
  }
  const rectOf = async (sel) => {
    const s = String(await ev("(function(){var e=document.querySelector('" + sel + "');if(!e)return JSON.stringify({miss:1});"
      + "var r=e.getBoundingClientRect();return JSON.stringify({w:Math.round(r.width),h:Math.round(r.height)});})()"));
    try { return JSON.parse(s); } catch (_) { return { miss: 1 }; }
  };
  // 写作台侧栏快照（唯一取值入口：断言与证据都从这里来，不各抓一遍）
  const sideRows = async () => JSON.parse(String(await ev(
    "(function(){var rows=[].slice.call(document.querySelectorAll('#writing-pane .writing-item'));"
    + "return JSON.stringify(rows.map(function(n){return {name:n.dataset.name,"
    + "tag:n.children[1]?n.children[1].textContent:'',ph:n.classList.contains('ph')};}));})()")));
  const clickRow = (name) => ev("(function(){var r=[].slice.call(document.querySelectorAll('#writing-pane .writing-item'))"
    + ".filter(function(n){return n.dataset.name===" + JSON.stringify(name) + ";})[0];"
    + "if(!r)return 'norow';r.click();return 'ok';})()");

  await send('Runtime.enable', {});
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:/.test(href0), 'P0 location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:/.test(href0)) throw new Error('page 非 file:// → 中止');
  }
  const ready = await poll("typeof setView === 'function' && typeof writingChapterCards === 'function'"
    + " && typeof submissionPacket === 'function' && typeof submissionFileName === 'function'"
    + " && !!document.getElementById('writing-pane') && typeof currentRel !== 'undefined' && !!currentRel", 30000);
  if (!ready) { console.log('\n[BLOCKED] 批 6c 面板/函数未就绪（writing-pane 或写作台/投稿函数缺一）'); ws.close(); process.exitCode = 3; return; }
  console.log('renderer 就绪（writing-pane / 写作台 / 投稿函数可达）');
  await ev("document.body.dataset.reducedMotion='on'; 1");
  await sleep(300);

  // ★ 指纹基线：整轮走查前后各取一次，用来证「什么都没被偷偷改」
  const BASE_MD5 = { doc: md5(DOC_REL), card: md5('设定/人物/张三.md') };

  // ======================================================================
  console.log('\n--- 步 1：库 / 场景 / 首文（写作台与投稿都依赖 activeLibId + 当前文档） ---');
  const boot = JSON.parse(String(await ev("JSON.stringify({rel:currentRel,lib:activeLibId,len:String(currentRaw||'').length})")));
  ok(boot.rel === DOC_REL, '步1-1 首文已打开（lastFile 生效）', 'rel=' + boot.rel);
  ok(boot.lib === 'lib-b6c', '步1-2 激活库 = fixture 库', 'lib=' + boot.lib);
  ok(boot.len > 10, '步1-3 正文已载入（走查后续都基于它）', 'len=' + boot.len);

  // ======================================================================
  console.log('\n--- 步 2：★★ 侧栏扫「这一章」的双链（不是全库卡片清单） ---');
  await ev("(async function(){await setView('writing');await loadWritingCards();syncWriting();renderWriting();return 1;})()");
  await sleep(600);
  {
    const rc = await rectOf('#writing-pane');
    ok(rc.w > 0 && rc.h > 0, '步2-1 ★★ #writing-pane 真可见（rect 宽高 > 0，不是查 display）', J(rc));
    ok(String(await ev('view')) === 'writing', '步2-2 view === writing');
    const rows = await sideRows();
    const by = (n) => rows.filter((x) => x.name === n)[0] || {};
    ok(rows.length === 3, '步2-3 ★★★ 只列本章提到的 3 个（[[张三]] [[云栖镇]] [[李四]]）', 'n=' + rows.length + ' ' + J(rows.map((x) => x.name)));
    ok(by('张三').tag === '人物' && by('张三').ph === false, '步2-4 已建卡项带类型标签（张三 · 人物）', J(by('张三')));
    ok(by('云栖镇').tag === '地点', '步2-5 地点卡进侧栏（云栖镇 · 地点）', J(by('云栖镇')));
    ok(by('李四').ph === true && by('李四').tag === '未建卡', '步2-6 ★★ 正文提到但没建卡 → 列出来标「未建卡」', J(by('李四')));
    // ★ 反向钉：全库卡片清单法会把这章没提的卡也列出来（fixture 里只有 2 张卡，所以用「条数」验）
    const allCards = Number(await ev("writingCards.length"));
    ok(allCards === 2 && rows.length === 3,
      '步2-7 ★ 侧栏条目来自正文双链（'+allCards+' 张卡 → 3 条，多出来的是「提到但没建卡」）',
      'cards=' + allCards + ' rows=' + rows.length);
  }

  // ======================================================================
  console.log('\n--- 步 3：★★★ 未建卡 → 建卡预填 → 建完仍停在本章 ---');
  {
    const clicked = await clickRow('李四');
    ok(clicked === 'ok', '步3-1 点得中「李四（未建卡）」那一行');
    await sleep(200);
    const mod = JSON.parse(String(await ev("JSON.stringify({title:(document.getElementById('modal-title')||{}).textContent||'',"
      + "value:(document.getElementById('modal-input')||{}).value||'',"
      + "hidden:document.getElementById('modal-mask').classList.contains('hidden')})")));
    ok(mod.hidden === false && mod.title === '新建设定卡 · 李四', '步3-2 ★★ 建卡面板打开且标题带卡名', J(mod.title));
    ok(mod.value === '李四', '步3-3 ★★★ 卡名已预填（用户不用重打一遍，也就不会打错字连不上）', J(mod.value));
    await ev("document.getElementById('modal-ok').click(); 1");
    // 落盘是异步的（setTimeout 0 + IPC），轮询磁盘
    let made = [];
    for (let i = 0; i < 30; i++) { made = cardsNamed('李四'); if (made.length) break; await sleep(200); }
    ok(made.length === 1, '步3-4 ★★ 卡文件真落盘', J(made));
    await sleep(400);
    const relAfter = String(await ev('currentRel'));
    ok(relAfter === DOC_REL,
      '步3-5 ★★★ 建完仍停在原章节（收尾 = 回本章；否则边写边补设定会断流）', 'currentRel=' + relAfter);
    await ev("(async function(){await loadWritingCards();syncWriting();renderWriting();return 1;})()");
    await sleep(400);
    const rows2 = await sideRows();
    const li = rows2.filter((x) => x.name === '李四')[0] || {};
    ok(li.ph === false && li.tag === '人物',
      '步3-6 ★★ 侧栏立刻变「已建卡」（不再是占位，不用重开面板）', J(li));
  }

  // ======================================================================
  console.log('\n--- 步 4：② 卡片速查浮层（不打断正文） ---');
  {
    const out = JSON.parse(String(await ev(
      "(async function(){var before=currentRel;"
      + "var row=[].slice.call(document.querySelectorAll('#writing-pane .writing-item'))"
      + ".filter(function(n){return n.dataset.name==='张三';})[0];"
      + "row.dispatchEvent(new MouseEvent('mouseenter',{bubbles:false}));"
      + "await new Promise(function(r){setTimeout(r,450);});"   // showCardPeek 有 180ms 去抖
      + "var p=document.getElementById('card-peek');var r=p.getBoundingClientRect();"
      + "var o={shownW:Math.round(r.width),shownH:Math.round(r.height),text:p.textContent.slice(0,60),sameDoc:currentRel===before};"
      + "row.dispatchEvent(new MouseEvent('mouseleave',{bubbles:false}));"
      + "await new Promise(function(r){setTimeout(r,200);});"
      + "var r2=p.getBoundingClientRect();o.afterH=Math.round(r2.height);return JSON.stringify(o);})()")));
    ok(out.shownW > 0 && out.shownH > 0, '步4-1 ★★ 悬停 → #card-peek 真弹出（rect 有尺寸）', J({ w: out.shownW, h: out.shownH }));
    ok(String(out.text).indexOf('张三') >= 0 && String(out.text).indexOf('瘦高') >= 0,
      '步4-2 浮层里是这张卡的内容（不是空壳）', J(String(out.text).slice(0, 30)));
    ok(out.afterH === 0, '步4-3 移开即收（不留在屏幕上挡字）', 'h=' + out.afterH);
    ok(out.sameDoc === true, '步4-4 悬停全程没有切文档（浮层不打断正文）');
  }

  // ======================================================================
  console.log('\n--- 步 5：R-10 会话级授权 + R-09 常驻数字（三方一致） ---');
  {
    const noteOff = String(await ev("(document.getElementById('writing-inject-note')||{}).textContent||''"));
    ok(/^未开启注入 · 本章可注入 \d+ 张卡片（约 \d+ 字）$/.test(noteOff),
      '步5-1 R-09 关着也常驻（告诉你能注入什么，而不是藏起来）', J(noteOff));
    await ev("toggleWritingInject(); 1");
    await sleep(300);
    const auth = JSON.parse(String(await ev("JSON.stringify({shown:!document.getElementById('modal-mask').classList.contains('hidden'),"
      + "title:(document.getElementById('modal-title')||{}).textContent||''})")));
    ok(auth.shown && /本章设定注入/.test(auth.title),
      '步5-2 ★★ R-10 首次开启 → 弹一次显式授权（不是点过就永久同意）', J(auth.title));
    await ev("document.getElementById('modal-ok').click(); 1");
    await sleep(400);
    const noteOn = String(await ev("(document.getElementById('writing-inject-note')||{}).textContent||''"));
    const plan = JSON.parse(String(await ev("JSON.stringify(writingState.plan)")));
    const m = /^本章将注入 (\d+) 张卡片（约 (\d+) 字）$/.exec(noteOn);
    ok(!!m, '步5-3 R-09 ★ 开着显示「本章将注入 N 张卡片（约 C 字）」', J(noteOn));
    ok(!!m && Number(m[1]) === plan.count && Number(m[2]) === plan.chars,
      '步5-4 ★★★ 提示里的数字 == 注入计划（不糊弄）', (m ? m[1] + '/' + m[2] : '-') + ' vs ' + plan.count + '/' + plan.chars);
    const built = (await sideRows()).filter((x) => !x.ph).length;
    ok(!!m && Number(m[1]) === built, '步5-5 ★★ N == 侧栏已建卡条数（新建的李四也算进去）', 'N=' + (m && m[1]) + ' 已建卡=' + built);
    const auth2 = String(await ev("typeof writingInjectAuthorized !== 'undefined' && writingInjectAuthorized === true"));
    ok(auth2 === 'true', '步5-6 授权标记在**会话内存**里（不写 settings，重启要重新确认）');
  }

  // ======================================================================
  console.log('\n--- 步 6：★★★ 生成技能 → 真落盘 → AI 面板当场可勾选 ---');
  {
    await ev("(async function(){await openAiLibManager();return 1;})()");
    await sleep(800);
    const before = JSON.parse(String(await ev("JSON.stringify({inited:document.getElementById('res-pane-skill').children.length>0,"
      + "has:!!document.querySelector('#res-pane-skill [data-rel^=\"skills/张三\"]')})")));
    ok(before.inited && !before.has, '步6-1 AI 面板技能库已就绪且还没有「张三」（起点干净）', J(before));
    await ev("(function(){var r=[].slice.call(document.querySelectorAll('#writing-pane .writing-item'))"
      + ".filter(function(n){return n.dataset.name==='张三';})[0];r.querySelector('.wi-act').click();return 1;})()");
    await sleep(300);
    const sm = JSON.parse(String(await ev("JSON.stringify({title:(document.getElementById('modal-title')||{}).textContent||'',"
      + "msg:(document.getElementById('modal-message')||{}).textContent||''})")));
    ok(/生成技能 · 张三/.test(sm.title) && /不会覆盖/.test(sm.msg),
      '步6-2 ★★ 「生成技能」先过审批弹层，且写明同名不覆盖', J(sm.title));
    await ev("document.getElementById('modal-ok').click(); 1");
    const skillAbs = path.join(LIB, 'glean-ai', 'skills', '张三', 'SKILL.md');
    let disk = false;
    for (let i = 0; i < 40; i++) { if (fs.existsSync(skillAbs)) { disk = true; break; } await sleep(200); }
    const text = disk ? fs.readFileSync(skillAbs, 'utf8') : '';
    const lines = text.split('\n');
    const keys = lines.slice(1, 4).map((l) => String(l).split(':')[0].trim());
    ok(disk && J(keys) === J(['name', 'description', 'displayName']),
      '步6-3 ★★★ SKILL.md 真落盘且 frontmatter 精确 3 键', J(keys));
    // ★★ 本批走查抓到的真缺陷：description 曾退化成「人物：张三」，对 AI 等于没信息
    const desc = String(lines[2] || '').replace(/^description: /, '');
    ok(desc.indexOf('瘦高') >= 0 && desc.indexOf('人物：张三') < 0,
      '步6-4 ★★★ description 取正文首行（不退化成类型名，AI 才有依据判断要不要用这个技能）', J(desc));
    await sleep(600);
    const after = JSON.parse(String(await ev("(function(){var it=document.querySelector('#res-pane-skill [data-rel^=\"skills/张三\"]');"
      + "return JSON.stringify({found:!!it,chk:!!(it&&it.querySelector('input[type=\"checkbox\"]'))});})()")));
    ok(after.found && after.chk,
      '步6-5 ★★★ 写完盘 AI 面板技能库**当场**出现「张三」且可勾选（不重启、不手动刷新）', J(after));
    // 同名不覆盖：再点一次，文件逐字节不变
    await ev("(function(){var r=[].slice.call(document.querySelectorAll('#writing-pane .writing-item'))"
      + ".filter(function(n){return n.dataset.name==='张三';})[0];r.querySelector('.wi-act').click();return 1;})()");
    await sleep(250);
    await ev("document.getElementById('modal-ok').click(); 1");
    await sleep(600);
    ok(fs.readFileSync(skillAbs, 'utf8') === text,
      '步6-6 ★ 同名技能已存在 → 不覆盖（第二次点，文件逐字节没变）', String(lines[2] || '').slice(0, 40));
  }

  // ======================================================================
  console.log('\n--- 步 7：★★★ 投稿四步 → 清单/出包同名 → 正文 md5 不变 ---');
  {
    const m0 = BASE_MD5.doc;
    await ev("(async function(){await openSubmissionPanel();return 1;})()");
    await sleep(800);
    const s1 = JSON.parse(String(await ev("JSON.stringify({n:document.querySelectorAll('.sub-panel .sub-item').length,"
      + "empty:!!document.querySelector('.sub-panel .sub-empty')})")));
    ok(s1.n >= 8, '步7-1 ① 匹配：内嵌兜底目标全部列出（三层解析生效）', 'n=' + s1.n);
    await ev("document.querySelectorAll('.sub-panel .sub-item')[0].click(); 1");
    await sleep(400);
    const s2 = JSON.parse(String(await ev("JSON.stringify({check:(document.querySelector('.sub-panel .sub-check')||{}).textContent||'',"
      + "cl:document.querySelectorAll('.sub-panel .sub-cl').length,"
      + "warn:document.querySelectorAll('.sub-panel .sub-cl.warn').length})")));
    ok(/本文 \d+ 字/.test(s2.check), '步7-2 ② 字数校验出结果（含口径）', J(String(s2.check).slice(0, 40)));
    ok(s2.cl === 8, '步7-3 ③ 清单 = 七类规则 + 最终文件名（8 行）', 'rows=' + s2.cl + ' warn=' + s2.warn);
    await ev("document.querySelectorAll('.sub-panel .sub-act.primary')[0].click(); 1");
    await sleep(500);
    const s3 = JSON.parse(String(await ev("JSON.stringify({"
      + "file:(document.querySelector('.sub-panel .sub-file')||{}).textContent||'',"
      + "letter:(document.querySelector('.sub-panel .sub-letter')||{}).textContent||'',"
      + "clFile:(function(){var e=document.querySelector('.sub-panel .sub-cl[data-k=\"fileNameFinal\"] .cl-value');return e?e.textContent:'';})(),"
      + "pkt:subState.packet||{},copyLen:String((subState.packet||{}).text||'').length,"
      + "docLen:String(currentRaw||'').length})")));
    ok(/文件名：.+\.\w+$/.test(s3.file) && String(s3.letter).length > 0,
      '步7-4 ④ 出包：文件名 + 投稿信都生成', J(String(s3.file)));
    ok(s3.pkt && s3.pkt.fileName === s3.clFile && s3.clFile.length > 0,
      '步7-5 ★★★ 清单里显示的最终文件名 == 出包产物文件名（两处各算一遍就会算出两个结果）', 'cl=' + s3.clFile);
    ok(!/-\.\w+$/.test(String(s3.pkt && s3.pkt.fileName)),
      '步7-6 ★★ 作者留空也不收出尾随 `-`（空占位符收边，CHG-16）', J(String(s3.pkt && s3.pkt.fileName)));
    ok(s3.copyLen >= s3.docLen && s3.copyLen > 0,
      '步7-7 出包正文是「原正文 + 规则」的副本（不是另编一份，也不是空的）', 'copy=' + s3.copyLen + ' doc=' + s3.docLen);
    ok(md5(DOC_REL) === m0,
      '步7-8 ★★★ 四步闭环走完，作品正文 md5 不变（②③④ 只提示 + 生成，绝不自动改正文）', m0);
    await ev("(function(){var b=document.getElementById('modal-cancel');if(b)b.click();return 1;})()");
    await sleep(400);
  }

  // ======================================================================
  console.log('\n--- 步 8：反向钉 —— 整轮走完，作品文件与设定卡都没被偷偷改 ---');
  {
    const mDoc = md5(DOC_REL);
    ok(mDoc === BASE_MD5.doc, '步8-1 ★★★ 整轮走查后正文 md5 与开局一致（写作台 + 投稿四步都没回写正文）', mDoc);
    const mCard = md5('设定/人物/张三.md');
    ok(mCard === BASE_MD5.card, '步8-2 ★★ 设定卡未被改写（侧栏/浮层/生成技能全是只读 + 单文件写盘）', mCard);
    // ★ 生成技能只写 glean-ai/skills/<名>/SKILL.md 这一个文件：目录里不该多出别的
    let sibs = [];
    try { sibs = fs.readdirSync(path.join(LIB, 'glean-ai', 'skills', '张三')).sort(); } catch (_) { sibs = []; }
    ok(J(sibs) === J(['SKILL.md']), '步8-3 ★★ 只写 SKILL.md 一个文件（技能目录里没有夹带产物）', J(sibs));
  }

  console.log('\n============================================');
  console.log('  批 6c 走查：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) console.log('  FAILED: ' + fails.join(' / '));
  ws.close();
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
})().catch((e) => {
  console.error('\n[FATAL] ' + (e && e.stack || e));
  process.exit(2);
});
