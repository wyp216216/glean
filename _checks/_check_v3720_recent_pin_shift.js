/* ============================================================================
 * _check_v3720_recent_pin_shift.js —— v3.72.0 专项门禁：最近/置顶清单 rel 随改名/搬动迁移（需求池 #36）
 *
 * 背景：settings.recentDocs / pinnedDocs = Array<{libraryId, rel, at, title?, words?}>，去重键 =
 *   libraryId + '\u0000' + rel。v3.69 的 relShiftCollect 只收会话态四类（当前文档/导航栈/位置缓存/
 *   展开目录），settings 两份清单不在链上 → 改名/搬动后条目停在旧 rel：面板用打开时的快照标题
 *   **看着还在**，点开 readFile 失败 toast；重开只会再 unshift 一条新的，旧条目滞留 20 条窗口，
 *   **置顶条目永不自愈**。
 *
 * 口径（本门禁钉住）：
 *   · 与 v3.69 同构：前缀换算仍全在主进程 links.shiftRels（零新增通道、零 preload 签名变化），
 *     渲染层只把本库条目 rel 补进既有 opts.rels，拿回对位表后做改写。
 *   · 收集带库闸：relShiftCollect 只收 libraryId === activeLibId 的条目——跨库条目不掺和，
 *     否则别库同前缀路径会被主进程误换（前缀规则是本库语义）。
 *   · 撞键合并写死：换算后与既有条目撞键（libraryId + rel）→ at 较新者为主体、
 *     title/words 取非空者。不写死就会出现两条同 rel 条目，去重键形同失效。
 *   · 有变化才 persist（零匹配零写盘）；纯函数零 IO；不碰 marks、不碰截断口径。
 *
 * 覆盖：
 *   §1 接线与红线（收集带库闸 / 应用改写两份清单 / changed 闸 / 新段零 IO 零前缀 / 主进程零改动）
 *   §2 ★ vm 真跑 recentShiftedList（换算 / 跨库不掺和 / 撞键合并 / 幂等 / 边界 / 跨库同 rel 不合并）
 *   §3 ★ vm 真跑整链（relShiftCollect 收进清单条目 → relShiftApply 持久化新清单、跨库条目原样）
 *   §4 ★ hasTeeth 5 组（变异 → 必须 FAIL）
 *
 * 纪律：纯 Node、不启 GUI、不联网；不写仓库文件；收尾显式 process.exit。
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
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const mainSrc = readSrc('main.js');
const pre = readSrc('preload.js');
const rd = readSrc('renderer.js');

// 渲染层新段（哨兵围起来的唯一实现；vm 真跑与静态断言共用）
const RE_BEGIN = '/* V3720_RECSHIFT_BEGIN */';
const RE_END = '/* V3720_RECSHIFT_END */';
function sliceRegion(rdSrc, b, e) {
  const i = rdSrc.indexOf(b);
  const j = rdSrc.indexOf(e);
  return (i >= 0 && j > i) ? rdSrc.slice(i + b.length, j) : '';
}
const recSrc = sliceRegion(rd, RE_BEGIN, RE_END);
const relBegin = '/* V3690_RELSHIFT_BEGIN */';
const relEnd = '/* V3690_RELSHIFT_END */';
const relSrc = sliceRegion(rd, relBegin, relEnd);
const fnBody = (src, name) => {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  let d = 0, started = false;
  for (let k = i; k < src.length; k++) {
    if (src[k] === '{') { d++; started = true; }
    else if (src[k] === '}') { d--; if (started && d === 0) return src.slice(i, k + 1); }
  }
  return '';
};

// ---------- §2/§3 沙箱：状态全部从外部 seed 注入（真跑，不 mock 逻辑） ----------
function runRec(seed) {
  const log = [];
  const settings = seed.settings || { recentDocs: [], pinnedDocs: [] };
  const sandbox = {
    currentRel: seed.currentRel === undefined ? null : seed.currentRel,
    navStack: seed.navStack || [],
    rdCache: seed.rdCache || {},
    rdSaveArgs: seed.rdSaveArgs === undefined ? null : seed.rdSaveArgs,
    expanded: new Set(seed.expanded || []),
    activeLibId: 'lib1',
    settings: settings,
    recentList: (k) => (Array.isArray(settings[k]) ? settings[k] : []),
    persist: (patch) => { log.push(['persist', patch]); },
    updateStatus: () => { log.push(['status']); },
    console,
  };
  const ctx = vm.createContext(sandbox);
  // 整链：v3690 区段（collect/apply）+ v3720 区段（纯函数）拼在一起真跑
  const region = relSrc + '\n' + recSrc + '\n;globalThis.__api = { relShiftCollect, relShiftApply, recentShiftedList };';
  vm.runInContext(region, ctx, { timeout: 5000 });
  return { api: sandbox.__api, s: sandbox, log, settings };
}
function runPure(seed) {
  const ctx = vm.createContext({});
  const region = recSrc + '\n;globalThis.__fn = recentShiftedList;';
  vm.runInContext(region, ctx, { timeout: 5000 });
  return ctx.__fn;
}

