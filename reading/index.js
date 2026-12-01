'use strict';
// reading/index.js —— v3.37.0：跨设备续读（阅读位置落库内）
//
// 为什么是独立模块：阅读位置此前只落在 settings.scroll（userData 全局偏好 JSON），
//   两个真实问题——①不随库走：git 同步整库时位置记忆留在本机，换设备续读断裂
//   （Readwise 2026-11-06 把「回到上次读到的地方」做成了跨设备核心体验）；②写放大：
//   每次 500ms 防抖落一笔就全量 persist settings。本模块把位置落 **库内**
//   `<libPath>/.glean-reading/positions.json`（`.glean-` 前缀目录是既有惯例：
//   Electron 树枚举 / Rust 树枚举均按点前缀排除，不进文档树），随既有 git 同步
//   自然跨设备——**零新同步逻辑**（不动 sync 引擎）。
//
// 挂载方式与 sessions 同口径：main.js 只 `require('./reading/index').register(ipcMain, historyCtx())`，
// 因此 **main.js 的 `ipcMain.handle(` 计数保持 38 不变**（2 条通道全在本模块内 register）。
//
// 2 条通道（统一响应 { ok, code, message, data }，错误码对齐既有 E 表）：
//   reading:load { libraryId }                    → { positions }   // { rel或'edit:'+rel: { pct, ts } }
//   reading:save { libraryId, rel, pct, kind }    → { pct }         // kind='edit' → 键 'edit:'+rel
//
// 硬性守卫（会被 _check_v3370_reading.js 逐条断言）：
//   · rel 非空串且必须落在库内（ctx.safeJoin 归一后判定，越界 1006 拒绝）。
//   · kind 只认 'edit'（键加前缀），其余一律按阅读键处理（不报错，宽容）。
//   · pct 夹取 [0,1]，4 位小数；非有限 → 0。
//   · 单文件库（lib.single === true）读写均 ok:true 直接空态返回（绝不往用户文件夹写 .glean-reading）。
//   · 坏 JSON / 无文件 → 空态 ok:true（绝不因坏文件让续读打不开）；LRU 上限 500 条（按 ts 新者留）。
//   · 模块零 `require('electron')`（可无头 require）。
//   · 纯函数区（V3370_READING_PURE_BEGIN/END）零 DOM/零 fs/零 IPC，门禁 new Function 抽取真跑。

const fs = require('fs');
const path = require('path');

const RD_MAX_ENTRIES = 500; // 单库位置条数上限（按 ts 新者留，防无限膨胀）

/* V3370_READING_PURE_BEGIN */
// ---- 纯逻辑区（不依赖 fs / path / 模块外变量，供门禁 new Function 抽取真跑）----

/** pct 夹取：非有限 → 0；夹取 [0,1] 后保留 4 位小数（与渲染层 ratio×1000/1000 同量纲：0..1 比例） */
function rdClampPct(p) {
  const n = Number(p);
  if (!isFinite(n)) return 0;
  const c = Math.max(0, Math.min(1, n));
  return Math.round(c * 10000) / 10000;
}

/** kind → 键前缀：只认 'edit'（宽容：其余一律按阅读键处理） */
function rdKeyPrefix(kind) {
  return String(kind || '') === 'edit' ? 'edit:' : '';
}

/** 合并一条位置：返回新对象（不改入参），条目 { pct, ts } */
function rdMerge(positions, key, pct, ts) {
  const next = Object.assign({}, positions || {});
  next[key] = { pct: rdClampPct(pct), ts: Math.round(Number(ts) || 0) };
  return next;
}

