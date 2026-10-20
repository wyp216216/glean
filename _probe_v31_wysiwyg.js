/* ============================================================================
 * _probe_v31_wysiwyg.js —— v3.1 REQ #7「预览即编辑」CDP 真机走查
 *
 * 验的是「用户点开编辑档 → 直接在渲染结果上改字 → 按保存 → 磁盘上的 md 真的变了」，
 * 不是「代码看起来对不对」。全部走真实点击 + 真实 execCommand/insertText，
 * 不直调 setMode / save / wysWriteBack 这些模块级函数（它们在 renderer.js 里是
 * let/function，不在 window 上，CDP 直调只会 ReferenceError —— 见 s10 探针教训）。
 *
 * 五段（每段都配「反例不许发生」）：
 *   0  基线：fixture 是 markdown 档（CM 双栏），contentEl 隐藏、editorEl 可见
 *   1  进编辑档：contentEl 可见可编辑、editorEl 隐藏、#content 挂 wysiwyg-editing
 *   2  ★ 核心往返：改 DOM 文字 → 保存 → 磁盘 md 变了，且只变该变的那一处
 *   3  ★ 富节点保真：公式 / 代码块 / mermaid 在 DOM 里是渲染态，保存后 md 里仍是原始载荷
 *   4  ★ 源码级写入口守卫：编辑档下调 insertText 一类必须被拦（toast 提示切档），
 *      且**不能**把 CM 镜像改掉（否则 DOM 回写会覆盖掉它 = 用户改动丢失）
 *   5  切档不丢字：打字后 200ms 内立刻切 markdown 档，最后的击键必须还在
 *
 * 判可见性一律 getBoundingClientRect()（display:none 下 getComputedStyle 不返 'none'）。
 * 读文本一律读 DOM，不读模块变量。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_wys.sh（PORT 9471）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ARG = process.argv.slice(2);
const argOf = (n) => { const i = ARG.indexOf(n); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9471);
const LIB = argOf('--lib') || '';
const PROFILE = argOf('--userdata') || '';

const kit = require(path.join(__dirname, 'tests', 'walkthrough', '_probe-kit'));
const T = kit.reporter();
const ok = T.ok;
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };
const L = kit.library(LIB);

const DOC = '正文/往返.md';

/* ---------- DOM 快照：只读，零模块变量 ---------- */
const SNAP = `(() => {
  const ce = document.getElementById('content');
  const ed = document.getElementById('editor');
  const r = (el) => { if (!el) return { miss: 1 }; const b = el.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height) }; };
  return {
    mode: document.getElementById('mode-seg') ? document.getElementById('mode-seg').dataset.mode : null,
    contentRect: r(ce), editorRect: r(ed),
    contentHidden: ce ? ce.classList.contains('hidden') : null,
    editorHidden: ed ? ed.classList.contains('hidden') : null,
    editing: ce ? ce.classList.contains('wysiwyg-editing') : null,
    contentEditable: ce ? ce.getAttribute('contenteditable') : null,
    h1: ce ? Array.from(ce.querySelectorAll('h1')).map(n => (n.textContent || '').trim()) : [],
    katexCount: ce ? ce.querySelectorAll('.katex').length : 0,
    mermaidCount: ce ? ce.querySelectorAll('[data-mmd-src]').length : 0,
    // ★ class 实际形如 "hljs language-js"（highlight.js 加了自己的 hljs 类）→ 取 language- 后缀
    // ★★ 正则写在模板字符串里，反斜杠必须双写（\\s \\S）：
    //   单写会被 JS 模板字符串吃掉（\s 变 s），正则在真机里变成 /(?:^|s)language-(S+)/ → 永不命中。
    //   第一版就是这么假红的（DOM 里明明有 hljs language-js，探针读到空数组）。
    codeLang: ce ? Array.from(ce.querySelectorAll('pre code'))
      .map(n => { const m = /(?:^|\\s)language-(\\S+)/.exec(String(n.className || '')); return m ? m[1] : ''; })
      .filter(Boolean) : [],
    toasts: Array.from(document.querySelectorAll('.toast-item')).map(n => (n.textContent || '')),
  };
})()`;

