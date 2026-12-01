const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');

// 兼容无 GPU / 远程桌面 / 受限环境，避免 GPU 或渲染进程被杀导致白屏
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');
app.commandLine.appendSwitch('no-sandbox');

// 首次启动时自动登记为「库」的候选目录（摘抄工作区）
const DEFAULT_LIBRARY_DIRS = [
  'D:\\project\\文本摘抄\\outputs',
  'C:\\Users\\71941\\WorkBuddy\\文本摘抄\\outputs',
];

// 便携版：exe 同级的 outputs 文件夹（换机解压即用，无需任何配置）
const PORTABLE_SUBDIRS = ['outputs'];

function portableLibraryDirs() {
  const found = [];
  try {
    const exeDir = path.dirname(app.getPath('exe'));
    for (const name of PORTABLE_SUBDIRS) {
      const dir = path.join(exeDir, name);
      try {
        if (fs.statSync(dir).isDirectory()) found.push(dir);
      } catch {}
    }
  } catch {}
  return found;
}

const MAX_SCAN_DEPTH = 8;
const SKIP_DIRS = new Set(['node_modules', '.git', '.workbuddy', '$RECYCLE.BIN']);

// 个别篇目若分类不准，可在此按文件名指定类型覆盖自动判断
const TYPE_OVERRIDES = {};

// ---------- 新建文档模板 ----------
// body 里可用占位符：{{title}} 文档标题、{{date}} 日期、{{time}} 时间
const TEMPLATES = [
  {
    id: 'blank',
    name: '空白文档',
    desc: '只有一个标题，随手写',
    icon: '○',
    type: '', // v2.7 R3：无类型归属，不参与类型归档
    body: '# {{title}}\n\n',
  },
  {
    id: 'excerpt',
    name: '摘抄卡片',
    desc: '书名 / 作者 / 原文 / 感想',
    icon: '❝',
    type: 'note', // v2.7 R3：类型归属（笔记类 → 默认归档 <库>/笔记）
    body: [
      '# {{title}}',
      '',
      '**标签：** 摘抄笔记',
      '**书名：** ',
      '**作者：** ',
      '**摘抄日期：** {{date}}',
      '',
      '---',
      '',
      '## 原文',
      '',
      '> ',
      '',
      '## 我的感想',
      '',
      '',
    ].join('\n'),
  },
  {
    id: 'reading',
    name: '读书笔记',
    desc: '书籍信息 + 核心观点 + 金句 + 行动',
    icon: '📖',
    type: 'note', // v2.7 R3
    body: [
      '# {{title}}',
      '',
      '**标签：** 摘抄笔记',
      '- **书名：** ',
      '- **作者：** ',
      '- **阅读时间：** {{date}}',
      '- **评分：** ★★★★☆',
      '',
      '## 一句话总结',
      '',
      ' ',
      '',
      '## 核心观点',
      '',
      '1. ',
      '2. ',
      '3. ',
      '',
      '## 原文金句',
      '',
      '> ',
      '',
      '## 对我的启发 / 行动计划',
      '',
      '- [ ] ',
      '',
    ].join('\n'),
  },
  {
    id: 'diary',
    name: '日记',
    desc: '日期 + 流水 + 心情 + 明日待办',
    icon: '☀',
    type: 'diary', // v2.7 R3：与「日记」类型工具列同组（默认归档 <库>/日记）
    body: [
      '# {{date}} {{title}}',
      '',
      '**标签：** 日记',
      '**天气：** ',
      '**心情：** ',
      '',
      '## 今天做了什么',
      '',
      '- ',
      '',
      '## 值得记一笔的事',
      '',
      ' ',
      '',
      '## 明天的待办',
      '',
      '- [ ] ',
      '',
    ].join('\n'),
  },
  {
    id: 'meeting',
    name: '会议记录',
    desc: '时间 / 参与人 / 议题 / 决议 / 待办',
    icon: '👥',
    type: 'meeting', // v2.7 R3：会议/周报类（默认归档 <库>/会议）
    body: [
      '# {{title}}',
      '',
      '**标签：** 会议周报',
      '| 项目 | 内容 |',
      '| --- | --- |',
      '| 时间 | {{date}} {{time}} |',
      '| 地点 |  |',
      '| 参与人 |  |',
      '| 记录人 |  |',
      '',
      '## 议题',
      '',
      '1. ',
      '',
      '## 讨论要点',
      '',
      '- ',
      '',
      '## 结论与决议',
      '',
      '- ',
      '',
      '## 待办事项',
      '',
      '| 事项 | 负责人 | 截止时间 |',
      '| --- | --- | --- |',
      '|  |  |  |',
      '',
    ].join('\n'),
  },
  {
    id: 'tech',
    name: '技术笔记',
    desc: '背景 / 方案 / 代码 / 踩坑 / 参考',
    icon: '⌘',
    type: 'note', // v2.7 R3：与摘抄卡片/读书笔记同组（同组必须打同一个标签才能归到一列）
    body: [
      '# {{title}}',
      '',
      '**标签：** 摘抄笔记',
      '**日期：** {{date}}',
      '',
      '## 背景 / 要解决的问题',
      '',
      ' ',
      '',
      '## 方案',
      '',
      ' ',
      '',
      '## 关键代码',
      '',
      '```js',
      '',
      '```',
      '',
      '## 踩坑记录',
      '',
      '- ',
      '',
      '## 参考',
      '',
      '- ',
      '',
    ].join('\n'),
  },
];

// ---------- 单实例锁（避免多实例缓存冲突） ----------
// 【重要】便携版可能被用户解压成多份、或从 U 盘/网盘目录重复启动。
// 若前一个实例（含被强制结束但残留的僵尸进程）仍占着锁，新实例会静默退出——
// 用户看到的就是「双击完全没反应、任务管理器也没有进程」。
// 因此提供两条逃生通道：
//   1) 命令行加 --allow-multi-instance 或设置 EXCERPT_ALLOW_MULTI=1 → 完全跳过锁
//   2) 正常双击时若拿不到锁，先写日志留下痕迹（便于排查），再退出
// v2.4 F3/F4：无头模式（MCP stdio 服务 / CLI 指令）——不建窗口、不占单实例锁，可与 GUI 并存
const HEADLESS_MCP = process.argv.includes('--glean-mcp');
const HEADLESS_CLI = process.argv.includes('--glean-cli');
const HEADLESS = HEADLESS_MCP || HEADLESS_CLI;
const allowMulti = HEADLESS
  || process.argv.includes('--allow-multi-instance')
  || process.env.EXCERPT_ALLOW_MULTI === '1';
const gotLock = allowMulti ? true : app.requestSingleInstanceLock();
bootstrap();