/** LRU 收口：按 ts 降序留前 cap 条（ts 相同按键名稳定排序，保证双端一致） */
function rdPrune(positions, cap) {
  const map = positions || {};
  const keys = Object.keys(map);
  if (keys.length <= cap) return map;
  const ranked = keys.slice().sort((a, b) => {
    const ta = (map[a] && map[a].ts) || 0;
    const tb = (map[b] && map[b].ts) || 0;
    if (tb !== ta) return tb - ta;
    return a < b ? -1 : (a > b ? 1 : 0);
  });
  const kept = {};
  for (const k of ranked.slice(0, cap)) kept[k] = map[k];
  return kept;
}
/* V3370_READING_PURE_END */

// ---- IO 区 ----

/** 位置文件：<libPath>/.glean-reading/positions.json（`.glean-` 前缀 = 树枚举排除 + 随库走） */
function rdFileOf(libPath) {
  return path.join(String(libPath || ''), '.glean-reading', 'positions.json');
}

/** 读回位置表：坏 JSON / 无文件 → 空对象（绝不因坏文件让续读断裂） */
function rdReadPositions(libPath) {
  try {
    const j = JSON.parse(fs.readFileSync(rdFileOf(libPath), 'utf-8'));
    return (j && j.positions && typeof j.positions === 'object') ? j.positions : {};
  } catch { return {}; }
}

/** 单文件库判定（与 main.js 列库下发字段同源：l.single === true） */
function rdIsSingleLib(lib) {
  return !!(lib && lib.single === true);
}

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag(msg); } catch {} };

  ipcMain.handle('reading:load', (_e, args) => {
    const a = args || {};
    const lib = ctx.findLib(a.libraryId) || ctx.activeLib();
    if (!lib) return { ok: true, code: 'OK', data: { positions: {} } }; // 无库 = 空态（启动早期不报错）
    if (rdIsSingleLib(lib)) return { ok: true, code: 'OK', data: { positions: {} } };
    return { ok: true, code: 'OK', data: { positions: rdReadPositions(lib.path) } };
  });

  ipcMain.handle('reading:save', (_e, args) => {
    const a = args || {};
    const lib = ctx.findLib(a.libraryId) || ctx.activeLib();
    const rel = String(a.rel || '');
    if (!lib) return { ok: false, code: 1002, message: '库不存在', data: null };
    if (!rel) return { ok: false, code: 1001, message: 'rel 不能为空', data: null };
    if (rdIsSingleLib(lib)) return { ok: true, code: 'OK', message: '单文件库不落位置', data: { pct: rdClampPct(a.pct) } };
    // 越界拦截：safeJoin 归一后必须仍在库内（与 sessions:track 同款）
    let abs = '';
    try { abs = ctx.safeJoin(lib.path, rel); } catch { return { ok: false, code: 1006, message: '路径越界', data: null }; }
    if (!abs || !abs.startsWith(lib.path)) return { ok: false, code: 1006, message: '路径越界', data: null };
    const pct = rdClampPct(a.pct);
    const key = rdKeyPrefix(a.kind) + rel;
    try {
      const file = rdFileOf(lib.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const next = rdPrune(rdMerge(rdReadPositions(lib.path), key, pct, Date.now()), RD_MAX_ENTRIES);
      fs.writeFileSync(file, JSON.stringify({ positions: next }), 'utf-8');
    } catch (err) {
      diag('reading:save 落盘失败（跨设备续读不可用）: ' + (err && err.message));
      return { ok: false, code: 1003, message: '本地写入失败', data: null };
    }
    return { ok: true, code: 'OK', data: { pct } };
  });

  diag('reading 模块已挂载（2 通道：reading:load / reading:save）');
  return { channels: ['reading:load', 'reading:save'] };
}

module.exports = {
  register,
  // v3.38.0：存储函数开放给 tools/glean-tools.js（MCP reading_progress_get/set 复用
  //   同一份 .glean-reading/positions.json 真源，绝不在工具侧重写第二份读写实现）
  rdClampPct, rdKeyPrefix, rdMerge, rdPrune, rdFileOf, rdReadPositions, rdIsSingleLib, RD_MAX_ENTRIES,
};
