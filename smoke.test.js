/* 冒烟测试：用 stub 劫持 require('electron')，在纯 Node 里跑 main.js，
   直接调 IPC handler 验证「模板 / 库 / 文件 / 导出」链路。
   注意：ipcMain.handle(ch, (event, ...业务参数) => ...)
        直调必须传 event 占位，即 handler({}, ...args)，否则参数前移且不报错！
*/
const Module = require('module');
const path = require('path');
const fs = require('fs');
const os = require('os');

const handlers = {};
let lastWinOpts = null; // v2.2：捕获 BrowserWindow 构造参数断言标题/菜单栏

const stub = {
  app: {
    getPath: (n) => {
      if (n === 'userData') return path.join(os.tmpdir(), 'excerpt-smoke-' + process.pid);
      if (n === 'exe') return process.execPath;
      return os.tmpdir();
    },
    setPath: () => {}, // v2.2 userData 迁移回退路径兼容
    setName: () => {},
    disableHardwareAcceleration: () => {},
    requestSingleInstanceLock: () => true,
    commandLine: { appendSwitch: () => {} },
    whenReady: () => Promise.resolve(),
    on: () => {},
    quit: () => {},
  },
  BrowserWindow: class {
    constructor(opts) {
      lastWinOpts = opts || null;
      this.webContents = { on: () => {}, send: () => {}, setWindowOpenHandler: () => {} };
      // V3.6 R5：stub 实例挂到 stub.lastWin，供红绿灯窗控通道断言调用链
      stub.lastWin = this;
      this.minimized = false;
      this.maximizedState = false;
      this.closed = false;
    }
    loadFile() {}
    on() {}
    once() {}
    maximize() { stub.maximizeCalled = (stub.maximizeCalled || 0) + 1; this.maximizedState = true; }
    unmaximize() { this.maximizedState = false; }
    minimize() { this.minimized = true; }
    close() { this.closed = true; }
    show() { stub.showCalled = (stub.showCalled || 0) + 1; }
    isMaximized() { return !!this.maximizedState; }
    isDestroyed() { return false; }
    // v2.2 #13 / #11：标题栏 overlay 与沉浸全屏
    setTitleBarOverlay(o) { stub.overlayCalls = (stub.overlayCalls || 0) + 1; stub.lastOverlay = o; }
    setFullScreen(v) { stub.fullScreen = !!v; }
    isFullScreen() { return !!stub.fullScreen; }
    setMenu() {}
    removeMenu() { stub.removeMenuCalled = (stub.removeMenuCalled || 0) + 1; }
    static getAllWindows() { return []; }
  },
  ipcMain: {
    handle: (ch, fn) => { handlers[ch] = fn; },
    on: () => {},
  },
  shell: { trashItem: async () => {}, openExternal: async () => {} },
  dialog: {
    // 由用例注入：返回固定的临时目录
    _dir: null,
    showOpenDialog: async () => (stub.dialog._dir
      ? { canceled: false, filePaths: [stub.dialog._dir] }
      : { canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
  },
  nativeTheme: { shouldUseDarkColors: false, on: () => {} },
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: () => ({}) },
};

const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return 'ELECTRON_STUB';
  return origResolve.call(this, request, ...rest);
};
require.cache['ELECTRON_STUB'] = { id: 'ELECTRON_STUB', filename: 'ELECTRON_STUB', loaded: true, exports: stub };

// [v2.2 #3 前置] 预置旧版 userData 目录（模拟 productName 改名前 Roaming\摘抄集 有数据）
const legacyUD = path.join(os.tmpdir(), '摘抄集');
fs.rmSync(legacyUD, { recursive: true, force: true });
fs.mkdirSync(legacyUD, { recursive: true });
fs.writeFileSync(path.join(legacyUD, 'settings.json'), JSON.stringify({ probe: 'legacy-migration' }), 'utf-8');

require('./main.js');

// ---------- 断言工具 ----------
let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg) {
  if (cond) pass++;
  else { fail++; failures.push(msg); }
}
function call(ch, ...args) {
  if (!handlers[ch]) throw new Error('未注册的通道: ' + ch);
  return handlers[ch]({}, ...args);
}

