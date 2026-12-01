'use strict';
/* ==================================================================
   v2.13 M1.5：无头入口引导（ai/host-boot.js）
   —— Glean 作为 MCP stdio 服务端 / CLI 的「纯 Node」启动引导。

   为什么需要它（根因，实测见 M1.4 报告 §六）：
     1) Windows 完整 Electron 主进程没有 stdin 控制台 → stdio MCP 根本无法工作；
     2) 唯一可行姿势是 ELECTRON_RUN_AS_NODE=1（此时 Electron 退化为纯 Node，stdin 可用）；
     3) 但该模式下 require('electron') 不可用 —— dev 态解析到 node_modules/electron（返回字符串），
        打包态直接 throw「Cannot find module 'electron'」。而 main.js 顶部第一行就 destructure electron
        API 并在 L18 调用 app.disableHardwareAcceleration() → 无头启动必崩。

   因此：无头分流必须发生在「接触 Electron 之前」（见 main.js 顶层），且本文件
       **全文不得 require('electron')**（写进门禁断言），只依赖 fs / os / path / child_process（无）。

   与 main.js 同源、不许两份实现：
     - MCP_KNOWN_TOOLS / normalizeMcpServer 从 main.js **搬入本文件**，main.js 反向 require 本模块。
     - loadSettings 的 defaults / 库种子 / mcpServer 归一 与 main.js 逐条对齐（凡纯 fs 的照抄；
       凡依赖 app.getPath 的换成本文件的 userData 推导）。
   ⚠️ 维护提醒：main.js 的 loadSettings defaults 变更时，本文件 defaults 需同步（两处都要动）。
   ================================================================== */
const fs = require('fs');
const os = require('os');
const path = require('path');

// ---------- 工具真源（自 main.js 原样搬入；main.js 反向引用本模块） ----------
// tools/glean-tools.js 的 toolDefs() 是唯一工具真源；此处只留一份「已知工具名」用于配置归一/白名单校验。
// v3.86.0（需求池 #3 补充候选收尾）：+append_section（写工具第二只，与 append_diary 同挂 allowAppend 总闸）。
const MCP_KNOWN_TOOLS = ['list_docs', 'search_notes', 'read_note', 'recent_notes', 'list_diary', 'append_diary', 'append_section'];

/**
 * mcpServer 设置节归一（Object.assign 浅合并会整体替换默认对象 → 缺字段须逐项补齐）。
 *   - 缺对象 / 非对象 → 用默认值重建（exposed=true, autoShim=true, allowAppend=true, toolAllow=全 7）
 *   - 布尔字段缺省/非布尔 → 取默认 true（fail-open，兼容存量）
 *   - toolAllow 非数组 → 取默认全 7 项；数组元素过滤成已知工具名并去重
 *     （过滤后为空数组「保留为空」＝用户主动全关，不回填 7 —— 与 §6.1 语义一致）
 */
function normalizeMcpServer(raw) {
  const defAllow = MCP_KNOWN_TOOLS.slice();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { exposed: true, autoShim: true, toolAllow: defAllow, allowAppend: true };
  }
  const bool = (v, d) => (typeof v === 'boolean' ? v : d);
  const allow = Array.isArray(raw.toolAllow)
    ? [...new Set(raw.toolAllow.map((n) => String(n)).filter((n) => MCP_KNOWN_TOOLS.includes(n)))]
    : defAllow;
  return {
    exposed: bool(raw.exposed, true),
    autoShim: bool(raw.autoShim, true),
    toolAllow: allow,
    allowAppend: bool(raw.allowAppend, true),
  };
}

// ---------- 纯 fs 常量（自 main.js 照抄） ----------
const PORTABLE_SUBDIRS = ['outputs'];
// 首次启动自动登记为「库」的候选目录（与原 main.js 同表；机器相关但行为一致）
const DEFAULT_LIBRARY_DIRS = [
  'D:\\project\\文本摘抄\\outputs',
  'C:\\Users\\71941\\WorkBuddy\\文本摘抄\\outputs',
];

// 诊断日志：与 main.js 同文件（app.getPath('temp') === os.tmpdir()），加 [boot] 前缀区分
function diag(msg) {
  try {
    fs.appendFileSync(path.join(os.tmpdir(), 'excerpt-reader-diag.log'),
      new Date().toISOString() + ' [boot] ' + msg + '\n');
  } catch { /* 诊断失败不影响主流程 */ }
}

function readVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf-8')).version || '0.0.0';
  } catch { return '0.0.0'; }
}

/**
 * userData 目录推导（**复刻 main.js 的迁移结果，不是新逻辑**）。
 * main.js 的迁移只在 GUI 下跑；无头态不能 app.getPath，只能「读」迁移后的落点：
 *   - %APPDATA%\Glean 有数据 → 用它（GUI 已迁移 / 全新安装后用过）
 *   - 否则 %APPDATA%\摘抄集 有数据 → 用它（GUI 从未跑过，或迁移失败 setPath 回退，main.js L355/L365 同口径）
 *   - 都没有 → 默认 %APPDATA%\Glean（全新安装）
 * ⚠️ 漏了这条 → legacy 用户拿到「零工具 + 无绑定库」的静默错误。
 */