/* ---------- 点模式按钮（真实点击） ---------- */
const CLICK_MODE = (id) => `(async () => {
  const b = document.getElementById(${JSON.stringify(id)});
  if (!b) return { step: 'no-btn', id: ${JSON.stringify(id)} };
  b.click();
  await new Promise(r => setTimeout(r, 350));
  const ts = Array.from(document.querySelectorAll('.toast-item'));
  window.__wysToast = ts.map(n => n.textContent || '');
  return { step: 'clicked', mode: document.getElementById('mode-seg').dataset.mode };
})()`;

/* ---------- ★ 在第一个段落末尾插一句话（模拟用户真的在渲染结果里打字） ----------
 * 用 execCommand('insertText')：它走浏览器输入管线，**会派发 input 事件** ——
 * 这正是 wysWriteBack 防抖的触发源。直接改 textContent 不会派发 input，那是作弊。 */
const TYPE_INTO_FIRST_P = (text) => `(() => {
  const ce = document.getElementById('content');
  if (!ce) return { step: 'no-content' };
  const ps = Array.from(ce.querySelectorAll('p')).filter(n => (n.textContent || '').trim().length > 0);
  if (!ps.length) return { step: 'no-p' };
  const p = ps[0];
  p.focus();
  const rng = document.createRange();
  rng.selectNodeContents(p);
  rng.collapse(false);                       // 光标落到段末
  const sel = window.getSelection();
  sel.removeAllRanges(); sel.addRange(rng);
  const before = p.textContent;
  document.execCommand('insertText', false, ${JSON.stringify(text)});
  return { step: 'typed', before: before, after: p.textContent, focused: document.activeElement === p || ce.contains(document.activeElement) };
})()`;

/* ---------- 点保存（真实点击） ---------- */
const CLICK_SAVE = `(async () => {
  const b = document.getElementById('btn-save');
  if (!b) return { step: 'no-btn' };
  b.click();
  await new Promise(r => setTimeout(r, 900));
  const ts = Array.from(document.querySelectorAll('.toast-item'));
  return { step: 'clicked', toasts: ts.map(n => n.textContent || '') };
})()`;

/* ---------- 读 CM 镜像（只读）：editorEl.value 是 defineProperty 代理 → 读的就是 CM doc ---------- */
const CM_VALUE = `(() => {
  const ed = document.getElementById('editor');
  return ed ? String(ed.value || '') : null;
})()`;

