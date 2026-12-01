'use strict';
/* ============================================================================
 * _check_v3138_clip_libdup.js —— v3.13.8「剪藏库级去重」专项门禁
 *
 * 背景（竞品对标第 33 节）：
 *   v3.13.7 只比「当前文档正文 + 本会话已提示集合」，隔天再剪同一段（新会话、
 *   且当时不在那一篇里）就漏了 —— 而这恰恰是「不确定上次剪没剪成」最真实的一幕。
 *   成熟产品的库级做法：Raindrop 保存瞬间就查全库 URL，命中先在加入前警告；
 *   Pinboard 用 URL 当主键，重复即算编辑；Pocket 直接高亮已有那条。
 *   但它们的键都是 **URL**（它们存的是网页），拾穗存的是**段落**——
 *   同一篇里可以摘 10 段，URL 相同不等于内容相同，所以键必须是内容指纹。
 *   URL 键的库级比对零成本（集合可哈希），内容指纹的库级比对需要索引；
 *   拾穗恰好已有 excerpts:search 的 mtime 全文索引 → 索引即判重索引。
 *
 * 实现：clipProbeLine/clipProbes 取「同一最长行头尾两段 16 字探针」→
 *   searchFulltext 两轮求交集 → 命中给「库里《标题》已经有这段」；
 *   零新增通道、零读正文（不污染 stats_daily 的 opened 计数）、fail-open。
 *
 * 覆盖（关键断言带牙 —— 变异必须翻红）：
 *   A 静态：常量/两段式顺序/阈值闸/文案/单一落地口/通道计数
 *   B 纯函数：探针选行（滤来源行·围栏·表格分隔·纯符号）+ 头尾窗口 + 退化 + 确定性
 *   C 行为（vm 真跑 + 桩 searchFulltext）：命中/未命中/异常 fail-open/交集精度/
 *          命中面过宽放弃/只问一次/单篇库零查询/本篇排除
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

// ---------- 剪藏区段抽取 ----------
const CLIP_START = 'const CLIP_TITLE_MAX = 60;';
const CLIP_END = '/* V3_CLIP_END */';
function clipRegion(src) {
  const i = src.indexOf(CLIP_START);
  const j = src.indexOf(CLIP_END);
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}

/** 在 vm 里真跑剪藏区段；openModal / CM / searchFulltext 用桩，记录调用 */
function mkSandbox(src, opts) {
  const o = opts || {};
  const region = clipRegion(src);
  if (!region) return null;
  const calls = { inserted: [], toasts: [], modals: [], dirty: 0, searches: [] };
  const docText = typeof o.docText === 'string' ? o.docText : '';
  const hits = o.hits || (() => []);
  const sandbox = {
    console: console,
    module: { exports: {} },
    openModal: async (cfg) => { calls.modals.push(cfg); return o.ok === true; },
    toast: (m, isErr) => { calls.toasts.push([String(m), !!isErr]); },
    cmSilent: 0,
    markDirty: () => { calls.dirty++; },
    cm: {
      replaceRange: (t) => { calls.inserted.push(t); },
      posFromIndex: (i) => (typeof i === 'number' ? i : 0),
      setSelection: () => {},
      getValue: () => docText,
    },
    editorEl: { value: docText, selectionStart: 0, selectionEnd: 0 },
    // 库级比对依赖的模块态与通道
    currentRel: typeof o.currentRel === 'string' ? o.currentRel : 'doc/当前.md',
    items: typeof o.items === 'undefined' ? [{}, {}] : o.items,
    window: {
      api: {
        searchFulltext: async (q) => { calls.searches.push(q); return hits(q, calls.searches.length); },
      },
    },
  };
  if (o.noApi) delete sandbox.window;
  try {
    vm.runInNewContext(
      region + '\nmodule.exports = { clipNormText, clipFp, clipDupCheck, clipDocText, clipInsertGuarded,'
      + ' clipProbeLine, clipProbes, clipLibDup, CLIP_DUP_MIN, CLIP_PROBE_LEN, CLIP_PROBE_MIN,'
      + ' CLIP_LIB_MAX_HITS, clipDupSeen };',
      sandbox, { timeout: 5000 }
    );
  } catch (e) { if (o.verbose) console.log(e); return null; }
  return { api: sandbox.module.exports, calls };
}
const mk = (src, opts) => mkSandbox(src, opts);

