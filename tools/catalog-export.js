/**
 * 工具目录导出器（v3.19.0 / 问题清单 U-04）
 *
 * 作用：把 Electron 侧**真实**工具注册表的 catalog 导出为双端共源 JSON。
 *
 * 为什么这么导：catalog 由 tools/registry.js 内建 + ai/index.js 里若干处显式 register
 * 拼成，手抄必然漂移。这里走 createAi().register(fakeIpcMain) 截获真实 handler 再调用，
 * 拿到的是**运行时真值**；Rust 侧 include_str 同一份 JSON 返回给渲染层。
 *
 * 用法：
 *   node tools/catalog-export.js          # 重新导出 ai/tools-catalog.json
 *   require('./catalog-export').buildCatalog()   # 门禁取真值做防漂移比对
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');

function buildCatalog() {
  return buildCatalogFull().tools;
}

/**
 * v3.21.0：连同 wireRead 一起导出（内建只读集的真实 wire 面，供 Rust 工具循环共源）。
 * 返回 { tools, wireRead }；buildCatalog() 保持只回 tools（v3190 门禁口径不变）。
 */
function buildCatalogFull() {
  const { createAi } = require(path.join(ROOT, 'ai/index.js'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-catalog-'));
  const noop = () => {};
  try {
    const ai = createAi({
      userDataDir: () => tmp,
      safeStorage: { isEncryptionAvailable: () => false, encryptString: () => Buffer.alloc(0), decryptString: () => '' },
      getWindow: () => null,
      diag: noop,
      activeLib: () => null,
      safeJoin: (r, p) => path.join(r, p),
      dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
      settings: () => ({}),
      saveSettings: noop,
      ensureMcpShim: null,
      mcpShimPath: '',
      approvalTimeoutMs: 1000,
      extraTools: [],
      cloudSync: null,
      cloudGrant: null,
    });
    const handlers = {};
    ai.register({ handle: (name, fn) => { handlers[name] = fn; } });
    const fn = handlers['ai:tools:catalog'];
    if (typeof fn !== 'function') throw new Error('未截获 ai:tools:catalog handler');
    const out = fn();
    if (!out || !Array.isArray(out.tools)) {
      throw new Error('catalog 返回结构异常：' + JSON.stringify(out).slice(0, 200));
    }
    return { tools: out.tools, wireRead: Array.isArray(out.wireRead) ? out.wireRead : [], wireWrite: Array.isArray(out.wireWrite) ? out.wireWrite : [] };
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  }
}

function exportToFile() {
  const full = buildCatalogFull();
  const tools = full.tools;
  const payload = {
    _note: '由 tools/catalog-export.js 从 Electron 真实注册表导出，勿手改。Rust 侧 include_str 同一文件。',
    ok: true,
    tools: tools,
    // v3.21.0：内建只读集的真实 wire 面（toWireTools() 缺省 spec）—— Rust 工具循环的 tools 参数同一份
    wireRead: full.wireRead,
    // v3.22.0→v3.23.0：写工具的真实 wire 面（审批链路落地；v3.23.0 起三只——append 家族 2 + create_folder），
    wireWrite: full.wireWrite,
  };
  const dest = path.join(ROOT, 'ai/tools-catalog.json');
  fs.writeFileSync(dest, JSON.stringify(payload, null, 2), 'utf8');
  console.log('工具数：' + tools.length);
  console.log('落盘：' + dest);
  console.log(tools.map((t) => '  ' + t.id + '  [' + t.sideEffect + ']  ' + t.displayName).join('\n'));
  return dest;
}

module.exports = { buildCatalog, buildCatalogFull, exportToFile };

if (require.main === module) exportToFile();
