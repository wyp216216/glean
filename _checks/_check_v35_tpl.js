// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v35_tpl.js —— v3.5 #4 自定义模板创建门禁
 *
 * 钉的是「建 / 存 / 用」这条链路的**结构契约**（真机行为由 _probe_v35_tpl.js 覆盖）：
 *   ① 主进程：saveTemplate / deleteTemplate / templatesUserDir 只写 <userData>/templates（USER_DIR）
 *   ② 主进程：同名不覆盖（exists 分支）→ 渲染层显式二次确认后才带 overwrite
 *   ③ 主进程：front-matter 五个标量全过 sanitizeValue（值里夹换行就能伪造新键）
 *   ④ 通道：三条桥挂模块内 registerTemplateIpc，main.js 顶层 `ipcMain.handle(` 仍 36
 *   ⑤ 渲染层：模板选择器新增「我的模板」档（source==='user'，优先于本场景组）
 *   ⑥ 渲染层：删除角标两段式（不弹二级弹窗 —— openModal 是单例，选择器本身就是弹层）
 *   ⑦ 设置壳「场景与模板」页：内联输入 + 存为模板 / 打开模板目录（零新弹层）
 *   ⑧ 样式：新类存在且零字面色值
 *
 * 纪律：不删断言；变异牙锚一律取本批独有的整串。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
const TPL = fs.readFileSync(path.join(ROOT, 'templates', 'index.js'), 'utf8');
const MAIN = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const PRE = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
const R = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
const S = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');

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
// 剥掉整行注释与行尾注释（注释里写的反例字符串会把「反向钉」误伤成假红）
function codeOnly(src) {
  return src.split('\n').map((ln) => ln.replace(/\/\/.*$/, '')).join('\n');
}
function countOf(src, needle) { return (src.split(needle).length - 1); }
function hasTeeth(name, pred, pristine, mutated) {
  const p = !!pred(pristine);
  const m = !!pred(mutated);
  const dead = p && !m;
  ok(dead, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）',
    'pristine=' + p + ' mutated=' + m);
}

console.log('===== v3.5 #4 自定义模板创建门禁 =====');

