/* ============================================================================
 * _check_v3_libscene.js —— v3.0.0 批 1「场景地基」T-02 专项门禁（REQ-2002 library.scene）
 *
 * 覆盖（对应开工包批 1 T-02 验收标准 + 第一轮调查底稿 D 节硬约束）：
 *   A  main.js library:add 可选参 { create: { parentPath?, name, scene? } } 分支：
 *      签名 (_e, opts) / validateName 校验 / 骨架 writeLibSkeleton（零新机制，纯 fs）/ 场景白名单落库
 *   A2 ★ 零参路径逐字节不变（弹 showOpenDialog + properties:['openDirectory'] 仍是 fallback 主路径；
 *      smoke.test.js:162 / _check_v28.js:707 / _probe_v29_view.js:615 三处依赖无参调用）
 *   B  library:list 投影 map 加 scene 键，缺字段回落 'daily'（第一轮底稿 D5：必改点，漏改=静默失效）
 *   C  场景 key 白名单双端一致（main.js LIB_SCENE_KEYS ≡ renderer.js SCENE_DEFS 六键）
 *   D  preload addLibrary 桥可选参透传（零参调用兼容；桥名不变 → API_METHODS 闭集零改动）
 *   E  渲染层「新建库…」入口：#lib-select 动态 option（不动 index.html → 顶栏结构门禁零翻红）
 *      + 最小对话框（名称 + 六场景下拉）+ create 调用点过 normalizeSceneKey
 *   F  有牙自证（5 处，变异锚全部为本批新增字符串，无共锚）
 *
 * 取舍说明（批 1 最小侵入路径）：渲染层无目录选择通道 → 新建库对话框只收「名称 + 场景」，
 *   parentPath 省略时由主进程回落「当前活动库同级目录；无活动库则 userData/libraries」。
 *   批 2 T-04 重做切换器 UI 时如需目录选择再升级。
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v3_libscene.js）。
 *   main.js / renderer.js 切片用 V3_LIBADD_CREATE / V3_LIB_NEWLIB 标记区（标记独立整行）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
// ★ 换行归一（v3.0 外壳批次统一修）：renderer.js 是 **CRLF**，而本仓所有跨行切片锚都写成 '\n}\n' 这种 LF 形式。
//   indexOf 在 CRLF 里永远找不到 → region() 的「找不到 end 就切到文件尾」兜底会把**后面的函数**整片框进来，
//   谓词就判到邻居代码上。实测代价：新增一个排在后面的函数，就会让前面已有的牙集体失效
//   （pristine=true/mutated=true 假绿）。统一成 LF 后切片才真的只切目标函数。
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
function regionRaw(src, begin, end) {
  const i = src.indexOf(begin);
  if (i < 0) return '';
  const j = src.indexOf(end, i + begin.length);
  return src.slice(i + begin.length, j < 0 ? src.length : j);
}
function region(src, begin, end) { return codeOnly(regionRaw(src, begin, end)); }
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const M = readSrc('main.js');        // 原始源码（含标记）
const P = readSrc('preload.js');
const R = readSrc('renderer.js');
const RNC = codeOnly(R);

const CB = '/* V3_LIBADD_CREATE_BEGIN */';
const CE = '/* V3_LIBADD_CREATE_END */';
const LIB_SCENE_KEYS_STR = "const LIB_SCENE_KEYS = ['daily', 'collect', 'office', 'project', 'conference', 'write'];";

console.log('===== v3.0 批 1 T-02 门禁：library.scene + 新建库带场景 =====');

