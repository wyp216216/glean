/* ============================================================================
 * _check_v3620_rename_refs.js —— v3.62.0 专项门禁：改名体检 + 用户确认后改链（需求池 #21）
 *
 * 背景：`file:rename` 一直只 `fs.renameSync` 不扫引用——双链按「文件名去 .md」定 title 再
 *   resolveLinkTarget 匹配（links/index.js），一改名所有入链静默指向不存在的目标，关系图
 *   留虚线边且无任何提示；UI 与 MCP/CLI 都没有断链清单。本轮（#21 方案 1 的「检测 + 提示」层）：
 *   ① links/index.js 追加 findRefsToRel（体检）/ rewriteRefsToRel（改链）两个导出纯函数
 *      （v3.59 computeBacklinks 单一真源同款先例）；
 *   ② main.js file:rename 加 probe（只体检零副作用）/ updateLinks（用户确认后才改链）分支，
 *      **不新增 IPC 通道**（ipcMain.handle 恒 38，_check_v3590 同款口径）；
 *   ③ preload 透传 opts；渲染层 renameEntry 接体检弹窗：有引用才弹（清单 + 默认勾选一并
 *      更新），取消/遮罩一律中止，无引用走原链路零打扰。
 *
 * 红线（需求池 #21 逐条对齐，本门禁逐条咬住）：
 *   · 改写只动 [[ ]] 内的目标名，别名（| 后）与正文零改动，行号结构不变（关系图靠行号换算）；
 *   · 编码与 EOL 保持原文件不变（纯目标名子串替换 + utf-8 读写）；
 *   · probe 绝不改盘（零副作用，渲染层才敢在改名前调）；
 *   · 不静默改写：主进程 updateLinks 只认渲染层弹窗确认后的标记；
 *   · 路径式（[[子/旧名]]）不改写也不计数（口径见设计方案：改名只动基名，路径式归属有歧义）。
 *
 * 覆盖：
 *   §1  单一真源：两函数导出 / v36 门禁重基线 / main.js probe·updateLinks 分支与 handle 计数 38
 *   §2  ★ 真跑 findRefsToRel（临时库 fixture）：名字式三形态命中 / 路径式不计数 / 行号 / 空参
 *   §3  ★ 真跑 rewriteRefsToRel：别名·空白·.md 后缀保全 / CRLF 保全 / 路径式不动 / 无引用文件不动
 *   §4  ★ 真跑「改名→改链」时序：改名后旧名自引用/他引用一并改写（主进程同款调用姿势）
 *   §5  渲染层接线：probe 调用 + 失败降级 / openModal 收口 if (!go) return / 勾选透传 / toast 处数
 *   §6  ★ hasTeeth 5 组：.md 剥后缀 / 别名保全 / 匹配条件收紧 / probe 分支在场 / 弹层中止在场
 *
 * 纪律：纯 Node、不启 GUI、不联网；fixture 一律写 os.tmpdir()，收尾清理；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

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
const main = readSrc('main.js');
const pre = readSrc('preload.js');
const ren = readSrc('renderer.js');
const styles = readSrc('styles.css');

// ---------- fixture 库（每次真跑新建，收尾清理） ----------
// 覆盖形态：[[旧名]] / [[旧名|别名]] / [[旧名.md]] / 路径式 [[子/旧名]] / 无引用文件 / CRLF 文件
function makeLib() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3620-'));
  fs.writeFileSync(path.join(tmp, 'a.md'),
    '# A\n\n看 [[旧名]]。\n别名形态 [[旧名|备注]]，后缀形态 [[旧名.md]]。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'b.md'), '路径式 [[子/旧名]] 与无关词「旧名库」。', 'utf8');
  fs.writeFileSync(path.join(tmp, 'crlf.md'), 'CRLF 文件\r\n引用 [[旧名]] 行\r\n结尾行\r\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'plain.md'), '没有引用的文件。\n', 'utf8');
  fs.mkdirSync(path.join(tmp, '子'));
  fs.writeFileSync(path.join(tmp, '子', '旧名.md'), '# 旧名\n\n自引用 [[旧名]]。\n', 'utf8');
  return tmp;
}

section('§1 单一真源（两函数导出 + 通道/计数不动）');
ok(/function findRefsToRel\(libPath, oldBase, libId, renameCtx\)/.test(mod), 'findRefsToRel 纯函数已定义（libPath/oldBase/libId 注入式；v3.64.0 起多一个可选 renameCtx）');
ok(/function rewriteRefsToRel\(libPath, oldBase, newBase, libId, renameCtx\)/.test(mod), 'rewriteRefsToRel 纯函数已定义（旧基名→新基名；v3.64.0 起多一个可选 renameCtx）');
ok(/module\.exports = \{ register, computeBacklinks, computeUnresolved, computeOrphans, findRefsToRel, rewriteRefsToRel, findRefsToMove, rewriteRefsToMove, shiftRels, fenceRangesOf \}/.test(mod),
  '五元导出（v3.59 二元 → v3.62 四元 → v3.63.0 +computeUnresolved；v36 / v3590 门禁已重基线）');
ok(/const RENAME_REFS_MAX = 500;/.test(mod), '体检上限 500 兜底（防打爆 IPC）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38, 'main.js ipcMain.handle 恒 38（probe/updateLinks 走既有 file:rename 通道，零新增）');
ok(/ipcMain\.handle\('file:rename', \(_e, rel, newName, opts\) =>/.test(main), 'file:rename 签名扩 opts（不改通道名，preload 只透传）');
ok(/if \(ro && ro\.probe\) \{[\s\S]*?return \{ ok: true, probe[\s\S]*?\};[\s\S]*?\}[\s\S]*?fs\.renameSync\(abs, destAbs\);/.test(main),
  '★ probe 分支在 fs.renameSync 之前 return（体检零副作用——渲染层改名前才敢调）');
ok(/if \(ro && ro\.updateLinks\) \{[\s\S]*?rewriteRefsToRel\(lib\.path, oldBase, newBase, lib\.id, renameCtx\)/.test(main),
  '改链只在 updateLinks 标记下执行（主进程绝不静默改用户正文；v3.68.0 起外层恒 updateLinks，md 分支内层判 isMdFile/oldBase）');
ok(main.indexOf('const isMdFile = !isDir && /\\.(md|markdown)$/i.test(rel);') >= 0,
  '体检只认 md/markdown（txt/目录改名零打扰——[[名字]] 语义本就只对 md 生效）');
ok(/renameEntry: \(rel, newName, opts\) => ipcRenderer\.invoke\('file:rename', rel, newName, opts\)/.test(pre),
  'preload 透传 opts（probe / updateLinks 两个开关都过桥）');

section('§2 真跑 findRefsToRel（临时库）');
let libPath = '';
try { libPath = makeLib(); } catch (e) { ok(false, 'fixture 建库失败：' + (e && e.message)); }
if (libPath) {
  const links = require(path.join(__dirname, '..', 'links/index.js'));
  const r = links.findRefsToRel(libPath, '旧名', 'v3620');
  ok(r.count === 5, '名字式命中 5 处（a.md×3 + crlf.md×1 + 自引用×1）',
    JSON.stringify(r.refs.map((x) => x.from + ':' + x.line)));
  ok(r.refs.filter((x) => x.from === 'a.md').length === 3, 'a.md 三形态全中：[[旧名]] / [[旧名|别名]] / [[旧名.md]]');
  ok(!r.refs.some((x) => x.from === 'b.md'), '★ 路径式 [[子/旧名]] 不计数（口径：改名只动基名，路径式归属有歧义留下轮）');
  ok(r.refs.some((x) => x.from === '子/旧名.md' && x.line === 3), '被改名文件自身的自引用也计入（改名后同样会断，宁多勿漏）');
  ok(r.refs.every((x) => typeof x.line === 'number' && x.line > 0 && !!x.fromName), 'refs 元素字段齐 from/fromName/target/line');
  ok(r.truncated === false, '未触上限 truncated=false');
  ok(links.findRefsToRel('', '旧名').count === 0 && links.findRefsToRel(libPath, '').count === 0,
    '空 libPath / 空 oldBase → 空表不抛');
  const r2 = links.findRefsToRel(libPath, '不存在', 'v3620');
  ok(r2.count === 0 && r2.refs.length === 0, '不存在的基名 → 空表');
}

section('§3 真跑 rewriteRefsToRel（改写保真）');
if (libPath) {
  const links = require(path.join(__dirname, '..', 'links/index.js'));
  const rr = links.rewriteRefsToRel(libPath, '旧名', '新名', 'v3620');
  ok(rr.replaced === 5 && rr.files === 3, '改写 5 处 / 3 个文件（a.md + crlf.md + 子/旧名.md）',
    JSON.stringify(rr));
  const a = fs.readFileSync(path.join(libPath, 'a.md'), 'utf8');
  ok(a.indexOf('[[新名]]') >= 0 && a.indexOf('[[新名|备注]]') >= 0 && a.indexOf('[[新名.md]]') >= 0,
    '三形态目标名全换：[[新名]] / [[新名|备注]]（别名保全） / [[新名.md]]（.md 后缀保全）');
  ok(/\[\[旧名/.test(a) === false, 'a.md 无旧名残留');
  ok(a.indexOf('看 [[新名]]。') >= 0, '正文其余字符零改动（只动目标名）');
  const b = fs.readFileSync(path.join(libPath, 'b.md'), 'utf8');
  ok(b === '路径式 [[子/旧名]] 与无关词「旧名库」。', '★ 路径式引用与正文无关词完全不动（b.md 原样）');
  const crlf = fs.readFileSync(path.join(libPath, 'crlf.md'), 'utf8');
  ok(crlf.indexOf('\r\n') >= 0 && crlf.split('\r\n').length === 4 && crlf.indexOf('引用 [[新名]] 行') >= 0,
    'CRLF 文件 EOL 保全（行数不变 + 目标名已换）');
  const plain = fs.readFileSync(path.join(libPath, 'plain.md'), 'utf8');
  ok(plain === '没有引用的文件。\n', '无引用文件不写盘（原样）');
  ok(links.rewriteRefsToRel(libPath, '新名', '新名', 'v3620').replaced === 0, '旧=新 → 拒绝执行（防呆）');
  const plainMtime = fs.statSync(path.join(libPath, 'plain.md')).mtimeMs;
  links.rewriteRefsToRel(libPath, '新名', '更新名', 'v3620');
  ok(fs.statSync(path.join(libPath, 'plain.md')).mtimeMs === plainMtime, '无命中文件 mtime 不变（确无替换才写盘）');
}

section('§4 真跑「改名→改链」时序（主进程同款调用姿势）');
{
  // 复刻主进程分支时序：probe（改名前）→ renameSync → rewriteRefsToRel（改名后）
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3620-seq-'));
  try {
    fs.writeFileSync(path.join(tmp, 'note.md'), '笔记链 [[旧名]]。\n', 'utf8');
    fs.writeFileSync(path.join(tmp, '旧名.md'), '自引用 [[旧名]]。\n', 'utf8');
    const links = require(path.join(__dirname, '..', 'links/index.js'));
    const probe = links.findRefsToRel(tmp, '旧名', 'v3620seq');
    ok(probe.count === 2, '改名前体检：他引用 + 自引用共 2 处');
    fs.renameSync(path.join(tmp, '旧名.md'), path.join(tmp, '新名.md'));
    const rr = links.rewriteRefsToRel(tmp, '旧名', '新名', 'v3620seq');
    ok(rr.replaced === 2, '改名后改链：2 处全换（含改名后文件里的自引用）', JSON.stringify(rr));
    ok(fs.readFileSync(path.join(tmp, 'note.md'), 'utf8') === '笔记链 [[新名]]。\n', '他引用已指向新名');
    ok(fs.readFileSync(path.join(tmp, '新名.md'), 'utf8') === '自引用 [[新名]]。\n', '自引用已指向新名（断链未发生）');
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
}

section('§5 渲染层接线（probe → 弹窗 → 确认透传）');
ok(/async function renameEntry\(rel, currentName\) \{/.test(ren), 'renameEntry 仍单一定义（摘抄行 / 文件树右键 / AI 面板共入口不裂）');
ok(/renameEntry\(rel, name, \{ probe: true \}\)/.test(ren), '改名前先 probe（体检通道复用同一 IPC，零新增）');
ok(/catch \(_\) \{ refs = null; \}/.test(ren), '★ 体检失败降级为原行为（不因体检自身故障拦住日常改名）');
ok(/if \(!go\) return; \/\/ 弹层语义/.test(ren), '★ openModal 返回值必须接住：取消/遮罩一律中止（批 8d 教训钉住）');
ok(/updateLinks = !!body\.chk\.checked;/.test(ren), '改链只认弹窗勾选（默认勾选 = 默认改，可取消）');
ok(/chk\.checked = true;/.test(ren), '勾选框默认选中（#21 建议默认值：默认改）');
ok(/renameEntry\(rel, name, \{ updateLinks: updateLinks, rels: shiftRelsIn \}\)/.test(ren), '确认后带 updateLinks 标记 + 关心的 rel 清单执行改名+改链（v3.69.0 起带 rels：目录改名时开着的子文档 rel 跟着走）');
ok(/res\.updated \? '，并更新 ' \+ res\.updated \+ ' 处引用' : ''/.test(ren), 'toast 回报实际改写处数（用户可见，不静默）');
ok(/function buildRenameRefsBody\(probe, opt\) \{/.test(ren), '弹窗清单构造函数在场（openModal body 槽；v3.68.0 起多一个 opt 文案参数，移动体检复用同一份骨架）');
ok(/probe\.refs\.slice\(0, 50\)/.test(ren), '清单展示上限 50 行（超出折叠提示，防长清单撑爆弹层）');
ok(/var\(--line\)|var\(--panel\)|var\(--text-dim\)/.test(ren.split('buildRenameRefsBody')[1].split('async function renameEntry')[0]),
  '弹窗样式走内联 CSS 变量（18 套主题跟随，零字面色值）');
ok(styles.indexOf('rename-refs') < 0, 'styles.css 零改动（行号钉门禁与既有主题体系不受扰）');

section('§6 hasTeeth（变异自证，5 组）');
// T1 .md 剥后缀有牙：变异 = stripMdSuffix 不剥 .md → [[旧名.md]] 形态漏检（4 处变 3 处）
hasTeeth('T1 目标名 .md 剥后缀有牙（不剥 → [[旧名.md]] 形态漏检 → 探针 FAIL）',
  (s) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3620-t1-'));
    try {
      fs.writeFileSync(path.join(tmp, 'a.md'), '[[旧名]] 与 [[旧名.md]]\n', 'utf8');
      const links = loadMutated(s, tmp, 1);
      return links.findRefsToRel(tmp, '旧名', 't1').count === 2;
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  },
  mod, mod.replace("return String(t || '').trim().replace(/\\.md\$/i, '');", "return String(t || '').trim();"));
// T2 别名保全有牙：变异 = 改写整段替换（丢 |别名）→ 别名保全断言 FAIL
hasTeeth('T2 别名保全有牙（整段替换丢 |别名 → 探针 FAIL）',
  (s) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3620-t2-'));
    try {
      fs.writeFileSync(path.join(tmp, 'a.md'), '[[旧名|备注]]\n', 'utf8');
      const links = loadMutated(s, tmp, 2);
      links.rewriteRefsToRel(tmp, '旧名', '新名', 't2');
      return fs.readFileSync(path.join(tmp, 'a.md'), 'utf8') === '[[新名|备注]]\n';
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  },
  mod, mod.replace("out += raw.slice(last, m.index) + '[[' + newM1 + tail + ']]';",
    "out += raw.slice(last, m.index) + '[[' + nb + ']]';"));
// T3 匹配条件收紧有牙：变异 = 放宽成「包含即算」→ 路径式/无关词被误改 → b.md 原样断言 FAIL
hasTeeth('T3 匹配条件收紧有牙（放宽为包含即改 → 路径式 [[子/旧名]] 被误改 → 探针 FAIL）',
  (s) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3620-t3-'));
    try {
      fs.writeFileSync(path.join(tmp, 'b.md'), '路径式 [[子/旧名]]\n', 'utf8');
      const links = loadMutated(s, tmp, 3);
      links.rewriteRefsToRel(tmp, '旧名', '新名', 't3');
      return fs.readFileSync(path.join(tmp, 'b.md'), 'utf8').indexOf('[[子/旧名]]') >= 0;
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  },
  mod, mod.replace("if (stripMdSuffix(target) === base) return 'name';", "if (String(target).indexOf(base) >= 0) return 'name';"));
// T4 probe 分支在场：变异 = 删 probe 早退 → 体检分支被砍（改名前调 probe 会直接改名）
hasTeeth('T4 probe 零副作用分支在场有牙（删早退 → 体检即改名 → 探针 FAIL）',
  (s) => /if \(ro && ro\.probe\) \{/.test(s) && /return \{ ok: true, probe/.test(s) && s.indexOf('fs.renameSync(abs, destAbs);') > s.indexOf('if (ro && ro.probe) {'),
  main, main.replace(/if \(ro && ro\.probe\) \{[\s\S]*?\n      \}\n/, ''));
// T5 弹层中止在场：变异 = 删 if (!go) return → 取消也照做（批 8d 事故回潮）。
//   ★ 咬带注释的那一条——renderer 里另有 3 处别的功能的 if (!go)，只删本条仍应翻红。
hasTeeth('T5 弹层中止收口在场有牙（删改名体检的 if (!go) return → 取消也照做 → 探针 FAIL）',
  (s) => /if \(!go\) return; \/\/ 弹层语义/.test(s),
  ren, ren.replace('if (!go) return; // 弹层语义：取消按钮与遮罩一律视为中止（批 8d 教训：返回值必须接住）', ''));

// 变异体加载助手：唯一文件名 + 清 require.cache（v3.59 T1 同款先例，防缓存命中假牙）
function loadMutated(src, tmpDir, n) {
  const p = path.join(tmpDir, 'links-mutated-' + n + '.js');
  fs.writeFileSync(p, src, 'utf8');
  try {
    delete require.cache[require.resolve(p)];
    return require(p);
  } finally { try { fs.unlinkSync(p); } catch (_) {} }
}

// ---------- 收尾 ----------
if (libPath) { try { fs.rmSync(libPath, { recursive: true, force: true }); } catch (_) {} }
{
  const junk = [];
  try { for (const f of fs.readdirSync(ROOT)) if (/^glean-v3620-/.test(f)) junk.push(f); } catch (_) {}
  ok(junk.length === 0, '仓库根无门禁残留（fixture 只写 os.tmpdir）', junk.join(',') || 'none');
}

console.log('\n============================================');
console.log('  _check_v3620_rename_refs：' + pass + ' 通过 / ' + fail + ' 失败（hasTeeth ' + teeth + ' 组）');
if (fails.length) { console.log('  失败清单：\n    - ' + fails.join('\n    - ')); process.exit(1); }
console.log('  ALL GREEN');
process.exit(0);
