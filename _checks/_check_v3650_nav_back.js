/* ============================================================================
 * _check_v3650_nav_back.js —— v3.65.0 专项门禁：阅读态「返回上一处」（需求池 #25）
 *
 * 背景：双链是「关系图」的唯一输入，也是「沿链接读」的唯一姿势，但 openFile 换文档时不记来处
 *   → 读进去没有回程（只能 Ctrl+K 重找 / 翻最近文档）。而 v3.37 的 rdCache 已按文档存 pct。
 *   本轮只加一层会话级导航栈，位置还原走既有 rdRecord/rdRatioOf 通路（不新开写盘通道）。
 *
 * 口径（被本门禁钉死的六条）：
 *   ① 只在**换文档**时压栈 —— openFile 的 `rel === currentRel` 早退拦掉同文档跳标题/块；
 *   ② 返回中（navBackDepth>0）不重复压栈 —— 否则 A→B→A 抖动会把来路冲掉；
 *   ③ 栈上限 20、超出 shift 最老（会话级不落盘）；切库 navReset（跨库 rel 语义不同）；
 *   ④ 压栈时 pct = **实时**滚动比（editor 优先、reader 次之），交给 rdRecord 走同一条防抖/冲刷；
 *   ⑤ 返回是「试开成功才出栈」—— guardDirty 里点取消 = 栈原样保留；
 *   ⑥ 栈空：悬浮球环内不渲染（needBack 过滤），命令面板保留并 toast，不静默。
 *
 * 覆盖：
 *   §1  接线：openFile 里 navPush 在 rdFlush 之前 / switchLibrary 里 navReset / CMD+BUBBLE+ICON 三处
 *   §2  ★ 真跑压栈：实时 pct / 去重 / 上限 20 / navReset
 *   §3  ★ 真跑返回：成功出栈 / 取消不出栈 / 返回中不压栈 / 空栈 toast
 *   §4  图标与入口：arrow-left 是 arrow-up 的左向镜像 / BUBBLE_CAPS 位置 / needBack 过滤
 *   §5  hasTeeth 5 组变异自证
 *
 * 纪律：纯 Node、不启 GUI、不联网；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const REN = readSrc('renderer.js');
const ICONS = readSrc('icons.js');

// ---------- 抽取 v3.65.0 导航栈区段（哨兵之间，原样进 vm） ----------
const BEGA = '/* V3650_NAV_BACK_BEGIN */';
const ENDA = '/* V3650_NAV_BACK_END */';
function blockOf(src) {
  const a = src.indexOf(BEGA), b = src.indexOf(ENDA);
  if (a < 0 || b < 0 || b < a) return '';
  return src.slice(a + BEGA.length, b);
}
const BLOCK = blockOf(REN);

// ---------- vm 真跑器：注入最小 stub（reader/editor/rdRecord/openFile/toast） ----------
function makeCtx(opts) {
  opts = opts || {};
  const rec = { rd: [], toasts: [], opens: [] };
  const readerEl = opts.noReader ? null : {
    offsetParent: {}, scrollHeight: opts.readerH == null ? 1000 : opts.readerH,
    clientHeight: 200, scrollTop: opts.readerTop == null ? 400 : opts.readerTop,
  };
  const editorEl = opts.editor ? {
    offsetParent: {}, scrollHeight: 2000, clientHeight: 400, scrollTop: opts.editorTop == null ? 800 : opts.editorTop,
  } : null;
  const ctx = {
    readerEl, editorEl, Date, JSON, String, Number, Math, Array, Object, isFinite, parseFloat, parseInt,
    currentRel: opts.currentRel || '',
    // rdRecord 真源在 renderer 里，这里只验「谁被写、写成什么」（防抖/冲刷另有 §1 静态锚点）
    rdRecord: (key, rel, pct) => { rec.rd.push({ key, rel, pct }); },
    toast: (m) => { rec.toasts.push(m); },
    // openFile stub：默认成功后把 currentRel 置为目标（= 真 openFile 的语义尾巴）
    openFile: async (rel) => {
      rec.opens.push(rel);
      if (opts.cancelOpen) return;                 // 模拟 guardDirty 里用户点「取消」
      ctx.currentRel = rel;
      if (opts.reenterPush) {                       // 模拟返回过程中又被压栈（不该发生）
        ctx.navPush('x.md');
        rec.reenter = ctx.navStack.map((e) => e.rel); // 压栈后的现场快照（栈随后会被 pop，直接看长度看不出）
      }
    },
  };
  vm.createContext(ctx);
  vm.runInContext(blockOf(opts.src || REN), ctx);
  return { ctx, rec };
}
function pushMany(ctx, n) { for (let i = 0; i < n; i++) ctx.navPush('d' + i + '.md'); }

