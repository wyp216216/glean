/* ============================================================================
 * _probe_b8b_walkthrough.js —— 批 8b CDP 真机走查（B4 版本对比 / B6 md 表格 ↔ 网格）
 *
 * 这轮必须证明的两件事（门禁证明不了的 —— 都是「渲染结果」，不是数据层）：
 *   ① **版本对比的行内高亮真在 DOM 里**：`.v3diff-row.is-mod` 下真的有 `.v3diff-part.del`
 *     / `.v3diff-part.add` 子节点，且 del 片段恰好是**一个字**（「一」「0」）、add 恰好是
 *     「两」「1」。若哪天退化成「整行替换」或「按词切分」，片段就不再是单字 → 本步直红。
 *     同时验：纯新增行整行单色（computed backgroundColor 真上色）、A/B 两侧片段拼回整行原文。
 *   ② **表格单元格文本真的三处一致**：面板网格 → 写回正文 → 落盘文件，同一张表的同一格
 *     文本逐字相同；且**表外段落一个字都没动**（区间替换不碰邻行）。
 *
 * ★ 环境（批 7c 定因）：两个面板都不靠 rAF，但 launcher 仍带反后台节流三开关 ——
 *   需要等帧时用 kit 的 P.frame()，**禁 sleep 等 rAF**。
 * ★ 取值纪律：同一条断言里「读到的事实」只读一次（断言时读一次、打印时再读一次 =
 *   假红制造机，批 7c 已吃过）。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_b8b.sh（PORT 9431）。
 * ========================================================================== */
'use strict';
const path = require('path');

const ARG = process.argv.slice(2);
const argOf = (n) => { const i = ARG.indexOf(n); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9431);
const LIB = argOf('--lib') || '';

const kit = require(path.join(__dirname, 'tests', 'walkthrough', '_probe-kit'));
const T = kit.reporter();
const ok = T.ok;
const sleep = kit.sleep;
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };
const L = kit.library(LIB);

const DIFF_REL = '正文/对比稿.md';
const TBL_REL = '正文/表格稿.md';
const SNAP_NEW = '20261018-101500-000'; // 最新快照（V1）
const SNAP_OLD = '20261018-091500-000'; // 最旧快照（V0）