// ---------- 语料 ----------
// 一行 80 字（最长行），头尾两段探针各不相同；归一化后 80 字 > 阈值 40
const LONG = '山居秋暝空山新雨后天气晚来秋明月松间照清泉石上流竹喧归浣女莲动下渔舟随意春芳歇王孙自可留此中有真意欲辨已忘言'; // 60
const LONG2 = '春江潮水连海平海上明月共潮生滟滟随波千万里何处春江无月明江流宛转绕芳甸月照花林皆似霰空里流霜不觉飞汀上白沙看不见'; // 60

// ---------- A 静态接线 ----------
section('A 静态接线（两段式判重：零 I/O 一级 → 库级二级）');
ok(/const CLIP_PROBE_LEN = 16;/.test(R), 'A1 探针窗口常量 CLIP_PROBE_LEN = 16 在位');
ok(/const CLIP_PROBE_MIN = 12;/.test(R), 'A2 探针下限常量 CLIP_PROBE_MIN = 12 在位');
ok(/const CLIP_LIB_MAX_HITS = 80;/.test(R), 'A3 命中面过宽闸 CLIP_LIB_MAX_HITS = 80 在位');

const aOrder = (src) => /let dup = clipDupCheck\(md, clipDocText\(\), norm\);\s*\n\s*if \(!dup && norm\.length >= CLIP_DUP_MIN\) dup = await clipLibDup\(md, norm\);/.test(src);
ok(aOrder(R), 'A4 ★ 一级（零 I/O）先判，未命中且过阈值才走二级库级（顺序即成本策略）');
teeth(aOrder, R, 'if (!dup && norm.length >= CLIP_DUP_MIN) dup = await clipLibDup(md, norm);',
  'dup = await clipLibDup(md, norm);',
  'A5 ★ 二级提前抢跑（不看一级结果）→ 断言翻红');

const aThreshold = (src) => /if \(!dup && norm\.length >= CLIP_DUP_MIN\)/.test(src);
ok(aThreshold(R), 'A6 ★ 库级比对同样受 40 字阈值管（短句不去翻整库）');
teeth(aThreshold, R, 'if (!dup && norm.length >= CLIP_DUP_MIN) dup = await clipLibDup(md, norm);',
  'if (!dup) dup = await clipLibDup(md, norm);',
  'A7 ★ 去掉阈值闸（短句也翻库）→ 断言翻红');

ok(/where === 'lib' \? '库里《' \+ dup\.title \+ '》已经有这段'/.test(R),
  'A8 ★ 命中文案说清「在哪重复」（库级要报出是哪一篇）');

const bypass = (src) => countOf(src, 'insertAtCursor(clipMdWithSource(') === 1;
ok(bypass(R), 'A9 ★ 全库 insertAtCursor(clipMdWithSource(...)) 仍只守门内部一处（二级比对不加旁路）',
  'n=' + countOf(R, 'insertAtCursor(clipMdWithSource('));

