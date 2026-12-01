/* ============================================================================
 * _check_v3690_rel_shift.js —— v3.69.0 专项门禁：改名/搬动后 rel 整体漂移（需求池 #28）
 *
 * 背景：moveEntry 收尾只有 `if (currentRel === srcRel) currentRel = res.rel`，renameEntry 同理——
 *   **只处理「当前文档正是被改名/搬走的那一个」**。若开着的是被搬目录**内部**的文档
 *   （currentRel='甲/内页.md'，搬的是 '甲'），currentRel 停在旧 rel 上：之后保存会 file:write 到
 *   '甲/内页.md'，而父目录已经不在了 → 一次莫名失败。目录改名同理（v3.68 才让目录改名进体检）。
 *
 * 口径（本门禁钉住）：
 *   · 前缀规则只有一份：links/index.js 的 shiftRel/shiftRels（与搬动体检同源）。渲染层把 rel 清单
 *     （当前文档 + 导航栈 + 位置缓存键 + 展开目录）随既有 opts.rels 传给主进程，拿回一一对位的新值，
 *     **自己不许判前缀**（段内出现 startsWith/indexOf(from/slice(from.length) 即视为分裂，§1 咬）。
 *   · 零新增 IPC 通道：仍走 file:rename / file:move（main.js 38 / preload invoke 计数不变）。
 *   · 连带一起漂：位置缓存（阅读键 + 'edit:' 键 + 待落盘 rdSaveArgs）、navStack、expanded、状态栏。
 *   · marks 划线键**不迁**（落盘格式属另一单元，需求池 #28 红线③）。
 *   · 对位不齐 / 主进程未回清单 → 返回 0 什么都不动（渲染层退回旧口径，不假装成功）。
 *
 * 覆盖：
 *   §1 单一真源与接线（导出面 / 两条通道都回 shifted / 两个入口都接入 / 零新通道 / 渲染层零前缀重算）
 *   §2 ★ 真跑 shiftRels（子树 / 目录自身 / 链外 / 前缀别名不误伤 / 文件改名 / 反向 / 脏入参）
 *   §3 ★ vm 真跑 relShiftApply（当前文档 / 位置缓存两键 / 待落盘 / 导航栈 / 展开目录 / 状态栏 / 不动链外）
 *   §4 ★ hasTeeth 5 组（变异 → 必须 FAIL）
 *
 * 纪律：纯 Node、不启 GUI、不联网；fixture 一律写 os.tmpdir()，不写仓库；收尾显式 process.exit。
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

const mod = readSrc('links/index.js');
const mainSrc = readSrc('main.js');
const pre = readSrc('preload.js');
const rd = readSrc('renderer.js');

// 渲染层段（哨兵围起来的唯一实现；vm 真跑与静态断言共用）
const SE_BEGIN = '/* V3690_RELSHIFT_BEGIN */';
const SE_END = '/* V3690_RELSHIFT_END */';
function slice(rdSrc) {
  const i = rdSrc.indexOf(SE_BEGIN);
  const j = rdSrc.indexOf(SE_END);
  return (i >= 0 && j > i) ? rdSrc.slice(i + SE_BEGIN.length, j) : '';
}
const segSrc = slice(rd);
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

// ---------- §3 沙箱：只喂区段，状态全部从外部 seed 注入（真跑，不 mock 逻辑） ----------
function runShift(seed) {
  const log = [];
  // v3.72.0（需求池 #36）：relShift 区段开始读写 settings 两份清单（recentDocs/pinnedDocs）——
  //   沙箱照 persist/updateStatus 同款注入：settings 对象 + recentList 取数入口。
  //   旧种子不带 settings → 空清单兜底，§3 既有断言（T1–T7）行为不变。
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
  const region = segSrc + '\n;globalThis.__shift = { relShiftCollect, relShiftApply };';
  vm.runInContext(region, ctx, { timeout: 5000 });
  return { api: sandbox.__shift, s: sandbox, log };
}