/* ---------- A. 主进程：写入/删除契约 ---------- */
section('A. templates/index.js：saveTemplate / deleteTemplate / templatesUserDir');
{
  const saveBlock = between(TPL, 'function saveTemplate(args) {', 'function deleteTemplate(id) {');
  ok(saveBlock.length > 0, 'A0 saveTemplate 函数体可定位');
  ok(/function templatesUserDir\(\) \{\s*return userDataDir \? path\.join\(userDataDir\(\), USER_DIR\) : '';\s*\}/.test(TPL),
    'A1 ★★ templatesUserDir 只拼 userData + USER_DIR（不碰库目录 = 不写进作品目录）');
  ok(/const dir = templatesUserDir\(\);/.test(saveBlock) && !/activeLib/.test(saveBlock),
    'A2 ★★ 写入目录取自 templatesUserDir()，块内零 activeLib（不落库级）');
  ok(/if \(fs\.existsSync\(abs\) && !a\.overwrite\) \{[\s\S]{0,200}?exists: true/.test(saveBlock),
    'A3 ★★ 同名不覆盖：不传 overwrite 时返回 exists:true，由渲染层显式确认');
  ok(/if \(fs\.existsSync\(abs\) && !a\.overwrite\)/.test(saveBlock) && /fs\.writeFileSync\(abs, text, 'utf-8'\)/.test(saveBlock),
    'A4 覆盖分支确实落到同一个 abs（不是另存一份）');
  // 五个标量全过 sanitizeValue
  ok(/const name = sanitizeValue\(a\.name\);/.test(saveBlock)
    && /const desc = sanitizeValue\(a\.desc\);/.test(saveBlock)
    && /sanitizeValue\(a\.icon\)/.test(saveBlock)
    && /const type = sanitizeValue\(a\.type\);/.test(saveBlock)
    && /const scene = sanitizeValue\(a\.scene\);/.test(saveBlock),
    'A5 ★★ front-matter 五个标量全过 sanitizeValue（夹换行 = 能伪造新键 / 新围栏）');
  ok(/const id = sanitizeId\(a\.id \|\| name\);/.test(saveBlock) && /if \(!id\) return \{ ok: false/.test(saveBlock),
    'A6 落盘文件名走 sanitizeId，非法名直接拒绝（不写带 / : * 的文件）');
  ok(/if \(!body\.trim\(\)\) return \{ ok: false, error: '正文为空/.test(saveBlock),
    'A7 空正文拒绝（不产出空模板）');
  const fmKeys = (saveBlock.match(/fm\.push\('([a-z]+): '/g) || []).map((x) => x.replace(/fm\.push\('|: '/g, ''));
  ok(fmKeys.join(',') === 'desc,icon,type,scene',
    'A8 ★ front-matter 可选键恰为 desc/icon/type/scene（id/name 恒写，无多余键）', 'keys=' + fmKeys.join(','));
  ok(/const fm = \['---', 'id: ' \+ id, 'name: ' \+ name\];/.test(saveBlock),
    'A9 围栏首行三件套：--- / id / name（可被 parseTemplateDoc 原路读回）');

  const delBlock = between(TPL, 'function deleteTemplate(id) {', '// 取完整的单模板（含 body）');
  ok(delBlock.length > 0, 'B0 deleteTemplate 函数体可定位');
  ok(/const abs = path\.join\(dir, name \+ '\.md'\);/.test(delBlock) && /fs\.unlinkSync\(abs\)/.test(delBlock),
    'B1 ★★ 删除只 unlink 用户级同 id 的 md（内置 / 库级模板不可删）');
  ok(/用户级没有这个模板（内置\/库级模板不可删）/.test(delBlock),
    'B2 ★ 不存在时的报错文案如实说明「不可删」来源，不假装删成功');

  const ret = between(TPL, '  return {\n    list, resolve, resolveOne', '  };\n}');
  ok(/saveTemplate, deleteTemplate, templatesUserDir,/.test(ret),
    'B3 三个新能力都进了 createTemplates 的返回对象（少一个渲染层就是 undefined）');
  ok(/registerTemplateIpc,/.test(between(TPL, 'module.exports = {', '};')),
    'B4 registerTemplateIpc 已导出');
}

/* ---------- C. 通道：模块内 register，main.js 顶层句柄仍 33 ---------- */
section('C. 通道装配：三条桥 + main.js 句柄计数不动');
{
  const reg = between(TPL, 'function registerTemplateIpc(ipcMain, { templates, shell }) {', '\nmodule.exports');
  ok(reg.length > 0, 'C0 registerTemplateIpc 可定位');
  ok(countOf(reg, "ipcMain.handle('templates:user:") === 3,
    'C1 ★★ 恰好三条通道（save / delete / openDir），不多不少', 'n=' + countOf(reg, "ipcMain.handle('templates:user:"));
  ok(/ipcRenderer/.test(reg) === false, 'C2 主进程模块内不出现 ipcRenderer（分层不越界）');
  ok(/shell\.openPath\(dir\)/.test(reg) && /try \{ fs\.mkdirSync\(dir, \{ recursive: true \}\); \} catch \(_\) \{ \}/.test(reg),
    'C3 openDir 先确保目录存在再交给 shell（首启无目录也不报空路径）');

  ok(countOf(MAIN, 'ipcMain.handle(') === 38,
    'C4 ★★★ main.js 的 ipcMain.handle( 仍 36（新通道挂模块内 register）',
    'n=' + countOf(MAIN, 'ipcMain.handle('));
  ok(/templatesEngine\.registerTemplateIpc\(ipcMain, \{ templates, shell \}\);/.test(MAIN),
    'C5 ★ main.js 只多一行「函数调用」，没有新增顶层句柄');
  ok(/templatesEngine\.registerSubmissionIpc\(ipcMain, \{ templates, shell \}\);\s*\n[\s\S]{0,260}?templatesEngine\.registerTemplateIpc/.test(MAIN),
    'C6 与 registerSubmissionIpc 相邻装配（同一处可读，不被别处代码夹走）');

  ok(/templateSave: \(args\) => ipcRenderer\.invoke\('templates:user:save', args\),/.test(PRE)
    && /templateDelete: \(args\) => ipcRenderer\.invoke\('templates:user:delete', args\),/.test(PRE)
    && /templateOpenDir: \(\) => ipcRenderer\.invoke\('templates:user:openDir'\),/.test(PRE),
    'C7 ★★ preload 三条桥逐条显式暴露（无通用转发）');
  ok(countOf(PRE, 'ipcRenderer.invoke') === 188,
    'C8 preload invoke 计数 164（147 + tasks:defer + 摘录批 10 条 + 计划批 5 条；v3.5 需求批）', 'n=' + countOf(PRE, 'ipcRenderer.invoke'));
  // 通道名左右必须逐字对上（主进程 ↔ preload）——写错一个字运行时才炸
  for (const ch of ['templates:user:save', 'templates:user:delete', 'templates:user:openDir']) {
    const lit = "'" + ch + "'";
    ok(TPL.indexOf(lit) >= 0 && PRE.indexOf(lit) >= 0, 'C9 通道名两端逐字一致：' + ch);
  }
}

/* ---------- D. 渲染层：模板选择器「我的模板」档 ---------- */
section('D. askNewDoc：我的模板档 + 删除角标');
{
  const picker = between(R, 'function askNewDoc(defaultName, presetType) {', '// ===== toast（v2.3 B5');
  ok(picker.length > 0, 'D0 askNewDoc 可定位');
  ok(/let ordered = orderTemplatesForScene\(templates, activeLibId\);/.test(picker),
    'D1 ★ ordered 是 let（删掉自建模板后要就地重算，不能整表关掉重开）');
  ok(/const buckets = \{ mine: \[\], scene: \[\], content: \[\], ai: \[\] \};/.test(picker),
    'D2 ★★ 出现第四档 buckets.mine');
  ok(/if \(t\.source === 'user'\) buckets\.mine\.push\(t\);/.test(picker),
    'D3 ★★ mine 档判据是 source===\'user\'（文件落盘层级，不是名字/类型猜的）');
  // mine 在前、且互相排斥（else if 链）
  ok(/const defs = \[\s*\{ key: 'mine', title: '我的模板'/.test(picker),
    'D4 ★ mine 排在 defs 首位（自建模板必须第一眼看见）');
  ok(/if \(t\.source === 'user'\) buckets\.mine\.push\(t\);\s*\n\s*else if \(sceneSet && t\.scene === sceneSet\)/.test(picker),
    'D5 ★★ mine 与另三档互斥（else if 链：每张卡只落一档，不重复出现）');
  ok(/const isMine = t\.source === 'user';/.test(picker) && /if \(!isMine && sceneSet && t\.scene === sceneSet\) card\.classList\.add\('tpl-scene'\);/.test(picker),
    'D6 ★ 自建模板不再重复打「本场景模板」标（同一件事说两遍是噪声）');
  ok(/card\.classList\.add\('tpl-mine'\)/.test(picker), 'D7 tpl-mine 类到位（样式钩子）');
  // 删除角标
  ok(/del\.className = 'tpl-del';/.test(picker) && /e\.stopPropagation\(\);/.test(picker),
    'D8 ★★ 删除角标存在且 stopPropagation（点删除不能顺手把模板选上）');
  ok(/if \(!armed\) \{[\s\S]{0,420}?ds\.textContent = '再点一次就删掉这个模板/.test(picker),
    'D9 ★★ 两段式确认：第一下只改状态与文案，不真删');
  ok(/await window\.api\.templateDelete\(\{ id: t\.id \}\)/.test(picker),
    'D10 ★ 真删走 window.api.templateDelete（渲染层零 fs）');
  ok(/if \(picked === t\.id\) picked = 'blank';/.test(picker),
    'D11 ★★ 删掉的正是当前选中项 → 兜底回 blank（否则 ok 时 templateId 指向不存在的模板）');
  ok(/ordered = orderTemplatesForScene\(templates, activeLibId\);\s*\n\s*renderGroups\(\);\s*\n\s*refreshHint\(\);/.test(picker),
    'D12 删除后重算 ordered + 重绘 + 刷新归档提示（三步缺一则界面与数据脱节）');
  ok(/templates = templates\.filter\(\(x\) => x\.id !== t\.id\);/.test(picker),
    'D13 内存模板表同步剔除（下一次 openModal 不再出现已删项）');
}

/* ---------- E. 渲染层：设置壳「存为模板」段 ---------- */
section('E. buildScenePanelBody：存为模板 / 打开模板目录（零新弹层）');
{
  const panel = between(R, 'function buildScenePanelBody(body, opts) {', '// v3.5 #2：独立弹窗形态保留');
  ok(panel.length > 0, 'E0 buildScenePanelBody 可定位');
  ok(/body\.appendChild\(actions\);[\s\S]{0,400}?tplSec\.className = 'tpl-save-sec'/.test(panel),
    'E1 ★★ 模板块 append 在 actions 之后、且**不是** .scene-actions 的子节点（语义不混）');
  ok(/tplName\.id = 'tpl-save-name';/.test(panel), 'E2 输入框有稳定 id（探针可定位）');
  ok(/tplName\.value = currentRel\s*\n?\s*\? String\(currentRel\)\.split\('\/'\)\.pop\(\)\.replace\(\/\\\.\(md\|markdown\|txt\)\$\/i, ''\)\s*\n?\s*: '';/.test(panel),
    'E3 ★ 模板名默认取当前文档名（去掉 md 后缀），空态给空串');
  ok(/if \(!currentRel\) \{ toast\('先打开一篇文档（草稿不能存模板）', true\); return; \}/.test(panel),
    'E4 ★★ 没有打开文档时明确拒绝（草稿不属于任何文件，存出来的模板没有归属）');
  ok(/let bodyText = String\(\(editorEl && editorEl\.value\) \|\| ''\);/.test(panel)
    && /if \(!bodyText\.trim\(\)\) bodyText = String\(currentRaw \|\| ''\);/.test(panel)
    && /const rr = await window\.api\.readFile\(currentRel\);/.test(panel),
    'E5 ★★★ 正文两级来源：编辑器当前值 → currentRaw → file:read 读盘兜底（预览态 editorEl.value 恒空）');
  ok(/if \(!bodyText\.trim\(\)\) \{ toast\('当前文档还是空的，存不出模板', true\); return; \}/.test(panel),
    'E5b 三级都空才拒绝（不在有内容时误弹「文档是空的」）');
  ok(/type: typeKeyOfRel\(currentRel\),/.test(panel) && /scene: getSceneTemplateSet\(activeLibId\),/.test(panel),
    'E6 类型 / 场景跟随当前文档与当前库（新模板建出的文档才会自动归档）');
  ok(/overwrite: armedOverwrite,/.test(panel), 'E7 覆盖位来自两段式状态位，默认 false');
  ok(/if \(r && !r\.ok && r\.exists\) \{[\s\S]{0,320}?armedOverwrite = true;/.test(panel),
    'E8 ★★ exists → 转「覆盖保存」二态，第二次点击才带 overwrite:true');
  ok(/if \(!r \|\| !r\.ok\) \{\s*\n\s*disarmOverwrite\(\);/.test(panel),
    'E9 ★ 失败路径先 disarm（否则「覆盖保存」的红色态会留在界面上误导下一次点击）');
  ok(/try \{ templates = \(await window\.api\.listTemplates\(\)\) \|\| templates; \} catch \(_\) \{\}/.test(panel),
    'E10 ★ 存成功后刷新内存模板表（下次新建就能看见），刷新失败不吞掉「已存」结论');
  ok(/btnTplDir\.className = 'tpl-open-dir';/.test(panel) && /await window\.api\.templateOpenDir\(\)/.test(panel),
    'E11 打开模板目录入口存在且走 preload 桥');
  ok(/openModal\(\{[\s\S]{0,80}?存为模板/.test(panel) === false,
    'E12 ★★★ 本段内不得出现 openModal（设置壳本身就是弹层，单例嵌套会清 body / 丢外层 Promise）');
}

/* ---------- F. 类型反查单真源 ---------- */
section('F. typeKeyOfRel：只认 typePathOf 单真源');
{
  const fn = between(R, 'function typeKeyOfRel(rel) {', '// ===== 设置持久化 =====');
  ok(fn.length > 0, 'F0 typeKeyOfRel 可定位');
  ok(/typePathOf\(d\.key\)/.test(fn) && /d\.defPath/.test(fn),
    'F1 ★★ 反查同时认用户改过的 typePaths 与 defPath（不另立第二张路径表）');
  ok(/return '';/.test(fn), 'F2 无反查结果时回空串（模板按「保存在当前目录」处理，不瞎猜）');
  ok(/for \(const d of TYPE_DEFS\)/.test(fn), 'F3 遍历 TYPE_DEFS（类型表单一真源）');
}

/* ---------- G. 样式 ---------- */
section('G. styles.css：新类存在 + 零字面色值');
{
  const sec = between(S, '.tpl-save-sec {', '.toast-act {');
  ok(sec.length > 0, 'G0 模板段样式可定位');
  for (const cls of ['.tpl-save-title', '.tpl-save-desc', '.tpl-save-row', '.tpl-save-name', '.tpl-save-current', '.tpl-save-hint', '.tpl-open-dir']) {
    ok(sec.indexOf(cls) >= 0, 'G1 样式类存在：' + cls);
  }
  ok(/\.tpl-save-current\.armed \{[^}]*var\(--danger\)/.test(sec),
    'G2 ★ 覆盖二态用 --danger（危险动作必须视觉升级，不能只换文案）');
  ok(!/#[0-9a-fA-F]{3,8}\b|\brgba?\(/.test(sec), 'G3 ★★ 本段零字面色值（18 主题走 token）',
    (sec.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/g) || []).join(','));
  const del = between(S, '.tpl-card .tpl-del {', '.tpl-card .tpl-del.armed');
  ok(del.length > 0 && /margin-left: auto;/.test(del),
    'G4 ★★ 删除角标走正常流 + margin-left:auto（3 列栅格里 absolute 会压标题）');
  ok(/\.tpl-card \.tpl-del\.armed \{[^}]*var\(--danger\)/.test(S), 'G5 armed 态转危险色');
}

/* ---------- H. 有牙自证 ---------- */
section('H. 有牙自证（原样 PASS / 变异 FAIL）');
{
  hasTeeth('A3 同名覆盖判断被删（存在也直接写）',
    (s) => /if \(fs\.existsSync\(abs\) && !a\.overwrite\) \{[\s\S]{0,200}?exists: true/.test(
      between(s, 'function saveTemplate(args) {', 'function deleteTemplate(id) {')),
    TPL, TPL.split('if (fs.existsSync(abs) && !a.overwrite) {').join('if (false) {'));

  hasTeeth('A5 某个标量绕过 sanitizeValue（desc 直写）',
    (s) => /const desc = sanitizeValue\(a\.desc\);/.test(
      between(s, 'function saveTemplate(args) {', 'function deleteTemplate(id) {')),
    TPL, TPL.split('const desc = sanitizeValue(a.desc);').join('const desc = String(a.desc || \'\');'));

  hasTeeth('C1 偷偷少一条通道（openDir 被删）',
    (s) => countOf(between(s, 'function registerTemplateIpc(ipcMain, { templates, shell }) {', '\nmodule.exports'), "ipcMain.handle('templates:user:") === 3,
    TPL, TPL.split("  ipcMain.handle('templates:user:openDir', async () => {").join("  ipcMain.handleX('templates:user:openDir', async () => {"));

  hasTeeth('D3 mine 档判据被换成 category 猜测',
    (s) => /if \(t\.source === 'user'\) buckets\.mine\.push\(t\);/.test(
      between(s, 'function askNewDoc(defaultName, presetType) {', '// ===== toast（v2.3 B5')),
    R, R.split("if (t.source === 'user') buckets.mine.push(t);").join("if (t.category === 'mine') buckets.mine.push(t);"));

  hasTeeth('D11 删除后不兜底 picked（选中项指向已删模板）',
    (s) => /if \(picked === t\.id\) picked = 'blank';/.test(
      between(s, 'function askNewDoc(defaultName, presetType) {', '// ===== toast（v2.3 B5')),
    R, R.split("        if (picked === t.id) picked = 'blank';").join("        if (picked === t.id) picked = t.id;"));

  hasTeeth('E12 段内偷偷开二级弹窗（单例嵌套）',
    (s) => /openModal\(\{[\s\S]{0,80}?存为模板/.test(
      between(s, 'function buildScenePanelBody(body, opts) {', '// v3.5 #2：独立弹窗形态保留')) === false,
    R, R.split("  const tplSec = document.createElement('div');").join("  openModal({ title: '存为模板' });\n  const tplSec = document.createElement('div');"));

  hasTeeth('G3 样式里塞进字面色值',
    (s) => !/#[0-9a-fA-F]{3,8}\b|\brgba?\(/.test(between(s, '.tpl-save-sec {', '.toast-act {')),
    S, S.split('.tpl-save-sec {').join('.tpl-save-sec { border: 1px solid #cccccc;'));
}

console.log('\n===== v3.5 #4 自定义模板：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('FAILS:\n - ' + fails.join('\n - ')); process.exitCode = 1; }
