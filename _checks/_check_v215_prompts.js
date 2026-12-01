// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v215_prompts.js —— v2.15 M2「自定义 Prompt 模板」专项门禁
 *
 * 覆盖：
 *   A main.js `ipcMain.handle(` 计数仍 === 38（3 条 prompts:* 通道挂 prompts/index.js 内 register）
 *   B package.json build.files 白名单含 "prompts/**"
 *   C preload.js 暴露 promptsList / promptsSave / promptsDelete（入参透传）
 *   D prompts/index.js 静态：上限报错不静默丢弃 / 长度校验 / 归一 / 纯逻辑与 IO 分离
 *   E **真值单测**（临时目录起 register + 假 ipcMain）：save→list→delete 全链路 + 上限/长度边界
 *   F「有牙」自证 ≥ 5 处（原样 PASS / 变异 FAIL）
 *
 * 纪律（沿用 _check_v214_*.js）：纯 Node 可跑、不启 GUI、不联网；关键否定断言配有牙自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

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

const MAIN = readSrc('main.js');
const PRE = readSrc('preload.js');
const PROMPTS = readSrc('prompts/index.js');
const PKG = readSrc('package.json');

// ============================================================
section('A. main.js ipcMain.handle 计数仍 === 38');
// ============================================================
const handleCount = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
ok(handleCount === 38, 'A1 ★ main.js `ipcMain.handle(` 计数 === 38', 'count=' + handleCount);
hasTeeth('A handle 计数', (src) => (src.match(/ipcMain\.handle\(/g) || []).length === 38,
  MAIN, MAIN + "\nipcMain.handle('evil:new', () => {});\n");
ok(PROMPTS.indexOf("ipcMain.handle('prompts:list'") >= 0
  && PROMPTS.indexOf("ipcMain.handle('prompts:save'") >= 0
  && PROMPTS.indexOf("ipcMain.handle('prompts:delete'") >= 0,
  'A2 prompts/index.js 注册 3 条 prompts:* 通道');
ok(MAIN.indexOf("ipcMain.handle('prompts:") < 0, 'A3 反向：main.js 内无 prompts:*（通道未污染 main.js）');
ok(/require\('\.\/prompts\/index'\)\.register\(ipcMain/.test(MAIN), 'A4 main.js 挂载 require("./prompts/index").register(ipcMain, …)');
ok(MAIN.indexOf('prompts 模块已挂载（3 通道）') >= 0, 'A5 挂载成功 diag 文案存在');
ok(MAIN.indexOf('prompts 模块挂载失败（自定义 Prompt 不可用）') >= 0, 'A6 挂载失败 diag 文案（降级，不阻塞）');

// ============================================================
section('B. package.json build.files 含 "prompts/**"');
// ============================================================
let PKGJ = null;
try { PKGJ = JSON.parse(PKG); } catch (_) { PKGJ = null; }
const filesArr = (PKGJ && PKGJ.build && PKGJ.build.files) || [];
ok(filesArr.indexOf('prompts/**') >= 0, 'B1 ★ build.files 含 "prompts/**"（白名单无兜底通配，必须显式加）');
hasTeeth('B build.files 白名单', (src) => {
  let j = null; try { j = JSON.parse(src); } catch (_) { return false; }
  return ((j.build && j.build.files) || []).indexOf('prompts/**') >= 0;
}, PKG, PKG.replace('"prompts/**",', ''));

// ============================================================
section('C. preload.js 暴露 3 方法');
// ============================================================
ok(/promptsList:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('prompts:list'\)/.test(PRE), "C1 preload.promptsList → prompts:list");
ok(/promptsSave:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('prompts:save',\s*args\)/.test(PRE), 'C2 preload.promptsSave → prompts:save（args 透传）');
ok(/promptsDelete:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('prompts:delete',\s*args\)/.test(PRE), 'C3 preload.promptsDelete → prompts:delete（args 透传）');
hasTeeth('C preload promptsDelete 透传', (src) =>
  /promptsDelete:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('prompts:delete',\s*args\)/.test(src),
  PRE, PRE.replace("promptsDelete: (args) => ipcRenderer.invoke('prompts:delete', args)", ''));

// ============================================================
section('D. prompts/index.js 静态断言');
// ============================================================
ok(/NAME_MAX = 30/.test(PROMPTS) && /TEXT_MAX = 2000/.test(PROMPTS) && /PROMPT_MAX = 50/.test(PROMPTS),
  'D1 ★ 常量 NAME_MAX=30 / TEXT_MAX=2000 / PROMPT_MAX=50');
ok(/if \(arr\.length >= PROMPT_MAX\) \{/.test(PROMPTS) && /最多保存 ' \+ PROMPT_MAX \+ ' 条 Prompt/.test(PROMPTS),
  'D2 ★ 新增超上限 → 报错（不静默丢弃）');
ok(/if \(name\.length > NAME_MAX\)/.test(PROMPTS) && /if \(text\.length > TEXT_MAX\)/.test(PROMPTS),
  'D3 ★ 名称/正文长度校验存在');
ok(/if \(!name\) return \{ ok: false, error: '名称不能为空' \}/.test(PROMPTS)
  && /if \(!text\.trim\(\)\) return \{ ok: false, error: '内容不能为空' \}/.test(PROMPTS),
  'D4 ★ 空名称/空正文拒绝');
ok(/function normalizeList\(raw\)/.test(PROMPTS) && /\.slice\(0, PROMPT_MAX\)/.test(PROMPTS),
  'D5 ★ 读盘归一 normalizeList（丢脏项 + 截断上限）');
ok(/v2\.15_M2_PROMPTS_PURE_BEGIN/.test(PROMPTS) && /v2\.15_M2_PROMPTS_PURE_END/.test(PROMPTS),
  'D6 ★ 纯逻辑区标记齐（供 new Function 抽取真跑）');
const PURE_CODE = PROMPTS.slice(PROMPTS.indexOf('/* v2.15_M2_PROMPTS_PURE_BEGIN */'), PROMPTS.indexOf('/* v2.15_M2_PROMPTS_PURE_END */'));
ok(!/\bfs\./.test(PURE_CODE) && !/\bpath\./.test(PURE_CODE),
  'D7 ★ 纯逻辑区内不出现 fs. / path.（纯函数与 IO 分离）');
hasTeeth('D 上限报错（改静默丢弃即翻红）', (src) =>
  /if \(arr\.length >= PROMPT_MAX\) \{/.test(src) && /请先删除后再新增/.test(src),
  PROMPTS, PROMPTS.replace(/if \(arr\.length >= PROMPT_MAX\) \{[\s\S]*?\n  \}\n/, 'if (false) { }\n'));
hasTeeth('D 名称长度校验', (src) => /if \(name\.length > NAME_MAX\)/.test(src),
  PROMPTS, PROMPTS.replace('if (name.length > NAME_MAX)', 'if (false)'));

// ============================================================
section('E. 真值单测：save→list→delete + 上限/长度边界（临时目录）');
// ============================================================
(async () => {
  let tmp = null;
  try { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v215-prompts-')); } catch (_) { tmp = null; }
  const handlers = {};
  const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
  let mod = null;
  try { mod = require(path.join(__dirname, '..', 'prompts/index')); mod.register(ipcMain, { userDataDir: () => tmp, diag: () => {} }); }
  catch (e) { mod = null; }
  ok(!!mod && !!handlers['prompts:list'] && !!handlers['prompts:save'] && !!handlers['prompts:delete'],
    'E0 register 后拿到 list/save/delete 三 handler');
  try {
    // E1 初值空
    let r = await handlers['prompts:list']({});
    ok(r && r.ok === true && Array.isArray(r.prompts) && r.prompts.length === 0, 'E1 初始 list → 空数组');

    // E2 新增
    r = await handlers['prompts:save']({}, { name: '  摘要  ', text: '请把下面内容总结成 3 点' });
    ok(r && r.ok === true && r.prompt && typeof r.prompt.id === 'string' && r.prompt.name === '摘要'
      && r.prompt.text === '请把下面内容总结成 3 点' && r.prompt.createdAt && r.prompt.updatedAt,
      'E2 ★ save 新增：name 去空白、id/createdAt/updatedAt 齐备', JSON.stringify(r && r.prompt));
    const pid = r.prompt.id;

    // E3 落盘真在
    r = await handlers['prompts:list']({});
    ok(r.prompts.length === 1 && r.prompts[0].id === pid, 'E3 list 读回 1 条且 id 一致');
    const onDisk = JSON.parse(fs.readFileSync(path.join(tmp, 'prompts.json'), 'utf-8'));
    ok(Array.isArray(onDisk) && onDisk.length === 1 && onDisk[0].id === pid, 'E3b 数据真落盘 <userData>/prompts.json');

    // E4 按 id 更新：id / createdAt 不变，name/text/updatedAt 变
    r = await handlers['prompts:save']({}, { id: pid, name: '摘要 v2', text: '改成 5 点' });
    ok(r && r.ok === true && r.prompt.id === pid && r.prompt.name === '摘要 v2' && r.prompt.text === '改成 5 点',
      'E4 ★ save 按 id 更新（同 id 覆盖）');
    ok(r.prompt.createdAt === onDisk[0].createdAt, 'E5 更新保留 createdAt', r.prompt.createdAt);
    r = await handlers['prompts:list']({});
    ok(r.prompts.length === 1, 'E6 更新不新增条目（仍 1 条）');

    // E7 校验：空名称 / 超长名称 / 空正文 / 超长正文
    let b = await handlers['prompts:save']({}, { name: '   ', text: 'x' });
    ok(b.ok === false && /名称不能为空/.test(b.error), 'E7 空名称 → 拒');
    b = await handlers['prompts:save']({}, { name: 'a'.repeat(31), text: 'x' });
    ok(b.ok === false && /名称最多 30/.test(b.error), 'E8 名称 31 字 → 拒');
    b = await handlers['prompts:save']({}, { name: 'a'.repeat(30), text: 'x' });
    ok(b.ok === true, 'E8b 名称 30 字（边界）→ 过');
    b = await handlers['prompts:save']({}, { name: 'ok', text: '   ' });
    ok(b.ok === false && /内容不能为空/.test(b.error), 'E9 空正文 → 拒');
    b = await handlers['prompts:save']({}, { name: 'ok', text: 'x'.repeat(2001) });
    ok(b.ok === false && /内容最多 2000/.test(b.error), 'E10 正文 2001 字 → 拒');
    b = await handlers['prompts:save']({}, { name: 'ok2', text: 'y'.repeat(2000) });
    ok(b.ok === true, 'E10b 正文 2000 字（边界）→ 过');

    // E11 更新不存在的 id → 拒
    b = await handlers['prompts:save']({}, { id: 'nope', name: 'x', text: 'y' });
    ok(b.ok === false && /不存在/.test(b.error), 'E11 更新不存在的 id → 拒');

    // E12 上限：清空后填满 50，第 51 条必须失败且不静默丢弃
    const cur = (await handlers['prompts:list']({})).prompts;
    for (const p of cur) await handlers['prompts:delete']({}, { id: p.id });
    let full = null;
    for (let i = 0; i < 50; i++) {
      full = await handlers['prompts:save']({}, { name: 'P' + i, text: 'T' + i });
      if (!full.ok) break;
    }
    ok(full && full.ok === true, 'E12 连续新增 50 条全部成功');
    let r51 = await handlers['prompts:save']({}, { name: 'P51', text: 'T51' });
    ok(r51.ok === false && /最多保存 50 条/.test(r51.error), 'E13 ★★ 第 51 条 → 拒（报「最多保存 50 条」，不静默丢弃）');
    let after = await handlers['prompts:list']({});
    ok(after.prompts.length === 50, 'E14 上限拒绝后列表仍为 50（未偷偷塞入）', 'len=' + after.prompts.length);

    // E15 delete
    const delId = after.prompts[0].id;
    let d = await handlers['prompts:delete']({}, { id: delId });
    ok(d && d.ok === true && d.prompts.length === 49, 'E15 delete 按 id 删 → 剩 49');
    let d2 = await handlers['prompts:delete']({}, { id: delId });
    ok(d2.ok === false && /不存在/.test(d2.error), 'E16 删不存在的 id → 拒');
    // 支持字符串形态 id
    const strId = (await handlers['prompts:list']({})).prompts[0].id;
    let d3 = await handlers['prompts:delete']({}, strId);
    ok(d3.ok === true && d3.prompts.length === 48, 'E17 delete 兼容裸字符串 id');

    // E18 坏 JSON → list 空（不崩）
    fs.writeFileSync(path.join(tmp, 'prompts.json'), '{ not json', 'utf-8');
    let bad = await handlers['prompts:list']({});
    ok(bad && bad.ok === true && Array.isArray(bad.prompts) && bad.prompts.length === 0, 'E18 坏 JSON → list 返回空（不崩）');
  } catch (e) {
    ok(false, 'E 真值单测段抛异常：' + ((e && e.message) || e));
  } finally {
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  }

  // ============================================================
  console.log('\n============================================');
  console.log('  v2.15 M2 Prompt 门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处）');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  process.exit(fail === 0 ? 0 : 1);
})();