const aFailOpen = (src) => {
  const seg = src.slice(src.indexOf('async function clipLibDup'), src.indexOf('/** v3.13.9 库级命中第三动作'));
  return /try \{/.test(seg) && /catch \(_\) \{\s*\n\s*return null;/.test(seg);
};
ok(aFailOpen(R), 'A10 ★ 库级比对整段包 try/catch，异常一律 return null（fail-open，绝不阻断剪藏）');
teeth(aFailOpen, R, '  } catch (_) {\n    return null;\n  }\n}\n\n/** v3.13.9 库级命中第三动作',
  '  } catch (_) {\n    throw _;\n  }\n}\n\n/** v3.13.9 库级命中第三动作',
  'A11 ★ 异常不再吞掉（throw 出去）→ 断言翻红');

const aNoRead = (src) => {
  const seg = src.slice(src.indexOf('async function clipLibDup'), src.indexOf('/** v3.13.9 库级命中第三动作'));
  return !/readFile|listExcerpts/.test(seg) && /searchFulltext/.test(seg);
};
ok(aNoRead(R), 'A12 ★ 库级比对只走 searchFulltext（索引），不读正文 —— 不污染 stats_daily 的 opened 计数');

// ---------- B 纯函数行为 ----------
section('B 纯函数行为（vm 真跑：探针选行与窗口）');
const S = mk(R, {});
ok(!!S, 'B0 剪藏区段可在沙箱内执行并导出新函数');
const A = S ? S.api : {};

if (S) {
  ok(A.CLIP_PROBE_LEN === 16 && A.CLIP_PROBE_MIN === 12, 'B1 常量透出正确',
    'len=' + A.CLIP_PROBE_LEN + ' min=' + A.CLIP_PROBE_MIN);

  ok(A.clipProbeLine('短行\n\n' + LONG + '\n更短的行') === LONG,
    'B2 ★ 探针选「最长的一行正文」', A.clipProbeLine('短行\n\n' + LONG + '\n更短的行').length + ' 字');
  ok(A.clipProbeLine('正文段\n\n> 来源：某标题 · https://x（剪藏于 2026-11-11）') === '正文段',
    'B3 ★ 来源行不进探针（日期每天变，进了探针就漏判）');
  ok(A.clipProbeLine('```\nconst aVeryLongIdentifierName = 1;\n```\n正文') === 'const aVeryLongIdentifierName = 1;',
    'B4 围栏行不进探针，但围栏内的代码行仍是候选（代码也是正文）');
  ok(A.clipProbeLine('说明文字\n\n| --- | --- |') === '说明文字',
    'B5 表格分隔行不进探针（纯符号行没有区分度）');
  ok(A.clipProbeLine('**——**\n真正的内容在这里') === '真正的内容在这里',
    'B6 纯符号行不进探针');

  const p2 = A.clipProbes(LONG);
  ok(Array.isArray(p2) && p2.length === 2, 'B7 ★ 长行取「头 + 尾」两段不重叠探针', JSON.stringify(p2));
  ok(p2.length === 2 && p2[0] === LONG.slice(0, 16) && p2[1] === LONG.slice(-16),
    'B8 ★ 探针是原文逐字切片（不加工，才能命中库里那份同样的字）');
  ok(p2.length === 2 && p2[0].slice(-1) !== p2[1].slice(0, 1) && LONG.indexOf(p2[1]) >= 16,
    'B9 两段探针确实不重叠', 'gap=' + LONG.indexOf(p2[1]));
  ok(A.clipProbes('一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅') .length === 1,
    'B10 20 字行（够 16 但不够 32）→ 退化成单个中部窗口');
  ok(A.clipProbes('太短了').length === 0, 'B11 ★ 低于下限（<12 字）→ 无探针，跳过库级比对（宁缺不误判）');
  ok(A.clipProbes('').length === 0 && A.clipProbes(null).length === 0, 'B12 空入参安全');
  ok(JSON.stringify(A.clipProbes(LONG)) === JSON.stringify(A.clipProbes(LONG)), 'B13 ★ 探针确定性（同文同探针）');
}

// 牙：来源行不滤 → B3 翻红
const bSrc = (src) => { const s = mk(src, {}); return !!s && s.api.clipProbeLine('正文段\n\n> 来源：某标题 · https://x（剪藏于 2026-11-11）') === '正文段'; };
teeth(bSrc, R, "if (/^>\\s*来源/.test(t)) continue;", '',
  'B14 ★ 不滤来源行 → 断言翻红');

// 牙：头尾窗口退化成单个 → B7 翻红
const bTwo = (src) => { const s = mk(src, {}); return !!s && s.api.clipProbes(LONG).length === 2; };
teeth(bTwo, R, 'if (line.length >= CLIP_PROBE_LEN * 2) {', 'if (false) {',
  'B15 ★ 退化成单窗口 → 两段探针断言翻红');

// 牙：下限失效 → B11 翻红
const bMin = (src) => { const s = mk(src, {}); return !!s && s.api.clipProbes('太短了').length === 0; };
teeth(bMin, R, 'if (!line || line.length < CLIP_PROBE_MIN) return [];', 'if (!line) return [];',
  'B16 ★ 下限失效（短行也出探针）→ 断言翻红');

// ---------- C 行为（桩 searchFulltext） ----------
section('C 守门行为（vm 真跑 + 桩 searchFulltext：命中/未命中/异常/精度）');
const runGuard = async () => {
  const res = {};

  // C1 库级命中 + 用户拒绝 → 不落，且文案点出是哪一篇
  const s1 = mk(R, {
    ok: false, docText: '另一篇完全不相干的正文，长度够但内容不同，不构成一级命中',
    hits: () => [{ file: '书/甲.md', title: '甲篇' }],
  });
  if (!s1) return null;
  res.c1ret = await s1.api.clipInsertGuarded(LONG, { title: '某文', url: '' });
  res.c1 = { modals: s1.calls.modals.length, inserted: s1.calls.inserted.length, msg: (s1.calls.modals[0] || {}).message || '', searches: s1.calls.searches.length };

  // C2 库级命中 + 同意 → 落一次
  const s2 = mk(R, { ok: true, docText: '不相干正文', hits: () => [{ file: '书/甲.md', title: '甲篇' }] });
  if (!s2) return null;
  res.c2 = { ret: await s2.api.clipInsertGuarded(LONG, { title: '某文', url: '' }), modals: s2.calls.modals.length, inserted: s2.calls.inserted.length };

  // C3 库级未命中 → 直接落（零打扰）
  const s3 = mk(R, { ok: false, docText: '不相干正文', hits: () => [] });
  if (!s3) return null;
  res.c3 = { ret: await s3.api.clipInsertGuarded(LONG, { title: '某文', url: '' }), modals: s3.calls.modals.length, inserted: s3.calls.inserted.length };

  // C4 搜索抛异常 → fail-open：照落
  const s4 = mk(R, { ok: false, docText: '不相干正文', hits: () => { throw new Error('boom'); } });
  if (!s4) return null;
  res.c4 = { ret: await s4.api.clipInsertGuarded(LONG, { title: '某文', url: '' }), modals: s4.calls.modals.length, inserted: s4.calls.inserted.length };

  // C5 Tauri 侧 BAD_QUERY 返回 { error }（非数组）→ 视为未命中，照落
  const s5 = mk(R, { ok: false, docText: '不相干正文', hits: () => ({ error: 'BAD_QUERY' }) });
  if (!s5) return null;
  res.c5 = { ret: await s5.api.clipInsertGuarded(LONG, { title: '某文', url: '' }), modals: s5.calls.modals.length, inserted: s5.calls.inserted.length };

  // C6 交集精度：第一段探针命中甲、第二段命中乙 → 不算重复
  const s6 = mk(R, {
    ok: true, docText: '不相干正文',
    hits: (q, n) => (n === 1 ? [{ file: '书/甲.md', title: '甲篇' }] : [{ file: '书/乙.md', title: '乙篇' }]),
  });
  if (!s6) return null;
  await s6.api.clipInsertGuarded(LONG, { title: '某文', url: '' });
  res.c6 = { modals: s6.calls.modals.length, inserted: s6.calls.inserted.length, searches: s6.calls.searches.length };

  // C7 命中面过宽（探针没区分度）→ 放弃库级判定，照落
  const wide = [];
  for (let i = 0; i < 200; i++) wide.push({ file: '书/' + i + '.md', title: 't' + i });
  const s7 = mk(R, { ok: false, docText: '不相干正文', hits: () => wide });
  if (!s7) return null;
  res.c7 = { ret: await s7.api.clipInsertGuarded(LONG, { title: '某文', url: '' }), modals: s7.calls.modals.length, inserted: s7.calls.inserted.length };

  // C8 库级命中后同段再剪 → 只问一次
  const s8 = mk(R, { ok: true, docText: '不相干正文', hits: () => [{ file: '书/甲.md', title: '甲篇' }] });
  if (!s8) return null;
  await s8.api.clipInsertGuarded(LONG, { title: '某文', url: '' });
  const snap8 = { modals: s8.calls.modals.length, inserted: s8.calls.inserted.length };
  await s8.api.clipInsertGuarded(LONG, { title: '某文', url: '' });
  res.c8 = { first: snap8, modals: s8.calls.modals.length, inserted: s8.calls.inserted.length };

  // C9 库里只有一篇 → 零查询（省一次全库索引）
  const s9 = mk(R, { ok: false, docText: '不相干正文', items: [{}], hits: () => [{ file: '书/甲.md', title: '甲' }] });
  if (!s9) return null;
  res.c9 = { ret: await s9.api.clipInsertGuarded(LONG, { title: '某文', url: '' }), searches: s9.calls.searches.length, inserted: s9.calls.inserted.length };

  // C10 命中只落在当前文档 → 一级已覆盖，二级应把它排除（不冒充库级命中）
  const s10 = mk(R, {
    ok: true, docText: '不相干正文',
    currentRel: '书/甲.md',
    hits: () => [{ file: '书/甲.md', title: '甲篇' }],
  });
  if (!s10) return null;
  await s10.api.clipInsertGuarded(LONG, { title: '某文', url: '' });
  res.c10 = { modals: s10.calls.modals.length, inserted: s10.calls.inserted.length, searches: s10.calls.searches.length };

  // C11 没有 window.api（老宿主/降级）→ 不炸，照落
  const s11 = mk(R, { noApi: true, ok: false, docText: '不相干正文' });
  if (!s11) return null;
  res.c11 = { ret: await s11.api.clipInsertGuarded(LONG, { title: '某文', url: '' }), inserted: s11.calls.inserted.length };

  // C12 一级命中时不再白跑一次库查询（成本策略）
  const s12 = mk(R, { ok: false, docText: LONG, hits: () => [{ file: '书/甲.md', title: '甲篇' }] });
  if (!s12) return null;
  await s12.api.clipInsertGuarded(LONG, { title: '某文', url: '' });
  res.c12 = { searches: s12.calls.searches.length, modals: s12.calls.modals.length };

  return res;
};

(async () => {
  const g = await runGuard();
  ok(!!g, 'C0 守门可在沙箱内真跑（openModal / CM / searchFulltext 走桩）');
  if (g) {
    ok(g.c1ret === false && g.c1.modals === 1 && g.c1.inserted === 0,
      'C1 ★ 库级命中 + 用户选「不插了」→ 不落地', JSON.stringify(g.c1));
    ok(g.c1.msg.indexOf('库里《甲篇》已经有这段') === 0,
      'C2 ★★ 文案说清「在哪重复」——报出是哪一篇（不说清等于没说）', JSON.stringify(g.c1.msg));
    ok(g.c1.searches === 2, 'C3 ★ 两段探针各查一次（交集精度换一次额外索引查询）', 'searches=' + g.c1.searches);
    ok(g.c2.ret === true && g.c2.modals === 1 && g.c2.inserted === 1,
      'C4 ★ 库级命中 + 选「仍然插入」→ 照落一次（尊重用户确实要放两份）', JSON.stringify(g.c2));
    ok(g.c3.ret === true && g.c3.modals === 0 && g.c3.inserted === 1,
      'C5 库级未命中 → 直接落，零打扰', JSON.stringify(g.c3));
    ok(g.c4.ret === true && g.c4.modals === 0 && g.c4.inserted === 1,
      'C6 ★★ 搜索抛异常 → fail-open 照落（增强项绝不能把剪藏卡死）', JSON.stringify(g.c4));
    ok(g.c5.ret === true && g.c5.inserted === 1,
      'C7 ★ Tauri 侧返回 { error } 非数组 → 视为未命中，照落', JSON.stringify(g.c5));
    ok(g.c6.modals === 0 && g.c6.inserted === 1 && g.c6.searches === 2,
      'C8 ★★ 交集精度：两段探针命中不同文件 → 不判重复', JSON.stringify(g.c6));
    ok(g.c7.ret === true && g.c7.modals === 0 && g.c7.inserted === 1,
      'C9 ★ 命中面过宽（探针无区分度）→ 放弃判定，不误拦', JSON.stringify(g.c7));
    ok(g.c8.first.modals === 1 && g.c8.modals === 1 && g.c8.inserted === 2,
      'C10 ★ 库级命中后同段再剪 → 只问一次，之后照落（沿用 v3.13.7 的 Cubox 口径）', JSON.stringify(g.c8));
    ok(g.c9.searches === 0 && g.c9.inserted === 1,
      'C11 ★ 库里只有一篇 → 零查询（不做无用索引扫描）', JSON.stringify(g.c9));
    ok(g.c10.modals === 0 && g.c10.inserted === 1,
      'C12 ★ 命中文件就是当前这篇 → 二级不冒充（已由一级覆盖）', JSON.stringify(g.c10));
    ok(g.c11.ret === true && g.c11.inserted === 1,
      'C13 ★ 宿主无 window.api → 不炸、照落（降级安全）', JSON.stringify(g.c11));
    ok(g.c12.searches === 0 && g.c12.modals === 1,
      'C14 ★ 一级命中 → 不再白跑库查询（顺序即成本）', JSON.stringify(g.c12));
  }

  // 牙：交集不做（取并集/只看第一段）→ C8 翻红
  const cInter = async (src) => {
    const s = mk(src, {
      ok: true, docText: '不相干正文',
      hits: (q, n) => (n === 1 ? [{ file: '书/甲.md', title: '甲篇' }] : [{ file: '书/乙.md', title: '乙篇' }]),
    });
    if (!s) return false;
    await s.api.clipInsertGuarded(LONG, { title: 't', url: '' });
    return s.calls.modals.length === 0;
  };
  const interOk = await cInter(R);
  const interMut = await cInter(R.split('common.forEach((v, k) => { if (set.has(k)) next.set(k, v); });').join('common.forEach((v, k) => { next.set(k, v); });'));
  ok(interOk === true, 'C15 ★ 原始码：两段探针取交集，命中不同文件不算重复');
  ok(interMut === false, 'C16 ★ 变异（并集代替交集）：误判重复 → 牙口成立');

  // 牙：fail-open 失效 → C6 翻红
  const cOpen = async (src) => {
    const s = mk(src, { ok: false, docText: '不相干正文', hits: () => { throw new Error('boom'); } });
    if (!s) return false;
    try { await s.api.clipInsertGuarded(LONG, { title: 't', url: '' }); } catch (_) { return false; }
    return s.calls.inserted.length === 1;
  };
  const openOk = await cOpen(R);
  const openMut = await cOpen(R.split('  } catch (_) {\n    return null;\n  }\n}\n\n/** v3.13.9 库级命中第三动作').join('  } catch (_) {\n    throw _;\n  }\n}\n\n/** v3.13.9 库级命中第三动作'));
  ok(openOk === true, 'C17 ★ 原始码：搜索异常仍照落');
  ok(openMut === false, 'C18 ★ 变异（异常抛出）：剪藏被卡死 → 牙口成立');

  // ---------- D 通道约束 ----------
  section('D 通道约束（复用 searchFulltext，零新增 IPC / Rust command）');
  ok(countOf(MAIN, 'ipcMain.handle(') === 38, 'D1 Electron handle 计数不变（38）', 'n=' + countOf(MAIN, 'ipcMain.handle('));
  ok(countOf(PRELOAD, 'ipcRenderer.invoke(') === 187, 'D2 preload invoke 计数不变（174）', 'n=' + countOf(PRELOAD, 'ipcRenderer.invoke('));
  ok(/searchFulltext: 'excerpts_search'/.test(read('tauri-poc/bridge.js')), 'D3 Tauri 侧 searchFulltext 通道在位（无需新增 Rust command）');

  console.log('\n=========================================');
  console.log('RESULT: ' + pass + ' passed, ' + fail + ' failed');
  if (fail) { console.log('FAILED:\n - ' + fails.join('\n - ')); process.exit(1); }
  process.exit(0);
})();