function resolveUserDataDir() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const primary = path.join(appData, 'Glean');   // = productName（Electron 默认 userData）
  const legacy = path.join(appData, '摘抄集');    // 改名前的旧目录（main.js L355 同口径）
  // v2.9 P1：与 main.js L351 同一份 DATA_MARKERS（含 glean.db；漏了则「只有 db 的旧目录」整场被跳过）
  const DATA_MARKERS = ['settings.json', 'sync-config.json', 'sync-state.json', 'glean.db'];
  const hasAny = (dir) => DATA_MARKERS.some((n) => fs.existsSync(path.join(dir, n)));
  if (hasAny(primary)) return primary;
  if (hasAny(legacy)) { diag('userData 采用旧目录（GUI 未迁移 / 迁移回退）: ' + legacy); return legacy; }
  return primary;
}

/** 便携版 exe 同级的 outputs/ 目录（main.js portableLibraryDirs 同口径，app.getPath('exe')→process.execPath） */
function portableLibraryDirs() {
  const found = [];
  try {
    const exeDir = path.dirname(process.execPath);
    for (const name of PORTABLE_SUBDIRS) {
      const dir = path.join(exeDir, name);
      try { if (fs.statSync(dir).isDirectory()) found.push(dir); } catch { /* 不存在 */ }
    }
  } catch { /* 忽略 */ }
  return found;
}

/** 读 settings.json + 默认值兜底 + 库种子 + mcpServer 归一（与 main.js loadSettings 逐条对齐；**只读不落盘**） */
function loadSettings(userDataDir) {
  const settingsFile = path.join(userDataDir, 'settings.json');
  const defaults = {
    theme: 'auto', fontSize: 16, lineHeight: 2, mode: 'preview', sidebarView: 'tree', syntaxHelp: true,
    lastTemplate: 'blank', libraries: [], activeLibraryId: null, lastFile: null, scroll: {}, excerptDir: null,
    fontBody: null, readerMode: 'scroll', columns: 1, paperCenter: null, contentWidth: null, typewriter: false,
    zen: false, panelSections: { theme: true, font: true, reader: true, bg: true }, tagSelection: {},
    readingBg: { path: null, enabled: false, opacity: 12, blur: 0 }, previewOn: false, fullscreenHintShown: false,
    reducedMotion: false, syncDialogTab: 'github', sidebarCollapsed: false, topbarCollapsed: false,
    topbarCompact: true, mindmapStyle: 'mono', diaryTemplate: null,
    typePaths: { diary: '日记', note: '笔记', meeting: '会议', todo: '待办' },
    todoFilter: 'all', todoCollapsedRels: [], fxLevel: 'standard', aiPaneState: 'expanded', aiPaneW: 380,
    mcpServer: {
      exposed: true, autoShim: true,
      toolAllow: ['list_docs', 'search_notes', 'read_note', 'recent_notes', 'list_diary', 'append_diary', 'append_section'],
      allowAppend: true,
    },
  };
  let s = defaults;
  try { s = Object.assign(defaults, JSON.parse(fs.readFileSync(settingsFile, 'utf-8'))); } catch { /* 首次使用 → 默认 */ }

  // 旧配置迁移 / 首次启动自动登记候选库（与 main.js L455-471 同口径；无头态不落盘）
  if (!Array.isArray(s.libraries) || s.libraries.length === 0) {
    s.libraries = [];
    const seeds = [];
    for (const dir of portableLibraryDirs()) { if (!seeds.includes(dir)) seeds.push(dir); }
    if (s.excerptDir && fs.existsSync(s.excerptDir) && !seeds.includes(s.excerptDir)) seeds.push(s.excerptDir);
    for (const dir of DEFAULT_LIBRARY_DIRS) { if (fs.existsSync(dir) && !seeds.includes(dir)) seeds.push(dir); }
    seeds.forEach((dir, i) => {
      s.libraries.push({ id: 'lib-' + (i + 1), name: path.basename(path.dirname(dir)), path: dir });
    });
  }
  if (!s.activeLibraryId || !s.libraries.some((l) => l.id === s.activeLibraryId)) {
    s.activeLibraryId = s.libraries.length ? s.libraries[0].id : null;
  }
  s.mcpServer = normalizeMcpServer(s.mcpServer);
  return s;
}

/**
 * 无头入口：由 main.js 顶层（接触 Electron 之前）调用。
 * @param {string[]} argv  process.argv.slice(2)
 */
function runHeadless(argv) {
  const isMcp = argv.includes('--glean-mcp');
  const userDataDir = resolveUserDataDir();
  const settings = loadSettings(userDataDir);
  const findLib = (id) => settings.libraries.find((l) => l.id === id) || null;
  const activeLib = () => findLib(settings.activeLibraryId);
  diag('无头启动 ' + (isMcp ? 'MCP' : 'CLI') + ' userData=' + userDataDir
    + ' lib=' + (activeLib() ? activeLib().path : '(无)'));

  // 清掉 ELECTRON_RUN_AS_NODE：本进程的「纯 Node」模式在 bootstrap 期已定型，运行时再改不会回退；
  // 但若不删，`glean open` 派生的 GUI 子进程会继承该 env → 变纯 Node（打不开窗口）。仅影响子进程继承。
  try { delete process.env.ELECTRON_RUN_AS_NODE; } catch { /* 忽略 */ }

  const payload = {
    version: readVersion(),
    activeLib,
    findLib,
    settings,
    exePath: process.execPath,
    diag,
    done: (code) => process.exit(Number(code) || 0), // CLI 执行完退出（MCP 模式不调用）
  };
  try {
    const mcpServer = require('../mcp-server');
    if (isMcp) mcpServer.runMcp(payload);
    else mcpServer.runCli(payload, argv);
  } catch (err) {
    process.stderr.write('[glean] headless error: ' + ((err && err.stack) || err) + '\n');
    process.exit(1);
  }
}

module.exports = { runHeadless, MCP_KNOWN_TOOLS, normalizeMcpServer };