(async () => {
  console.log('冒烟测试：IPC 通道 & 模板 & 主题');
  console.log('='.repeat(66));

  // [1] 通道数量
  const chs = Object.keys(handlers);
  console.log('[1] 已注册通道 %d 个', chs.length);
  ok(chs.length >= 20, `通道数应 >= 20，实际 ${chs.length}`);

  // [2] settings:get 默认值
  const s = await call('settings:get');
  console.log('[2] settings.theme 默认 =', s.theme, '| lastTemplate =', s.lastTemplate);
  // v3.5.3：默认主题 'auto' → 'zhi'（与 main.js SETTINGS_DEFAULTS 注释同批，#34 欠账对齐）
  ok(s.theme === 'zhi', 'theme 默认应为 zhi（v3.5.3 改）');
  ok(s.lastTemplate === 'blank', 'lastTemplate 默认应为 blank');
  ok(s.syntaxHelp === true, 'syntaxHelp 默认应为 true');
  // v2.3.0 settings defaults（08 PRD §1 / A2）
  ok(s.reducedMotion === false, 'reducedMotion 默认应为 false（v2.3 减弱动效）');
  ok(s.syncDialogTab === 'github', 'syncDialogTab 默认应为 github（v2.5 R8 Tab 记忆）');
  const st23 = await call('settings:set', { reducedMotion: true, syncDialogTab: 'advanced' });
  ok(st23.reducedMotion === true && st23.syncDialogTab === 'advanced', 'v2.3 新键 settings:set 往返（含非法值由渲染层守卫）');
  await call('settings:set', { reducedMotion: false, syncDialogTab: 'github' }); // 复位

  // [2.5] v2.2 #3：userData 迁移 + 窗口标题/菜单栏
  const udNow = stub.app.getPath('userData');
  ok(fs.existsSync(path.join(udNow, 'settings.json')), 'userData 迁移：旧目录 settings.json 已搬迁至新目录');
  ok(fs.existsSync(path.join(udNow, '.glean-migrated')), 'userData 迁移标记 .glean-migrated 已写入');
  ok(lastWinOpts && lastWinOpts.title === 'Glean · 拾穗', '窗口标题应为 Glean · 拾穗，实际 ' + JSON.stringify(lastWinOpts && lastWinOpts.title));
  ok(lastWinOpts && lastWinOpts.autoHideMenuBar === true, 'autoHideMenuBar 应为 true（#4 菜单栏去除）');
  ok((stub.removeMenuCalled || 0) >= 1, 'win.removeMenu() 应已调用（win32）');
  ok((stub.maximizeCalled || 0) >= 1, 'v2.2 #10 启动应调用 win.maximize()（默认最大化，非全屏）');
  console.log('[2.5] userData 迁移 + Glean 窗口配置 ✓');

  // [2.6] v2.2 #13 顶栏随主题 → V3.6 R5（2026-10-23）对账：titleBarOverlay 退役，
  //   出窗只保留 titleBarStyle hidden；窗控改自绘红绿灯（win:* IPC，见 [2.6b]）
  ok(lastWinOpts && lastWinOpts.titleBarStyle === 'hidden', 'v2.2 #13 titleBarStyle 应为 hidden，实际 ' + JSON.stringify(lastWinOpts && lastWinOpts.titleBarStyle));
  ok(!lastWinOpts.titleBarOverlay, 'V3.6 R5 titleBarOverlay 应已从出窗配置移除', JSON.stringify(lastWinOpts && lastWinOpts.titleBarOverlay));
  // [2.7] v2.2 #13/#11 新 IPC 通道存在 + 调用链
  ok(typeof handlers['app:titlebar-overlay'] === 'function', 'v2.2 #13 应注册通道 app:titlebar-overlay（R5 后保留壳，老探针兼容）');
  ok(typeof handlers['app:toggle-fullscreen'] === 'function', 'v2.2 #11 应注册通道 app:toggle-fullscreen');
  // [2.6b] V3.6 R5：红绿灯窗控通道注册 + 调用链（stub 需带 isMaximized）
  ok(typeof handlers['win:minimize'] === 'function' && typeof handlers['win:maximize-restore'] === 'function' && typeof handlers['win:close'] === 'function',
    'V3.6 R5 应注册 win:minimize / win:maximize-restore / win:close 三通道');
  const minRes = await call('win:minimize');
  ok(minRes === true && stub.lastWin.minimized === true, 'V3.6 R5 win:minimize 应调 win.minimize()');
  stub.lastWin.maximizedState = false;
  await call('win:maximize-restore');
  ok(stub.lastWin.maximizedState === true, 'V3.6 R5 win:maximize-restore 未最大化时应 maximize()');
  await call('win:maximize-restore');
  ok(stub.lastWin.maximizedState === false, 'V3.6 R5 win:maximize-restore 已最大化时应 unmaximize()');
  await call('win:close');
  ok(stub.lastWin.closed === true, 'V3.6 R5 win:close 应调 win.close()');
  const fs1 = await call('app:toggle-fullscreen');
  const fs2 = await call('app:toggle-fullscreen');
  ok(fs1 === true && fs2 === false, 'v2.2 #11 app:toggle-fullscreen 应翻转全屏态（false→true→false）', JSON.stringify([fs1, fs2]));
  console.log('[2.6/2.7] titleBarOverlay 退役（R5）+ 红绿灯窗控通道 ✓');

  // [3] templates:list（v2.12：内嵌兜底 = 内容摘抄类 7 套 + AI 文档类 8 套 = 15 套）
  const tpls = await call('templates:list');
  const ids = tpls.map((t) => t.id);
  console.log('[3] 模板 %d 套：%s', tpls.length, ids.join(', '));
  // v3.0 批 6a：内容类 7 → 8（新增「设定卡」模板）→ 内嵌兜底 15 → 16
  // v3.1 批次九出包前重基线：16 → 18（交付物模板扩容新增 plan-iteration / plan-project，漏账补记）
  ok(tpls.length === 18, `内嵌兜底模板应 18 套（9 内容 + 8 AI 文档 + 2 计划），实际 ${tpls.length}`); // v2.12：6→7→15；批 6a：15→16；v3.0 交付物模板：16→18
  for (const need of ['blank', 'excerpt', 'reading', 'diary', 'meeting', 'tech', 'todo']) {
    ok(ids.includes(need), `缺少模板 ${need}`);
  }
  // v2.12 新增 8 套 AI 文档模板（docs/v2.12/需求 2）
  for (const need of ['ai-skill', 'ai-agent', 'ai-prompt', 'ai-system-prompt', 'ai-prd', 'ai-research', 'ai-readme', 'ai-changelog']) {
    ok(ids.includes(need), `缺少 AI 文档模板 ${need}`);
  }
  ok(
    tpls.every((t) => t.id && t.name && t.icon),
    '每个模板应有 id/name/icon'
  );
  // v2.12：每项须带 source 来源标记；老库（无 .glean-templates/ 与 userData/templates/）应全部回落为内置
  ok(tpls.every((t) => t.source === 'builtin'),
    '老库无模板目录时来源应全为 builtin：' + tpls.map((t) => t.id + '=' + t.source).join(','));

  // [4] 造一个临时库
  const libDir = fs.mkdtempSync(path.join(os.tmpdir(), 'excerpt-lib-'));
  stub.dialog._dir = libDir; // 让 showOpenDialog 返回这个目录
  const add = await call('library:add');
  ok(add.ok, 'library:add 应成功：' + JSON.stringify(add));
  if (!add.ok) { console.log('无法建库，中止'); process.exit(1); }
  const libId = add.activeId;
  await call('library:setActive', libId);
  console.log('[4] 临时库就绪', libDir);

  // [5] 用每个模板建一份文档（关键：参数顺序 parentRel, name, templateId）
  for (const t of tpls) {
    const r = await call('file:createFromTemplate', '', '测试-' + t.id, t.id);
    ok(r.ok, `用模板 ${t.id} 建文件失败：${JSON.stringify(r)}`);
    if (r.ok) {
      const read = await call('file:read', r.rel);
      ok(read.ok, `读取 ${r.rel} 失败`);
      const content = read.raw || ''; // 注意：字段名是 raw，不是 content
      if (t.id === 'blank') {
        ok(read.html && /<h1>/.test(read.html), 'marked 真渲染生效（file:read.html 含 <h1>，#1 缺陷防线）：' + JSON.stringify((read.html || '').slice(0, 60)));
      }
      // 占位符必须全部替换掉
      ok(!/\{\{(title|date|time)\}\}/.test(content), `模板 ${t.id} 仍有未替换占位符`);
      ok(content.includes('测试-' + t.id), `模板 ${t.id} 未注入标题`);
    }
  }
  console.log('[5] %d 套模板各建一份文档 ✓', tpls.length);

  // [6] 建子目录 + 在子目录里建文件
  const mk = await call('file:create', '', '子目录', 'dir');
  ok(mk.ok, '建子目录失败：' + JSON.stringify(mk));
  const inDir = await call('file:createFromTemplate', '子目录', '日记本', 'diary');
  ok(inDir.ok, '在子目录建文件失败：' + JSON.stringify(inDir));
  if (inDir.ok) ok(inDir.rel.includes('子目录'), 'rel 应含子目录名：' + inDir.rel);
  console.log('[6] 子目录建文件 ✓', inDir.ok ? inDir.rel : '');

  // [7] 失败路径：重名 / 非法名 / 越界
  const dup = await call('file:createFromTemplate', '', '测试-blank', 'blank');
  ok(!dup.ok, '重名应被拒绝');
  const bad = await call('file:createFromTemplate', '', 'a/b', 'blank');
  ok(!bad.ok, '含斜杠的名字应被拒绝');
  const badParent = await call('file:createFromTemplate', '../..', '逃逸', 'blank');
  ok(!badParent.ok, '越界 parentRel 应被拒绝');
  const escape = await call('file:createFromTemplate', '', '../../escape', 'blank');
  ok(!escape.ok, '越界 name 应被拒绝');
  console.log('[7] 4 条失败路径均被拦截 ✓');

  // [8] lastTemplate 记忆：成功才写
  const s2 = await call('settings:get');
  ok(s2.lastTemplate === 'diary', 'lastTemplate 应为最后一次成功的 diary，实际 ' + s2.lastTemplate);
  console.log('[8] lastTemplate 记住 =', s2.lastTemplate, '（失败的创建不污染）');

  // [9] 主题 id 可持久化（含新增 4 套）
  const newIds = ['songyan', 'sujuan', 'gongqiang', 'yuguo'];
  for (const id of newIds) {
    const r = await call('settings:set', { theme: id });
    ok(r.ok !== false, `settings:set theme=${id} 失败`);
  }
  const s3 = await call('settings:get');
  ok(s3.theme === 'yuguo', 'theme 应持久化为 yuguo，实际 ' + s3.theme);
  console.log('[9] 4 套传统主题 id 均可写入 settings ✓');

  // [9.5] v1.5.0 settings defaults 8 项存在性断言（02 §5 D3）
  const s15 = await call('settings:get');
  const d15 = [
    ['fontBody', null],
    ['readerMode', 'scroll'],
    ['columns', 1],
    ['paperCenter', null],
    ['contentWidth', null],
    ['typewriter', false],
    ['zen', false],
  ];
  for (const [k, v] of d15) {
    ok(k in s15 && s15[k] === v, `settings 默认 ${k} 应为 ${JSON.stringify(v)}，实际 ${JSON.stringify(s15[k])}`);
  }
  ok(
    s15.panelSections && s15.panelSections.theme === true && s15.panelSections.font === true && s15.panelSections.reader === true,
    'panelSections 默认应为 {theme:true,font:true,reader:true}，实际 ' + JSON.stringify(s15.panelSections)
  );
  console.log('[9.5] v1.5.0 settings defaults 8 项 ✓');

  // [9.6] 字体槽读写往返断言（null=跟随主题 ↔ serif/kai/ui）
  for (const fb of ['serif', 'kai', 'ui', null]) {
    const r = await call('settings:set', { fontBody: fb });
    ok(r.fontBody === fb, `fontBody 往返 ${JSON.stringify(fb)} 失败：实际 ${JSON.stringify(r.fontBody)}`);
  }
  // 行宽档位往返（含 'full' 字符串档；null=跟随主题预设）
  for (const w of [640, 720, 880, 'full', null]) {
    const r = await call('settings:set', { contentWidth: w });
    ok(r.contentWidth === w, `contentWidth 往返 ${JSON.stringify(w)} 失败：实际 ${JSON.stringify(r.contentWidth)}`);
  }
  const s36 = await call('settings:get');
  ok(s36.fontBody === null && s36.contentWidth === null, '字体槽/行宽应能回到跟随主题(null)');
  console.log('[9.6] 字体槽/行宽读写往返 ✓');

  // [9.7] 面板分区状态持久化断言
  const rp = await call('settings:set', { panelSections: { theme: true, font: false, reader: false } });
  ok(rp.panelSections.font === false && rp.panelSections.reader === false, 'panelSections.font/reader 持久化失败');
  const rp2 = await call('settings:set', { panelSections: { theme: true, font: true, reader: true } });
  ok(rp2.panelSections.reader === true && rp2.panelSections.font === true, 'panelSections 复位失败');
  console.log('[9.7] 面板分区状态持久化 ✓');

  // [9.8] 阅读形式字段持久化（readerMode/columns/paperCenter/typewriter/zen）
  const rr = await call('settings:set', { readerMode: 'paged', columns: 2, paperCenter: true, typewriter: true, zen: true });
  ok(
    rr.readerMode === 'paged' && rr.columns === 2 && rr.paperCenter === true && rr.typewriter === true && rr.zen === true,
    '阅读形式字段持久化失败：' + JSON.stringify({ m: rr.readerMode, c: rr.columns, p: rr.paperCenter, t: rr.typewriter, z: rr.zen })
  );
  await call('settings:set', { readerMode: 'scroll', columns: 1, paperCenter: null, typewriter: false, zen: false });
  console.log('[9.8] 阅读形式字段持久化 ✓');

  // [9.9] 导出 HTML 字体栈跟随（D5）：渲染层传入栈 → 文本内联
  const expPath2 = path.join(libDir, '导出-字体栈.html');
  stub.dialog.showSaveDialog = async () => ({ canceled: false, filePath: expPath2 });
  const customStack = '"LXGW WenKai Screen","Source Han Serif CN",serif';
  const exp2 = await call('export:html', '测试-blank.md', customStack);
  ok(exp2.ok, 'export:html（带字体栈）失败：' + JSON.stringify(exp2).slice(0, 160));
  if (fs.existsSync(expPath2)) {
    const html2 = fs.readFileSync(expPath2, 'utf-8');
    ok(html2.includes('font-family:' + customStack), '导出 HTML 应内联传入的字体栈');
  }
  // 不传栈 → 回落系统字体栈（PDF 同栈，离屏窗口无随包 woff2）
  const expPath3 = path.join(libDir, '导出-默认栈.html');
  stub.dialog.showSaveDialog = async () => ({ canceled: false, filePath: expPath3 });
  const exp3 = await call('export:html', '测试-blank.md');
  ok(exp3.ok, 'export:html（无字体栈）失败：' + JSON.stringify(exp3).slice(0, 160));
  if (fs.existsSync(expPath3)) {
    const html3 = fs.readFileSync(expPath3, 'utf-8');
    ok(html3.includes('Georgia'), '无字体栈时应回落系统 Georgia/宋体栈');
  }
  console.log('[9.9] 导出字体栈跟随/回落 ✓');

  // [10] 树 / 检索 / 重命名 / 移动 / 删除
  const tree = await call('tree:list'); // 返回 {library, tree, flat}，无 ok 字段
  ok(Array.isArray(tree.tree), 'tree:list 应返回 tree 数组');
  const flat = tree.flat || [];
  ok(flat.length > 0, 'flat 列表不应为空');
  // flat 节点字段是 name/title/rel（不是裸文件名）
  const hit = flat.find((f) => f.name === '测试-diary.md' || /测试-diary/.test(f.rel || ''));
  ok(!!hit, '树里应能找到新建的 测试-diary.md；实际 flat=' + JSON.stringify(flat.map((f) => f.name)));
  if (hit) {
    ok(hit.kind === 'file', 'flatten 结果 kind 应为 file');
    ok(hit.title === '测试-diary', 'title 应为去掉扩展名的文件名，实际 ' + hit.title);
  }
  // 检索：返回裸数组，字段是 file / title / snippet
  const hits = await call('excerpts:search', '测试');
  ok(Array.isArray(hits) && hits.length > 0, 'excerpts:search 应能检索到内容');
  if (Array.isArray(hits) && hits.length) {
    ok(hits.every((h) => h.file), '检索结果应带 file 字段');
    ok(hits.some((h) => /测试/.test(h.snippet || '')), '片段里应含关键词');
  }
  const ren = await call('file:rename', '测试-tech.md', '测试-tech-改名.md');
  ok(ren.ok, '重命名失败：' + JSON.stringify(ren));
  const mv = await call('file:move', '测试-tech-改名.md', '子目录');
  ok(mv.ok, '移动失败：' + JSON.stringify(mv));
  const del = await call('file:delete', path.posix.join('子目录', '测试-tech-改名.md'));
  ok(del.ok, '删除失败：' + JSON.stringify(del));
  console.log('[10] 树 / 重命名 / 移动 / 删除 ✓');

  // [11] 导出 HTML（需要保存对话框，stub 里注入路径）
  const expPath = path.join(libDir, '导出.html');
  stub.dialog.showSaveDialog = async () => ({ canceled: false, filePath: expPath });
  const exp = await call('export:html', '测试-blank.md');
  ok(exp.ok, 'export:html 失败：' + JSON.stringify(exp).slice(0, 160));
  ok(fs.existsSync(expPath), '导出的 HTML 文件应真实落盘');
  if (fs.existsSync(expPath)) {
    const html = fs.readFileSync(expPath, 'utf-8');
    ok(html.includes('<!DOCTYPE html>'), '导出内容应是完整 HTML');
    ok(html.includes('测试-blank'), '导出 HTML 应含文档标题');
  }
  console.log('[11] 导出 HTML ✓');

  // [11.5] v2.2 #8 file:preview（与 file:read 同源 marked 配置）
  const pv = await call('file:preview', { content: '# Glean 预览\n\n- 甲\n- 乙\n' });
  ok(pv.ok && /<h1>Glean 预览<\/h1>/.test(pv.html) && /<ul>/.test(pv.html), 'file:preview 基本渲染（h1+ul）');
  const pv2 = await call('file:preview', { content: '' });
  ok(pv2.ok && pv2.html === '', 'file:preview 空内容 → 空 html');
  const pv3 = await call('file:preview', null);
  ok(pv3.ok && pv3.html === '', 'file:preview null 入参不抛');
  console.log('[11.5] file:preview ✓');

  // [11.6] v2.2 #2 parseTags：标签行解析 + type 优先级（标签行 > 覆盖表 > 自动分类）
  const mkTag = await call('file:createFromTemplate', '', '标签测试', 'blank');
  ok(mkTag.ok, '建标签测试文件失败');
  await call('file:write', mkTag.rel, '# 标签测试\n\n**标签：** 手工散文,旅行笔记、日记\n\n正文\n');
  const mkNo = await call('file:createFromTemplate', '', '无标签测试', 'blank');
  ok(mkNo.ok, '建无标签文件失败');
  const lstTags = await call('excerpts:list');
  const itTag = lstTags.items.find((i) => i.name === '标签测试.md');
  ok(itTag && Array.isArray(itTag.tags) && itTag.tags.length === 3
    && itTag.tags[0] === '手工散文' && itTag.tags[1] === '旅行笔记' && itTag.tags[2] === '日记',
    'parseTags 混合分隔符解析（顿号+逗号）：' + JSON.stringify(itTag && itTag.tags));
  ok(itTag && itTag.type === '手工散文', 'type 优先级：标签行首位 > 自动分类，实际 ' + JSON.stringify(itTag && itTag.type));
  const itNo = lstTags.items.find((i) => i.name === '无标签测试.md');
  ok(itNo && itNo.type === '' && Array.isArray(itNo.tags) && itNo.tags.length === 0,
    "无标签无作者 → type=''（渲染层归「未分类」）且 tags=[]，实际 " + JSON.stringify({ type: itNo && itNo.type, tags: itNo && itNo.tags }));
  // v2.7 R3 契约变更：diary 模板 body 新增「**标签：** 日记」行（类型工具列按类型归组的前提，
  // 就是「同组模板必须打同一个标签」），因此模板产物不再是无标签文档——本条断言随之改为验证新契约。
  // 「无标签老文档 → tags=[]」的旧语义仍由上面的「无标签测试」（blank 模板，body 无标签行）覆盖。
  const itOld = lstTags.items.find((i) => i.name === '测试-diary.md');
  ok(itOld && Array.isArray(itOld.tags) && itOld.tags.length === 1 && itOld.tags[0] === '日记' && itOld.type === '日记',
    'v2.7 R3：diary 模板自动打「日记」类型标签（模板→类型关联），实际 ' + JSON.stringify({ type: itOld && itOld.type, tags: itOld && itOld.tags }));
  console.log('[11.6] parseTags + type 优先级 ✓');

  // ---- v2.5 断言（R1/R3/R5/R6/R7/R8/R10）----
  console.log('[12] v2.5 断言组');
  const srcR = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf-8');
  const srcM = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf-8');
  const idxH = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf-8');
  const cssH = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf-8');
  // v2.16 M5-a ★ 反向钉：#fab 悬浮球退役 → 原 FAB_ACTIONS 12 项 + FAB_RING_R 全圆均布断言随数据删除。
  ok(!/const FAB_ACTIONS/.test(srcR) && !/FAB_RING_R/.test(srcR) && !/fabPlaceItems|fabRingCenter/.test(srcR),
    'M5-a R1/R3：renderer.js 无 FAB_ACTIONS / FAB_RING_R / fabPlaceItems / fabRingCenter 残留');
  ok(srcR.includes('TOPBAR_SECONDARY') && idxH.includes('id="btn-more"') && idxH.includes('id="more-menu"'), 'R1：顶栏「⋯」收纳（btn-more + more-menu + 清单）');
  ok(srcR.includes('topbarCompact: true'), 'R1：settings.topbarCompact 默认 true');
  // v2.16 M6 R4：侧栏内容折叠钮已删（用户拍板「没用」）→ R2/R11 折叠正向断言改反向钉。
  ok(!idxH.includes('btn-lib-path') && !cssH.includes('.lib-caret'), 'R4：侧栏折叠钮 + 箭头样式已删（反向钉）');
  ok(!srcR.includes('toggleLibPath') && !srcR.includes('btn-lib-path'), 'R4：折叠机制与 #btn-lib-path 引用已删（反向钉）');
  ok(srcM.includes("require('highlight.js/lib/common')"), 'R10：主进程集成 highlight.js');
  // 断言本意是「亮/深两套 --hl-keyword 都存在」，不该钉死某个色值（合规调值即会打红）
  const kwVals = (cssH.match(/--hl-keyword\s*:\s*([^;]+);/g) || []).map((s) => s.replace(/.*:\s*|\s*;\s*$/g, '').trim());
  ok(cssH.includes('--hl-keyword') && kwVals.length >= 2 && new Set(kwVals).size >= 2, 'R10：--hl-* Token 亮/深两套（≥2 组且取值不同）');
  ok(cssH.includes('anim-shake-x') && cssH.includes('anim-pulse-kf') && cssH.includes('anim-bounce-kf'), 'R9：动效 keyframes（shake/pulse/bounce）');
  ok(cssH.includes('list-enter .item') && srcR.includes('applyListStagger'), 'R9：列表交错入场（封顶逻辑在 JS）');
  ok(srcR.includes('MINDMAP_STYLES') && srcR.includes("mindmapStyle: 'mono'"), 'R6：脑图四风格 + 默认 mono');
  ok(srcR.includes("function exportMindmap(") && srcR.includes("window.api.exportMindmap("), 'R5：脑图导出（SVG/PNG）');
  ok(srcM.includes("ipcMain.handle('export:mindmap'"), 'R5：导出 IPC（主进程侧）');
  ok(srcM.includes('topbarCompact: true') && srcM.includes("mindmapStyle: 'mono'") && srcM.includes("syncDialogTab: 'github'"), 'R1/R6/R8：主进程 settings 默认值');
  ok(srcR.includes("body.dataset.mindmapDual") && idxH.includes('id="status-mmdual"'), 'R7：脑图对照（data-mindmap-dual + 状态栏开关）');
  ok(srcR.includes("key: 'github', label: 'GitHub'") && srcR.includes('reHomeSections()'), 'R8：弹窗平台三 Tab + 重挂载');
  ok(idxH.includes('id="mindmap-toolbar"'), 'R5/R6：脑图工具条在包内');
  console.log('[12] v2.5 断言组 ✓');

  // ---------- [13] v2.6 断言组（D8/D9/D10/R11/R12/R13） ----------
  console.log('[13] v2.6 断言组');
  // D10 脑图风格切换崩溃（lineWidth 数字直达 markmap-view 布局 + setOptions 浅合并污染）
  ok(srcR.includes('lineWidth: () => 1'), 'D10：board 预设 lineWidth 函数化');
  ok(srcR.includes('function sanitizeMindmapOpts(') && /typeof o\.lineWidth !== 'function'/.test(srcR),
    'D10：sanitizeMindmapOpts 归一化（非函数 lineWidth 删除）');
  ok(srcR.includes("typeof mmInstance.options.lineWidth !== 'function'"), 'D10：applyMindmapStyle 污染自愈');
  // D8（悬浮球环心 = 2×球心 坐标系错配）：#fab 退役 → 该组断言随 fabRingCenter / fabPlaceItems 删除（覆盖见上 M5-a R1/R3 反向钉）。
  // D9 列表条目半透明残留
  ok(/@keyframes list-in[^}]*\}[\s\S]*?to\s*\{\s*opacity:\s*1/.test(cssH) || /@keyframes list-in\s*\{[^]*?to\s*\{\s*opacity:\s*1;\s*transform:\s*none;\s*\}/.test(cssH),
    'D9：list-in 补 to{opacity:1}（防 fill:both 半透明定格）');
  ok(srcR.includes('applyListStagger._t') && srcR.includes('applyListStagger(silent !== true)'),
    'D9：重挂前摘类 + 600ms 保险 + 静默刷新不重播');
  ok(srcR.includes('await refresh(true)'), 'D9：外部变更静默刷新');
  // R11 侧栏工具区折叠（v2.16 M6 R4：折叠钮删除 → 机制整套退役，改反向钉）
  ok(idxH.includes('id="side-tools"'), 'R11：工具区容器 #side-tools 仍在（M6 R4 起常显）');
  ok(!cssH.includes('body.side-tools-folded') && !cssH.includes('.lib-caret'), 'R4：折叠样式已全删（反向钉）');
  ok(!srcR.includes('sidebarPanelFold') && !srcR.includes('applySideFold') && !srcR.includes('ensureSideToolsOpen'),
    'R4：折叠持久化键与函数已全删（反向钉）');
  // R12 顶栏常驻折叠钮
  ok(idxH.includes('id="btn-topbar-fold"') && idxH.includes('fold-ico'), 'R12：btn-topbar-fold + fold-ico 图标');
  ok(cssH.includes('body.topbar-secondary-folded #btn-topbar-fold .fold-ico') && cssH.includes('#btn-more, #btn-topbar-fold { flex-shrink: 0; }'),
    'R12：收起态图标镜像 + 按钮不被挤压');
  ok(srcR.includes("btnTopbarFold.addEventListener('click'") && !srcR.includes("btnMore.classList.toggle('hidden', !compact)"),
    'R12：折叠钮直接绑定 + 「⋯」不再被藏（回得去）');
  // R13 动效场景全景
  ok(cssH.includes('--ease-in: cubic-bezier'), 'R13：--ease-in 出场曲线 Token');
  ok(cssH.includes('body.boot-enter { animation: boot-in') && cssH.includes('.fade-swap { animation: fade-swap'),
    'R13：首帧进场 + 状态栏 fadeSwap keyframes');
  ok(cssH.includes('.is-leaving { animation: item-out') && srcR.includes("row.classList.add('is-leaving')"),
    'R13：删除移出动画（动画完再走 IPC）');
  ok(/\.fold-ico \{ transition: transform var\(--motion-fast\)/.test(cssH) && /#topbar \{[^]*?transition:[^]*?max-height var\(--motion-normal\)/.test(cssH),
    'R13：折叠图标翻转 + 顶栏折叠过渡（display 瞬切改 max-height）');
  ok(!/body\.topbar-collapsed #topbar \{ display: none; \}/.test(cssH), 'R13：顶栏 display:none 瞬切已移除');
  ok(srcR.includes('function fadeSwap(') && srcR.includes('document.body.classList.add(\'boot-enter\')'),
    'R13：fadeSwap 工具 + init 尾 boot-enter 挂载');
  console.log('[13] v2.6 断言组 ✓');

  // ---------- [14] v3.62 改名体检真跑（需求池 #21：probe 零副作用 / 不静默改链 / 确认后改链保别名） ----------
  console.log('[14] v3.62 改名体检');
  fs.writeFileSync(path.join(libDir, '笔记.md'), '链到 [[目标篇|别名]]，路径式 [[子/目标篇]]。', 'utf8');
  fs.writeFileSync(path.join(libDir, '目标篇.md'), '# 目标篇\n', 'utf8');
  fs.mkdirSync(path.join(libDir, '子'));
  fs.writeFileSync(path.join(libDir, '子', '目标篇.md'), '# 子\n', 'utf8');
  fs.writeFileSync(path.join(libDir, '草稿.txt'), 'txt\n', 'utf8');
  const pr1 = await call('file:rename', '目标篇.md', '目标篇·改', { probe: true });
  ok(pr1.ok && pr1.probe.count === 1, 'probe：名字式引用命中 1 处（路径式不计数）', JSON.stringify(pr1));
  ok(fs.existsSync(path.join(libDir, '目标篇.md')), '★ probe 零副作用：改名前体检不动盘（目标篇.md 仍在）');
  const pr2 = await call('file:rename', '草稿.txt', '草稿·改', { probe: true });
  ok(pr2.ok && pr2.probe.count === 0, 'txt 改名不体检（[[名字]] 语义只对 md 生效）');
  const rn1 = await call('file:rename', '目标篇.md', '目标篇·改');
  ok(rn1.ok && rn1.updated === 0, '不带 updateLinks：改名照旧，引用零改动（主进程绝不静默改正文）', JSON.stringify(rn1));
  ok(fs.readFileSync(path.join(libDir, '笔记.md'), 'utf8').indexOf('[[目标篇|别名]]') >= 0, '改名后旧引用确实失效（体检的必要性成立）');
  const rnBack = await call('file:rename', '目标篇·改.md', '目标篇');
  ok(rnBack.ok && rnBack.rel === '目标篇.md', '改回原名（复位后续跑确认改链流）', JSON.stringify(rnBack));
  const rn2 = await call('file:rename', '目标篇.md', '目标篇·终', { updateLinks: true });
  ok(rn2.ok && rn2.updated === 1 && rn2.rel === '目标篇·终.md', 'updateLinks：改名 + 改链 1 处', JSON.stringify(rn2));
  ok(fs.readFileSync(path.join(libDir, '笔记.md'), 'utf8') === '链到 [[目标篇·终|别名]]，路径式 [[子/目标篇]]。',
    '改链只动目标名：别名 |别名 保全，路径式 [[子/目标篇]] 不动');
  console.log('[14] v3.62 改名体检 ✓');

  // ---------- [14b] v3.64.0 路径式引用（需求池 #21 遗留①）：probe 计入 + 确认后改写成新相对路径 ----------
  //   口径：改名前解析到被改名文件、改名后解析不到新文件 → 计入；改写目标 = 新文件的库内相对路径。
  console.log('[14b] v3.64 路径式改链');
  const pr3 = await call('file:rename', '子/目标篇.md', '子目标改', { probe: true });
  ok(pr3.ok && pr3.probe.count === 1 && pr3.probe.refs[0].kind === 'path',
    'probe：路径式 [[子/目标篇]] 计入清单（kind=path）', JSON.stringify(pr3));
  ok(fs.existsSync(path.join(libDir, '子', '目标篇.md')), '★ 路径式体检同样零副作用（改名前不动盘）');
  const rn3 = await call('file:rename', '子/目标篇.md', '子目标改', { updateLinks: true });
  ok(rn3.ok && rn3.updated === 1 && rn3.rel === '子/子目标改.md',
    'updateLinks：改名 + 路径式改链 1 处', JSON.stringify(rn3));
  ok(fs.readFileSync(path.join(libDir, '笔记.md'), 'utf8') === '链到 [[目标篇·终|别名]]，路径式 [[子/子目标改]]。',
    '路径式改写带目录、名字式与别名段原样（两套口径互不干扰）');
  console.log('[14b] v3.64 路径式改链 ✓');

  // ---------- [14c] v3.68.0 搬动体检（需求池 #21 遗留①）：移动 / 目录改名都先问再改 ----------
  //   口径：移动不改基名 ⇒ 名字式引用天生不断；真断只有「基名歧义 + 路径式」。probe 零副作用，
  //   不带 updateLinks 一律零改动（主进程绝不静默改正文）。
  console.log('[14c] v3.68 搬动体检');
  for (const d of ['甲篇', '乙篇', '新家']) fs.mkdirSync(path.join(libDir, d), { recursive: true });
  fs.writeFileSync(path.join(libDir, '甲篇', '重名.md'), '# 甲\n', 'utf8');
  fs.writeFileSync(path.join(libDir, '乙篇', '重名.md'), '# 乙\n', 'utf8');
  fs.writeFileSync(path.join(libDir, '搬动引用.md'), '看 [[甲篇/重名]] 和 [[重名]]。', 'utf8');
  fs.writeFileSync(path.join(libDir, '搬动引用2.md'), 'X [[乙篇/重名]]。', 'utf8');
  const mvP = await call('file:move', '甲篇/重名.md', '新家', { probe: true });
  ok(mvP.ok && mvP.probe.count === 1 && mvP.probe.refs[0].kind === 'move',
    'probe：基名歧义 + 路径式引用命中 1 处（kind=move）', JSON.stringify(mvP));
  ok(fs.existsSync(path.join(libDir, '甲篇', '重名.md')), '★ 搬动体检零副作用：搬运前不动盘');
  const mvNo = await call('file:move', '甲篇/重名.md', '新家');
  ok(mvNo.ok && mvNo.updated === 0 && mvNo.rel === '新家/重名.md',
    '不带 updateLinks：照旧搬运、引用零改动（绝不静默改正文）', JSON.stringify(mvNo));
  const mvBack = await call('file:move', '新家/重名.md', '甲篇');
  ok(mvBack.ok && mvBack.rel === '甲篇/重名.md', '搬回去（复位后续跑确认改链流）', JSON.stringify(mvBack));
  const mvGo = await call('file:move', '甲篇/重名.md', '新家', { updateLinks: true });
  ok(mvGo.ok && mvGo.updated === 1 && mvGo.rel === '新家/重名.md',
    'updateLinks：搬运 + 改链 1 处', JSON.stringify(mvGo));
  ok(fs.readFileSync(path.join(libDir, '搬动引用.md'), 'utf8') === '看 [[新家/重名]] 和 [[重名]]。',
    '改写成新位置；歧义裸名 [[重名]] 原样不动（不替用户猜目标）');
  const drP = await call('file:rename', '乙篇', '丙篇', { probe: true });
  ok(drP.ok && drP.probe.count === 1, '目录改名也体检（v3.68.0 前 isDir 连 probe 都不进）', JSON.stringify(drP));
  const drGo = await call('file:rename', '乙篇', '丙篇', { updateLinks: true });
  ok(drGo.ok && drGo.updated === 1 && drGo.rel === '丙篇',
    '目录改名 + 改链 1 处', JSON.stringify(drGo));
  ok(fs.readFileSync(path.join(libDir, '搬动引用2.md'), 'utf8') === 'X [[丙篇/重名]]。',
    '目录改名后引用指向新路径（子树前缀整体映射）');
  console.log('[14c] v3.68 搬动体检 ✓');

  // ---------- [14d] v3.69.0 rel 整体漂移（需求池 #28）：改名/搬动后「开着的子文档」跟着走 ----------
  //   口径：渲染层把关心的 rel 清单随既有 opts.rels 传上来，主进程用 links/index.js 的 shiftRels
  //   （与搬动体检同一份前缀规则）一一换算后回传；**零新增 IPC 通道**。链外 rel 原样回传。
  console.log('[14d] v3.69 rel 整体漂移');
  fs.mkdirSync(path.join(libDir, '甲家', '深处'), { recursive: true });
  fs.writeFileSync(path.join(libDir, '甲家', '内页.md'), '# 内页\n', 'utf8');
  fs.writeFileSync(path.join(libDir, '甲家', '深处', '更内页.md'), '# 更内页\n', 'utf8');
  fs.writeFileSync(path.join(libDir, '甲家子.md'), '# 前缀别名\n', 'utf8');
  const askMove = ['甲家/内页.md', '甲家/深处/更内页.md', '甲家', '甲家/深处', '甲家子.md'];
  const mvSub = await call('file:move', '甲家', '新家', { rels: askMove });
  ok(mvSub.ok && JSON.stringify(mvSub.shifted) === JSON.stringify(
    ['新家/甲家/内页.md', '新家/甲家/深处/更内页.md', '新家/甲家', '新家/甲家/深处', '甲家子.md']),
    '★ 搬目录：子树整体换前缀 + 目录自身也换；**前缀别名「甲家子.md」不误伤**',
    JSON.stringify(mvSub.shifted));
  const drSub = await call('file:rename', '新家/甲家', '甲改过', {
    rels: ['新家/甲家/内页.md', '别的.md'],
  });
  ok(drSub.ok && JSON.stringify(drSub.shifted) === JSON.stringify(['新家/甲改过/内页.md', '别的.md']),
    '★ 目录改名同样回新 rel（v3.68 前目录改名连体检都不进，现在是开着的子文档也跟着走）',
    JSON.stringify(drSub.shifted));
  const fnSub = await call('file:rename', '新家/甲改过/内页.md', '内页二', {
    rels: ['新家/甲改过/内页.md', '新家/甲改过/深处/更内页.md'],
  });
  ok(fnSub.ok && JSON.stringify(fnSub.shifted) === JSON.stringify(
    ['新家/甲改过/内页二.md', '新家/甲改过/深处/更内页.md']),
    '文件改名：只有那一篇换，同目录兄弟不动', JSON.stringify(fnSub.shifted));
  const noRels = await call('file:move', '新家/甲改过/内页二.md', '新家');
  ok(noRels.ok && Array.isArray(noRels.shifted) && noRels.shifted.length === 0,
    '不带 rels（老调用方 / 其它入口）→ shifted 空数组，不抛', JSON.stringify(noRels));
  const junkRels = await call('file:move', '新家/内页二.md', '', { rels: [null, '', 42] });
  ok(junkRels.ok && Array.isArray(junkRels.shifted) && junkRels.shifted.length === 0,
    'rels 传脏（null/空串/数字）→ 一律滤掉，回归空数组', JSON.stringify(junkRels));
  console.log('[14d] v3.69 rel 整体漂移 ✓');

  // ---------- [14e] v3.73.0 划线身份键随改名/搬动迁移（需求池 #33）：IPC 级真跑 ----------
  //   口径：键是 fnv1a32(rel \0 quote) 不可逆 → 主进程在 renameSync 之后扫「搬完后」的正文
  //   重算 oldKey/newKey 对位迁移；四份落盘（账本/批注/回看账/线索）同批走；备份落库目录之外；
  //   **返回值形状不变**（渲染层不需要知道），失败只记日志不把改名报成失败。
  console.log('[14e] v3.73 划线键迁移');
  const MK = require('./marks/index');
  const MKKEY = (rel, q) => MK.mkLedgerKey(rel, q);
  const MKBODY = '# 原页\n\n==搬走也要认得出==\n';
  fs.mkdirSync(path.join(libDir, '划线家'), { recursive: true });
  fs.writeFileSync(path.join(libDir, '划线家', '原页.md'), MKBODY, 'utf8');
  fs.mkdirSync(path.join(libDir, '.glean-marks'), { recursive: true });
  const mkStore = (name, items) => fs.writeFileSync(path.join(libDir, '.glean-marks', name),
    JSON.stringify({ v: 1, updated: '2026-11-20', items: items }), 'utf8');
  mkStore('ledger.json', { [MKKEY('划线家/原页.md', '搬走也要认得出')]: ['2026-11-01', '2026-11-20', 'r'] });
  mkStore('notes.json', { [MKKEY('划线家/原页.md', '搬走也要认得出')]: { n: '这条批注得跟着走', d: '2026-11-05' } });
  mkStore('review.json', { [MKKEY('划线家/原页.md', '搬走也要认得出')]: ['2026-11-10', 2] });
  mkStore('threads.json', { hx: { w: '认得出', t: '认得出', c: '2026-11-03', u: '2026-11-09', k: [['划线家/原页.md', '搬走也要认得出']] } });
  const mkMv = await call('file:move', '划线家/原页.md', '新家');
  ok(mkMv.ok && mkMv.rel === '新家/原页.md' && Array.isArray(mkMv.shifted),
    '搬动本身照旧成功（返回值形状不变，迁移不占通道、不加字段）', JSON.stringify(mkMv));
  const rdMk = (n) => JSON.parse(fs.readFileSync(path.join(libDir, '.glean-marks', n), 'utf8')).items;
  ok(!!rdMk('ledger.json')[MKKEY('新家/原页.md', '搬走也要认得出')]
    && !rdMk('ledger.json')[MKKEY('划线家/原页.md', '搬走也要认得出')],
    '★ IPC 级：账本键跟着搬到新 rel（旧键已清，不留影子条目）');
  ok(!!rdMk('notes.json')[MKKEY('新家/原页.md', '搬走也要认得出')]
    && !!rdMk('review.json')[MKKEY('新家/原页.md', '搬走也要认得出')],
    '批注 / 回看账与账本同批搬走（四份一起走，不会只走一半）');
  ok(rdMk('threads.json').hx.k[0][0] === '新家/原页.md', '线索收藏行里的 rel 已换');
  const bakDir = path.join(stub.app.getPath('userData'), 'marks-backup');
  const baks = fs.existsSync(bakDir) ? fs.readdirSync(bakDir).filter((f) => /^marks-shift-/.test(f)) : [];
  ok(baks.length === 1, '★ 备份副本落在 userData/marks-backup（库目录之外）', 'n=' + baks.length);
  ok(fs.readFileSync(path.join(libDir, '新家', '原页.md'), 'utf8') === MKBODY, '正文一个字节没动（迁移只碰 .glean-marks）');
  console.log('[14e] v3.73 划线键迁移 ✓');

  // 清理
  try { fs.rmSync(libDir, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(legacyUD, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(path.join(os.tmpdir(), 'excerpt-smoke-' + process.pid), { recursive: true, force: true }); } catch {}

  console.log('='.repeat(66));
  console.log(`断言：${pass} 通过 / ${fail} 失败`);
  if (fail) { console.log('\n失败明细：'); for (const f of failures) console.log('  - ' + f); }
  console.log(fail ? '\n结果：FAIL' : '\n结果：ALL PASS');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('冒烟测试异常：', e);
  process.exit(1);
});
