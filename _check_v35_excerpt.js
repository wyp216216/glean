/* ============================================================================
 * _check_v35_excerpt.js —— v3.5 #3 摘书工作台门禁
 *
 * 钉的是「摘书工作台」这条链路的**结构契约**（真机行为由 _probe_v35_excerpt.js 覆盖）：
 *   ① rail 池第 13 项 excerpt（图标 book-open；短名「摘书」）
 *   ② index.html #excerpt-pane（与 #todo-pane 同级 .pane hidden）
 *   ③ styles.css body.side-tab-excerpt 互斥档（T1 内容 + 其余独立面板全隐）
 *   ④ applySideTab 第十三路（isExcerpt / body class / 面板显隐 / 边沿守卫 / case 分支）
 *   ⑤ renderExcerptPane 数据源纪律：只读全局 items；**零新 IPC**；type 用 typeMatches 而非 === 'note'
 *   ⑥ 场景精确补集：daily / collect 挂 excerpt，其余四场景进 railHidden
 *
 * 纪律：不删断言；变异牙锚一律取本批独有的整串。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;
const R = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
const H = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const S = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
const I = fs.readFileSync(path.join(ROOT, 'icons.js'), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n--- ' + t + ' ---'); }
function between(src, a, b) {
  const i = src.indexOf(a); if (i < 0) return '';
  const j = src.indexOf(b, i + a.length); if (j < 0) return '';
  return src.slice(i, j + b.length);
}
// 剥掉整行注释与行尾注释（真机踩过：注释里写的反例字符串会把「反向钉」误伤成假红）
function codeOnly(src) {
  return src.split('\n').map((ln) => ln.replace(/\/\/.*$/, '')).join('\n');
}
function hasTeeth(name, pred, pristine, mutated) {
  const p = !!pred(pristine);
  const m = !!pred(mutated);
  const dead = p && !m;
  ok(dead, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）',
    'pristine=' + p + ' mutated=' + m);
}

console.log('===== v3.5 #3 摘书工作台门禁 =====');

/* ---------- A. rail 池第 13 项 ---------- */
section('A. RAIL_TABS：excerpt（摘书工作台）第 13 项');
{
  const reg = between(R, '/* V219_B1B_RAILTABS_BEGIN */', '/* V219_B1B_RAILTABS_END */');
  ok(reg.length > 0, 'A0 RAIL_TABS 标记区可定位');
  ok(/\{ id: 'excerpt', glyph: '\\u275E', icon: 'book-open'/.test(reg),
    'A1 ★ excerpt 项形态：glyph 第二字段（既有门禁锚） + icon=book-open');
  const ids = (reg.match(/\{ id: '([a-z-]+)'/g) || []).map((x) => x.replace(/\{ id: '|'/g, ''));
  ok(ids.length === 13, 'A2 ★ 池恰 13 项（其余计数门禁同口径）', 'n=' + ids.length + ' → ' + ids.join(','));
  ok(ids.indexOf('excerpt') === ids.indexOf('note') + 1, 'A3 ★★ excerpt 紧跟 note（摘书 = 摘抄的聚合台，池内必须相邻）',
    'note@' + ids.indexOf('note') + ' excerpt@' + ids.indexOf('excerpt'));
  ok(/excerpt: '摘书'/.test(R), 'A4 短名表 RAIL_SHORT_LABELS 含 excerpt → 摘书（场景预览行同源）');
  ok(/id: 'excerpt'[\s\S]{0,220}?title: '摘书工作台（/.test(reg),
    'A5 ★ title 点明「摘书工作台」（与 note 摘抄笔记能一眼分开）');
  // icon 值在 icons.js 真有
  ok(I.indexOf("'book-open':") > 0 && /'book-open':\s*'<path d="M12 7\.3C/.test(I),
    'A6 ★ icons.js 真有 book-open（含真实 path，不是空壳）');
  hasTeeth('A7 excerpt 项被改名（池 13 → 仍 13 但 id 变 excerptX）',
    (src) => /\{ id: 'excerpt', glyph: '\\u275E'/.test(between(src, '/* V219_B1B_RAILTABS_BEGIN */', '/* V219_B1B_RAILTABS_END */')),
    R, R.split("{ id: 'excerpt', glyph: '\\u275E'").join("{ id: 'excerptX', glyph: '\\u275E'"));
}

/* ---------- B. index.html 面板 ---------- */
section('B. index.html #excerpt-pane（.pane hidden 同级容器）');
{
  ok(/<div id="excerpt-pane" class="pane hidden"><\/div>/.test(H),
    'B1 ★ #excerpt-pane 存在且初始 hidden（防 FOUC / 防默认可见）');
  const todoAt = H.indexOf('<div id="todo-pane" class="pane hidden"></div>');
  const exAt = H.indexOf('<div id="excerpt-pane"');
  const sideEnd = H.indexOf('</aside>');
  ok(todoAt > 0 && exAt > todoAt && exAt < sideEnd,
    'B2 ★ 与 #todo-pane 同级（同在 #sidebar 内、todo 之后）');
  ok(/renderExcerptPane/.test(H), 'B3 HTML 注释点明内容由 renderExcerptPane 填充（不往 HTML 写内容）');
}

/* ---------- C. styles.css 互斥档 ---------- */
section('C. styles.css body.side-tab-excerpt 互斥档');
{
  const blk = between(S, 'body.side-tab-excerpt .sidebar-head,', '#ai-res-pane { display: none; }');
  ok(blk.length > 100, 'C0 excerpt 档规则块可定位');
  const must = ['#tree', '#list', '#todo-pane', '#studio-pane', '#excerpt-pane'.replace('#excerpt-pane', '#search-pane'), '#recent-pane', '#ai-res-pane'];
  const miss = must.filter((s) => blk.indexOf(s) < 0);
  ok(miss.length === 0, 'C1 ★★ 互斥覆盖 T1 内容 + 各独立面板（缺一个就会与工作台叠层）', '缺=' + (miss.join(',') || '无'));
  ok(!/body\.side-tab-excerpt\s+#excerpt-pane/.test(blk),
    'C2 ★ 反向钉：档位规则**不隐藏自身**（#excerpt-pane 显隐交 applySideTab 的 .hidden 收口）');
  const seg = between(S, '/* ===== v3.5 #3：摘书工作台（#excerpt-pane 内 .xb-*）', '.xb-new-foot { margin-top: 12px; }');
  ok(seg.length > 300, 'C3 .xb-* 样式段存在');
  ok(!/#[0-9a-fA-F]{3,6}\b/.test(seg.replace(/^\s*\*.*$/gm, '')) && !/rgba?\(/.test(seg),
    'C4 ★ .xb-* 零字面色值（全走 token）');
  ok(!/will-change/.test(seg) && !/transition:[^;]*box-shadow/.test(seg),
    'C5 ★ 红线：无 will-change、transition 不碰 box-shadow');
}

/* ---------- D. applySideTab 第十三路 ---------- */
section('D. applySideTab：第十三路 excerpt');
{
  const reg = between(R, '/* V219_B1B_SIDETAB_BEGIN */', '/* V219_B1B_SIDETAB_END */');
  ok(/const isExcerpt = settings\.sideTab === 'excerpt';/.test(R), 'D1 isExcerpt 判定在场');
  ok(/classList\.toggle\('side-tab-excerpt', isExcerpt\)/.test(R), 'D2 body class 显式 toggle（切档零残留）');
  ok(/if \(excerptPaneEl\) excerptPaneEl\.classList\.toggle\('hidden', !isExcerpt\);/.test(R),
    'D3 面板显隐按 isExcerpt 收口');
  ok(/if \(isExcerpt && !excerptPaneShown\) renderExcerptPane\(\);/.test(R)
    && /excerptPaneShown = isExcerpt;/.test(R), 'D4 边沿守卫（进档渲一次，切回不重跑）');
  ok(/case 'excerpt':/.test(reg) && reg.indexOf("case 'excerpt':") < reg.indexOf("case 'studio':"),
    'D5 switch 内有 excerpt 分支且排在 studio 之前（分支数 13 由 _check_v219_b1b 钉）');
  ok(/case 'excerpt':\s*\n\s*break;/.test(reg), 'D6 ★ 分支体为空（不是内容类型，不走 enterTypeView）');
  hasTeeth('D7 边沿守卫被拆掉（进档不再渲）',
    (src) => /if \(isExcerpt && !excerptPaneShown\) renderExcerptPane\(\);/.test(src),
    R, R.split('if (isExcerpt && !excerptPaneShown) renderExcerptPane();').join('/* removed */'));
}

/* ---------- E. renderExcerptPane 数据源纪律 ---------- */
section('E. renderExcerptPane：零新 IPC / 零重扫 / type 口径');
{
  const fn = between(R, 'function renderExcerptPane() {', '\n}');
  ok(fn.length > 800, 'E0 renderExcerptPane 可定位', 'len=' + fn.length);
  ok(/function renderExcerptPane\(\) \{/.test(R), 'E1 函数定义在场');
  ok(!/window\.api\.|listExcerpts|listTree|readFile/.test(fn),
    'E2 ★★ 函数内零 IPC / 零重扫（数据只吃全局 items）');
  ok(/Array\.isArray\(items\)/.test(fn), 'E3 数据源 = 全局 items（带守卫）');
  // ★ 判据只看**代码**（剥注释）：注释里刻意写了反例 `it.type === 'note'` 作说明，不能因此假红
  ok(/typeMatches\(it, '摘抄笔记'\)/.test(codeOnly(fn)) && !/it\.type === 'note'/.test(codeOnly(fn)),
    'E4 ★★ type 口径走 typeMatches（it.type 是标签文本，=== \'note\' 恒假 —— 真机踩过）');
  ok(/readBookSource\(\)/.test(fn) && /function readBookSource\(\)/.test(R),
    'E5 书名来源 readBookSource 在场并被消费');
  const rb = between(R, 'function readBookSource() {', '\n}');
  ok(/EXCERPT_BOOK_RE/.test(rb) && /it\.book/.test(rb) && !/readFile|window\.api/.test(rb),
    'E6 readBookSource 纯函数（it.book 优先 + 《…》兜底，零 IO）');
  ok(/NO_BOOK/.test(fn) && /\(未标书名\)/.test(fn), 'E7 未标书名分组存在（不丢数据、不造假）');
  ok(/newFile\('', \{ typeKey: 'note' \}\)/.test(fn),
    'E8 新建摘抄复用既有 newFile（不新写创建逻辑）');
  hasTeeth('E9 type 口径退回 it.type === 恒假写法',
    (src) => {
      const f = codeOnly(between(src, 'function renderExcerptPane() {', '\n}'));
      return /typeMatches\(it, '摘抄笔记'\)/.test(f) && !/it\.type === 'note'/.test(f);
    },
    R, R.split("typeMatches(it, '摘抄笔记') || !!books.get(it.file)").join("it.type === 'note' || !!books.get(it.file)"));
}

/* ---------- F. 场景精确补集 ---------- */
section('F. SCENE_DEFS：daily / collect 挂 excerpt，其余进 railHidden');
{
  const reg = between(R, '/* V3_SCENE_DEFS_BEGIN */', '/* V3_SCENE_DEFS_END */');
  const orderOf = (key) => {
    const i = reg.indexOf("key: '" + key + "'");
    if (i < 0) return '';
    const m = /railOrder: \[([^\]]*)\]/.exec(reg.slice(i, i + 700));
    return m ? m[1].replace(/['\s]/g, '') : '';
  };
  const hiddenOf = (key) => {
    const i = reg.indexOf("key: '" + key + "'");
    if (i < 0) return '';
    const m = /railHidden: \[([^\]]*)\]/.exec(reg.slice(i, i + 900));
    return m ? m[1].replace(/['\s]/g, '') : '';
  };
  ok(orderOf('daily').indexOf('excerpt') >= 0, 'F1 daily railOrder 含 excerpt', orderOf('daily'));
  ok(orderOf('collect').indexOf('excerpt') >= 0, 'F2 collect railOrder 含 excerpt', orderOf('collect'));
  for (const k of ['office', 'project', 'conference', 'write']) {
    ok(hiddenOf(k).indexOf('excerpt') >= 0, 'F3 ' + k + ' railHidden 含 excerpt（不挂工作台）', hiddenOf(k));
  }
  // 精确补集：池 13 − railOrder = railHidden（与 _check_v3_scene B3 互补，这里用池直接算）
  const regRail = between(R, '/* V219_B1B_RAILTABS_BEGIN */', '/* V219_B1B_RAILTABS_END */');
  const POOL = (regRail.match(/\{ id: '([a-z-]+)'/g) || []).map((x) => x.replace(/\{ id: '|'/g, ''));
  const bad = [];
  for (const k of ['daily', 'collect', 'office', 'project', 'conference', 'write']) {
    const o = orderOf(k).split(',').filter(Boolean);
    const h = hiddenOf(k).split(',').filter(Boolean);
    const want = POOL.filter((t) => o.indexOf(t) < 0).join(',');
    if (h.join(',') !== want) bad.push(k + ':期望' + want + ' 实际' + h.join(','));
  }
  ok(bad.length === 0, 'F4 ★★ railHidden === 池 − railOrder（六场景精确补集）', bad.join(' | ') || 'ok');
}

console.log('\n============================================');
console.log('v3.5 #3 摘书工作台门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); process.exitCode = 1; }