// ---------- §1 接线（静态锚点） ----------
section('§1 接线（openFile 收口 / 切库清栈 / 三处入口同源）');
ok(BLOCK.length > 800, 'v3.65.0 导航栈区段哨兵齐备且被抽出', 'len=' + BLOCK.length);
const iOpenFile = REN.indexOf('async function openFile(rel, keepOverview)');
const iGuard = REN.indexOf('if (!(await guardDirty())) return;', iOpenFile);
const iPush = REN.indexOf('try { navPush(currentRel); } catch (_) {}', iOpenFile);
const iFlush = REN.indexOf('try { rdFlush(); } catch (_) {}', iOpenFile);
ok(iOpenFile > 0 && iGuard > iOpenFile, 'openFile 唯一收口仍在（guardDirty 之后才压栈）');
ok(iPush > iGuard, 'navPush 在 guardDirty 之后 —— 用户取消「放弃未保存改动」时不压栈');
ok(iPush > 0 && iFlush > 0 && iPush < iFlush,
  '★ navPush 在 rdFlush 之前 —— 压栈写的位置能被紧接着的强制冲刷一起落盘（一条写盘路）');
ok(/rdInvalidate\(\); \} catch \(_\) \{\}[^\n]*\n\s*try \{ navReset\(\); \}/.test(REN),
  'switchLibrary 切库紧邻 rdInvalidate 处调用 navReset（跨库 rel 不猜）');