(async () => {
  const P = await kit.connect({ port: PORT });
  if (!P || !P.ev) { console.log('  [abort] CDP 连不上'); T.done(P); return; }

  console.log('\n===== v3.1 REQ #7 真机走查：编辑档 = 所见即所得 =====');
  console.log('  fixture: lib=' + LIB + ' profile=' + PROFILE);

  const md0 = L.read(DOC);
  const md5_0 = L.md5(DOC);
  ok(md0.length > 0, '★ fixture 前提：目标文档在盘上且非空', 'len=' + md0.length + ' md5=' + md5_0.slice(0, 8));

  /* ---------- 0. 基线（markdown 档） ---------- */
  console.log('\n---------- 0. 基线（fixture 设为 markdown 档） ----------');
  const b = await P.ev(SNAP);
  ok(!!b && b.mode === 'markdown', '★ fixture 起点 = markdown 档', b ? 'mode=' + b.mode : 'ev 失败');
  ok(!!b && b.contentHidden === true && b.editorHidden === false,
    '★ markdown 档：CM 可见、contentEl 隐藏（零字面量推断，直接看 class）',
    b ? 'content.hidden=' + b.contentHidden + ' editor.hidden=' + b.editorHidden : 'ev 失败');
  ok(!!b && b.editorRect.w > 0 && b.editorRect.h > 0,
    '★ CM 编辑器真占位（可见性判据用 rect，不用 getComputedStyle）', b ? J(b.editorRect) : 'ev 失败');

  /* ---------- 1. 进编辑档 ---------- */
  console.log('\n---------- 1. 点「编辑」进所见即所得档 ----------');
  const c1 = await P.ev(CLICK_MODE('btn-mode-edit'));
  ok(!!c1 && c1.step === 'clicked' && c1.mode === 'edit', '★ 真实点击 #btn-mode-edit 后 mode=edit', J(c1));
  await P.frame();
  const e1 = await P.ev(SNAP);
  ok(!!e1 && e1.contentHidden === false && e1.editorHidden === true,
    '★★ 编辑档：contentEl 可见、CM 隐藏（角色互换）',
    e1 ? 'content.hidden=' + e1.contentHidden + ' editor.hidden=' + e1.editorHidden : 'ev 失败');
  ok(!!e1 && e1.contentRect.w > 0 && e1.contentRect.h > 0,
    '★★ contentEl 真占位（w/h > 0 —— 否则后面的坐标类断言全是零值假绿）', e1 ? J(e1.contentRect) : 'ev 失败');
  ok(!!e1 && e1.contentEditable === 'true',
    '★★★ contentEl 是 contenteditable=true（能不能直接改字，看这一条）', e1 ? 'contenteditable=' + e1.contentEditable : 'ev 失败');
  ok(!!e1 && e1.editing === true,
    '★ #content 挂 wysiwyg-editing（虚线轮廓 = 用户知道自己在编辑态）', e1 ? 'class=' + e1.editing : 'ev 失败');
  ok(!!e1 && e1.h1.length > 0, '★ 渲染结果显示出来了（h1 在位）', e1 ? J(e1.h1) : 'ev 失败');

  /* ---------- 2. ★ 核心往返 ---------- */
  console.log('\n---------- 2. ★ 核心：在渲染结果里打字 → 保存 → 磁盘 md 变 ----------');
  const MARK = '【探针插入】';
  const t1 = await P.ev(TYPE_INTO_FIRST_P(MARK));
  ok(!!t1 && t1.step === 'typed' && String(t1.after).indexOf(MARK) >= 0,
    '★ 真实输入管线插入成功（execCommand insertText → 会派发 input 事件）', J(t1));

  // 等防抖 300ms 落地 + 一帧
  await kit.sleep(500); await P.frame();

  const cm1 = await P.ev(CM_VALUE);
  ok(typeof cm1 === 'string' && cm1.indexOf(MARK) >= 0,
    '★★ CM 镜像已同步（DOM → md 回写走了 wysWriteBack，不是等保存才转）',
    cm1 == null ? 'editor 不存在' : '镜像长度 ' + cm1.length + ' 含标记=' + (cm1.indexOf(MARK) >= 0));

  const s2 = await P.ev(CLICK_SAVE);
  ok(!!s2 && s2.step === 'clicked', '★ 点了保存按钮', J(s2 && s2.toasts));
  ok(!!s2 && s2.toasts.some(t => t.indexOf('已保存') >= 0),
    '★ 保存成功 toast 出现', s2 ? J(s2.toasts) : 'ev 失败');

  const md1 = L.read(DOC);
  const md5_1 = L.md5(DOC);
  ok(md5_1 !== md5_0, '★★★ 磁盘上 md 的 md5 变了（真的写盘了，不是只改了内存）', md5_0.slice(0, 8) + ' → ' + md5_1.slice(0, 8));
  ok(md1.indexOf(MARK) >= 0, '★★★ 磁盘 md 里含探针插入的那句话', '含标记=' + (md1.indexOf(MARK) >= 0));

  // 「只变该变的那一处」：去掉标记后，与原文逐字节相等
  const md1Stripped = md1.split(MARK).join('');
  ok(md1Stripped === md0,
    '★★★ 除了插入的那句话，md 其余部分**逐字节未变**（往返没有擅自改写格式）',
    md1Stripped === md0 ? '差异为空' : ('长度 ' + md1Stripped.length + ' vs 原始 ' + md0.length));

  /* ---------- 3. ★ 富节点保真 ---------- */
  console.log('\n---------- 3. ★ 富节点：渲染态 DOM → md 原始载荷 ----------');
  // ★ 取 DOM 快照必须在**编辑档**下取：第 2 段末尾保存后仍在编辑档，但为防中途被别的路径
  //   切档/重渲，这里显式确认一次（若已不在编辑档则重新进入），避免读到 contentEl 隐藏态（全 0）。
  const ensureWys = await P.ev(`(async () => {
    const seg = document.getElementById('mode-seg');
    if (seg && seg.dataset.mode !== 'edit') {
      document.getElementById('btn-mode-edit').click();
      await new Promise(r => setTimeout(r, 400));
    }
    const ce = document.getElementById('content');
    return { mode: seg ? seg.dataset.mode : null, editing: ce ? ce.getAttribute('contenteditable') : null };
  })()`);
  ok(!!ensureWys && ensureWys.mode === 'edit' && ensureWys.editing === 'true',
    '★ 取富节点快照前确认仍在编辑档（否则读到隐藏态 = 全 0 假绿）', J(ensureWys));
  const e3 = await P.ev(SNAP);
  ok(!!e3 && e3.katexCount > 0, '★ DOM 里公式真的渲染出来了（.katex 节点在位）', e3 ? 'n=' + e3.katexCount : 'ev 失败');
  ok(!!e3 && e3.mermaidCount > 0, '★ DOM 里 mermaid 块在位（带 data-mmd-src 原始载荷）', e3 ? 'n=' + e3.mermaidCount : 'ev 失败');
  ok(!!e3 && e3.codeLang.indexOf('js') >= 0, '★ 代码块渲染出 language-js', e3 ? J(e3.codeLang) : 'ev 失败');

  const katexSrc = (md0.match(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g) || []);
  ok(katexSrc.length > 0, '★ 原文里确实有公式源', 'n=' + katexSrc.length);
  const katexKept = katexSrc.every(s => md1.indexOf(s) >= 0);
  ok(katexKept,
    '★★★ 保存后 md 里公式仍是**原始 TeX 源**（不是被 turndown 转成一堆 <span> 文本）',
    katexKept ? '全部保留' : ('丢失：' + J(katexSrc.filter(s => md1.indexOf(s) < 0))));

  ok(/```mermaid/.test(md1) && md1.indexOf(md0.match(/```mermaid[\s\S]*?```/)?.[0] || '\u0000') >= 0,
    '★★★ mermaid 围栏块原样保留（含 data-mmd-src 的原始图源，不是渲染出的 svg）',
    /```mermaid/.test(md1) ? '围栏在' : '围栏丢了');

  const codeBlock0 = md0.match(/```js[\s\S]*?```/);
  ok(!!codeBlock0 && md1.indexOf(codeBlock0[0]) >= 0,
    '★★★ js 代码块逐字节保留（语言标记 + 缩进都没被洗掉）',
    codeBlock0 ? '保留=' + (md1.indexOf(codeBlock0[0]) >= 0) : '原文无 js 块');

  /* ---------- 4. ★ 多次回写不得互相覆盖 ---------- */
  console.log('\n---------- 4. ★ 连续两次改动：第二次回写不许盖掉第一次 ----------');
  // ★ 这一段为什么不验「守卫是否拦截」：11 个源码级写入口（insertText / aiWriteEditor /
  //   v215 三件 / 查找替换 / 表格面板 / 上传替换 / 存入素材）在真机上要么藏在菜单深处、
  //   要么需要 AI 会话 / 文件选择框，CDP 里跑不通（会挂到审批卡被点掉为止）。
  //   它们由 _check_v31_wysiwyg.js 的 C 段 11 条静态锚逐个钉住 —— 静态管"有没有守卫"，
  //   真机管"守卫之外那件事对不对"。这里验的是**最容易出事的后果**：
  //   wysWriteBack 每次都用**整棵 DOM** 重新生成 md 再覆盖镜像，
  //   若某次只转了局部/或拿旧快照覆盖，用户前一次改动就静默消失了（= 数据丢失）。
  //   故连续改两次，两个标记必须同时在。
  const before4 = await P.ev(CM_VALUE);
  const tamper = await P.ev(`(() => {
    const ce = document.getElementById('content');
    const ps = Array.from(ce.querySelectorAll('p')).filter(n => (n.textContent||'').trim().length > 0);
    const p = ps[0];
    p.focus();
    const rng = document.createRange(); rng.selectNodeContents(p); rng.collapse(false);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(rng);
    document.execCommand('insertText', false, '【第二个标记】');
    return { ok: true };
  })()`);
  ok(!!tamper && tamper.ok === true, '★ 再次真实输入（第二次改动）', J(tamper));
  await kit.sleep(500); await P.frame();
  const after4 = await P.ev(CM_VALUE);
  ok(typeof after4 === 'string' && after4.indexOf('【第二个标记】') >= 0,
    '★★ 第二次改动也进了 CM 镜像（防抖不是只生效一次）',
    '含第二标记=' + (typeof after4 === 'string' && after4.indexOf('【第二个标记】') >= 0));
  ok(typeof after4 === 'string' && after4.indexOf(MARK) >= 0,
    '★★★ 第一次改动的标记**仍在**（第二次回写没把第一次的覆盖掉）',
    '含首标记=' + (typeof after4 === 'string' && after4.indexOf(MARK) >= 0));

  /* ---------- 5. 切档不丢字 ---------- */
  console.log('\n---------- 5. ★ 打字后立刻切档：最后的击键不许丢 ----------');
  const type5 = await P.ev(`(() => {
    const ce = document.getElementById('content');
    const ps = Array.from(ce.querySelectorAll('p')).filter(n => (n.textContent||'').trim().length > 0);
    const p = ps[0];
    p.focus();
    const rng = document.createRange(); rng.selectNodeContents(p); rng.collapse(false);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(rng);
    document.execCommand('insertText', false, '【末字】');
    return { ok: true };
  })()`);
  ok(!!type5 && type5.ok === true, '★ 输入「末字」', J(type5));
  // ★ 不等防抖（300ms 内）就切档 —— 这正是 flushWys 存在的理由
  const c5 = await P.ev(CLICK_MODE('btn-mode-markdown'));
  ok(!!c5 && c5.step === 'clicked' && c5.mode === 'markdown', '★ 立刻切到 markdown 档', J(c5));
  await P.frame();
  const cm5 = await P.ev(CM_VALUE);
  ok(typeof cm5 === 'string' && cm5.indexOf('【末字】') >= 0,
    '★★★ 切档前 flushWys 生效：防抖未到时切档也不丢最后两个击键',
    '含末字=' + (typeof cm5 === 'string' && cm5.indexOf('【末字】') >= 0));

  const e5 = await P.ev(SNAP);
  ok(!!e5 && e5.editorHidden === false && e5.contentHidden === true,
    '★★ 切到 markdown 档后角色再换回来（CM 可见 / contentEl 隐藏）',
    e5 ? 'content.hidden=' + e5.contentHidden + ' editor.hidden=' + e5.editorHidden : 'ev 失败');
  ok(!!e5 && e5.editing === false,
    '★★ 退出编辑档后 wysiwyg-editing 已摘掉（虚线轮廓不残留）', e5 ? 'class=' + e5.editing : 'ev 失败');

  /* ---------- 6. 收尾落盘 ---------- */
  console.log('\n---------- 6. 收尾：再保存一次，确认三段改动全落盘 ----------');
  await P.ev(CLICK_SAVE);
  await kit.sleep(400);
  const md2 = L.read(DOC);
  ok(md2.indexOf(MARK) >= 0 && md2.indexOf('【第二个标记】') >= 0 && md2.indexOf('【末字】') >= 0,
    '★★★ 三个标记全部落盘（两次防抖回写 + 一次切档 flush 都没丢）',
    J({ 一: md2.indexOf(MARK) >= 0, 二: md2.indexOf('【第二个标记】') >= 0, 末: md2.indexOf('【末字】') >= 0 }));
  const stripAll = md2.split(MARK).join('').split('【第二个标记】').join('').split('【末字】').join('');
  ok(stripAll === md0,
    '★★★ 去掉三个标记后与原文逐字节相等（三轮改动都没破坏原格式）',
    stripAll === md0 ? '差异为空' : ('长度 ' + stripAll.length + ' vs 原始 ' + md0.length));

  // 留证：把最终 md 落一份给人工看
  try {
    fs.writeFileSync(path.join(__dirname, 'build-tmp', '_wys_final.md'), md2, 'utf8');
    ok(true, '★ 最终 md 已落 build-tmp/_wys_final.md 供人工目检');
  } catch (e) { ok(false, '★ 落证文件', String(e && e.message)); }

  T.done(P);
})().catch((e) => {
  console.log('  [fatal] ' + (e && e.stack ? e.stack : e));
  T.done(null);
});
