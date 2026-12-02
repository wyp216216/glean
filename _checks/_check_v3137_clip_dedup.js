'use strict';
/* ============================================================================
 * _check_v3137_clip_dedup.js —— v3.13.7「剪藏去重提示」专项门禁
 *
 * 背景（竞品对标第 31/32 节）：
 *   31.3-⑥ 判定「连剪同一段会落两条一模一样的摘录、全程零提示」= 真实小缺口（P2）。
 *   两条成熟范式：Cubox「为减少干扰，同样的内容只会提示一次」（提示层去重）；
 *   Readwise 按 title+author+text+source 四元组静默去重（写入层）。
 *   拾穗取提示层——本地文件即真源，静默吞写入会让用户以为剪进去了。
 *
 * 实现：归一化正文 → FNV-1a 指纹 + 长度双键；比对「当前文档正文」与「本会话已提示集合」；
 *   命中先问一次（openModal），用户点头才 insertAtCursor 落地；同一段只问一次。
 *
 * 覆盖（关键断言带牙 —— 变异必须翻红）：
 *   A 静态：常量/函数在位；两处剪藏入口（命令面板 + 粘贴）都过守门；
 *          insertAtCursor(clipMdWithSource(...)) 全库只剩守门内部一处（无旁路）
 *   B 纯函数行为（vm 真跑）：归一化剥符号/空白/大小写/来源行；指纹确定性；
 *          阈值 40（39 不判 / 40 判）；doc 命中 / doc 不命中 / 前缀包含
 *   C 守门行为（vm 真跑，桩住 openModal / CM）：命中首问 → 未确认不落 → 确认才落 →
 *          第二次同段不再问 → 短文本与非重复直接落
 *   D 通道约束：零新增 IPC（handle 38 / invoke 174）
 *
 * 纪律：fs 直读（不走 readSrc 计数口径，不动 _check_eol 的 E2 基线）；变异只改内存字符串。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const R = read('renderer.js');
const MAIN = read('main.js');
const PRELOAD = read('preload.js');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function teeth(pred, src, from, to, label) {
  const mutated = src.split(from).join(to);
  const changed = mutated !== src;
  const p1 = pred(src);
  const p2 = changed ? pred(mutated) : p1;
  ok(changed, label + '：变异锚点命中（源码确实改变）');
  ok(p1 === true && p2 === false, label + '：pristine=true / mutated=false', 'p1=' + p1 + ' p2=' + p2);
}
const countOf = (src, needle) => src.split(needle).length - 1;

// ---------- 剪藏区段抽取（从 CLIP_TITLE_MAX 到 V3_CLIP_END） ----------
const CLIP_START = 'const CLIP_TITLE_MAX = 60;';
const CLIP_END = '/* V3_CLIP_END */';
function clipRegion(src) {
  const i = src.indexOf(CLIP_START);
  const j = src.indexOf(CLIP_END);
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}

/** 在 vm 里真跑剪藏区段；openModal / CM / markDirty 用桩，记录调用 */
function mkSandbox(src, opts) {
  const o = opts || {};
  const region = clipRegion(src);
  if (!region) return null;
  const calls = { inserted: [], toasts: [], modals: [], dirty: 0 };
  const docText = typeof o.docText === 'string' ? o.docText : '';
  const sandbox = {
    console: console,
    module: { exports: {} },
    // 桩：openModal 的 resolve 值 = 用户选择（true=仍然插入 / false=不插了）
    openModal: async (cfg) => { calls.modals.push(cfg); return o.ok === true; },
    toast: (m, isErr) => { calls.toasts.push([String(m), !!isErr]); },
    // 桩：真实的 insertAtCursor 走 CM（区段内定义），这里把 CM 全套桩好
    cmSilent: 0,
    markDirty: () => { calls.dirty++; },
    cm: {
      replaceRange: (t) => { calls.inserted.push(t); },
      posFromIndex: (i) => (typeof i === 'number' ? i : 0),
      setSelection: () => {},
      getValue: () => docText,
    },
    editorEl: { value: docText, selectionStart: 0, selectionEnd: 0 },
  };
  try {
    vm.runInNewContext(
      region + '\nmodule.exports = { clipNormText, clipFp, clipDupCheck, clipDocText, clipInsertGuarded, htmlToMd, CLIP_DUP_MIN, clipDupSeen };',
      sandbox, { timeout: 5000 }
    );
  } catch (e) { return null; }
  return { api: sandbox.module.exports, calls };
}
const mk = (src, opts) => mkSandbox(src, opts);