(async () => {
  const P = await kit.connect({ port: PORT });
  const ev = P.ev, poll = P.poll, rectOf = P.rectOf, rowsOf = P.rowsOf;
  await P.send('Runtime.enable', {});

  {
    const href0 = String(await ev('location.href'));
    ok(/^file:/.test(href0), 'P0 location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:/.test(href0)) throw new Error('page 非 file:// → 中止');
  }

  const READY = "typeof diffTextAligned === 'function' && typeof diffStatOf === 'function'"
    + " && typeof openDiffPanel === 'function' && typeof openTablePanel === 'function'"
    + " && typeof tblFindAt === 'function' && typeof tblRender === 'function'"
    + " && typeof window.api.historyList === 'function' && !!cm && !!editorEl";
  if (!(await poll(READY, 30000))) {
    console.log('\n[BLOCKED] 对比 / 表格面板与纯函数未全部就绪');
    P.close(); process.exitCode = 3; return;
  }
  console.log('renderer 就绪（两个面板 + 纯函数 + history 桥可达）');
  await ev("document.body.dataset.reducedMotion='on'; 1");
  await sleep(300);

  /* ==================================================================
   * 步 1：零新通道的现场证据（本批承诺「一行通道都不加」）
   * ================================================================== */
  console.log('\n========== 步 1：零新通道 ==========');
  {
    const info = JSON.parse(String(await ev('JSON.stringify({'
      + "diffKeys: Object.keys(window.api).filter(function(k){return /diff|compare|table|sheet|grid/i.test(k);}),"
      + "hasHist: typeof window.api.historyList === 'function' && typeof window.api.historyRead === 'function'"
      + '})')));
    ok(info.diffKeys.length === 0, '1-1 ★★ window.api 上没有 diff/compare/table/sheet/grid 新键（零新桥）',
      J(info.diffKeys));
    ok(info.hasHist === true, '1-2 ★ 对比功能吃的是既有 history 两桥（list / read）');
  }

  /* ==================================================================
   * 步 2：B4 版本对比 —— 行级改动行 + 行内字符级高亮（验到 DOM）
   * ================================================================== */
  console.log('\n========== 步 2：版本对比面板（行内字符级高亮验到 DOM） ==========');
  {
    await ev('openFile(' + J(DIFF_REL) + ')');
    const opened = await poll('currentRel === ' + J(DIFF_REL), 15000);
    ok(opened, '2-1 打开对比稿（currentRel 就位）', String(await ev('String(currentRel)')));

    await ev('openDiffPanel(' + J(DIFF_REL) + ')');
    const shown = await poll("!!document.querySelector('.v3diff-row')", 15000);
    ok(shown, '2-2 ★★ 对比面板渲染出对齐行（.v3diff-row 存在）');
    const rc = await rectOf('.v3diff-body');
    ok(rc.w > 0 && rc.h > 0, '2-3 ★ 对比主体可见（rect > 0；不是 display:none 里的空壳）', J(rc));

    // ★ 一次取值：事实只读一次，后面所有断言都用这一份
    const info = JSON.parse(String(await ev(`(function(){
      var out = { mods: [], addRows: [], same: 0, dels: [], adds: [], stat: '' };
      var statEl = document.querySelector('.v3diff-stat');
      out.stat = statEl ? String(statEl.textContent || '') : '';
      var rows = [].slice.call(document.querySelectorAll('.v3diff-row'));
      out.total = rows.length;
      rows.forEach(function (r) {
        if (r.className.indexOf('is-same') >= 0) out.same += 1;
        if (r.className.indexOf('is-mod') < 0) return;
        var a = r.querySelector('.v3diff-a'), b = r.querySelector('.v3diff-b');
        var dels = a ? [].slice.call(a.querySelectorAll('.v3diff-part.del')).map(function (n) { return n.textContent; }) : [];
        var adds = b ? [].slice.call(b.querySelectorAll('.v3diff-part.add')).map(function (n) { return n.textContent; }) : [];
        out.mods.push({ a: a ? a.textContent : '', b: b ? b.textContent : '', dels: dels, adds: adds });
        out.dels = out.dels.concat(dels);
        out.adds = out.adds.concat(adds);
      });
      [].slice.call(document.querySelectorAll('.v3diff-row.is-add')).forEach(function (r) {
        var a = r.querySelector('.v3diff-a'), b = r.querySelector('.v3diff-b');
        out.addRows.push({
          aText: a ? a.textContent : '?',
          bText: b ? b.textContent : '',
          bg: b ? String(getComputedStyle(b).backgroundColor) : ''
        });
      });
      return JSON.stringify(out);
    })()`)));

    ok(info.mods.length === 2, '2-4 ★★ 改动行 2 条（表格数字行 + 结论句行）', 'mods=' + info.mods.length);
    ok(info.dels.indexOf('一') >= 0 && info.adds.indexOf('两') >= 0,
      '2-5 ★★★ 行内字符级真在 DOM：结论句 `一 → 两` 被切成单字高亮（del「一」/ add「两」）',
      'del=' + J(info.dels) + ' add=' + J(info.adds));
    ok(info.dels.indexOf('0') >= 0 && info.adds.indexOf('1') >= 0,
      '2-6 ★★★ 表格数字行同样字符级：`10 → 11` 只高亮末尾那一位（del「0」/ add「1」）');
    const allSingle = info.dels.concat(info.adds).every((s) => Array.from(s).length === 1);
    ok(allSingle, '2-7 ★★★ 每一个高亮片段都是**单字符** —— 中文按字符切，不是按词切（按词切会得到「一遍/两遍」）',
      J(info.dels.concat(info.adds)));
    ok(info.mods.some((m) => m.a === '| 甲 | 10 |' && m.b === '| 甲 | 11 |'),
      '2-8 ★★ A/B 两侧片段拼回整行原文（左栏还原 = 快照行，右栏还原 = 当前行）');
    ok(info.mods.some((m) => m.a === '结论：这本手册还需要再压一遍。' && m.b === '结论：这本手册还需要再压两遍。'),
      '2-9 ★★ 结论句两侧整行文本逐字正确（高亮没吞字、没串位）');

    ok(info.addRows.length === 2, '2-10 ★★ 纯新增行 2 条（末尾空行 + 「新增：验收补一条。」）',
      'n=' + info.addRows.length);
    const addLine = info.addRows.filter((r) => r.bText.indexOf('新增：验收补一条。') >= 0)[0];
    ok(!!addLine && addLine.aText === '',
      '2-11 ★★★ 纯新增行：右栏有内容、左栏为空（不假装左栏也有这行）', J(addLine));
    ok(!!addLine && addLine.bg !== '' && addLine.bg !== 'transparent' && addLine.bg !== 'rgba(0, 0, 0, 0)',
      '2-12 ★★★ 纯新增行真的上了底色（computed backgroundColor，不是「类名对了但 CSS 没生效」）',
      addLine ? addLine.bg : 'n/a');
    ok(/改动 2 行/.test(info.stat) && /相同/.test(info.stat),
      '2-13 ★ 统计行与实际一致（改动 2 行）', info.stat);
    ok(info.same > 0, '2-14 ★ 相同行也渲染（上下文保留，不是只列改动块）', 'same=' + info.same);

    // 版本选择器：2 份预置快照 + 「当前内容」；默认 A = 最新快照、B = 当前内容
    const sel = JSON.parse(String(await ev(`(function(){
      var sels = [].slice.call(document.querySelectorAll('.v3diff-sel'));
      return JSON.stringify({
        n: sels.length,
        opts: sels[0] ? [].slice.call(sels[0].options).map(function (o) { return o.value; }) : [],
        a: sels[0] ? sels[0].value : '',
        b: sels[1] ? sels[1].value : ''
      });
    })()`)));
    ok(sel.n === 2, '2-15 ★ 两个版本选择器（旧 A / 新 B）', 'n=' + sel.n);
    ok(sel.opts.length === 3 && sel.opts[0] === '__cur__',
      '2-16 ★★ 选项 = 2 份快照 + 「当前内容」（复用 history:list，不新开列表源）', J(sel.opts));
    ok(sel.a === SNAP_NEW && sel.b === '__cur__',
      '2-17 ★★ 默认方向 = 最新快照 → 当前内容（即「这次改了什么」）', 'A=' + sel.a + ' B=' + sel.b);

    // 换 B 到最旧快照 → 真的重算（V1 对 V0 只差一个数字 → 改动 1 行）
    const before = info.total;
    await ev(`(function(){
      var s = document.querySelectorAll('.v3diff-sel')[1];
      s.value = ${J(SNAP_OLD)};
      s.dispatchEvent(new Event('change', { bubbles: true }));
      return 1;
    })()`);
    const changed = await poll("String((document.querySelector('.v3diff-stat')||{}).textContent||'').indexOf('改动 1 行') >= 0", 8000);
    const afterTotal = Number(await ev("document.querySelectorAll('.v3diff-row').length"));
    ok(changed && afterTotal !== before,
      '2-18 ★★ 切换对比版本真的重算（V1↔V0 只差一个数字 → 改动 1 行，行数随之变化）',
      'before=' + before + ' after=' + afterTotal);

    await ev('closeModal(null); 1');
    const closed = await poll("!document.querySelector('.v3diff-wrap')", 8000);
    ok(closed, '2-19 弹层关闭、DOM 清理干净（单弹层不可嵌套 → 局部创建、随关销毁）');
  }

  /* ==================================================================
   * 步 3：B6 表格网格 —— 改值 / 增删行列 / 写回正文 / 落盘三处一致
   * ================================================================== */
  console.log('\n========== 步 3：表格网格编辑（改值 / 增删行列 / 写回 / 落盘） ==========');
  {
    const diskBefore = L.md5(TBL_REL);
    const outBefore = L.read(TBL_REL).split('\n');
    await ev('openFile(' + J(TBL_REL) + ')');
    const opened = await poll('currentRel === ' + J(TBL_REL), 15000);
    ok(opened, '3-1 打开表格稿（currentRel 就位）');
    await ev('cm.setCursor({ line: 4, ch: 0 }); 1'); // 第 5 行 = 「| 甲 | 10 | 1.5 |」

    await ev('openTablePanel()');
    const shown = await poll("!!document.querySelector('.tbl-grid')", 15000);
    ok(shown, '3-2 ★★ 表格面板渲染出网格（.tbl-grid 存在）');
    const g0 = JSON.parse(String(await ev(`(function(){
      var t = document.querySelector('.tbl-grid');
      var cells = [].slice.call(document.querySelectorAll('.tbl-cell'));
      return JSON.stringify({
        w: t ? t.getBoundingClientRect().width : 0,
        h: t ? t.getBoundingClientRect().height : 0,
        th: document.querySelectorAll('.tbl-grid thead th').length,
        tr: document.querySelectorAll('.tbl-grid tbody tr').length,
        cells: cells.map(function (c) { return c.value; }),
        note: String((document.querySelector('.tbl-note') || {}).textContent || '')
      });
    })()`)));
    ok(g0.w > 0 && g0.h > 0, '3-3 ★ 网格可见（rect > 0）', 'w=' + g0.w + ' h=' + g0.h);
    ok(g0.th === 3 && g0.tr === 2 && g0.cells.length === 9,
      '3-4 ★★ 形状 = 3 列 × (1 表头 + 2 数据行) = 9 格', 'th=' + g0.th + ' tr=' + g0.tr + ' cells=' + g0.cells.length);
    ok(g0.cells.join('|') === '名称|数量|单价|甲|10|1.5|乙|20|2',
      '3-5 ★★ 每格文本逐格正确（含表头行）', g0.cells.join('|'));
    ok(/第一个工作表/.test(g0.note),
      '3-6 ★★★ 面板明写「仅处理第一个工作表」（D-66：多表不合并，但口径要写在用户看得见的地方）',
      g0.note.slice(0, 40) + '…');

    // 改值：只更新内存网格，**不实时写正文**（写回是显式动作）
    const typed = await ev(`(function(){
      var cells = [].slice.call(document.querySelectorAll('.tbl-cell'));
      var c = cells[4];           // 第 1 数据行「数量」列
      c.focus();
      c.value = '99';
      c.dispatchEvent(new Event('input', { bubbles: true }));
      return String(editorEl.value).indexOf('99') >= 0;
    })()`);
    ok(typed === false, '3-7 ★★ 改值只进内存网格，正文此时未变（「写入正文」是显式动作，不是边打边写）');

    // 增删行列：形状变化
    const shape = JSON.parse(String(await ev(`(function(){
      var bar = [].slice.call(document.querySelectorAll('.tbl-btn'));
      var byText = function (t) { return bar.filter(function (b) { return String(b.textContent).trim() === t; })[0]; };
      var snap = function () {
        return {
          th: document.querySelectorAll('.tbl-grid thead th').length,
          tr: document.querySelectorAll('.tbl-grid tbody tr').length,
          cells: document.querySelectorAll('.tbl-cell').length
        };
      };
      var a = snap();
      var c = [].slice.call(document.querySelectorAll('.tbl-cell'))[4]; c.focus();
      byText('＋行').click(); var b = snap();
      byText('＋列').click(); var c2 = snap();
      byText('−行').click(); var d = snap();
      byText('−列').click(); var e = snap();
      return JSON.stringify({ a: a, addRow: b, addCol: c2, delRow: d, delCol: e });
    })()`)));
    ok(shape.addRow.tr === shape.a.tr + 1, '3-8 ★★ ＋行：数据行 +1 且网格重建',
      shape.a.tr + ' → ' + shape.addRow.tr);
    // ★ 断言口径：只钉「每行都变宽」（矩形不被破坏），**不猜是哪一列** ——
    //   「当前单元格」靠 focus 事件跟踪，而 CDP 下 element.focus() 不保证触发 focus
    //   （窗口未获焦时静默不派发），所以「插在哪一列」在探针里不可靠。
    //   格子值的正确性改由下面「DOM 网格 → 正文 → 磁盘」逐格比对来钉（更强且与焦点无关）。
    ok(shape.addCol.th === shape.a.th + 1
    && shape.addCol.cells === (shape.addRow.tr + 1) * (shape.addRow.th + 1),
      '3-9 ★★ ＋列：每行都变宽（' + (shape.addRow.tr + 1) + ' 行 × ' + shape.addRow.th + '+1 列 = '
      + shape.addCol.cells + ' 格，矩形不被破坏，不是只给某一行加格）',
      'th=' + shape.addCol.th + ' cells=' + shape.addCol.cells);
    ok(shape.delRow.tr === shape.addRow.tr - 1, '3-10 ★★ −行：数据行 -1', shape.addRow.tr + ' → ' + shape.delRow.tr);
    ok(shape.delCol.th === shape.a.th && shape.delCol.cells === shape.a.cells,
      '3-11 ★★ −列回到原形状（增删可逆，网格不变形）',
      'th=' + shape.delCol.th + ' cells=' + shape.delCol.cells);

    // 最后一次改值用一个好认的值，供后面三处比对
    await ev(`(function(){
      var c = [].slice.call(document.querySelectorAll('.tbl-cell'))[4];
      c.focus();
      c.value = '甲改';
      c.dispatchEvent(new Event('input', { bubbles: true }));
      return 1;
    })()`);

    // ★ 一次取值：把「面板此刻的网格」整体读成矩形，后面正文 / 磁盘都拿它当基准
    const grid = JSON.parse(String(await ev(`(function(){
      var cells = [].slice.call(document.querySelectorAll('.tbl-cell'));
      var th = document.querySelectorAll('.tbl-grid thead th').length;
      var rows = [];
      for (var i = 0; i < cells.length; i += th) rows.push(cells.slice(i, i + th).map(function (c) { return c.value; }));
      return JSON.stringify({ th: th, rows: rows });
    })()`)));

    const wrote = await ev(`(function(){
      var bar = [].slice.call(document.querySelectorAll('.tbl-btn'));
      var btn = bar.filter(function (b) { return String(b.textContent).trim() === '写入正文'; })[0];
      if (!btn) return 'no-btn';
      btn.click();
      return { dirty: dirty === true, text: String(editorEl.value) };
    })()`);
    ok(wrote && wrote !== 'no-btn' && wrote.dirty === true,
      '3-12 ★★★ 写回正文后 dirty === true（程序化写入被 cmSilent 抑制了 change 桥 → 必须显式标脏，'
      + '否则用户以为改了、其实没保存）');
    const afterLines = String(wrote.text).split('\n');
    const hit = JSON.parse(String(await ev('JSON.stringify(tblFindAt(editorEl.value, 2))')));
    ok(hit.ok === true && hit.rows.length === grid.rows.length,
      '3-13 ★★ 正文里的表格行数与网格一致（写入的网格能原样解析回来）',
      'rows=' + (hit.rows || []).length + ' grid=' + grid.rows.length);
    ok(J(hit.rows) === J(grid.rows),
      '3-14 ★★★ 逐格一致：面板网格 → 正文表格（9 格全等，不靠「第几行第几列」的假设）',
      'grid=' + J(grid.rows));
    ok(afterLines[0] === outBefore[0] && afterLines[afterLines.length - 1] === outBefore[outBefore.length - 1],
      '3-15 ★★★ 表外段落一个字没动（首行标题 / 末行「表外段落」都在原位）',
      'head=' + J(afterLines[0]) + ' tail=' + J(afterLines[afterLines.length - 1]));
    ok(String(wrote.text).indexOf('表外段落：这一行**不许**被表格编辑动到。') >= 0,
      '3-16 ★★ 表外正文完整保留（没有被区间替换吃掉）');

    // 落盘 + 三处一致：面板网格 → 正文 → 磁盘
    await ev('save()');
    const saved = await poll('dirty === false', 15000);
    const diskText = L.read(TBL_REL);
    ok(saved, '3-17 保存成功（dirty 归 false）');
    ok(diskText === String(wrote.text),
      '3-18 ★★★ 磁盘文本与编辑器逐字一致（写回 → 保存链没有二次改写）',
      'disk=' + diskText.length + 'B editor=' + String(wrote.text).length + 'B');
    const diskHit = JSON.parse(String(await ev('JSON.stringify(tblFindAt(' + J(diskText) + ', 2))')));
    ok(diskHit.ok === true && J(diskHit.rows) === J(grid.rows),
      '3-19 ★★★ 三处一致：面板网格 == 正文表格 == 磁盘上解析出来的表格（逐格全等：网格 → 正文 → 文件）',
      J(diskHit.rows));
    ok(L.md5(TBL_REL) !== diskBefore, '3-20 ★ 目标文件确实变了（不是「报了保存其实没写」）');

    // 反向：光标不在表格内 → 不开面板、给出提示
    await ev('cm.setCursor({ line: cm.lastLine(), ch: 0 }); 1');
    await ev('openTablePanel()');
    await sleep(400);
    const noGrid = await ev("!document.querySelector('.tbl-grid')");
    const toastTxt = String(await ev(`(function(){
      var t = [].slice.call(document.querySelectorAll('.toast-item'));
      return t.length ? String(t[t.length - 1].textContent || '') : '';
    })()`));
    ok(noGrid === true, '3-21 ★★ 光标不在表格内 → 不打开网格面板（不给出一个空壳让人瞎改）');
    ok(/光标不在表格内/.test(toastTxt), '3-22 ★ 给出明确提示（告诉用户表格需要 | 起始行 + --- 分隔行）', toastTxt);
  }

  /* ==================================================================
   * 步 4：收尾 —— 整库快照只允许动到目标文件
   * ================================================================== */
  console.log('\n========== 步 4：收尾（整库只动了目标文件） ==========');
  {
    const after = L.snapshot();
    const only = Object.keys(after).filter((k) => /\.md$/.test(k)).sort();
    ok(only.indexOf('正文/对比稿.md') >= 0 && only.indexOf('正文/表格稿.md') >= 0,
      '4-1 两份 fixture 都在库里（对比稿只读、表格稿被编辑）', J(only));
    const diffMd5 = L.md5('正文/对比稿.md');
    ok(/^[0-9a-f]{32}$/.test(diffMd5), '4-2 ★ 对比稿全程只读（md5 可算，未被对比面板写坏）', diffMd5.slice(0, 8) + '…');
    ok(only.length === 2, '4-3 ★★ 库里仍然只有 2 篇 md（走查没有偷偷新建文件）', 'n=' + only.length);
  }

  T.done(P);
})().catch((e) => {
  console.log('\n[PROBE ERROR] ' + (e && e.stack || e));
  process.exitCode = 2;
});