function bootstrap() {
  // ---------- 诊断日志（GUI 进程 stdout 不可见，落文件排查） ----------
  const diagLog = path.join(app.getPath('temp'), 'excerpt-reader-diag.log');
  function diag(msg) {
    try {
      fs.appendFileSync(diagLog, new Date().toISOString() + ' ' + msg + '\n');
    } catch {}
  }
  diag('bootstrap 进入, gotLock=' + gotLock);
  diag('运行时: electron ' + process.versions.electron + ' / chrome ' + process.versions.chrome
    + ' / node ' + process.versions.node + ' / ' + process.platform + ' ' + process.arch);
  diag('路径: exe=' + app.getPath('exe') + ' | userData=' + app.getPath('userData'));
  if (!gotLock) {
    diag('未获得单实例锁，退出。若有残留实例请到任务管理器结束「Glean.exe」；'
      + '或以 --allow-multi-instance 参数启动可跳过此检查');
    app.quit();
    return;
  }

  // ---------- v2.2 userData 迁移（需求 #3 改名 Glean） ----------
  // productName 改为 Glean 后，Electron 默认 userData 从 Roaming\摘抄集 漂到 Roaming\Glean，
  // 不迁移则设置/库列表/同步凭据全部"丢失"。策略（07 需求 #3 拍板口径 2）：
  //   新目录无数据 && 旧目录有数据 → 整目录搬迁（排除缓存类子目录），成功写标记，失败 setPath 回退旧目录 + app:notice 提示
  let userDataNotice = null; // 窗口就绪后经 app:notice 推给渲染层 toast
  function copyDirTree(src, dest) {
    const SKIP = new Set(['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'ShaderCache',
      'Crashes', 'blobs-storage', 'Partitions', 'Service Worker', 'Shared Dictionary',
      // 运行时易变文件：不是用户数据（新实例自建），且旧实例残留句柄会 EBUSY 打断整场迁移
      'lockfile', 'SingletonLock', 'SingletonCookie', 'SingletonSocket']);
    fs.mkdirSync(dest, { recursive: true });
    for (const name of fs.readdirSync(src)) {
      if (SKIP.has(name) || name.startsWith('.glean-')) continue;
      const from = path.join(src, name);
      const to = path.join(dest, name);
      const st = fs.statSync(from);
      if (st.isDirectory()) copyDirTree(from, to);
      else fs.copyFileSync(from, to);
    }
  }
  (function migrateUserData() {
    const DATA_MARKERS = ['settings.json', 'sync-config.json', 'sync-state.json'];
    const hasAny = (dir) => DATA_MARKERS.some((n) => fs.existsSync(path.join(dir, n)));
    try {
      const newDir = app.getPath('userData');
      const legacyDir = path.join(path.dirname(newDir), '摘抄集');
      if (fs.existsSync(path.join(newDir, '.glean-migrated'))) return; // 已迁移过
      if (!hasAny(legacyDir)) return; // 旧目录无数据（全新安装），无需迁移
      if (hasAny(newDir)) { diag('userData 迁移跳过：新目录已有数据 newDir=' + newDir); return; }
      try {
        copyDirTree(legacyDir, newDir);
        fs.writeFileSync(path.join(newDir, '.glean-migrated'), new Date().toISOString(), 'utf-8');
        diag('userData 迁移完成：' + legacyDir + ' → ' + newDir + '（旧目录保留作回退保险）');
      } catch (err) {
        // 迁移失败：回退旧目录继续用，数据不丢
        if (typeof app.setPath === 'function') app.setPath('userData', legacyDir);
        userDataNotice = '数据目录搬迁失败，已回退原目录继续使用（' + String(err && err.message).slice(0, 80) + '）';
        diag('userData 迁移失败，已回退: ' + legacyDir + ' ← ' + (err && err.message));
      }
    } catch (err) {
      diag('userData 迁移探测异常（忽略，按现状运行）: ' + (err && err.message));
    }
  })();

  // 主进程未捕获异常兜底：任何启动期异常都要留痕，否则只能看到「没反应」
  process.on('uncaughtException', (err) => {
    diag('主进程未捕获异常: ' + (err && err.stack ? err.stack : String(err)));
  });
  process.on('unhandledRejection', (reason) => {
    diag('主进程未处理的 Promise 拒绝: ' + (reason && reason.stack ? reason.stack : String(reason)));
  });
  app.on('child-process-gone', (_e, details) => {
    diag('子进程异常退出 child-process-gone: ' + JSON.stringify(details));
  });

  let win = null;

  // ---------- 设置持久化 ----------
  function settingsFile() {
    return path.join(app.getPath('userData'), 'settings.json');
  }

  function loadSettings() {
    const defaults = {
      theme: 'auto', // auto | 具体主题 id（见 renderer.js 的 THEMES）
      fontSize: 16,
      lineHeight: 2,
      mode: 'read', // read | edit
      sidebarView: 'tree', // tree | list
      syntaxHelp: true, // 编辑模式显示语法提示条
      lastTemplate: 'blank', // 上次用过的模板
      libraries: [], // [{ id, name, path }]
      activeLibraryId: null,
      lastFile: null, // { libraryId, rel }
      scroll: {}, // { 'libraryId:rel': ratio }
      excerptDir: null, // 兼容旧版本字段
      // ---- v1.5.0 新增（02 §5 D3）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      fontBody: null, // 正文槽：null=跟随主题预设；'serif' | 'kai' | 'ui'
      readerMode: 'scroll', // scroll | paged（滚动位移式翻页）
      columns: 1, // 1 | 2（双栏，阅读区 ≥824px 才可用）
      paperCenter: null, // 纸张卡片化：null=跟随主题预设；true/false 手动覆盖
      contentWidth: null, // 行宽：null=跟随主题预设；640 | 720 | 880 | 'full'
      typewriter: false, // 打字机定位（仅编辑模式生效）
      zen: false, // 无干扰模式
      panelSections: { theme: true, font: true, reader: true, bg: true }, // 外观面板分区折叠状态
      // ---- v2.2.0 新增（06 §14）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      tagSelection: {}, // 标签跨库记忆 { [libraryId]: tagId | '' }（§14.5）
      readingBg: { path: null, enabled: false, opacity: 12, blur: 0 }, // 阅读背景（§14.2）
      previewOn: false, // 编辑同步预览开关（§14.3）
      fullscreenHintShown: false, // v2.2 #11：首次进入沉浸全屏的一次性提示已弹过？
      // ---- v2.3.0 新增（08 PRD §1）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      reducedMotion: false, // 减弱动效开关（§1 拍板 3：手动开=强制减弱，手动关=跟随系统 prefers-reduced-motion）
      syncDialogTab: 'github', // 同步弹窗记忆 Tab（v2.5 R8：github/gitee/common；旧值渲染层回落）
      // ---- v2.4.0 新增（12 需求）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      sidebarCollapsed: false, // C1 侧边栏收起
      topbarCollapsed: false, // C2 顶栏收起
      sidebarPanelFold: false, // v2.6 R11 侧栏工具区整块折叠（false=展开）
      topbarCompact: true, // v2.5 R1 顶栏次级控件收进「⋯」（默认极简）
      mindmapStyle: 'mono', // v2.5 R6 脑图风格（mono/level/branch/board）
      diaryTemplate: null, // F1 日记模板；null → 渲染层 DEFAULT_DIARY_TPL 兜底
      // ---- v2.7.0 新增（17 需求 R3）：Object.assign 兜底即兼容旧配置，无需迁移 ----
      typePaths: { diary: '日记', note: '笔记', meeting: '会议' }, // 类型归档路径（相对当前库，用户可在类型工具列右键改）
    };
    let s = defaults;
    try {
      s = Object.assign(defaults, JSON.parse(fs.readFileSync(settingsFile(), 'utf-8')));
    } catch {}

    // 旧配置迁移 / 首次启动自动登记候选库
    if (!Array.isArray(s.libraries) || s.libraries.length === 0) {
      s.libraries = [];
      const seeds = [];
      // 便携版目录优先级最高：换机后解压即用
      for (const dir of portableLibraryDirs()) {
        if (!seeds.includes(dir)) seeds.push(dir);
      }
      if (s.excerptDir && fs.existsSync(s.excerptDir) && !seeds.includes(s.excerptDir)) {
        seeds.push(s.excerptDir);
      }
      for (const dir of DEFAULT_LIBRARY_DIRS) {
        if (fs.existsSync(dir) && !seeds.includes(dir)) seeds.push(dir);
      }
      seeds.forEach((dir, i) => {
        s.libraries.push({ id: 'lib-' + (i + 1), name: path.basename(path.dirname(dir)), path: dir });
      });
    }
    if (!s.activeLibraryId || !s.libraries.some((l) => l.id === s.activeLibraryId)) {
      s.activeLibraryId = s.libraries.length ? s.libraries[0].id : null;
    }
    return s;
  }

  let settings = loadSettings();

  function saveSettings() {
    try {
      fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
      fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
    } catch (err) {
      diag('设置保存失败: ' + err.message);
    }
  }
  saveSettings();

  // ---------- v2.4 F3/F4 无头模式：MCP stdio 服务 / CLI 指令 ----------
  // 必须放在 settings 初始化之后（payload 引用 settings/activeLib）；
  // 独立分支：不迁移 userData、不注册 GUI IPC、不建窗口。
  if (HEADLESS) {
    const payload = {
      version: app.getVersion(),
      activeLib,
      findLib,
      settings,
      exePath: process.execPath,
      diag,
      done: (code) => app.exit(Number(code) || 0), // CLI 执行完退出（MCP 模式不调用）
    };
    try {
      if (HEADLESS_MCP) require('./mcp-server').runMcp(payload);
      else require('./mcp-server').runCli(payload, process.argv.slice(2));
    } catch (err) {
      process.stderr.write('[glean] headless error: ' + ((err && err.stack) || err) + '\n');
      app.exit(1);
    }
    return;
  }

  // ---------- v2.2 #13 标题栏 overlay 配色（与 renderer.js THEMES 的 panel/text 一一对应）----------
  // 主进程无法 require 渲染层常量，故此处单点维护一份「theme id → { color, symbol }」映射；
  // 色值抄自 styles.css 各主题变量块的 `--panel`（与顶栏实际底色一致，避免控制钮色带留色差），
  // 符号色抄自 `--text`；渲染层切主题时经 app:titlebar-overlay 覆盖。
  const TITLEBAR_THEME = {
    paper:     { color: '#efece4', symbol: '#3a352c' },
    sepia:     { color: '#ece0c6', symbol: '#43382a' },
    green:     { color: '#dde7d9', symbol: '#30402f' },
    celadon:   { color: '#e0e9ea', symbol: '#2c3d40' },
    dark:      { color: '#292622', symbol: '#d8d2c4' },
    night:     { color: '#252b3d', symbol: '#cdd6ea' },
    ink:       { color: '#191919', symbol: '#e8e8e8' },
    songyan:   { color: '#333E48', symbol: '#D6ECF0' },
    sujuan:    { color: '#F5E4DA', symbol: '#425066' },
    gongqiang: { color: '#46363E', symbol: '#FFFDE8' },
    yuguo:     { color: '#E0EDEB', symbol: '#22403C' },
    dunhuang:  { color: '#4A372A', symbol: '#E8DCC5' },
    songci:    { color: '#C8DAD6', symbol: '#3A3A3A' },
    taoyao:    { color: '#F1DCDC', symbol: '#4A3038' },
    xinghan:   { color: '#232936', symbol: '#D0D8E0' },
    // ---- v2.3 A1 三色中性主题（06 §15.1.1 定稿：color=--panel、symbol=--text，id 与渲染层 THEMES 一致） ----
    mo:        { color: '#161616', symbol: '#EDEDED' }, // 墨 · OLED（panel #161616 / text #EDEDED）
    zhi:       { color: '#F7F7F6', symbol: '#1F1F1F' }, // 纸 · 纯白打印纸（panel #F7F7F6 / text #1F1F1F）
    yan:       { color: '#EBEAE7', symbol: '#262523' }, // 岩 · 柔灰（panel #EBEAE7 / text #262523）
  };
  const TITLEBAR_HEIGHT = 40; // 与顶栏视觉高度对齐（标题栏 overlay 色带高度）
  function titlebarOverlayFor(themeId) {
    let id = themeId;
    // 'auto' 或未知 id → 按系统深浅色回落到 paper / dark（与渲染层 effectiveTheme 同口径）
    if (id === 'auto' || !TITLEBAR_THEME[id]) id = nativeTheme.shouldUseDarkColors ? 'dark' : 'paper';
    return TITLEBAR_THEME[id] || TITLEBAR_THEME.paper;
  }

  // 渲染层未捕获异常回传（renderer.js 的 reportDiag 调用），与 bootstrap 的 diag 同一份日志文件
  ipcMain.handle('diag:append', (_e, kind, detail) => {
    diag('renderer ' + kind + ': ' + detail);
    return true;
  });

  ipcMain.handle('settings:get', () => settings);
  ipcMain.handle('settings:set', (_e, patch) => {
    Object.assign(settings, patch);
    saveSettings();
    return settings;
  });

  // ---------- v2.2 #13 标题栏 overlay 随主题 ----------
  // 渲染层切主题时下发 {color,symbolColor}；Win10 老版本无 setTitleBarOverlay → catch 静默降级
  // （系统标题栏保持不变，应用内主题照常切换）。参数校验只取字符串，防注入异常值。
  ipcMain.handle('app:titlebar-overlay', (_e, opts) => {
    try {
      if (win && !win.isDestroyed() && typeof win.setTitleBarOverlay === 'function' && opts) {
        win.setTitleBarOverlay({
          color: String(opts.color || ''),
          symbolColor: String(opts.symbolColor || ''),
          height: TITLEBAR_HEIGHT,
        });
        return true;
      }
    } catch (err) {
      diag('setTitleBarOverlay 失败（已降级为系统标题栏）: ' + (err && err.message));
    }
    return false;
  });

  // ---------- v2.2 #11 沉浸全屏 ----------
  // 盖任务栏的真全屏（与 #10 的 maximize 保留任务栏相区分）；F11 由 createWindow 的 before-input-event 拦截。
  // Esc 退出的「面板优先」判定在渲染层（主进程不知道弹层是否打开），渲染层仅在无面板且全屏态时回调本通道。
  ipcMain.handle('app:toggle-fullscreen', () => {
    try {
      if (win && !win.isDestroyed()) {
        win.setFullScreen(!win.isFullScreen());
        return !!win.isFullScreen();
      }
    } catch (err) {
      diag('setFullScreen 失败: ' + (err && err.message));
    }
    return false;
  });

  // ---------- v2.2 #7 阅读背景（§14.2 / D12）----------
  // 选图 → 复制进 userData/backgrounds/（防原文件移动/删除后失效）→ 返回应用内引用 + dataURL。
  // 传 existingPath 时只读回 dataURL（不弹对话框），供启动时恢复已保存背景。
  // 走 dataURL 而非 file://：CSP 未改（img-src 含 data:），file:// 兜底预案见 06 §14.7 D12。
  const BG_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif'];
  function bgDataUrl(abs) {
    const ext = path.extname(abs).slice(1).toLowerCase();
    const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
      : ext === 'svg' ? 'image/svg+xml' : 'image/' + (ext || 'png');
    return 'data:' + mime + ';base64,' + fs.readFileSync(abs).toString('base64');
  }
  ipcMain.handle('app:pick-background', async (_e, existingPath) => {
    try {
      // 分支 A：已有路径 → 只读回（启动恢复）
      if (typeof existingPath === 'string' && existingPath) {
        if (!fs.existsSync(existingPath)) return { ok: false, expired: true };
        return { ok: true, path: existingPath, name: path.basename(existingPath), size: fs.statSync(existingPath).size, dataUrl: bgDataUrl(existingPath), reused: true };
      }
      // 分支 B：弹对话框选图 → 复制进 userData/backgrounds/
      const res = await dialog.showOpenDialog(win, {
        title: '选择阅读背景图片',
        properties: ['openFile'],
        filters: [{ name: '图片', extensions: BG_EXTS }],
      });
      if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true };
      const src = res.filePaths[0];
      const dir = path.join(app.getPath('userData'), 'backgrounds');
      fs.mkdirSync(dir, { recursive: true });
      const dest = path.join(dir, 'bg' + path.extname(src).toLowerCase());
      fs.copyFileSync(src, dest);
      return { ok: true, path: dest, name: path.basename(src), size: fs.statSync(dest).size, dataUrl: bgDataUrl(dest) };
    } catch (err) {
      diag('选择阅读背景失败: ' + (err && err.message));
      return { ok: false, error: String(err && err.message) };
    }
  });

  // ---------- 模板 ----------
  ipcMain.handle('templates:list', () =>
    // v2.7 R3：带上 type（diary / note / meeting / ''），渲染层据此做类型归档与模板预选
    TEMPLATES.map((t) => ({ id: t.id, name: t.name, desc: t.desc, icon: t.icon, type: t.type || '' }))
  );

  // 由模板生成新文档：模板 body 里的占位符在此替换
  ipcMain.handle('file:createFromTemplate', (_e, parentRel, name, templateId, ensureDir) => {
    const lib = activeLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    const v = validateName(name);
    if (!v.ok) return v;
    const tpl = TEMPLATES.find((t) => t.id === templateId) || TEMPLATES[0];
    try {
      const dirAbs = safeJoin(lib.path, parentRel);
      // v2.7 R3：类型归档路径可能还没建目录。默认仍拒绝不存在的目录（保持既有失败路径语义），
      // 只有渲染层显式传 ensureDir（类型路径场景）时才按需递归创建。
      if (!fs.existsSync(dirAbs)) {
        if (!ensureDir) return { ok: false, error: '目标文件夹不存在' };
        fs.mkdirSync(dirAbs, { recursive: true });
      }
      const fileName = /\.(md|markdown)$/i.test(v.name) ? v.name : v.name + '.md';
      const abs = path.join(dirAbs, fileName);
      if (fs.existsSync(abs)) return { ok: false, error: '同名文件已存在' };
      const d = new Date();
      const p2 = (n) => String(n).padStart(2, '0');
      const date = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
      const time = p2(d.getHours()) + ':' + p2(d.getMinutes());
      const titleText = v.name.replace(/\.(md|markdown)$/i, '');
      const content = tpl.body
        .replace(/\{\{title\}\}/g, titleText)
        .replace(/\{\{date\}\}/g, date)
        .replace(/\{\{time\}\}/g, time);
      fs.writeFileSync(abs, content, 'utf-8');
      settings.lastTemplate = tpl.id;
      saveSettings();
      return { ok: true, rel: toRel(lib.path, abs), kind: 'file', templateId: tpl.id };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // ---------- 库管理 ----------
  function findLib(id) {
    return settings.libraries.find((l) => l.id === id) || null;
  }
  function activeLib() {
    return findLib(settings.activeLibraryId);
  }

  ipcMain.handle('library:list', () => ({
    libraries: settings.libraries.map((l) => ({
      id: l.id,
      name: l.name,
      path: l.path,
      exists: fs.existsSync(l.path),
    })),
    activeId: settings.activeLibraryId,
  }));

  ipcMain.handle('library:add', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: '选择一个文件夹作为文档库',
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
    const picked = res.filePaths[0];
    const dup = settings.libraries.find((l) => path.resolve(l.path) === path.resolve(picked));
    if (dup) {
      settings.activeLibraryId = dup.id;
      saveSettings();
      return { ok: true, activeId: dup.id, reused: true };
    }
    const lib = { id: 'lib-' + Date.now(), name: path.basename(picked) || picked, path: picked };
    settings.libraries.push(lib);
    settings.activeLibraryId = lib.id;
    saveSettings();
    return { ok: true, activeId: lib.id };
  });

  // 仅移除登记，不动磁盘文件
  ipcMain.handle('library:remove', (_e, id) => {
    settings.libraries = settings.libraries.filter((l) => l.id !== id);
    if (settings.activeLibraryId === id) {
      settings.activeLibraryId = settings.libraries.length ? settings.libraries[0].id : null;
    }
    saveSettings();
    return { activeId: settings.activeLibraryId };
  });

  ipcMain.handle('library:setActive', (_e, id) => {
    if (findLib(id)) {
      settings.activeLibraryId = id;
      saveSettings();
    }
    return { activeId: settings.activeLibraryId };
  });

  ipcMain.handle('library:rename', (_e, id, name) => {
    const lib = findLib(id);
    if (lib && String(name || '').trim()) {
      lib.name = String(name).trim();
      saveSettings();
    }
    return { ok: true };
  });

  // ---------- 路径安全 ----------
  function safeJoin(root, rel) {
    const base = path.resolve(root);
    const full = path.resolve(base, rel || '');
    if (full !== base && !full.startsWith(base + path.sep)) throw new Error('路径越界，已拒绝');
    return full;
  }
  function toRel(root, abs) {
    return path.relative(root, abs).split(path.sep).join('/');
  }

  // ---------- 摘抄元信息（仅 YYYY-MM-DD_篇名.md 具备） ----------
  function parseFileName(name) {
    const m = /^(\d{4}-\d{2}-\d{2})_(.+)\.md$/.exec(name);
    return m ? { date: m[1], title: m[2] } : null;
  }
  function parseAuthor(raw) {
    const m = /\*\*作者：\*\*\s*(.+)/.exec(raw.slice(0, 600));
    return m ? m[1].trim() : '';
  }
  // v2.2 #2：文档内「**标签：**」行解析（顿号/逗号/分号分隔多值），标签跟着文档走、跨库可用
  function parseTags(raw) {
    const m = /\*\*标签：\*\*\s*(.+)/.exec(raw.slice(0, 600));
    if (!m) return [];
    return m[1].split(/[、,，;；]/).map((t) => t.trim()).filter(Boolean).slice(0, 10);
  }
  function classifyType(author) {
    if (!author) return '';
    if (/[A-Za-z]/.test(author)) return '中外文学经典';
    if (/(奥地利|法国|美国|英国|爱尔兰|黎巴嫩|印度|德国|俄国|俄罗斯|意大利|西班牙|日本|挪威|丹麦|捷克|匈牙利|波兰|阿根廷|哥伦比亚)/.test(author)) {
      return '中外文学经典';
    }
    if (/[(（\[［〔][^()（）\[\]［］〔〕]*(唐|宋|元|明|清|战国|先秦|五代|南北朝|汉|魏|晋)/.test(author)) {
      return '古典诗词文赋';
    }
    if (/(唐宋八大家|北宋|南宋|唐代的|唐代|元代|明末|清末|战国|先秦|五代|南北朝|元曲|《诗经》)/.test(author)) {
      return '古典诗词文赋';
    }
    return '现代散文随笔';
  }

  // ---------- 目录树 ----------
  function scanTree(root, rel, depth) {
    const abs = rel ? path.join(root, rel) : root;
    let entries = [];
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      return [];
    }
    const dirs = [];
    const files = [];
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const childRel = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        dirs.push({
          kind: 'dir',
          name: e.name,
          rel: childRel,
          children: depth < MAX_SCAN_DEPTH ? scanTree(root, childRel, depth + 1) : [],
        });
      } else if (/\.(md|markdown)$/i.test(e.name)) {
        let stat = { size: 0, mtimeMs: 0 };
        try {
          stat = fs.statSync(path.join(abs, e.name));
        } catch {}
        const meta = parseFileName(e.name);
        files.push({
          kind: 'file',
          name: e.name,
          rel: childRel,
          size: stat.size,
          mtime: stat.mtimeMs,
          date: meta ? meta.date : '',
          title: meta ? meta.title : e.name.replace(/\.(md|markdown)$/i, ''),
        });
      }
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
    files.sort((a, b) => {
      if (a.date && b.date) return a.date < b.date ? 1 : -1;
      if (!!a.date !== !!b.date) return a.date ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh');
    });
    return dirs.concat(files);
  }

  function flatten(nodes, out, dirRel) {
    for (const n of nodes) {
      if (n.kind === 'file') out.push(Object.assign({}, n, { dirRel }));
      else flatten(n.children, out, n.rel);
    }
    return out;
  }

  ipcMain.handle('tree:list', () => {
    const lib = activeLib();
    if (!lib || !fs.existsSync(lib.path)) {
      return { library: lib ? { id: lib.id, name: lib.name, path: lib.path, exists: false } : null, tree: [], flat: [] };
    }
    setupWatch(lib.path);
    const tree = scanTree(lib.path, '', 0);
    return { library: Object.assign({}, lib, { exists: true }), tree, flat: flatten(tree, [], '') };
  });

  // 列表模式：递归收集当前库全部 md，并附加作者/类型元信息
  ipcMain.handle('excerpts:list', () => {
    const lib = activeLib();
    if (!lib || !fs.existsSync(lib.path)) return { dir: null, items: [] };
    const flat = flatten(scanTree(lib.path, '', 0), [], '');
    const items = flat.map((f) => {
      let author = '';
      let tags = [];
      try {
        const raw = fs.readFileSync(safeJoin(lib.path, f.rel), 'utf-8');
        author = parseAuthor(raw);
        tags = parseTags(raw);
      } catch {}
      return {
        file: f.rel,
        name: f.name,
        dirRel: f.dirRel,
        date: f.date,
        title: f.title,
        author,
        tags, // v2.2 #2 新增（只增不破）：文档「标签：」行多值
        // type 优先级：文档标签行 > 文件名覆盖表 > 作者自动分类（无作者行 type='' → 渲染层归「未分类」）
        type: tags.length ? tags[0] : (TYPE_OVERRIDES[f.name] || classifyType(author)),
      };
    });
    items.sort((a, b) => {
      if (a.date && b.date) return a.date < b.date ? 1 : -1;
      if (!!a.date !== !!b.date) return a.date ? -1 : 1;
      return a.file.localeCompare(b.file, 'zh');
    });
    return { dir: lib.path, items };
  });

  // ---------- 文件读写 ----------
  let hlBlockCount = 0; // R10 限流计数（每篇 parse 前重置；>80 块回落纯文本）
  function renderMarkdown(raw) {
    hlBlockCount = 0;
    try {
      const { marked } = require('marked');
      // v2.5 R10：代码块语法高亮（highlight.js common 48 语言，CJS 主进程直用）。
      // 挂在 renderer.code 一处 → 阅读/预览/导出 HTML/PDF 四链路同时生效；识别失败回落纯文本不报错。
      let hljs = null;
      try { hljs = require('highlight.js/lib/common'); } catch {}
      const escHl = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      // v2.4 F1：[[wiki 链接]] → <a class="wikilink">。自定义 inline token（比正则替换 html 可靠，
      // 代码块/行内代码内不误伤）；跳转由渲染层解析库内文件。
      marked.use({
        extensions: [{
          name: 'wikilink',
          level: 'inline',
          start(src) { const i = src.indexOf('[['); return i < 0 ? undefined : i; },
          tokenizer(src) {
            const m = /^\[\[([^\]\n]+)\]\]/.exec(src);
            if (m) return { type: 'wikilink', raw: m[0], target: m[1].trim() };
          },
          renderer(token) {
            const t = String(token.target || '')
              .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
            return '<a class="wikilink" href="#" data-wikilink="' + t + '">' + t + '</a>';
          },
        }],
        renderer: hljs ? {
          // marked 12 传 token 对象；兼容旧字符串签名
          code(token) {
            const t = typeof token === 'string' ? { text: token, lang: arguments[1] } : (token || {});
            const text = String(t.text || '');
            const lang = String(t.lang || '').trim().split(/\s+/)[0].toLowerCase();
            hlBlockCount++;
            if (hlBlockCount > 80) return '<pre><code>' + escHl(text) + '</code></pre>';
            try {
              if (lang && hljs.getLanguage(lang)) {
                return '<pre><code class="hljs language-' + lang + '">' +
                  hljs.highlight(text, { language: lang, ignoreIllegals: true }).value + '</code></pre>';
              }
              if (text.length > 80) {
                const r = hljs.highlightAuto(text);
                if (r.language && r.relevance >= 5) {
                  return '<pre><code class="hljs language-' + r.language + '">' + r.value + '</code></pre>';
                }
              }
            } catch {}
            return '<pre><code>' + escHl(text) + '</code></pre>';
          },
        } : undefined,
      });
      return marked.parse(raw, { breaks: false, gfm: true });
    } catch {
      return '<pre>' + raw.replace(/</g, '&lt;') + '</pre>';
    }
  }

  ipcMain.handle('file:read', (_e, rel) => {
    const lib = activeLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    let abs;
    try {
      abs = safeJoin(lib.path, rel);
    } catch (err) {
      return { ok: false, error: err.message };
    }
    if (!fs.existsSync(abs)) return { ok: false, error: '文件不存在' };
    const raw = fs.readFileSync(abs, 'utf-8');
    return { ok: true, raw, html: renderMarkdown(raw), mtime: fs.statSync(abs).mtimeMs, rel };
  });

  // v2.2 #8 编辑预览：入参 {content} → { ok, html }；渲染配置与 file:read 同源（marked breaks:false, gfm:true）
  ipcMain.handle('file:preview', (_e, args) => {
    const content = args && typeof args === 'object' ? String(args.content == null ? '' : args.content) : String(args == null ? '' : args);
    return { ok: true, html: renderMarkdown(content) };
  });

  ipcMain.handle('file:write', (_e, rel, content) => {
    const lib = activeLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    try {
      const abs = safeJoin(lib.path, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, String(content == null ? '' : content), 'utf-8');
      return { ok: true, mtime: fs.statSync(abs).mtimeMs };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  function validateName(name) {
    const n = String(name || '').trim();
    if (!n) return { ok: false, error: '名称不能为空' };
    if (/[\\/:*?"<>|]/.test(n)) return { ok: false, error: '名称不能含 \\ / : * ? " < > |' };
    if (n === '.' || n === '..') return { ok: false, error: '名称不合法' };
    return { ok: true, name: n };
  }

  ipcMain.handle('file:create', (_e, parentRel, name, kind) => {
    const lib = activeLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    const v = validateName(name);
    if (!v.ok) return v;
    try {
      const dirAbs = safeJoin(lib.path, parentRel);
      if (!fs.existsSync(dirAbs)) return { ok: false, error: '目标文件夹不存在' };
      if (kind === 'dir') {
        const abs = path.join(dirAbs, v.name);
        if (fs.existsSync(abs)) return { ok: false, error: '同名文件夹已存在' };
        fs.mkdirSync(abs);
        return { ok: true, rel: toRel(lib.path, abs), kind: 'dir' };
      }
      const fileName = /\.(md|markdown)$/i.test(v.name) ? v.name : v.name + '.md';
      const abs = path.join(dirAbs, fileName);
      if (fs.existsSync(abs)) return { ok: false, error: '同名文件已存在' };
      const d = new Date();
      const p2 = (n) => String(n).padStart(2, '0');
      const stamp =
        d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
      const titleText = v.name.replace(/\.(md|markdown)$/i, '');
      fs.writeFileSync(abs, '# ' + titleText + '\n\n**创建日期：** ' + stamp + '\n\n---\n\n', 'utf-8');
      return { ok: true, rel: toRel(lib.path, abs), kind: 'file' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // ---------- v2.4 F1 日记本：按日期确保存在（无则用模板创建） ----------
  // 存储约定：日记/YYYY/YYYY-MM/YYYY-MM-DD.md —— 普通文件，云同步/图床/导出零成本复用。
  ipcMain.handle('diary:ensure', (_e, dateISO, template) => {
    const lib = activeLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateISO || ''));
    if (!m) return { ok: false, error: '日期不合法' };
    try {
      const rel = '日记/' + m[1] + '/' + m[1] + '-' + m[2] + '/' + dateISO + '.md';
      const abs = safeJoin(lib.path, rel);
      if (!fs.existsSync(abs)) {
        const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        const wd = '日一二三四五六'[d.getDay()];
        const content = String(template == null ? '' : template)
          .replace(/\{\{date\}\}/g, dateISO)
          .replace(/\{\{weekday\}\}/g, '周' + wd);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content, 'utf-8');
      }
      return { ok: true, rel };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('file:rename', (_e, rel, newName) => {
    const lib = activeLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    const v = validateName(newName);
    if (!v.ok) return v;
    try {
      const abs = safeJoin(lib.path, rel);
      if (!fs.existsSync(abs)) return { ok: false, error: '条目不存在' };
      const isDir = fs.statSync(abs).isDirectory();
      let target = v.name;
      if (!isDir && !/\.(md|markdown)$/i.test(target)) target += '.md';
      const destAbs = path.join(path.dirname(abs), target);
      if (fs.existsSync(destAbs) && path.resolve(destAbs) !== path.resolve(abs)) {
        return { ok: false, error: '同名条目已存在' };
      }
      fs.renameSync(abs, destAbs);
      return { ok: true, rel: toRel(lib.path, destAbs) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // 删除进系统回收站，不做不可逆删除
  ipcMain.handle('file:delete', async (_e, rel) => {
    const lib = activeLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    try {
      const abs = safeJoin(lib.path, rel);
      if (!fs.existsSync(abs)) return { ok: false, error: '条目不存在' };
      await shell.trashItem(abs);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('file:move', (_e, srcRel, destDirRel) => {
    const lib = activeLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    try {
      const srcAbs = safeJoin(lib.path, srcRel);
      const destDirAbs = safeJoin(lib.path, destDirRel || '');
      if (!fs.existsSync(srcAbs)) return { ok: false, error: '源条目不存在' };
      if (!fs.existsSync(destDirAbs)) return { ok: false, error: '目标文件夹不存在' };
      const destAbs = path.join(destDirAbs, path.basename(srcAbs));
      if (path.resolve(destAbs) === path.resolve(srcAbs)) return { ok: true, rel: srcRel, unchanged: true };
      if (fs.existsSync(destAbs)) return { ok: false, error: '目标位置已有同名条目' };
      if (fs.statSync(srcAbs).isDirectory() && destAbs.startsWith(srcAbs + path.sep)) {
        return { ok: false, error: '不能移动到自身子目录' };
      }
      fs.renameSync(srcAbs, destAbs);
      return { ok: true, rel: toRel(lib.path, destAbs) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // ---------- 导出 ----------
  // D5（02 §5）：HTML 导出支持渲染层传入用户当前正文字体栈（文本内联，不嵌字体文件）；
  // PDF 走离屏窗口，随包 woff2 不在其加载上下文，固定用系统字体栈（本常量默认值）
  const EXPORT_FONT_FALLBACK = 'Georgia,"Songti SC","SimSun","Microsoft YaHei",serif';
  function sanitizeFontFamily(v) {
    // 只放行 CSS 字体栈合法字符，阻断注入（该值拼进 <style>）；空缺时回落系统栈
    if (v === undefined || v === null) return null;
    const s = String(v).replace(/[<>{};@/\\]/g, '').trim();
    return s || null;
  }
  function exportCss(fontFamily) {
    return EXPORT_CSS.replace(
      /font-family:[^;]+;/,
      'font-family:' + (fontFamily || EXPORT_FONT_FALLBACK) + ';'
    );
  }
  const EXPORT_CSS = [
    'body{margin:0;background:#f7f5f0;color:#3a352c;font-family:Georgia,"Songti SC","SimSun","Microsoft YaHei",serif;}',
    'article{max-width:720px;margin:0 auto;padding:56px 48px 96px;}',
    'h1{font-size:26px;margin:0 0 8px;}',
    'h2{font-size:19px;margin:36px 0 14px;padding-bottom:8px;border-bottom:1px solid #ddd8cc;}',
    'p,li{font-size:16px;line-height:2;margin:12px 0;}',
    'blockquote{margin:16px 0;padding:4px 20px;border-left:3px solid #9a6b3f;background:rgba(154,107,63,.06);}',
    'strong{color:#9a6b3f;}',
    'hr{border:none;border-top:1px solid #ddd8cc;margin:32px 0;}',
    'code{background:#efece4;padding:2px 6px;border-radius:4px;font-size:14px;}',
    'table{border-collapse:collapse;}th,td{border:1px solid #ddd8cc;padding:6px 10px;}',
    // v2.5 R10：导出物代码高亮（亮色定值，与阅读端亮色组一致）
    'pre{background:#f0eee8;border:1px solid #ddd8cc;border-radius:8px;padding:12px 14px;overflow-x:auto;}',
    'pre code{background:transparent;padding:0;font-size:13px;}',
    '.hljs-keyword,.hljs-literal{color:#a626a4;}',
    '.hljs-string{color:#50a14f;}',
    '.hljs-comment,.hljs-quote{color:#6c7178;}',
    '.hljs-number{color:#b76b01;}',
    '.hljs-title,.hljs-title.function_{color:#4078f2;}',
    '.hljs-tag,.hljs-name,.hljs-section{color:#e45649;}',
    '.hljs-attr,.hljs-attribute,.hljs-variable{color:#986801;}',
    '.hljs-type,.hljs-built_in,.hljs-title.class_{color:#c18401;}',
  ].join('');

  ipcMain.handle('export:html', async (_e, rel, fontFamily) => {
    const lib = activeLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    try {
      const abs = safeJoin(lib.path, rel);
      const raw = fs.readFileSync(abs, 'utf-8');
      const base = path.basename(abs).replace(/\.(md|markdown)$/i, '');
      const res = await dialog.showSaveDialog(win, {
        title: '导出为 HTML',
        defaultPath: base + '.html',
        filters: [{ name: 'HTML', extensions: ['html'] }],
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      // D5：传入了用户当前字体栈就用它（离线打开仍像样），否则回落系统字体栈
      const doc =
        '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<title>' +
        base +
        '</title>\n<style>' +
        exportCss(sanitizeFontFamily(fontFamily)) +
        '</style>\n</head>\n<body>\n<article>\n' +
        renderMarkdown(raw) +
        '\n</article>\n</body>\n</html>\n';
      fs.writeFileSync(res.filePath, doc, 'utf-8');
      return { ok: true, path: res.filePath };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // v2.5 R5：脑图导出（SVG 文本直写；PNG 收 dataURL base64）
  ipcMain.handle('export:mindmap', async (_e, payload) => {
    const p = payload || {};
    try {
      const filters = p.kind === 'png'
        ? [{ name: 'PNG', extensions: ['png'] }]
        : [{ name: 'SVG', extensions: ['svg'] }];
      const res = await dialog.showSaveDialog(win, {
        title: '导出脑图',
        defaultPath: p.defaultName || '脑图.' + (p.kind === 'png' ? 'png' : 'svg'),
        filters,
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      if (p.kind === 'png') {
        fs.writeFileSync(res.filePath, Buffer.from(String(p.base64 || ''), 'base64'));
      } else {
        fs.writeFileSync(res.filePath, String(p.content || ''), 'utf-8');
      }
      return { ok: true, path: res.filePath };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('export:pdf', async (_e, rel) => {
    const lib = activeLib();
    if (!lib) return { ok: false, error: '未选择文档库' };
    try {
      const abs = safeJoin(lib.path, rel);
      const raw = fs.readFileSync(abs, 'utf-8');
      const base = path.basename(abs).replace(/\.(md|markdown)$/i, '');
      const res = await dialog.showSaveDialog(win, {
        title: '导出为 PDF',
        defaultPath: base + '.pdf',
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      const html =
        '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>' +
        EXPORT_CSS +
        '</style></head><body><article>' +
        renderMarkdown(raw) +
        '</article></body></html>';
      const tmpFile = path.join(app.getPath('temp'), 'excerpt-export-' + Date.now() + '.html');
      fs.writeFileSync(tmpFile, html, 'utf-8');
      const printer = new BrowserWindow({
        show: false,
        webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false },
      });
      await printer.loadFile(tmpFile);
      const data = await printer.webContents.printToPDF({ printBackground: true, pageSize: 'A4' });
      printer.destroy();
      try {
        fs.unlinkSync(tmpFile);
      } catch {}
      fs.writeFileSync(res.filePath, data);
      return { ok: true, path: res.filePath };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // ---------- 全文搜索 ----------
  ipcMain.handle('excerpts:search', (_e, kw) => {
    const lib = activeLib();
    const k = String(kw || '').trim().toLowerCase();
    if (!lib || !k || !fs.existsSync(lib.path)) return [];
    const out = [];
    for (const f of flatten(scanTree(lib.path, '', 0), [], '')) {
      let raw = '';
      try {
        raw = fs.readFileSync(safeJoin(lib.path, f.rel), 'utf-8');
      } catch {
        continue;
      }
      const idx = raw.toLowerCase().indexOf(k);
      if (idx >= 0) {
        const start = Math.max(0, idx - 30);
        out.push({
          file: f.rel,
          title: f.title,
          date: f.date,
          snippet: raw.slice(start, idx + k.length + 60).replace(/\s+/g, ' ').trim(),
        });
        if (out.length >= 40) break;
      }
    }
    return out;
  });

  // ---------- 目录监听：外部新增/修改自动刷新 ----------
  let watcher = null;
  let watchDir = null;
  let changeTimer = null;

  function notifyChange() {
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => {
      if (win && !win.isDestroyed()) win.webContents.send('excerpts:changed');
    }, 900);
  }

  function setupWatch(dir) {
    if (watchDir === dir) return;
    if (watcher) {
      try {
        watcher.close();
      } catch {}
      watcher = null;
      watchDir = null;
    }
    try {
      watcher = fs.watch(dir, { recursive: true }, notifyChange);
      watchDir = dir;
    } catch {
      try {
        watcher = fs.watch(dir, notifyChange);
        watchDir = dir;
      } catch {}
    }
  }

  // ---------- 窗口 ----------
  function createWindow() {
    diag('createWindow 进入');
    // v2.2 #5：图标存在即挂（开发/便携版窗口图标；打包 exe 图标走 build.win.icon）
    const iconPath = path.join(__dirname, 'build', 'icon.ico');
    // v2.2 #13：顶栏随主题——去掉系统标题栏，改用 titleBarOverlay（Web 内容铺满窗口，
    // 窗口控制钮由系统绘制在右上角，配色初值取当前主题；详见 styles.css #topbar 的 drag/no-drag 与右内边距）
    const tb = titlebarOverlayFor(settings.theme);
    win = new BrowserWindow({
      width: 1200,
      height: 800,
      minWidth: 900,
      minHeight: 600,
      title: 'Glean · 拾穗',
      backgroundColor: '#f7f5f0',
      show: false, // 先不显示，等 ready-to-show 再显示，避免白屏闪烁
      autoHideMenuBar: true, // v2.2 #4：原生菜单栏整行去掉（功能顶栏都有，无功能损失）
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: tb.color, symbolColor: tb.symbol, height: TITLEBAR_HEIGHT },
      ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    try { if (process.platform === 'win32' && typeof win.removeMenu === 'function') win.removeMenu(); } catch {}
    // v2.2 #10：启动即最大化——保留任务栏与窗口控制按钮（非 setFullScreen 真全屏）；
    // 在 ready-to-show 的 show() 之前调用，窗口呈现出来即为最大化状态。包 try/catch 防影响启动链路。
    try { if (typeof win.maximize === 'function') win.maximize(); } catch {}
    // v2.2 #11：F11 拦在最前（before-input-event），切真全屏（盖任务栏）；到不了渲染层故不会与其他键位冲突
    try {
      win.webContents.on('before-input-event', (e, input) => {
        if (input && input.type === 'keyDown' && input.key === 'F11') {
          e.preventDefault();
          win.setFullScreen(!win.isFullScreen());
        }
      });
    } catch {}
    // 全屏态变化推给渲染层（按 F11 / Esc / 按钮走的是同一条 setFullScreen，事件是唯一可信状态源）
    win.on('enter-full-screen', () => { try { win.webContents.send('app:fullscreen-changed', true); } catch {} });
    win.on('leave-full-screen', () => { try { win.webContents.send('app:fullscreen-changed', false); } catch {} });
    diag('BrowserWindow 已构造');

    // 窗口生命周期埋点：这几条是排查「打不开」的关键依据
    win.once('ready-to-show', () => {
      diag('ready-to-show 触发，执行 show()');
      win.show();
      diag('窗口已显示, visible=' + win.isVisible());
    });
    win.webContents.on('did-finish-load', () => diag('页面加载完成 did-finish-load'));
    win.webContents.on('did-fail-load', (_e, code, desc, url) =>
      diag('页面加载失败 did-fail-load: ' + code + ' ' + desc + ' ' + url));
    win.webContents.on('render-process-gone', (_e, details) =>
      diag('渲染进程异常退出 render-process-gone: ' + JSON.stringify(details)));
    win.webContents.on('preload-error', (_e, p, err) =>
      diag('preload 出错: ' + p + ' → ' + (err && err.message)));
    win.webContents.on('console-message', (_e, level, message, line, source) => {
      if (level >= 2) diag('渲染层 console(level=' + level + '): ' + message + ' @' + source + ':' + line);
    });
    win.on('unresponsive', () => diag('窗口无响应 unresponsive'));
    win.on('closed', () => {
      diag('窗口已关闭');
      win = null;
    });

    win.loadFile('index.html').catch((err) => diag('loadFile 抛错: ' + (err && err.message)));

    app.on('second-instance', (_e, argv) => {
      if (win) {
        if (win.isMinimized()) win.restore();
        win.focus();
        // v2.4 F4 CLI open：第二个实例带 --open-rel → 转发给 GUI 定位打开
        const i = (argv || []).indexOf('--open-rel');
        if (i >= 0 && argv[i + 1]) {
          try { win.webContents.send('app:open-rel', String(argv[i + 1])); } catch {}
        }
      }
    });

    if (process.env.EXCERPT_DEBUG) {
      win.webContents.on('did-finish-load', () => {
        setTimeout(() => {
          win.webContents
            .executeJavaScript(
              'JSON.stringify({nodes: document.querySelectorAll("#tree .node").length, reading: document.getElementById("content").innerText.length})'
            )
            .then((s) => diag('[debug] DOM: ' + s))
            .catch((err) => diag('[debug] DOM 读取失败: ' + err.message));
        }, 2000);
      });
    }
  }

  // ---------- v2.4 F4：CLI / MCP 入口 shim（写进 exe 同目录，MCP 客户端与命令行直接引用） ----------
  // ELECTRON_RUN_AS_NODE 必须在进程启动前设置，只能靠 cmd shim 承担；portable 目录可写，失败静默。
  function createCliShims() {
    try {
      const exeDir = path.dirname(process.execPath);
      if (process.execPath.endsWith('electron.exe')) return; // 开发态不生成
      const shims = [
        ['glean-mcp.cmd', '@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"%~dp0Glean.exe" --glean-mcp %*\r\n'],
        ['glean.cmd', '@echo off\r\n"%~dp0Glean.exe" --glean-cli %*\r\n'],
      ];
      for (const [name, content] of shims) {
        const p = path.join(exeDir, name);
        if (!fs.existsSync(p)) fs.writeFileSync(p, content, 'utf-8');
      }
      diag('CLI shim 已就绪（glean.cmd / glean-mcp.cmd）');
    } catch (err) {
      diag('CLI shim 生成失败（不影响 GUI）: ' + err.message);
    }
  }

  app.whenReady().then(() => {
    diag('app ready');
    createWindow();
    diag('createWindow 调用返回, 当前窗口数=' + BrowserWindow.getAllWindows().length);
    createCliShims();
    // v2.4 F4：CLI `glean open` → GUI 首启带 --open-rel，加载完成后定位打开
    const openRelIdx = process.argv.indexOf('--open-rel');
    if (openRelIdx >= 0 && process.argv[openRelIdx + 1] && win) {
      const relArg = String(process.argv[openRelIdx + 1]);
      win.webContents.once('did-finish-load', () => {
        try { win.webContents.send('app:open-rel', relArg); } catch {}
      });
    }
    const lib = activeLib();
    if (lib && fs.existsSync(lib.path)) setupWatch(lib.path);

    // ---------- v2.0.0 图床与文档同步（sync/ 模块，§1.3） ----------
    // 挂载在 whenReady 之后：同步组件加载不阻塞窗口创建；
    // 凭据只进主进程内存（safeStorage 加密落盘，明文绝不回渲染层 §3.4）
    try {
      require('./sync/index').register(ipcMain, {
        userDataDir: () => app.getPath('userData'),
        safeStorage,
        activeLib,
        findLib,
        settingsLibraries: () => settings.libraries,
        safeJoin,
        validateName,
        toRel,
        trash: (abs) => shell.trashItem(abs),
        diag,
      });
      diag('sync 模块已挂载（12 通道）');
    } catch (err) {
      diag('sync 模块挂载失败（同步/图床功能不可用）: ' + (err && err.message));
    }

    // ---------- v2.7.0 编辑器 AI（ai/ 模块，17 需求 R2） ----------
    // 与 sync 同口径：ApiKey 只进主进程并 safeStorage 加密落盘，明文绝不回传渲染层。
    // 请求由主进程代理（渲染层不带 key），SSE 流式经 ai:stream 事件回推。
    try {
      require('./ai/index').createAi({
        userDataDir: () => app.getPath('userData'),
        safeStorage,
        getWindow: () => win,
        diag,
      }).register(ipcMain);
      diag('ai 模块已挂载（5 通道）');
    } catch (err) {
      diag('ai 模块挂载失败（AI 功能不可用）: ' + (err && err.message));
    }

    // v2.2：userData 迁移回退等通知推给渲染层 toast（渲染层监听 window.api.onAppNotice）
    if (win && userDataNotice) {
      try { win.webContents.send('app:notice', userDataNotice); } catch {}
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