// ---------- A. library:add create 分支 ----------
section('A. library:add 可选 create 分支（mkdir + 登记 + 骨架 + scene 落库）');
{
  const iB = M.indexOf(CB);
  const iE = M.indexOf(CE);
  ok(iB >= 0 && iE > iB, 'create 分支标记区存在（V3_LIBADD_CREATE_BEGIN/END，标记独立整行）');
  ok(M.indexOf("ipcMain.handle('library:add', async (_e, opts) => {") >= 0,
    '★ 签名升级为 async (_e, opts)（零参调用不受影响）');
  const reg = region(M, CB, CE);
  ok(reg.length > 0, 'create 区体非空（codeOnly 后）', 'len=' + reg.length);
  ok(/if \(opts && opts\.create && opts\.create\.name\)/.test(reg),
    '★ create 分支仅由 opts.create.name 触发（缺省即走零参路径）');
  ok(/validateName\(/.test(reg), 'create 名称过 validateName（与 file:create 同口径：非法字符/空名拒绝）');
  ok(/writeLibSkeleton\(/.test(reg), 'create 落骨架（writeLibSkeleton）');
  ok(/LIB_SCENE_KEYS\.indexOf\(opts\.create\.scene\)/.test(reg),
    '★ scene 落库前过白名单（非法值回落 daily）');
  ok(/scene: scene/.test(reg), '登记对象带 scene 字段');
  // 骨架函数：零新机制，纯 fs
  const sk = M.indexOf('function writeLibSkeleton(dir)');
  ok(sk >= 0, 'writeLibSkeleton(dir) 已定义');
  const skBody = codeOnly(M.slice(sk, sk + 1600));
  ok(/作品\.md/.test(skBody) && /大纲\.md/.test(skBody) && /设定\.md/.test(skBody)
    && /正文/.test(skBody) && /glean-ai/.test(skBody) && /README\.md/.test(skBody),
    '★ 骨架 = 作品.md / 大纲.md / 设定.md / 正文/ / glean-ai/README.md');
  ok(/fs\.writeFileSync/.test(skBody) && /fs\.mkdirSync/.test(skBody) && !/require\(/.test(skBody),
    '骨架零新机制（纯 fs.writeFile / mkdirSync，不引依赖不引模块）');
}

// ---------- A2. 零参路径逐字节不变 ----------
section('A2. 零参路径不变（弹目录选择器仍是 fallback 主路径）');
{
  const h0 = M.indexOf("ipcMain.handle('library:add'");
  const h1 = M.indexOf("ipcMain.handle('library:remove'");
  const handler = M.slice(h0, h1);
  const cEnd = M.indexOf('/* V3_LIBADD_CREATE_END */');
  const dlgAt = handler.indexOf("dialog.showOpenDialog(win");
  ok(dlgAt >= 0, '零参路径保留 dialog.showOpenDialog(win, ...)');
  ok(handler.indexOf("properties: ['openDirectory']") >= 0, "properties 仍为 ['openDirectory']");
  ok(cEnd > 0 && M.indexOf(CB, h0) > 0 && dlgAt > -1
    && handler.indexOf("dialog.showOpenDialog(win") > handler.indexOf('/* V3_LIBADD_CREATE_END */') - h0,
    '★ 选择器调用位于 create 分支之后（create 缺省 → 行为与升级前逐字节一致）');
  ok(handler.indexOf("path.resolve(l.path) === path.resolve(picked)") >= 0,
    '零参路径的重复库判定原样保留');
  ok(handler.indexOf("name: path.basename(picked) || picked") >= 0, '零参路径的库名推导原样保留');
}

// ---------- A3. create 分支落盘时写显式声明位（v3.0 外壳批次 REQ-S10 / #6 根因修复） ----------
//   缺陷：create 分支原来只往 settings.libraries 里写 scene，库对象**不带 sceneDeclared**；
//     而 library:list 投影是按 `LIB_SCENE_KEYS.indexOf(l.scene) >= 0` 现算的 —— 两者口径虽同源，
//     但一旦有人把投影改成读「存下来的声明位」（或反过来只写 scene 不写声明位而投影改读 l.sceneDeclared），
//     就会出现「新建库选了场景，重启后切场景工具栏还是没变」的静默回归。
//   故在此**钉死「create 落盘的库对象自带声明位，且与投影同一条表达式」**，让两侧永不漂移。
//   ★ 断言范围限定在 create 分支代码体内（between），不全局搜 —— 避免被 library:list 的同名表达式蹭绿。
{
  const srcCreate = regionRaw(M, CB, CE);
  ok(srcCreate.indexOf('sceneDeclared: LIB_SCENE_KEYS.indexOf(scene) >= 0') >= 0,
    '★ create 分支落盘的库对象自带 sceneDeclared（与 library:list 投影同一条白名单表达式，防两侧漂移）');
  ok(!/sceneDeclared:\s*true/.test(srcCreate),
    '★ create 分支的 sceneDeclared 不得硬编码 true（必须与 scene 白名单同源判定）');
  // 有牙：把 create 分支里的声明位改回硬编码 / 删掉 → 断言必红
  hasTeeth('create 分支落盘带声明位',
    (s) => regionRaw(s, CB, CE).indexOf('sceneDeclared: LIB_SCENE_KEYS.indexOf(scene) >= 0') >= 0,
    M,
    repAll(M, 'sceneDeclared: LIB_SCENE_KEYS.indexOf(scene) >= 0', 'sceneDeclared: undefined'));
}

// ---------- B. library:list 投影含 scene ----------
section('B. library:list 投影 map 加 scene 键（缺省 daily，双端归一的主进程侧）');
{
  const l0 = M.indexOf("ipcMain.handle('library:list'");
  const l1 = M.indexOf("ipcMain.handle('library:add'");
  const listBody = codeOnly(M.slice(l0, l1));
  ok(/scene: LIB_SCENE_KEYS\.indexOf\(l\.scene\) >= 0 \? l\.scene : 'daily'/.test(listBody),
    "★ 投影含 scene: 白名单校验，缺字段/非法值回落 'daily'（不报错）");
  ok(/id: l\.id/.test(listBody) && /name: l\.name/.test(listBody) && /path: l\.path/.test(listBody)
    && /exists: fs\.existsSync\(l\.path\)/.test(listBody),
    '投影原有四键（id/name/path/exists）原样保留');
  // ★ v3.0 批 2 真机回归修正（D-76）：投影**必须**额外下发「是否显式声明」布尔。
  //   为什么：scene 投影已把老库缺字段补成 'daily'，渲染层若按「lib.scene 是否合法」判接管，
  //   则老库（值层本该回落日常记录、界面层不接管）会被误判为「用户显式选了日常记录」→
  //   rail 静默少一个标签（会议周报），是升级即回归。sceneDeclared 把「真·声明」与「兜底补值」分开。
  ok(/sceneDeclared: LIB_SCENE_KEYS\.indexOf\(l\.scene\) >= 0/.test(listBody),
    '★ 投影同时下发 sceneDeclared: 布尔（真·显式声明 = 值是白名单内原值，兜底补的 daily 不算）');
  ok(!/sceneDeclared:\s*true/.test(listBody), '★ sceneDeclared 不得硬编码 true（否则等于没区分）');
}

// ---------- C. 白名单双端一致 ----------
section('C. 场景 key 白名单双端一致（main.js LIB_SCENE_KEYS ≡ renderer SCENE_DEFS 六键）');
{
  ok(M.indexOf(LIB_SCENE_KEYS_STR) >= 0, '★ main.js LIB_SCENE_KEYS 六键精确串存在');
  const SB = '/* V3_SCENE_DEFS_BEGIN */';
  const SE = '/* V3_SCENE_DEFS_END */';
  const reg = region(R, SB, SE);
  let keys = null;
  try {
    keys = new Function(reg + '\nreturn SCENE_DEFS.map((s) => s.key).join(",");')();
  } catch (_) { keys = null; }
  ok(keys === 'daily,collect,office,project,conference,write', 'renderer SCENE_DEFS 六键（T-01 真源）', keys || 'eval 失败');
  ok(keys === 'daily,collect,office,project,conference,write'
    && M.indexOf(LIB_SCENE_KEYS_STR) >= 0,
    '★ 双端六键逐一同序（漂移即红）');
}

// ---------- D. preload 透传 ----------
section('D. preload addLibrary 桥可选参透传（桥名不变 → API_METHODS 闭集零改动）');
{
  ok(P.indexOf("addLibrary: (opts) => ipcRenderer.invoke('library:add', opts),") >= 0,
    '★ addLibrary: (opts) => invoke(\'library:add\', opts)（透传可选参）');
  ok(P.indexOf('零参调用') >= 0, '桥注释注明零参调用兼容（约定成文）');
}

// ---------- E. 渲染层「新建库…」入口 ----------
section('E. #lib-select 动态「新建库…」option + 最小对话框 + create 调用点');
{
  ok((RNC.match(/__newlib__/g) || []).length >= 2,
    '★ __newlib__ 哨兵值 ≥2 处（option value + change 守卫）', 'n=' + (RNC.match(/__newlib__/g) || []).length);
  const li = RNC.lastIndexOf("libSelect.addEventListener('change'");
  const lis = RNC.slice(li, li + 1400);
  ok(/if \(libSelect\.value === '__newlib__'\)/.test(lis),
    '★ change 处理器先拦 __newlib__（不进 switchLibrary 切库流程）');
  ok(lis.indexOf("if (libSelect.value === '__newlib__')") < lis.indexOf('switchLibrary(libSelect.value)'),
    '★ 拦截先于 switchLibrary 调用（顺序敏感）');
  const a0 = RNC.indexOf('function askNewLibrary(');
  ok(a0 >= 0, 'askNewLibrary() 已定义（最小对话框）');
  const ask = RNC.slice(a0, a0 + 2600);
  ok(/for \(const s of SCENE_DEFS\)/.test(ask), '★ 场景下拉选项遍历 SCENE_DEFS（六场景，单一真源）');
  ok(/normalizeSceneKey\(/.test(ask), '★ 对话框返回值过 normalizeSceneKey（渲染层归一）');
  ok(/openModal\(/.test(ask), '对话框走既有 openModal 外壳（不新造浮层）');
  ok(RNC.indexOf('window.api.addLibrary({ create: { name: created.name, scene: created.scene } })') >= 0,
    '★ create 调用点（零参调用点 renderer.js 既有 btn-add-lib 路径不动）');
  ok(RNC.indexOf('const res = await window.api.addLibrary();') >= 0,
    '既有「＋库」按钮零参调用原样保留（_check_v28/v28 API_METHODS stub 兼容）');
}

// ---------- G. 零参建库后的场景引导（v3.0 外壳批次 REQ-S10 / 用户裁决 Q2） ----------
section('G. 零参建库补场景引导（复用既有场景面板，不新造第二套 UI）');
{
  const gb = '/* V3_S10_NEWLIB_SCENE_GUIDE_BEGIN */';
  const ge = '/* V3_S10_NEWLIB_SCENE_GUIDE_END */';
  // ★ 用原始 R 判标记存在 —— RNC 是 codeOnly 剥过注释的，标记本身就是块注释，会被剥掉。
  ok(R.indexOf(gb) >= 0 && R.indexOf(ge) > R.indexOf(gb), '★ 引导标记区存在（V3_S10_NEWLIB_SCENE_GUIDE_BEGIN/END）');
  const g = region(R, gb, ge);
  ok(/function guideNewLibraryScene\(libId\)/.test(g), '★ guideNewLibraryScene(libId) 已定义');
  // ★ 用户裁决 Q2 明文：**禁止新造第二套场景选择 UI**
  ok(/for \(const fam of SCENE_FAMILIES\)/.test(g) && /for \(const s of SCENE_DEFS\)/.test(g),
    '★★ 复用既有三族 × SCENE_DEFS 渲染结构（不新造第二套场景选择 UI）');
  ok(/scene-item/.test(g) && /scene-item-preview/.test(g),
    '★ 复用既有 .scene-item / .scene-item-preview 视觉语言（同款行 + 同款悬停 rail 预览）');
  ok(/openModal\(/.test(g), '★ 走既有 openModal 外壳（不新造浮层）');
  // ★ 用户裁决 Q2 明文：选了写 scene + 落 sceneDeclared
  ok(/lib\.scene = key;/.test(g) && /lib\.sceneDeclared = true;/.test(g),
    '★★ 选中后写 library.scene + library.sceneDeclared（两者缺一都会让接管失效）');
  ok(/persist\(\{/.test(g) && /libraries:/.test(g),
    '★ 走既有 persist({ libraries }) 通道（不新增 IPC —— ipcMain.handle 计数 33 是硬门禁）');
  // ★ 用户裁决 Q2 明文：取消不阻塞
  ok(/cancelText: '跳过'/.test(g), '★★ 取消按钮文案「跳过」（明确告知不选也能用）');
  ok(g.indexOf('onCancel') < 0, '★★ 反向钉：引导内零 onCancel 写盘（跳过就是不写，不许替用户做决定）');
  // ★ 只对真新建弹（reused = 同目录已在列表 = 老库，场景不该被覆盖）
  ok(/if \(!res\.reused\) guideNewLibraryScene\(res\.activeId\);/.test(RNC),
    '★★ 只在真新建时引导（reused 不弹 —— 老库的场景设置不该被覆盖）');
  // ★ 零参调用点必须原样保留（_check_v28 兼容）
  ok(RNC.indexOf('const res = await window.api.addLibrary();') >= 0,
    '★ 零参调用点原样保留（本批只在其后补引导，不改调用方式）');
  // ★ 引导自身幂等守卫
  ok(/if \(lib\.sceneDeclared === true\) return;/.test(g),
    '★ 防御性幂等：已声明场景的库不重复打扰');
}

// ---------- F. 有牙自证 ----------
section('F. 有牙自证（变异锚全部为本批新增字符串，无共锚）');
{
  // 1 create 分支被删/被短路 → 红
  hasTeeth('create 分支存在性（守卫短路即红）',
    (s) => {
      const reg = region(s, '/* V3_LIBADD_CREATE_BEGIN */', '/* V3_LIBADD_CREATE_END */');
      return /if \(opts && opts\.create && opts\.create\.name\)/.test(reg) && /writeLibSkeleton\(/.test(reg);
    },
    M, repAll(M, 'if (opts && opts.create && opts.create.name)', 'if (false)'));
  // 2 零参路径选择器被动 → 红
  hasTeeth('零参路径 showOpenDialog/openDirectory 不变',
    (s) => {
      const h0 = s.indexOf("ipcMain.handle('library:add'");
      const handler = s.slice(h0, s.indexOf("ipcMain.handle('library:remove'"));
      return handler.indexOf("dialog.showOpenDialog(win") >= 0
        && handler.indexOf("properties: ['openDirectory']") >= 0;
    },
    M, repAll(M, "properties: ['openDirectory']", "properties: ['openFile']"));
  // 3 投影回落被拆 → 红
  hasTeeth('library:list 投影 scene 回落 daily',
    (s) => /scene: LIB_SCENE_KEYS\.indexOf\(l\.scene\) >= 0 \? l\.scene : 'daily'/.test(s),
    M, repAll(M, "scene: LIB_SCENE_KEYS.indexOf(l.scene) >= 0 ? l.scene : 'daily'", 'scene: l.scene'));
  // 4 白名单双端漂移 → 红
  hasTeeth('双端六键一致（main 侧漂移即红）',
    (s) => {
      const SB = '/* V3_SCENE_DEFS_BEGIN */';
      const SE = '/* V3_SCENE_DEFS_END */';
      let keys = null;
      try { keys = new Function(codeOnly(regionRaw(readSrc('renderer.js'), SB, SE)) + '\nreturn SCENE_DEFS.map((x) => x.key).join(",");')(); } catch (_) {}
      const mk = s.match(/const LIB_SCENE_KEYS = \[([^\]]*)\];/);
      return !!keys && !!mk && mk[1].split(',').map((x) => x.trim().replace(/'/g, '')).join(',') === keys;
    },
    M, repAll(M, "'conference', 'write'", "'conference', 'writex'"));
  // 5 create 调用点退化零参 → 红
  hasTeeth('渲染层 create 调用点（退化零参即红）',
    (s) => codeOnly(s).indexOf('window.api.addLibrary({ create: { name: created.name, scene: created.scene } })') >= 0,
    R, repAll(R, 'window.api.addLibrary({ create: { name: created.name, scene: created.scene } })', 'window.api.addLibrary()'));
  // 6 ★ 批 2 回归修正（D-76）：显式声明位缺失即红（老库与新建库必须可区分）
  hasTeeth('投影下发 sceneDeclared（缺失即红）',
    (s) => /sceneDeclared: LIB_SCENE_KEYS\.indexOf\(l\.scene\) >= 0/.test(s),
    M, repAll(M, 'sceneDeclared: LIB_SCENE_KEYS.indexOf(l.scene) >= 0', 'sceneDeclared: true'));

  /* V3_NEWLIB_GUIDE_TEETH_BEGIN */
  // 7 ★ REQ-S10 / Q2 牙：建库成功后必须调引导（删掉调用即红）
  hasTeeth('零参建库后补场景引导',
    (s) => codeOnly(s).indexOf('guideNewLibraryScene(res.activeId)') >= 0,
    R, repAll(R, 'guideNewLibraryScene(res.activeId);', 'void 0;'));
  // 8 ★ 牙：reused（同目录已在列表）不许引导（老库场景不该被覆盖）
  hasTeeth('reused 不弹引导',
    (s) => /if \(!res\.reused\) guideNewLibraryScene\(res\.activeId\);/.test(codeOnly(s)),
    R, repAll(R, 'if (!res.reused) guideNewLibraryScene(res.activeId);', 'guideNewLibraryScene(res.activeId);'));
  // 9 ★ 牙：引导必须同时写 scene 与 sceneDeclared（只写 scene 即红 —— 重算会漂）
  hasTeeth('引导写 scene + sceneDeclared',
    (s) => {
      const b = region(s, '/* V3_S10_NEWLIB_SCENE_GUIDE_BEGIN */', '/* V3_S10_NEWLIB_SCENE_GUIDE_END */');
      return /lib\.scene = key;/.test(b) && /lib\.sceneDeclared = true;/.test(b);
    },
    R, repAll(R, '      lib.sceneDeclared = true;', '      void 0;'));
  // 10 ★ 牙：取消/跳过不写 settings（引导里不许有「跳过时也 persist」）
  hasTeeth('引导跳过不写 settings',
    (s) => {
      const b = region(s, '/* V3_S10_NEWLIB_SCENE_GUIDE_BEGIN */', '/* V3_S10_NEWLIB_SCENE_GUIDE_END */');
      return b.indexOf('onCancel') < 0;
    },
    R, repAll(R, "    // ★ 取消/跳过 = 什么都不做：openModal 取消时走 closeModal(false)，不执行 onOk",
      "    onCancel: () => { persist({ libraries: [] }); return true; },\n    // ★ 取消/跳过"));
  /* V3_NEWLIB_GUIDE_TEETH_END */
}

// ---------- 收口 ----------
console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