function main() {
  section('§1 接线与红线');
  {
    ok(recSrc.length > 800, '渲染层 V3720 哨兵区段存在（vm 真跑的唯一来源）', 'len=' + recSrc.length);
    ok(/function recentShiftedList\(list, map, libId\) \{/.test(recSrc), '纯函数 recentShiftedList 在段内（单一实现）');
    // 收集带库闸
    const collect = fnBody(rd, 'relShiftCollect');
    ok(/for \(const e of recentList\('recentDocs'\)\) if \(e && e\.libraryId === activeLibId\) add\(e\.rel\);/.test(collect)
      && /for \(const e of recentList\('pinnedDocs'\)\) if \(e && e\.libraryId === activeLibId\) add\(e\.rel\);/.test(collect),
      '★ relShiftCollect 补收 recentDocs/pinnedDocs（且带 libraryId === activeLibId 库闸）');
    // 应用改写两份清单
    const apply = fnBody(rd, 'relShiftApply');
    ok(/const rRec = recentShiftedList\(recentList\('recentDocs'\), map, activeLibId\);/.test(apply)
      && /if \(rRec\.changed\) persist\(\{ recentDocs: rRec\.list \}\);/.test(apply)
      && /const rPin = recentShiftedList\(recentList\('pinnedDocs'\), map, activeLibId\);/.test(apply)
      && /if \(rPin\.changed\) persist\(\{ pinnedDocs: rPin\.list \}\);/.test(apply),
      '★ relShiftApply 改写两份清单（recentDocs + pinnedDocs，changed 才 persist）');
    ok(/recentShiftedList\(/.test(apply) && !/Object\.assign\(settings/.test(apply),
      '清单改写只经纯函数（不在 relShiftApply 里散装拼 settings patch）');
    // 新段红线
    ok(!/require\s*\(|readdirSync|fs\./.test(recSrc), '★ V3720 段零 IO（纯内存换算）');
    ok(!/indexOf\(from|slice\(from\.length\)|startsWith\(from/.test(recSrc),
      '★ V3720 段零前缀判定（前缀规则只有主进程 links.shiftRels 一份）');
    ok(/Object\.assign\(\{\}, e, \{ rel: rel \}\)/.test(recSrc),
      '换算走副本（不突变调用方传入的 settings 条目对象）');
    // 主进程零改动：通道面与 v3.69 一致
    const nHandle = (mainSrc.match(/ipcMain\.handle\(/g) || []).length;
    const nInvoke = (pre.match(/ipcRenderer\.invoke\(/g) || []).length;
    ok(nHandle === 38, 'main.js ipcMain.handle 恒 38（清单搭 opts.rels 的车，零新通道）', 'n=' + nHandle);
    ok(nInvoke === 188, 'preload ipcRenderer.invoke 计数不变', 'n=' + nInvoke);
    ok(/v3\.72\.0（需求池 #36）/.test(rd), '渲染层口径注释在（撞键规则/库闸写死在案，别被后人当多余）');
  }

  section('§2 ★ vm 真跑 recentShiftedList（纯函数行为）');
  {
    const fn = runPure();
    const MAP = { '甲/旧.md': '乙/甲/新.md', 'a.md': 'b.md' };

    // ① 本库换算 + 跨库不掺和 + 顺序保持
    const l1 = [
      { libraryId: 'lib1', rel: '甲/旧.md', at: 100, title: '旧笔记', words: 30 },
      { libraryId: 'lib2', rel: '甲/旧.md', at: 90, title: '别库同名', words: 0 },
      { libraryId: 'lib1', rel: '无关.md', at: 80, title: '无关', words: 5 },
    ];
    const r1 = fn(l1, MAP, 'lib1');
    ok(r1.changed === true && r1.list.length === 3, '换算发生且条目数不变（只换算不增删）', JSON.stringify(r1.list.map((e) => e.rel)));
    ok(r1.list[0].rel === '乙/甲/新.md' && r1.list[0].title === '旧笔记', '本库条目 rel 换成新路径（字段原样保留）');
    ok(r1.list[1].rel === '甲/旧.md' && r1.list[1].libraryId === 'lib2', '★ 跨库条目 rel 原样（别库同路径不被本库前缀误换）');
    ok(r1.list[2].rel === '无关.md', '链外条目原样');
    ok(l1[0].rel === '甲/旧.md', '入参对象不被突变（副本语义）');

    // ② 撞键合并：at 较新者为主体，title/words 取非空者
    const l2 = [
      { libraryId: 'lib1', rel: 'a.md', at: 100, title: '旧条目', words: 10 },
      { libraryId: 'lib1', rel: 'b.md', at: 200, title: '新条目', words: 50 },
    ];
    const r2 = fn(l2, MAP, 'lib1'); // a.md → b.md：与 b.md 撞键
    ok(r2.changed === true && r2.list.length === 1 && r2.list[0].rel === 'b.md',
      '★ 撞键合并成一条（不写死就会出现两条同 rel 条目）', JSON.stringify(r2.list));
    ok(r2.list[0].at === 200 && r2.list[0].title === '新条目' && r2.list[0].words === 50,
      'at 较新者（b 条目）为主体，title/words 随主体');
    // 反向：被换算条目更新 → 它的主体地位
    const l3 = [
      { libraryId: 'lib1', rel: 'a.md', at: 300, title: '较新', words: 7 },
      { libraryId: 'lib1', rel: 'b.md', at: 100, title: '较旧', words: 0 },
    ];
    const r3 = fn(l3, { 'a.md': 'b.md' }, 'lib1');
    ok(r3.list.length === 1 && r3.list[0].at === 300 && r3.list[0].title === '较新' && r3.list[0].words === 7,
      '被换算条目较新 → 以它为主体（at 较新者胜，不看出现在前还是在后）');
    // title/words 非空回补：主体缺 title → 取另一条的非空值
    const l4 = [
      { libraryId: 'lib1', rel: 'a.md', at: 300, title: '', words: 0 },
      { libraryId: 'lib1', rel: 'b.md', at: 100, title: '旧快照', words: 42 },
    ];
    const r4 = fn(l4, { 'a.md': 'b.md' }, 'lib1');
    ok(r4.list[0].at === 300 && r4.list[0].title === '旧快照' && r4.list[0].words === 42,
      '主体缺 title/words → 取另一条的非空值（快照信息不丢）');

    // ③ 幂等：同一对位表跑两遍，第二遍零变化（重复触发不重复写）
    const r5a = fn(l1, MAP, 'lib1');
    const r5b = fn(r5a.list, MAP, 'lib1');
    ok(r5b.changed === false && JSON.stringify(r5b.list) === JSON.stringify(r5a.list),
      '★ 幂等：已换算的清单再跑一遍 changed=false（不会二次写盘）');

    // ④ 跨库同 rel 不合并（去重键带 libraryId）
    const l6 = [
      { libraryId: 'lib1', rel: 'a.md', at: 100, title: '本库' },
      { libraryId: 'lib2', rel: 'b.md', at: 90, title: '别库' },
    ];
    const r6 = fn(l6, { 'a.md': 'b.md' }, 'lib1');
    ok(r6.list.length === 2 && r6.list[0].rel === 'b.md' && r6.list[1].rel === 'b.md',
      '跨库同 rel 不合并（撞键判定必须带 libraryId）', JSON.stringify(r6.list.map((e) => e.libraryId + ':' + e.rel)));

    // ⑤ 边界：空清单 / 非数组 / 无对位表 / 脏元素
    ok(fn([], MAP, 'lib1').changed === false, '空清单 → 原样零变化');
    ok(fn(undefined, MAP, 'lib1').changed === false, '非数组（旧配置缺键）→ 原样零变化不炸');
    const l7 = [{ libraryId: 'lib1', rel: '甲/旧.md', at: 1 }];
    ok(fn(l7, null, 'lib1').changed === false && fn(l7, {}, 'lib1').changed === false,
      '对位表缺失/空 → 零变化（对位不齐时渲染层天然不进来，纯函数也自守）');
    const dirty = [null, { libraryId: 'lib1', rel: 'a.md', at: 5 }];
    const r7 = fn(dirty, MAP, 'lib1');
    ok(r7.changed === true && r7.list[0] === null && r7.list[1].rel === 'b.md',
      '脏元素（null）原样通过不炸', JSON.stringify(r7.list));
    // ⑥ pinnedDocs 不截断：条目数只增不减、顺序保持
    const l8 = [];
    for (let i = 0; i < 25; i++) l8.push({ libraryId: 'lib1', rel: 'p' + i + '.md', at: i });
    const r8 = fn(l8, { 'p0.md': 'px.md' }, 'lib1');
    ok(r8.list.length === 25 && r8.list[0].rel === 'px.md' && r8.list[1].rel === 'p1.md',
      '置顶不限量口径不变（换算不截断、顺序保持）');
  }

  section('§3 ★ vm 真跑整链（collect 收进清单条目 → apply 持久化新清单）');
  {
    // ① 改名：本库条目跟着走 + 落盘 + 跨库条目原样
    const t1 = runRec({
      currentRel: '甲/内页.md',
      settings: {
        recentDocs: [
          { libraryId: 'lib1', rel: '甲/旧.md', at: 100, title: '旧笔记', words: 30 },
          { libraryId: 'lib2', rel: '甲/旧.md', at: 90, title: '别库同名' },
          { libraryId: 'lib1', rel: '无关.md', at: 80 },
        ],
        pinnedDocs: [{ libraryId: 'lib1', rel: '甲/旧.md', at: 50, title: '置顶' }],
      },
    });
    const collected = t1.api.relShiftCollect();
    ok(collected.indexOf('甲/旧.md') >= 0, '★ relShiftCollect 收进 recentDocs/pinnedDocs 的本库 rel（改名前收，事后收不到）',
      JSON.stringify(collected));
    ok(collected.filter((x) => x === '甲/旧.md').length === 1, '收集去重（两份清单 + 会话态撞键只留一条）');
    const n1 = t1.api.relShiftApply(['甲/旧.md'], ['乙/甲/新.md']);
    ok(n1 === 1, '对位表生成', 'n=' + n1);
    const pRec = t1.log.find((x) => x[0] === 'persist' && x[1].recentDocs);
    ok(!!pRec && pRec[1].recentDocs.length === 3
      && pRec[1].recentDocs[0].rel === '乙/甲/新.md' && pRec[1].recentDocs[0].title === '旧笔记'
      && pRec[1].recentDocs[1].rel === '甲/旧.md' && pRec[1].recentDocs[1].libraryId === 'lib2',
      '★ recentDocs 落新清单（本库换算、跨库原样、条目数不变）',
      pRec ? JSON.stringify(pRec[1].recentDocs.map((e) => e.libraryId + ':' + e.rel)) : 'none');
    const pPin = t1.log.find((x) => x[0] === 'persist' && x[1].pinnedDocs);
    ok(!!pPin && pPin[1].pinnedDocs.length === 1 && pPin[1].pinnedDocs[0].rel === '乙/甲/新.md',
      '★ pinnedDocs 同样落新清单（置顶条目自愈，不再永滞旧 rel）');
    ok(t1.log.filter((x) => x[0] === 'persist').length === 2
      && !t1.log.some((x) => x[0] === 'persist' && x[1].lastFile),
      'persist 恰 2 次（recentDocs + pinnedDocs；fixture 里当前文档不在对位表上，不该有 lastFile）',
      'n=' + t1.log.filter((x) => x[0] === 'persist').length);

    // ② 零匹配：链外改名 → 两份清单零写盘
    const t2 = runRec({
      currentRel: '别的.md',
      settings: { recentDocs: [{ libraryId: 'lib1', rel: '别的.md', at: 1 }], pinnedDocs: [] },
    });
    const n2 = t2.api.relShiftApply(['甲/内页.md'], ['乙/甲/内页.md']);
    ok(n2 === 1 && t2.log.filter((x) => x[0] === 'persist' && (x[1].recentDocs || x[1].pinnedDocs)).length === 0,
      '清单条目不在对位表上 → 两份清单零写盘（不陪跑）', JSON.stringify(t2.log));
    ok(t2.settings.recentDocs[0].rel === '别的.md', '内存清单同样未被误改');

    // ③ 撞键：换算后与既有条目撞键 → 合并落盘
    const t3 = runRec({
      currentRel: null,
      settings: {
        recentDocs: [
          { libraryId: 'lib1', rel: '甲/旧.md', at: 300, title: '较新' },
          { libraryId: 'lib1', rel: '乙/甲/新.md', at: 100, title: '旧条目', words: 9 },
        ],
        pinnedDocs: [],
      },
    });
    t3.api.relShiftApply(['甲/旧.md'], ['乙/甲/新.md']);
    const p3 = t3.log.find((x) => x[0] === 'persist' && x[1].recentDocs);
    ok(!!p3 && p3[1].recentDocs.length === 1 && p3[1].recentDocs[0].at === 300
      && p3[1].recentDocs[0].title === '较新' && p3[1].recentDocs[0].words === 9,
      '★ 换算撞键 → 合并成一条落盘（at 较新者主体 + words 非空回补）',
      p3 ? JSON.stringify(p3[1].recentDocs) : 'none');
  }

  section('§4 hasTeeth（变异后本节断言必红）');
  {
    const collect = fnBody(rd, 'relShiftCollect');
    const apply = fnBody(rd, 'relShiftApply');
    const pure = fnBody(recSrc, 'recentShiftedList');

    // 牙1：库闸被删（跨库条目被误收 → 别库同前缀路径被主进程误换）
    hasTeeth('R1 收集库闸被删（跨库条目掺和进本库前缀换算）', (s) => {
      const b = fnBody(s, 'relShiftCollect');
      return /for \(const e of recentList\('recentDocs'\)\) if \(e && e\.libraryId === activeLibId\) add\(e\.rel\);/.test(b);
    }, rd, rd.replace("if (e && e.libraryId === activeLibId) add(e.rel);", "if (e) add(e.rel);"));

    // 牙2：撞键合并分支被删（同 rel 两条并存，去重键失效）
    hasTeeth('R2 撞键合并被删（换算后同 rel 两条并存）', (s) => {
      const b = fnBody(sliceRegion(s, RE_BEGIN, RE_END), 'recentShiftedList');
      return /const base = \(Number\(e\.at\) \|\| 0\) > \(Number\(prev\.at\) \|\| 0\) \? e : prev;/.test(b);
    }, rd, rd.replace('      const base = (Number(e.at) || 0) > (Number(prev.at) || 0) ? e : prev;\n      const other = base === e ? prev : e;\n      prev.at = Number(base.at) || Number(other.at) || 0;\n      prev.title = base.title || other.title || prev.title;\n      prev.words = base.words || other.words || prev.words;',
      '      out.push(Object.assign({}, e, { rel: rel }));'));

    // 牙3：changed 闸被删（零匹配也 persist = 白写盘）
    hasTeeth('R3 changed 闸被删（零匹配也 persist）', (s) => {
      const b = fnBody(s, 'relShiftApply');
      return /if \(rRec\.changed\) persist\(\{ recentDocs: rRec\.list \}\);/.test(b);
    }, rd, rd.replace('if (rRec.changed) persist({ recentDocs: rRec.list });',
      'persist({ recentDocs: rRec.list });'));

    // 牙4：同值守卫被删（map 值 === 旧 rel 也算改写，changed 假阳）
    hasTeeth('R4 map[rel] !== rel 同值守卫被删', (s) => {
      const b = fnBody(sliceRegion(s, RE_BEGIN, RE_END), 'recentShiftedList');
      return /map\[rel\] && map\[rel\] !== rel/.test(b);
    }, rd, rd.replace('map[rel] && map[rel] !== rel', 'map[rel]'));

    // 牙5：副本语义被改坏（直接突变调用方条目）
    hasTeeth('R5 换算突变入参条目（副本语义被改坏）', (s) => {
      const b = fnBody(sliceRegion(s, RE_BEGIN, RE_END), 'recentShiftedList');
      return /const ne = Object\.assign\(\{\}, e, \{ rel: rel \}\);/.test(b);
    }, rd, rd.replace('const ne = Object.assign({}, e, { rel: rel });', 'const ne = Object.assign(e, { rel: rel });'));
    // 上面 collect/apply/pure 静态提取已消费，防未使用告警
    void collect; void apply; void pure;
  }

  console.log('\n============================================');
  console.log('v3.72.0 最近/置顶 rel 迁移门禁：' + pass + ' 通过 / ' + fail + ' 失败（hasTeeth ' + teeth + ' 组）');
  if (fail > 0) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log(fail === 0 ? 'ALL GREEN' : 'FAILED');
  process.exit(fail === 0 ? 0 : 1);
}

main();