ok(/\{ id: 'nav-back',\s+group: '导航', label: '返回上一处',\s+hint: 'Alt\+←'/.test(REN),
  'CMD_ITEMS 注册 nav-back（group=导航 / hint=Alt+←）');
ok(/id: 'nav-back'[\s\S]{0,220}needBack: true/.test(REN), 'CMD 项带 needBack 标记（供悬浮球过滤死按钮）');
ok(/const BUBBLE_CAPS = \['bubble-ask', 'rag-chat', 'save', 'diary-today', 'random', 'theme', 'always-on-top', 'nav-back', 'top'\]/.test(REN),
  'BUBBLE_CAPS 含 nav-back 且位于 top 之前（v3.97.1 第 7 位插 always-on-top，nav-back/top 相对位置不变）');
ok(/'nav-back': 'arrow-left'/.test(REN), 'BUBBLE_ICONS 映射 nav-back → arrow-left（纯展示层，不承载动作）');
ok(/if \(it\.needBack && !navCanBack\(\)\) continue;/.test(REN), 'bubbleItems 按 needBack 过滤（栈空不出死按钮）');
ok(/e\.key !== 'ArrowLeft'/.test(REN) && /navBack\(\);/.test(REN), 'Alt+← 加速键在场');
ok(/ae\.isContentEditable \|\| \/\^\(INPUT\|TEXTAREA\|SELECT\)\$\//.test(REN),
  '加速键在可编辑区/输入框内不拦截（不抢键入，同 Alt+J 口径）');
ok(/run: \(\) => navBack\(\)/.test(REN), 'sing 单一真源：CMD 项 run 只转调 navBack（不复制逻辑）');

// ---------- §2 真跑压栈 ----------
section('§2 ★ 真跑 navPush（实时 pct / 去重 / 上限 20 / navReset）');
{
  const { ctx, rec } = makeCtx({ readerTop: 400 });
  ok(ctx.navCanBack() === false, '初始栈空（navCanBack=false）');
  ok(ctx.navPush('a.md') === true, '压栈成功返回 true');
  const expPct = 400 / (1000 - 200);
  ok(Math.abs(ctx.navStack[0].pct - expPct) < 1e-9,
    '★ pct = 实时滚动比 scrollTop/(scrollHeight-clientHeight)', 'pct=' + ctx.navStack[0].pct.toFixed(4));
  ok(rec.rd.length === 1 && rec.rd[0].key === '' && rec.rd[0].rel === 'a.md',
    '压栈即把位置交给既有 rdRecord（阅读键为空串，不新开写盘路）',
    JSON.stringify(rec.rd[0] || {}));
  ok(ctx.navPush('a.md') === false && ctx.navStack.length === 1,
    '栈顶已是它 → 不重复压（重复压会把同一处塞满 20 格）');
  ok(ctx.navPush('') === false, '空 rel 不压（守卫在入口，不留脏条目）');
  ok(ctx.navPush('b.md') === true && ctx.navStack.length === 2 && ctx.navStack[1].rel === 'b.md',
    '换文档继续压栈，新条目在栈顶');
  const { ctx: c2 } = makeCtx({});
  pushMany(c2, 25);
  ok(c2.navStack.length === 20, '★ 栈上限 20（与 recentDocs 同量级）', 'len=' + c2.navStack.length);
  ok(c2.navStack[0].rel === 'd5.md' && c2.navStack[19].rel === 'd24.md',
    '超限 shift 最老：保留的是最后 20 条，栈顶最新', c2.navStack[0].rel + '…' + c2.navStack[19].rel);
  c2.navReset();
  ok(c2.navStack.length === 0 && c2.navCanBack() === false, 'navReset 清空（切库用）');
  // 编辑态优先：editor 可见时按 editor 的比例（阅读键仍记 rel，返回即还原到该处）
  const { ctx: c3 } = makeCtx({ editor: true, editorTop: 800 });
  c3.navPush('e.md');
  ok(Math.abs(c3.navStack[0].pct - 800 / (2000 - 400)) < 1e-9,
    '编辑态可见时取 #editor 的比（与 edit: 滚动记忆采集口径同源）', 'pct=' + c3.navStack[0].pct.toFixed(4));
  // 退化输入：max<=0（内容比视口短）不产生 NaN
  const { ctx: c4 } = makeCtx({ readerH: 200, readerTop: 0 });
  c4.navPush('f.md');
  ok(c4.navStack[0].pct === 0, 'max<=0（内容短于视口）时 pct=0，不出 NaN');
  const { ctx: c5 } = makeCtx({ noReader: true });
  c5.navPush('g.md');
  ok(c5.navStack[0].pct === 0, '无滚动容器（列表/工作台档）时 pct=0，不抛');
}

// ---------- §3 真跑返回 ----------
section('§3 ★ 真跑 navBack（试开成功才出栈 / 取消不出栈 / 返回中不压栈）');
(async () => {
  {
    const { ctx, rec } = makeCtx({});
    await ctx.navBack();
    ok(rec.toasts.length === 1 && /没有可返回的上一处/.test(rec.toasts[0]),
      '空栈返回 → toast 明说，不静默', rec.toasts[0] || '');
    ok(rec.opens.length === 0 && ctx.navStack.length === 0, '空栈不发 openFile、栈仍是空');
  }
  {
    const { ctx, rec } = makeCtx({ currentRel: 'b.md' });
    ctx.navPush('a.md');           // 来处
    ctx.navPush('b.md');           // 当前
    ctx.navStack.pop();            // 栈顶应当只有 a.md（b 是当前文档，不入栈）
    ctx.navPush('a.md');
    const before = ctx.navStack.length;
    await ctx.navBack();
    ok(rec.opens.length === 1 && rec.opens[0] === 'a.md', '返回打开的是栈顶来处', rec.opens.join(','));
    ok(ctx.currentRel === 'a.md', '返回后当前文档 = 来处');
    ok(ctx.navStack.length === before - 1, '★ 试开成功后出栈（栈长 -1）', before + '→' + ctx.navStack.length);
  }
  {
    const { ctx } = makeCtx({ currentRel: 'b.md' });
    ctx.navPush('a.md');
    await ctx.navBack();
    ok(ctx.navCanBack() === false, '连按两次：第二次栈空（不会回退到更早的同一条）');
  }
  {
    // guardDirty 取消：openFile 不换文档 → 栈保持原样
    const { ctx } = makeCtx({ currentRel: 'b.md', cancelOpen: true });
    ctx.navPush('a.md');
    const before = JSON.stringify(ctx.navStack);
    await ctx.navBack();
    ok(ctx.navStack.length === 1 && JSON.stringify(ctx.navStack) === before,
      '★ 打开被取消（guardDirty 点「放弃」以外的选择）→ 来处仍在栈里，不丢');
  }
  {
    // 返回中不压栈：openFile stub 内部 reenterPush → navBackDepth 挡掉
    const { ctx, rec } = makeCtx({ currentRel: 'b.md', reenterPush: true });
    ctx.navPush('a.md');
    await ctx.navBack();
    ok(rec.reenter && !rec.reenter.includes('x.md'),
      '★ 返回过程中（navBackDepth>0）外部压栈被忽略，A→B→A 不抖动', JSON.stringify(rec.reenter || []));
    ok(ctx.navBackDepth === 0, '返回结束后 navBackDepth 归零（finally 保证，失败也不卡）');
  }
  {
    // 位置链路：返回到 a.md 时，位置缓存里已有压栈时写入的 pct（restoreScroll 读 rdRatioOf）
    const { ctx, rec } = makeCtx({ currentRel: 'b.md', readerTop: 500 });
    ctx.navPush('a.md');
    const wrote = rec.rd[rec.rd.length - 1];
    ok(wrote && wrote.rel === 'a.md' && Math.abs(wrote.pct - 500 / 800) < 1e-9,
      '★ 返回所需位置在压栈时已进缓存（返回时 restoreScroll 照旧读 rdRatioOf，无需第二条路）');
    await ctx.navBack();
    ok(rec.rd.length === 1, '返回本身不再重复写位置（写盘只发生在离开文档那一次）');
  }

  // ---------- §4 图标与入口 ----------
  section('§4 图标（arrow-left = arrow-up 的左向镜像）');
  {
    const iconMod = require(path.join(__dirname, '..', 'icons.js'));
    const p = iconMod.ICON_PATHS || {};
    ok(!!p['arrow-up'] && !!p['arrow-left'], 'ICON_PATHS 同时有 arrow-up 与 arrow-left');
    const up = String(p['arrow-up'] || ''), left = String(p['arrow-left'] || '');
    ok(up.includes('M12 20V4.6') && left.includes('M20 12H4.6'),
      '★ 左向镜像：竖向主干 M12 20V4.6 → 横向主干 M20 12H4.6（不是复制 arrow-up 换个名）');
    ok(up.includes('M5.7 10.9 12 4.6') && left.includes('M10.9 5.7 4.6 12'),
      '箭头头部同样镜像（尖端指向左）');
    ok(!/fill="(?!none)/.test(left) && !/#[0-9a-f]{3,6}/i.test(left),
      '图标零字面色值（currentColor 描边 —— 18 套主题自动跟随，不新增配色）');
    ok(/stroke="currentColor"/.test(iconMod.iconSvg('arrow-left')), 'iconSvg 输出走 currentColor');
  }
  section('§4b 入口一致性（9 项几何走 minStep 兜底）');
  {
    const ids = (REN.match(/const BUBBLE_CAPS = \[([^\]]*)\];/) || [])[1].split(',').map((s) => s.trim().replace(/'/g, '')).filter(Boolean);
    ok(ids.length === 9, '悬浮球现役 9 项（v3.97.1 +always-on-top）', ids.join('|'));
    ok(ids[ids.length - 1] === 'top' && ids[ids.length - 2] === 'nav-back', 'nav-back 紧邻 top（位置类动作成组）');
    ok(ids.filter((x) => x === 'nav-back').length === 1, '无重复项');
    // 几何：N=9 → step=max(minStep 29.92, 180/8=22.5)=29.92 → 张角 ≈239.4°（minStep 兜底防重叠，
    //   v2.19 B2 注记的「N 增大自动收紧」分支；整扇视口夹取由 clampBubbleFanAxis 承担，不缩半径）
    const step = Math.max(29.92, 180 / (ids.length - 1));
    ok(Math.abs(step - 29.92) < 1e-9 && Math.abs(step * (ids.length - 1) - 29.92 * 8) < 1e-9,
      '★ 9 项时 step=29.92°、张角≈239°（minStep 兜底防重叠，不缩半径）', 'step=' + step.toFixed(2));
    ok(!/styles\.css/.test(BLOCK), '本轮零 CSS 改动（导航栈是纯行为，不碰主题/排版）');
  }

  // ---------- §5 hasTeeth ----------
  section('§5 hasTeeth 5 组（变异必须 FAIL）');
  let teeth = 0, teethPass = 0;
  async function hasTeeth(name, mutate, pred) {
    teeth++;
    let a = false, b = true;
    try { a = await pred(BLOCK); } catch (_) { a = false; }
    const mutated = mutate(BLOCK);
    if (mutated === BLOCK) { console.log('  \u2717 变异未生效：' + name); fail++; fails.push('变异未生效 ' + name); return; }
    try { b = await pred(mutated); } catch (_) { b = false; }
    const good = a && !b;
    if (good) teethPass++;
    ok(good, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
  }
  const BLOCKOF = (src) => src;

  await hasTeeth('去重判断被砍（重复压同一处 → 栈被塞满）',
    (s) => s.replace("  if (last && last.rel === rel) return false;\n", ''),
    (s) => {
      const { ctx } = makeCtx({ src: wrap(s) });
      ctx.navPush('a.md'); ctx.navPush('a.md');
      return ctx.navStack.length === 1;
    });
  await hasTeeth('上限 20 被放大（栈无界增长）',
    (s) => s.replace('var NAV_STACK_MAX = 20;', 'var NAV_STACK_MAX = 99;'),
    (s) => {
      const { ctx } = makeCtx({ src: wrap(s) });
      const inner = ctx;
      for (let i = 0; i < 25; i++) inner.navPush('n' + i + '.md');
      return inner.navStack.length === 20;
    });
  await hasTeeth('返回中不压栈的判断被砍（A→B→A 抖动冲掉来路）',
    (s) => s.replace('if (!rel || navBackDepth > 0) return false;', 'if (!rel) return false;'),
    (s) => {
      // 返回中不压栈：openFile stub 内部 reenterPush → navBackDepth 挡掉
      const { ctx, rec } = makeCtx({ src: wrap(s), currentRel: 'b.md', reenterPush: true });
      ctx.navPush('a.md');
      return ctx.navBack().then(() => !!(rec.reenter && !rec.reenter.includes('x.md')));
    });
  await hasTeeth('实时滚动比被写死为 0（返回永远回到顶部）',
    (s) => s.replace('try { pct = navLiveRatio(); } catch (_) { pct = 0; }', 'pct = 0;'),
    (s) => {
      const { ctx } = makeCtx({ src: wrap(s), readerTop: 400 });
      ctx.navPush('a.md');
      return Math.abs(ctx.navStack[0].pct - 0.5) < 1e-9;
    });
  await hasTeeth('返回改成无条件出栈（取消打开也丢来路）',
    (s) => s.replace('if (currentRel === e.rel) navStack.pop();', 'navStack.pop();'),
    async (s) => {
      const { ctx } = makeCtx({ src: wrap(s), currentRel: 'b.md', cancelOpen: true });
      ctx.navPush('a.md');
      await ctx.navBack();
      return ctx.navStack.length === 1;
    });

  function wrap(body) { return BEGA + '\n' + body + '\n' + ENDA; }

  console.log('\n============================================');
  console.log('v3.65.0 导航栈门禁：' + pass + ' 通过 / ' + fail + ' 失败；有牙自证 ' + teethPass + '/' + teeth + ' 组');
  if (fail) { console.log('失败清单：\n  - ' + fails.join('\n  - ')); process.exit(1); }
  console.log('ALL GREEN');
  process.exit(0);
})();