function main() {
  section('§1 单一真源与接线');
  {
    ok(segSrc.length > 1200, '渲染层 V3690 哨兵区段存在（vm 真跑的唯一来源）', 'len=' + segSrc.length);
    ok(/module\.exports = \{[^}]*shiftRels, fenceRangesOf \}/.test(mod), 'links/index.js 导出 shiftRels（前缀换算单一真源）');
    ok(/function shiftRel\(rel, from, to\) \{/.test(mod) && /rel\.indexOf\(from \+ '\/'\) === 0/.test(mod),
      'shiftRel 仍是唯一前缀实现（渲染层不得复制这段判定）');
    ok(/function shiftRelsOf\(ro, pair\) \{/.test(mainSrc), 'main.js 有 shiftRelsOf 收口（两条通道共用一份换算）');
    ok(/return require\('\.\/links\/index'\)\.shiftRels\(rels, pair, true\);/.test(mainSrc),
      '★ shiftRelsOf 转发 links 的 shiftRels（不另写一套前缀规则）');
    ok(/const rels = \(ro && Array\.isArray\(ro\.rels\)\) \? ro\.rels\.filter\(\(r\) => typeof r === 'string' && r\) : \[\];/.test(mainSrc),
      '入参清洗：非字符串/空串一律滤掉（渲染层传脏也不炸）');
    // 两条通道都回 shifted
    const rnBody = (/ipcMain\.handle\('file:rename'[\s\S]*?\n  \}\);/.exec(mainSrc) || [''])[0];
    const mvBody = (/ipcMain\.handle\('file:move'[\s\S]*?\n  \}\);/.exec(mainSrc) || [''])[0];
    ok(/const shifted = shiftRelsOf\(ro, isDir \? dirPair : \{ srcRel: String\(rel\), newSrcRel: newRel \}\);/.test(rnBody)
      && /return \{ ok: true, rel: newRel, updated, shifted \};/.test(rnBody),
      'file:rename 回 shifted（目录改名走 dirPair，文件改名走 rel→newRel 同一条路）');
    ok(/const shifted = shiftRelsOf\(ro, pair\);/.test(mvBody)
      && /return \{ ok: true, rel: newRel, updated, shifted \};/.test(mvBody),
      'file:move 回 shifted（与改名同一份换算）');
    ok(!/srcRel \+ '\/'|rel\.indexOf\(/.test(rnBody + mvBody),
      '★ 两条通道体内零前缀判定（只调 shiftRelsOf，判定留在 links/index.js）');
    // 零新增通道
    const nHandle = (mainSrc.match(/ipcMain\.handle\(/g) || []).length;
    const nInvoke = (pre.match(/ipcRenderer\.invoke\(/g) || []).length;
    ok(nHandle === 38, 'main.js ipcMain.handle 恒 38（零新通道，换算走既有 opts）', 'n=' + nHandle);
    ok(nInvoke === 187, 'preload ipcRenderer.invoke 计数不变（没为 rels 另开一条通道）', 'n=' + nInvoke);
    ok(/moveEntry: \(srcRel, destDirRel, opts\) => ipcRenderer\.invoke\('file:move', srcRel, destDirRel, opts\)/.test(pre)
      && /renameEntry: \(rel, newName, opts\) => ipcRenderer\.invoke\('file:rename', rel, newName, opts\)/.test(pre),
      'preload 只透传 opts（rels 搭既有通道的车，签名零变化）');
    // 两个入口都接入
    const mvFn = fnBody(rd, 'moveEntry');
    const rnFn = fnBody(rd, 'renameEntry');
    ok(/const shiftRelsIn = relShiftCollect\(\);/.test(mvFn)
      && /window\.api\.moveEntry\(srcRel, destDirRel, \{ updateLinks: updateLinks, rels: shiftRelsIn \}\)/.test(mvFn),
      '★ moveEntry：搬家前收清单、随 opts 传（搬完再收就是旧键了）');
    ok(/relShiftApply\(shiftRelsIn, res\.shifted\)/.test(mvFn), '★ moveEntry：按主进程回的新 rel 整体漂移');
    const iCollectRn = rnFn.indexOf('const shiftRelsIn = relShiftCollect();');
    const iCallRn = rnFn.indexOf('window.api.renameEntry(rel, name, { updateLinks: updateLinks, rels: shiftRelsIn })');
    ok(iCollectRn >= 0 && iCallRn > iCollectRn, '★ renameEntry：先收清单再调通道（目录改名时开着的子文档也走这条）');
    ok(/relShiftApply\(shiftRelsIn, res\.shifted\)/.test(rnFn), '★ renameEntry 同样应用漂移');
    ok(/if \(!relShiftApply\(shiftRelsIn, res\.shifted\) && currentRel === srcRel\) currentRel = res\.rel;/.test(mvFn)
      && /if \(!relShiftApply\(shiftRelsIn, res\.shifted\) && currentRel === rel\) \{/.test(rnFn),
      '主进程没回清单 → 退回旧口径（至少修好「搬/改的就是当前这篇」，不假装成功）');
    // 渲染层零前缀重算、零 IO
    ok(!/indexOf\(from|slice\(from\.length\)|startsWith\(from/.test(segSrc),
      '★ 渲染层段零前缀判定（自己算前缀 = 第二套规则，迟早和主进程对不上）');
    ok(!/require\s*\(|readdirSync|fs\./.test(segSrc), '渲染层段零 IO（只做内存里的对位替换）');
    ok(/marks/.test(segSrc) && /不迁/.test(segSrc), 'marks 键不迁的口径写在段内（需求池 #28 红线③，别被后人当漏做）');
    ok(/V3690_RELSHIFT|v3\.69\.0/.test(mainSrc) && /v3\.69\.0/.test(rd),
      '三处口径注释同源（将来改一处先撞见这段话）');
  }

  section('§2 ★ 真跑 shiftRels（主进程纯函数）');
  {
    const links = require(path.join(__dirname, '..', 'links/index.js'));
    const dirPair = { srcRel: '甲', newSrcRel: '乙/甲' };
    const got = links.shiftRels(['甲/内页.md', '甲', '其他.md', '甲子/x.md'], dirPair, true);
    ok(JSON.stringify(got) === JSON.stringify(['乙/甲/内页.md', '乙/甲', '其他.md', '甲子/x.md']),
      '★ 子树整体换前缀；目录自身也换；链外原样；**前缀别名不误伤**（甲子 ≠ 甲/）', JSON.stringify(got));
    const filePos = links.shiftRels(['甲/旧.md', '甲/内页.md'], { srcRel: '甲/旧.md', newSrcRel: '甲/新.md' }, true);
    ok(JSON.stringify(filePos) === JSON.stringify(['甲/新.md', '甲/内页.md']),
      '文件改名：只有那一篇换（同目录兄弟不动）', JSON.stringify(filePos));
    const back = links.shiftRels(['乙/甲/内页.md', '甲/内页.md'], dirPair, false);
    ok(JSON.stringify(back) === JSON.stringify(['甲/内页.md', '甲/内页.md']),
      '反向（after 阶段）：新前缀合回旧前缀', JSON.stringify(back));
    ok(JSON.stringify(links.shiftRels([], dirPair, true)) === '[]', '空清单 → 空数组（不抛）');
    const noPair = links.shiftRels(['甲/内页.md'], null, true);
    ok(JSON.stringify(noPair) === JSON.stringify(['甲/内页.md']) && noPair !== links.shiftRels(['甲/内页.md'], null, true),
      'pair 缺失 → 原样返回**副本**（语义与「不在链上原样保留」一致；副本免得调用方改坏入参）',
      JSON.stringify(noPair));
    const dirty = links.shiftRels(['', null, '甲/内页.md'], dirPair, true);
    ok(dirty.length === 3 && dirty[0] === '' && dirty[1] === null && dirty[2] === '乙/甲/内页.md',
      '脏元素原样通过（shiftRel 首行 null/空 早退，不乱改）', JSON.stringify(dirty));
  }

  section('§3 ★ vm 真跑 relShiftApply（连带状态一起走，不只改 currentRel）');
  {
    const oldRels = ['甲/内页.md', '乙/旧笔记.md', '甲'];
    const newRels = ['乙/甲/内页.md', '乙/旧笔记.md', '乙/甲'];

    // ① 全套状态
    const t1 = runShift({
      currentRel: '甲/内页.md',
      navStack: [{ rel: '乙/旧笔记.md', pct: 0.2 }, { rel: '甲/内页.md', pct: 0.5 }],
      rdCache: { '甲/内页.md': { pct: 0.8, ts: 1 }, 'edit:甲/内页.md': { pct: 0.3, ts: 2 }, '别的.md': { pct: 0.1, ts: 3 } },
      rdSaveArgs: { rel: '甲/内页.md', pct: 0.8, kind: '' },
      expanded: ['甲', '甲/子目录', '无关'],
    });
    const collected = t1.api.relShiftCollect();
    ok(collected.indexOf('甲/内页.md') >= 0 && collected.indexOf('乙/旧笔记.md') >= 0
      && collected.indexOf('甲') >= 0 && collected.indexOf('甲/子目录') >= 0 && collected.indexOf('无关') >= 0,
      'relShiftCollect 收齐「当前文档 + 导航栈 + 位置缓存键(剥 edit:) + 展开目录」', JSON.stringify(collected));
    ok(collected.filter((x) => x === '甲/内页.md').length === 1, '收集去重（rdCache 两个键剥前缀后只留一条）');

    const n1 = t1.api.relShiftApply(oldRels, newRels);
    ok(n1 === 2, '返回被改写条数（3 条里 1 条新=旧，只算真改的 2 条）', 'n=' + n1);
    ok(t1.s.currentRel === '乙/甲/内页.md', '★ 当前文档 rel 跟着走（#28 的核心：不再停在旧路径）', t1.s.currentRel);
    const p1 = t1.log.find((x) => x[0] === 'persist');
    ok(!!p1 && p1[1].lastFile && p1[1].lastFile.rel === '乙/甲/内页.md' && p1[1].lastFile.libraryId === 'lib1',
      '★ lastFile 同步落新 rel（下次「继续读」不会指到死路径）', p1 ? JSON.stringify(p1[1]) : 'none');
    ok(t1.s.rdCache['乙/甲/内页.md'] && t1.s.rdCache['乙/甲/内页.md'].pct === 0.8 && !t1.s.rdCache['甲/内页.md'],
      '阅读位置键迁移且旧键删除（续读位置不丢一次）');
    ok(t1.s.rdCache['edit:乙/甲/内页.md'] && t1.s.rdCache['edit:乙/甲/内页.md'].pct === 0.3 && !t1.s.rdCache['edit:甲/内页.md'],
      '编辑态 edit: 键同样迁移（只搬一半 = 阅读态丢位置）');
    ok(t1.s.rdCache['别的.md'] && t1.s.rdCache['别的.md'].pct === 0.1, '链外位置记录原样不动');
    ok(t1.s.rdSaveArgs && t1.s.rdSaveArgs.rel === '乙/甲/内页.md' && t1.s.rdSaveArgs.pct === 0.8,
      '待落盘那一笔跟着换 rel（否则 800ms 后把位置写到旧键）');
    ok(t1.s.navStack.length === 2 && t1.s.navStack[0].rel === '乙/旧笔记.md'
      && t1.s.navStack[1].rel === '乙/甲/内页.md',
      '导航栈里的标题跟着漂（否则「返回上一处」指到已不存在的旧路径）');
    ok(t1.s.expanded.has('乙/甲') && t1.s.expanded.has('甲/子目录') && t1.s.expanded.has('无关')
      && !t1.s.expanded.has('甲'),
      '侧栏展开目录迁移（「甲」→「乙/甲」；不在链上的保持不变）', JSON.stringify(Array.from(t1.s.expanded)));
    ok(t1.log.some((x) => x[0] === 'status'), '状态栏刷新被调用（显示的是「库名/rel」）');

    // ② 链外（当前文档不在链上、本地也没有对应状态）→ 零本地副作用
    const t2 = runShift({ currentRel: '别的.md', rdCache: { '别的.md': { pct: 0.4, ts: 1 } } });
    const n2 = t2.api.relShiftApply(['甲/内页.md'], ['乙/甲/内页.md']);
    ok(n2 === 1 && t2.s.currentRel === '别的.md' && t2.log.length === 0
      && t2.s.rdCache['别的.md'].pct === 0.4,
      '清单里有这条但本地状态没有它 → 零本地副作用（不写 lastFile、不刷状态栏、不动别的位置记录）',
      'n=' + n2 + ' log=' + JSON.stringify(t2.log));

    // ③ 对位不齐 / 主进程没回清单 → 一律不动（不猜）
    const t3 = runShift({ currentRel: '甲/内页.md' });
    ok(t3.api.relShiftApply(['甲/内页.md', '甲'], ['乙/甲/内页.md']) === 0 && t3.s.currentRel === '甲/内页.md',
      '对位不齐 → 返回 0 且不动（宁可留旧值等用户重开，也不乱改）');
    const t4 = runShift({ currentRel: '甲/内页.md' });
    ok(t4.api.relShiftApply(['甲/内页.md'], undefined) === 0 && t4.s.currentRel === '甲/内页.md',
      '主进程未回清单（undefined）→ 返回 0（渲染层走旧口径兜底）');
    const t5 = runShift({ currentRel: '甲/内页.md' });
    ok(t5.api.relShiftApply([], []) === 0, '空清单 → 0（零匹配不是错误）');

    // ④ 值为空串/相同 → 不视为改写
    const t6 = runShift({ currentRel: '甲/内页.md' });
    ok(t6.api.relShiftApply(['甲/内页.md', 'x.md'], ['', 'x.md']) === 0 && t6.s.currentRel === '甲/内页.md',
      '空值/同值不算改写（对位表里有「没变」的项是常态）');

    // ⑤ 无当前文档也不炸（空库 / 刚切库）
    const t7 = runShift({ currentRel: null, rdCache: { '甲/内页.md': { pct: 0.6, ts: 1 } } });
    const n7 = t7.api.relShiftApply(['甲/内页.md'], ['乙/甲/内页.md']);
    ok(n7 === 1 && t7.s.rdCache['乙/甲/内页.md'] && !t7.s.rdCache['甲/内页.md'],
      '没有当前文档时仍迁移位置缓存（不算失败，也不写 lastFile）',
      'n=' + n7 + ' persist=' + t7.log.filter((x) => x[0] === 'persist').length);
  }

  section('§4 hasTeeth（变异后本节断言必红）');
  {
    // 牙1：去掉位置缓存迁移（只改 currentRel = #28 修了一半的形态）
    hasTeeth('S1 位置缓存键不迁移（续读位置丢一次）', (s) => {
      const body = fnBody(s, 'relShiftApply');
      return /rdCache\[v\] = rdCache\[o\]; delete rdCache\[o\];/.test(body);
    }, segSrc, segSrc.replace('if (rdCache[o]) { rdCache[v] = rdCache[o]; delete rdCache[o]; }', ''));

    // 牙2：去掉导航栈迁移（「返回上一处」变死链）
    hasTeeth('S2 导航栈不迁移（返回上一处指到旧路径）', (s) => {
      const body = fnBody(s, 'relShiftApply');
      return /for \(const e of navStack\) if \(e && e\.rel && map\[e\.rel\]\) e\.rel = map\[e\.rel\];/.test(body);
    }, segSrc, segSrc.replace('for (const e of navStack) if (e && e.rel && map[e.rel]) e.rel = map[e.rel];', ''));

    // 牙3：对位不齐守卫被删（错位替换 = 把 A 的新路径写到 B 头上）
    hasTeeth('S3 对位不齐守卫被删（长度不一致仍按索引硬套）', (s) => {
      const body = fnBody(s, 'relShiftApply');
      return /if \(oldRels\.length !== newRels\.length\) return 0;/.test(body);
    }, segSrc, segSrc.replace('if (oldRels.length !== newRels.length) return 0; // 对位不齐 → 宁可不动（不猜）', ''));

    // 牙4：渲染层自己判前缀（丢开单一真源）
    hasTeeth('S4 渲染层自写前缀判定（第二套规则）', (s) => {
      const body = fnBody(s, 'relShiftApply');
      return !/indexOf\(from|slice\(from\.length\)|startsWith\(from/.test(body);
    }, segSrc, segSrc.replace('if (!n) return 0;', 'if (!n) return 0;\n  const _x = oldRels[0].indexOf(from + \'/\');'));

    // 牙5：file:move 不回 shifted（渲染层永远拿不到新 rel）
    hasTeeth('S5 file:move 不回 shifted（改了主进程也白改）', (s) => {
      const b = (/ipcMain\.handle\('file:move'[\s\S]*?\n  \}\);/.exec(s) || [''])[0];
      return /return \{ ok: true, rel: newRel, updated, shifted \};/.test(b);
    }, mainSrc, mainSrc.replace('const shifted = shiftRelsOf(ro, pair);\n      return { ok: true, rel: newRel, updated, shifted };',
      'return { ok: true, rel: newRel, updated };'));
  }

  console.log('\n============================================');
  console.log('v3.69.0 rel 漂移门禁：' + pass + ' 通过 / ' + fail + ' 失败（hasTeeth ' + teeth + ' 组）');
  if (fail > 0) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log(fail === 0 ? 'ALL GREEN' : 'FAILED');
  process.exit(fail === 0 ? 0 : 1);
}

main();