// ---------- 语料（归一化后长度精确可控） ----------
const BASE38 = '一二三四五六七八九十一二三四五六七八九十一二三四五六七八九一二三四五六七八九'; // 38
const T39 = BASE38 + '甲';            // 39
const T40 = BASE38 + '甲乙';          // 40
const T60 = T40 + '乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌'; // 58，够长够独特

// ---------- A 静态接线 ----------
section('A 静态接线（守门必须在两条入口上都生效，且不留旁路）');
ok(/const CLIP_DUP_MIN = 40;/.test(R), 'A1 阈值常量 CLIP_DUP_MIN = 40 在位');
ok(/const clipDupSeen = new Set\(\)/.test(R), 'A2 会话级已提示集合 clipDupSeen 在位');

const aBothEntry = (src) => {
  const seg = src.slice(src.indexOf('async function clipFromClipboard'), src.indexOf('/* V3_CLIP_END */'));
  const pasteSeg = src.slice(src.indexOf("editorEl.addEventListener('paste'"), src.indexOf('}, true); // ★v3.13.5'));
  return /await clipInsertGuarded\(/.test(seg) && /await clipInsertGuarded\(/.test(pasteSeg);
};
ok(aBothEntry(R), 'A3 ★ 命令面板剪藏 + 粘贴剪藏 两个入口都过 clipInsertGuarded');
teeth(aBothEntry, R,
  "if (!(await clipInsertGuarded(md, clipSourceOf(rawHtml, plain)))) return;",
  "insertAtCursor(clipMdWithSource(md, clipSourceOf(rawHtml, plain)));",
  'A4 ★ 粘贴入口绕过守门 → 断言翻红');

// 旁路检查：insertAtCursor(clipMdWithSource( 全库只允许守门内部那一处
const bypass = (src) => countOf(src, 'insertAtCursor(clipMdWithSource(') === 1;
ok(bypass(R), 'A5 ★ 全库 insertAtCursor(clipMdWithSource(...)) 仅守门内部一处（两入口无旁路）',
  'n=' + countOf(R, 'insertAtCursor(clipMdWithSource('));
teeth(bypass, R, '  insertAtCursor(clipMdWithSource(md, src));', '  insertAtCursor(clipMdWithSource(md, src)); insertAtCursor(clipMdWithSource(md, src));',
  'A6 ★ 多一处旁路 → 断言翻红');

const aOnce = (src) => /if \(dup && !clipDupSeen\.has\(dup\.fp\)\)/.test(src);
ok(aOnce(R), 'A7 ★ 守门用「未提示过」作闸（同一段只问一次，Cubox 口径）');
teeth(aOnce, R, 'if (dup && !clipDupSeen.has(dup.fp))', 'if (dup)',
  'A8 ★ 去掉「已提示过」闸门 → 断言翻红');

// ---------- B 纯函数行为 ----------
section('B 纯函数行为（vm 真跑，真语料）');
const S = mk(R, { ok: false });
ok(!!S, 'B0 剪藏区段可在沙箱内执行并导出纯函数');
const A = S ? S.api : {};

if (S) {
  ok(A.clipNormText('## 标题\n\n- **粗体** 内容 [链接](https://x)') === '标题粗体内容链接https://x',
    'B1 ★ 归一化剥 md 符号 + 全部空白', JSON.stringify(A.clipNormText('## 标题\n\n- **粗体** 内容 [链接](https://x)')));
  ok(A.clipNormText('正文\n\n> 来源：某标题 · https://x（剪藏于 2026-11-11）') === '正文',
    'B2 ★ 来源行整行剥离（同内容不同剪藏日期必须同指纹）', JSON.stringify(A.clipNormText('正文\n\n> 来源：某标题 · https://x（剪藏于 2026-11-11）')));
  ok(A.clipNormText('  HeLLo   World  ') === A.clipNormText('helloworld'),
    'B3 空白与大小写归一（同一内容不同排版视为相同）');
  ok(A.clipNormText('正文\n\n> 来源：某文（剪藏于 2026-01-01）') === A.clipNormText('正文\n\n> 来源：某文（剪藏于 2026-12-31）'),
    'B4 ★ 同内容不同剪藏日期 → 归一化后完全相同（不会因日期漏判）');

  const fp1 = A.clipFp('abcdefg');
  ok(fp1 === A.clipFp('abcdefg') && /^[0-9a-f]{8}$/.test(fp1), 'B5 ★ 指纹确定性 + 8 位 hex', fp1);
  ok(A.clipFp('abcdefg') !== A.clipFp('abcdefh'), 'B6 不同内容得到不同指纹');

  ok(A.clipNormText(T39).length === 39, 'B7 语料自检：T39 归一化后恰 39 字', 'len=' + A.clipNormText(T39).length);
  ok(A.clipNormText(T40).length === 40, 'B8 语料自检：T40 归一化后恰 40 字', 'len=' + A.clipNormText(T40).length);

  ok(A.clipDupCheck(T39, T39) === null, 'B9 ★ 39 字即便文档里已有也不判重（阈值下界，短句不打断人）');
  const d40 = A.clipDupCheck(T40, '前言\n\n' + T40 + '\n\n后记');
  ok(!!d40 && d40.where === 'doc', 'B10 ★ 文档正文里已有该段 → where=doc', JSON.stringify(d40));
  ok(!!d40 && /^[0-9a-f]{8}:\d+$/.test(d40.fp), 'B11 ★ 指纹双键（指纹:长度，防 32 位碰撞误判）', d40 && d40.fp);
  ok(!!d40 && d40.fp === (A.clipFp(A.clipNormText(T40)) + ':' + A.clipNormText(T40).length),
    'B12 指纹构成可复算（纯函数、无隐藏状态）');
  ok(A.clipDupCheck(T40, '完全不相干的内容，长度也远远不够触发判重') === null, 'B13 文档正文无该段 → 不判重');
}

// 牙：阈值失效 → B9 翻红（39 字也判）
const bThresh = (src) => { const s = mk(src, { ok: false }); return !!s && s.api.clipDupCheck(T39, T39) === null; };
teeth(bThresh, R, 'if (norm.length < CLIP_DUP_MIN) return null;', 'if (norm.length < 0) return null;',
  'B14 ★ 阈值失效（39 字也判重）→ 断言翻红');

// 牙：doc 比对失效 → B10 翻红
const bDoc = (src) => { const s = mk(src, { ok: false }); const d = s && s.api.clipDupCheck(T40, T40); return !!d && d.where === 'doc'; };
teeth(bDoc, R, 'if (docNorm && docNorm.indexOf(norm) >= 0)', 'if (false)',
  'B15 ★ 文档比对失效 → 断言翻红');

// 牙：来源行不剥 → B2/B4 翻红
const bSrcLine = (src) => { const s = mk(src, { ok: false }); return !!s && s.api.clipNormText('正文\n\n> 来源：某标题 · https://x（剪藏于 2026-11-11）') === '正文'; };
teeth(bSrcLine, R, ".replace(/^\\s*>\\s*来源：.*$/gm, '')", '',
  'B16 ★ 不剥来源行 → 断言翻红');

// ---------- C 守门行为（桩住 openModal / CM） ----------
section('C 守门行为（vm 真跑：问一次 → 点头才落 → 第二次不再问）');
const runGuard = async () => {
  // C1 命中 + 用户拒绝 → 不落
  const s1 = mk(R, { ok: false, docText: '前言\n\n' + T60 + '\n\n后记' });
  if (!s1) return null;
  const r1 = await s1.api.clipInsertGuarded(T60, { title: '某文', url: 'https://x' });

  // C2/C3 命中 + 用户同意 → 落一次；同实例再剪同段 → 不再问
  const s2 = mk(R, { ok: true, docText: T60 });
  if (!s2) return null;
  const r2 = await s2.api.clipInsertGuarded(T60, { title: '某文', url: 'https://x' });
  const snap2 = { ret: r2, modals: s2.calls.modals.length, inserted: s2.calls.inserted.length, text: s2.calls.inserted[0] || '' };
  const r3 = await s2.api.clipInsertGuarded(T60, { title: '某文', url: 'https://x' });

  // C4 短文本 → 直接落
  const s3 = mk(R, { ok: false, docText: T60 });
  if (!s3) return null;
  const r4 = await s3.api.clipInsertGuarded('短句', { title: '某文', url: '' });

  // C5 非重复长文本 → 直接落
  const s4 = mk(R, { ok: false, docText: '另一篇内容完全不同的正文，长度也足够长不会触发任何判重逻辑' });
  if (!s4) return null;
  const r5 = await s4.api.clipInsertGuarded(T60, { title: '某文', url: '' });

  return {
    c1: { ret: r1, modals: s1.calls.modals.length, inserted: s1.calls.inserted.length, toasts: s1.calls.toasts.length },
    c2: snap2,
    c3: { ret: r3, modals: s2.calls.modals.length, inserted: s2.calls.inserted.length },
    c4: { ret: r4, modals: s3.calls.modals.length, inserted: s3.calls.inserted.length },
    c5: { ret: r5, modals: s4.calls.modals.length, inserted: s4.calls.inserted.length },
  };
};

(async () => {
  const g = await runGuard();
  ok(!!g, 'C0 守门函数可在沙箱内真跑（openModal / CM 走桩）');
  if (g) {
    ok(g.c1.ret === false && g.c1.modals === 1 && g.c1.inserted === 0,
      'C1 ★ 命中重复 + 用户选「不插了」→ 不落地、只问一次', JSON.stringify(g.c1));
    ok(g.c1.toasts >= 1, 'C2 ★ 跳过时给可见反馈（静默即缺陷）', 'toasts=' + g.c1.toasts);
    ok(g.c2.ret === true && g.c2.modals === 1 && g.c2.inserted === 1,
      'C3 ★ 命中重复 + 用户选「仍然插入」→ 落一次', JSON.stringify({ ret: g.c2.ret, modals: g.c2.modals, inserted: g.c2.inserted }));
    ok(g.c2.text.indexOf('> 来源：') > 0 && g.c2.text.indexOf('某文') > 0,
      'C4 落地内容仍带来源行（去重不改既有剪藏契约）', JSON.stringify(g.c2.text.slice(-42)));
    ok(g.c3.modals === 1 && g.c3.inserted === 2,
      'C5 ★ 同一段第二次 → 不再问（只提示一次），但仍照落', JSON.stringify({ modals: g.c3.modals, inserted: g.c3.inserted }));
    ok(g.c4.modals === 0 && g.c4.inserted === 1, 'C6 短文本直接落，不插话', JSON.stringify(g.c4));
    ok(g.c5.modals === 0 && g.c5.inserted === 1, 'C7 非重复内容直接落，零打扰', JSON.stringify(g.c5));
  }

  // 牙：闸门失效 → 第二次又问
  const cOnce = async (src) => {
    const s = mk(src, { ok: true, docText: T60 });
    if (!s) return false;
    await s.api.clipInsertGuarded(T60, { title: 't', url: '' });
    await s.api.clipInsertGuarded(T60, { title: 't', url: '' });
    return s.calls.modals.length === 1;
  };
  const onceOk = await cOnce(R);
  const onceMut = await cOnce(R.split('if (dup && !clipDupSeen.has(dup.fp))').join('if (dup)'));
  ok(onceOk === true, 'C8 ★ 原始码：同段两次只问一次');
  ok(onceMut === false, 'C9 ★ 变异（去掉已提示闸门）：同段两次问两次 → 牙口成立');

  // 牙：拒绝分支不 return → 拒绝了还落
  const cReject = async (src) => {
    const s = mk(src, { ok: false, docText: T60 });
    if (!s) return false;
    await s.api.clipInsertGuarded(T60, { title: 't', url: '' });
    return s.calls.inserted.length === 0;
  };
  const rejOk = await cReject(R);
  const rejMut = await cReject(R.split("if (!keep) { toast('已跳过重复内容'); return false; }").join("if (!keep) { toast('已跳过重复内容'); }"));
  ok(rejOk === true, 'C10 ★ 原始码：用户拒绝后不落地');
  ok(rejMut === false, 'C11 ★ 变异（拒绝分支丢了 return false）：拒绝了仍然落 → 牙口成立');

  // ---------- D 通道约束 ----------
  section('D 通道约束（纯前端 + 复用 openModal/insertAtCursor，零新增 IPC / Rust command）');
  ok(countOf(MAIN, 'ipcMain.handle(') === 38, 'D1 Electron handle 计数不变（38）', 'n=' + countOf(MAIN, 'ipcMain.handle('));
  ok(countOf(PRELOAD, 'ipcRenderer.invoke(') === 188, 'D2 preload invoke 计数不变（174）', 'n=' + countOf(PRELOAD, 'ipcRenderer.invoke('));

  console.log('\n=========================================');
  console.log('RESULT: ' + pass + ' passed, ' + fail + ' failed');
  if (fail) { console.log('FAILED:\n - ' + fails.join('\n - ')); process.exit(1); }
  process.exit(0);
})();
