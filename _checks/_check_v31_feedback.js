/* ============================================================================
 * _check_v31_feedback.js —— v3.1 批次二 REQ #9「弱反馈交互」专项门禁
 *
 * 三条统一规则（PRD §4.2）逐条钉：
 *   ① 就地响应 —— pendingTick 置 is-pending → is-done / is-error（被点的元素自己有状态）
 *   ② 结果回填 —— 悬浮球「查询」不跳侧栏，抽屉就地在球旁展开并回填结果
 *   ③ 静默即缺陷 —— 右键菜单 / 保存 / 粘贴 的守卫路径都必须说话
 *
 * 覆盖：
 *   A pendingTick 纯行为（真跑：pending → done / error，永不 reject）
 *   B 悬浮球就地查询：DOM 三件在位、环内换成就地项、不再直连 gotoSearchTab
 *   C 静默路径补话：save / paste / 右键菜单
 *   D 样式与减弱动效
 *   E 有牙自证
 *
 * 纪律：纯 Node 可跑、不启 GUI；EOL 归一必做。收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0; const fails = []; let teeth = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
function between(src, a, b) {
  const i = src.indexOf(a), j = src.indexOf(b);
  if (i < 0 || j < 0 || j <= i) return '';
  return src.slice(i + a.length, j);
}

const REN = readSrc('renderer.js');
const CSS = readSrc('styles.css');
const HTML = readSrc('index.html');

console.log('===== v3.1 批次二 REQ #9 弱反馈门禁 =====');

// ============================================================
section('A. pendingTick（① 就地响应的唯一入口）');
// ============================================================
const TICK = between(REN, "const TICK_STATES = ['is-pending', 'is-done', 'is-error'];", 'function settleTick(node, label, ms) {\n  if (!node) return;\n  const fin = () => { setTick(node, null); if (label) node.textContent = label; };\n  if (!ms) return; // 调用方自己收（例如结果区还在用这个按钮）\n  setTimeout(fin, ms);\n}');
ok(TICK.length > 600, 'A1 pendingTick 可切片（长度 ' + TICK.length + '）');
ok(/const TICK_STATES = \['is-pending', 'is-done', 'is-error'\];/.test(REN),
  'A2 三个统一状态类（pending / done / error）');
ok(/function setTick\(el, st\) \{/.test(REN), 'A3 setTick 是唯一置态入口');
ok(/el\.setAttribute\('aria-busy', 'true'\)/.test(TICK), 'A4 pending 时置 aria-busy（读屏可感知）');
ok(/el\.disabled = true;/.test(TICK), 'A5 pending 时禁用按钮（防连点）');
ok(/toast\(\(o\.errText \? o\.errText \+ '：' : ''\) \+ why, true\);/.test(TICK),
  'A6 ★ 失败一定说话（③ 静默即缺陷）');
ok(/return Promise\.resolve\(p\)\.then\(/.test(TICK), 'A7 统一走 then 两分支');

// A8 真跑 pendingTick：需要一个最小 DOM stub（只验状态流转，不验像素）
async function runTickChecks() {
  const stub = {
    classes: new Set(), dataset: {}, textContent: '查', disabled: false,
    classList: {
      add(c) { stub.classes.add(c); }, remove(c) { stub.classes.delete(c); },
      contains(c) { return stub.classes.has(c); },
    },
    setAttribute(k, v) { stub.dataset['attr:' + k] = v; },
    removeAttribute(k) { delete stub.dataset['attr:' + k]; },
  };
  // ★ 切片从常量**之后**开始（避免切片起点落在行内注释中间），故这里把常量原文补回去。
  //   补的是**源码原文那一行**（不是手抄一份值），常量真值仍只有一处。
  const TICK_CONST = "const TICK_STATES = ['is-pending', 'is-done', 'is-error'];\n";
  // settleTick 是独立函数，主切片终点落在它**之前** → 单独按「函数头 → 下一个空行」取出补上。
  //   ★ 不能用 between(REN, 头, 头) —— 两个参数同前缀时 indexOf 命中同一处，返回空串（本轮实跑抓到）。
  const SETTLE = (() => {
    const k = REN.indexOf('function settleTick(node, label, ms) {');
    if (k < 0) return '';
    const e = REN.indexOf('\n}\n', k);
    return e > k ? REN.slice(k, e + 3) : '';
  })();
  const SRC = TICK_CONST + TICK + '\n' + SETTLE;
  const run = (work) => {
    const toasts = [];
    const F = new Function('toast', 'setTimeout', 'return (function(){' + SRC
      + '\nreturn { pendingTick, setTick };})()');
    const api = F((m, e) => toasts.push({ m, e }), () => 0);
    return { api, toasts };
  };
  const t1 = run();
  const pOut = t1.api.pendingTick(stub, () => Promise.resolve(42), { doneMs: 0 });
  ok(stub.classes.has('is-pending') && stub.disabled === true,
    'A8 ★★ pendingTick 同步先置 pending（不是等 Promise 落地才变）');
  await Promise.resolve(pOut).then(() => {
    ok(stub.classes.has('is-done') && !stub.classes.has('is-pending') && stub.disabled === false,
      'A9 ★★ 成功后置 done 并解除禁用');
    const t2 = run();
    return t2.api.pendingTick(stub, () => Promise.reject(new Error('网络断了')), { doneMs: 0 })
      .then((v) => {
        ok(v === undefined, 'A10 失败分支返回 undefined（不 reject 给调用方）');
        ok(stub.classes.has('is-error'), 'A11 ★★ 失败置 is-error');
        ok(t2.toasts.length === 1 && /网络断了/.test(t2.toasts[0].m) && t2.toasts[0].e === true,
          'A12 ★★ 失败带原因 toast（不是静默吞）', JSON.stringify(t2.toasts));
      });
  }).catch((e) => { fail++; fails.push('A8-A12 真跑崩了：' + e.message); });
}

async function mainRest() {
  await runTickChecks();
  // ============================================================
  section('B. 悬浮球就地查询（② 结果回填，不跳侧栏）');
  // ============================================================
  ok(HTML.indexOf('id="bubble-ask"') >= 0, 'B1 抽屉容器 #bubble-ask 在 HTML 里');
  ok(HTML.indexOf('id="bubble-ask-input"') >= 0, 'B2 抽屉输入框在位');
  ok(HTML.indexOf('id="bubble-ask-out"') >= 0, 'B3 结果区在位');
  // v3.78.0 重基线：#rag-msgs 也用 role=log+aria-live（RAG 面板同口径）→ 断言与牙都**点名 bubble-ask-out**
  ok(/id="bubble-ask-out" class="bubble-ask-out" role="log" aria-live="polite"/.test(HTML), 'B4 结果区 role=log + aria-live（读屏能感知陆续回填；点名防 rag-msgs 顶包）');

  ok(/const BUBBLE_CAPS = \['bubble-ask',/.test(REN),
    'B5 ★★ 环内首项换成就地查询（不是原来的 search→侧栏）');
  ok(/\{ id: 'bubble-ask',[\s\S]{0,200}run: \(\) => bubbleAskOpen\(''\) \}/.test(REN),
    'B6 就地项 run 指向 bubbleAskOpen，不复制查询逻辑');
  // ★ 反向钉：就地项**不许**退化成跳侧栏
  const askItem = (REN.match(/\{ id: 'bubble-ask',[^\n]*/) || [''])[0];
  ok(askItem.length > 0 && askItem.indexOf('gotoSearchTab') < 0,
    'B7 ★★ 反向钉：就地项里没有 gotoSearchTab（不许回流成跳侧栏）', askItem.slice(0, 90));
  ok(/\{ id: 'search',[\s\S]{0,200}run: \(\) => gotoSearchTab\(\) \}/.test(REN),
    'B8 命令面板的「搜索文档」仍走侧栏（那里跳侧栏是对的，不被误改）');

  const ASK = between(REN, 'const bubbleAskEl = el(\'bubble-ask\');', '/* v2.18 M9_BUBBLE_HIDE_BEGIN */');
  ok(ASK.length > 2000, 'B9 就地查询段可切片（长度 ' + ASK.length + '）');
  ok(/function bubbleAskOpen\(seed\) \{[\s\S]{0,300}hideBubbleRing\(\);/.test(ASK),
    'B10 开抽屉前先收环（不叠两层浮层）');
  ok(/function positionBubbleAsk\(\)/.test(ASK), 'B11 抽屉按球位置判方位（不出视口）');
  ok(/bubbleAskEl\.classList\.toggle\('flip', flip\);/.test(ASK), 'B12 球靠左上时翻到右下');
  ok(/function bubbleAskRun\(\)/.test(ASK), 'B13 就地查询实现（flatFiles 内存匹配，零 IO）');
  ok(/bubbleAskHit\('本篇 · 第 ' \+ bodyHitLine \+ ' 行'/.test(ASK),
    'B14 ★ 本篇正文命中就地给出（点了跳到那一行，不出抽屉）');
  ok(/bubbleAskHit\(h\.title \|\| h\.file, h\.file, \(\) => openFile\(h\.file\)\)/.test(ASK),
    'B15 全库命中就地列出，点了直接打开');
  ok(/bubbleAskElsewhere[\s\S]{0,400}gotoSearchTab\(\);/.test(ASK),
    'B16 ★ 二级出口保留：想搜全库正文的人有出口（不砍能力）');
  ok(/pendingTick\(bubbleAskGo,/.test(ASK), 'B17 ★ 查询按钮自己进 pending 态（① 就地响应）');
  ok(/bubbleAskInput\.addEventListener\('keydown',[\s\S]{0,300}Escape/.test(ASK),
    'B18 Esc 可关（键盘可达）');
  ok(/if \(bubbleAskEl && t && bubbleAskEl\.contains\(t\)\) return;/.test(ASK),
    'B19 点抽屉外面收起，点里面不收起');

  // ============================================================
  section('C. 静默路径补话（③ 静默即缺陷）');
  // ============================================================
  const SAVE = between(REN, 'async function save() {', "btnSave.addEventListener('click', save);");
  // ★ 终点用「save 的接线行」（独立整行、全仓唯一）而不是下一个函数名 ——
  //   save() 里有多处 return，用中途语句当终点会把守卫段漏在切片外（本条第一次写就踩了）。
  ok(/if \(!isWritable\(\)\) \{[\s\S]{0,400}toast\(/.test(SAVE),
    'C1 ★★ 预览档 Ctrl+S 不再静默 return true（改成切档 + 说话）');
  ok(!/if \(!isWritable\(\)\) return true;/.test(REN),
    'C2 ★★ 反向钉：`if (!isWritable()) return true;` 这个静默成功分支已退役');

  const PASTE = between(REN, "editorEl.addEventListener('paste', async (e) => {", 'const items = e.clipboardData && e.clipboardData.items;');
  ok(/if \(hasImg0\) toast\('预览档不能插图/.test(PASTE),
    'C3 ★ 预览档粘贴图片有提示（原来图片数据白丢、零反应）');

  ok(/function ctxRunGuarded\(label, handler\)/.test(REN), 'C4 ★ 右键菜单统一守卫包装在位');
  ok(/ctxRunGuarded\(label, handler\);/.test(REN) && !/hideCtxMenu\(\);\n    await handler\(\);/.test(REN),
    'C5 ★★ 右键菜单不再裸 await handler（守卫静默拦截 → 菜单消失无变化）');
  ok(/toast\('「' \+ label \+ '」当前不可用（换个状态或选中内容再试）', true\)/.test(REN),
    'C6 ★ handler 明确 return false 时补兜底提示');

  // ============================================================
  section('D. 样式（亮色 / 主题变量 / 减弱动效）');
  // ============================================================
  ok(/\.bubble-ask \{/.test(CSS), 'D1 抽屉样式在位');
  ok(/\.bubble-ask\.flip \{[^}]*left: 52px/.test(CSS), 'D2 翻向规则在位');
  ok(/\.is-pending \{/.test(CSS) && /\.is-done \{/.test(CSS) && /\.is-error \{/.test(CSS),
    'D3 三个状态类样式在位');
  const askCss = (CSS.match(/\.bubble-ask \{[\s\S]{0,1200}?\n\}/) || [''])[0];
  ok(askCss.length > 0 && !/#[0-9a-fA-F]{3,6}\b/.test(askCss), 'D4 ★ 抽屉样式零字面色值（走主题变量）');
  ok(/body\[data-reduced-motion\] \*/.test(CSS) || /\[data-reduced-motion\]/.test(CSS),
    'D5 减弱动效统一闸仍在（本段不写独立 duration）');

  // ============================================================
  section('E. 有牙自证');
  // ============================================================
  hasTeeth('E-t1 就地项不跳侧栏（变异：改成跳侧栏）',
    (src) => {
      const item = (src.match(/\{ id: 'bubble-ask',[^\n]*/) || [''])[0];
      return item.length > 0 && item.indexOf('gotoSearchTab') < 0;
    },
    REN,
    REN.replace("run: () => bubbleAskOpen('') }", "run: () => gotoSearchTab() }"));

  hasTeeth('E-t2 预览档保存说话（变异：改回静默 true）',
    // ★ 切片口径必须与 C1 **完全一致**（同一个 between 两端）。这里曾用中途语句当终点，
    //   导致谓词恒假 → 变异前后都 false（pristine=false 就是「本来就没命中」的告警信号）。
    (src) => {
      const seg = between(src, 'async function save() {', "btnSave.addEventListener('click', save);");
      return /if \(!isWritable\(\)\) \{[\s\S]{0,400}toast\(/.test(seg);
    },
    REN,
    REN.replace(/  if \(!isWritable\(\)\) \{\n    setMode\('markdown'\);\n[\s\S]{0,260}?\n  \}\n/, '  if (!isWritable()) return true;\n'));

  hasTeeth('E-t3 右键菜单走守卫包装（变异：退回裸 await）',
    (src) => /ctxRunGuarded\(label, handler\);/.test(src) && !/hideCtxMenu\(\);\n    await handler\(\);/.test(src),
    REN,
    REN.replace("    hideCtxMenu();\n    ctxRunGuarded(label, handler);", "    hideCtxMenu();\n    await handler();"));

  hasTeeth('E-t4 失败必 toast（变异：删掉失败提示）',
    (src) => {
      const seg = between(src, "const TICK_STATES = ['is-pending', 'is-done', 'is-error'];", 'function settleTick(node, label, ms) {\n  if (!node) return;\n  const fin = () => { setTick(node, null); if (label) node.textContent = label; };\n  if (!ms) return; // 调用方自己收（例如结果区还在用这个按钮）\n  setTimeout(fin, ms);\n}');
      return /toast\(\(o\.errText/.test(seg);
    },
    REN,
    REN.replace("      toast((o.errText ? o.errText + '：' : '') + why, true);", '      void why;'));

  hasTeeth('E-t5 查询按钮进 pending（变异：直接调不置态）',
    (src) => /pendingTick\(bubbleAskGo,/.test(src),
    REN,
    REN.replace('pendingTick(bubbleAskGo, () => { bubbleAskRun(); }, {', 'Promise.resolve((() => { bubbleAskRun(); })()).then(() => {}, () => {}, {'));

  hasTeeth('E-t6 结果区 aria-live（变异：去掉）',
    (src) => /id="bubble-ask-out" class="bubble-ask-out" role="log" aria-live="polite"/.test(src),
    HTML,
    HTML.replace('role="log" aria-live="polite"', 'role="log"'));

  console.log('\n===== 门禁结果：通过 ' + pass + ' / 失败 ' + fail + '（有牙自证 ' + teeth + ' 处）=====');
  if (fail) { console.log('失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
  process.exit(fail ? 1 : 0);
  }

mainRest();
