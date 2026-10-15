'use strict';
// ============================================================================
// desktop-bubble-preload.js —— 桌面球窗体的 preload（v2.18 M9 二期 / V18-10）
//
// 球窗是**独立渲染进程**：只暴露最小面（读开关/位置 + 写位置 + 转发动作 id + 主题订阅）。
//   ★ 不暴露任何 fs / 库路径 / 文件通道 —— 球窗不需要，最小权限。
// 与主窗 preload.js 是**两份**（同一 contextBridge 名 `api`，但面不同）：
//   主窗 api 面大（全部业务通道）；球窗 api 面小（5 项）。刻意不共用，避免把主窗能力
//   暴露进一个「常驻置顶的小窗体」。
// ============================================================================
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // 读自身开关 + 位置（球窗启动时自取，决定显隐与落点）
  dbGet: () => ipcRenderer.invoke('desktopBubble:get'),
  // 写位置（拖拽落盘）；也用于关闭自身（on:false）
  dbSet: (patch) => ipcRenderer.invoke('desktopBubble:set', patch),
  // 转发动作 id → 主进程 → 主窗从 CMD_ITEMS 执行
  dbCmd: (id) => ipcRenderer.invoke('desktopBubble:cmd', { id: id }),
  // 主题联动：主窗切主题时下发解析后的主题名（球窗独立进程，不继承主窗 dataset.theme）
  onThemeChanged: (cb) => ipcRenderer.on('app:theme-changed', (_e, v) => cb(String(v || ''))),
  // 拖拽移动窗体（球窗无边框，需主进程 setPosition）
  dbMove: (x, y) => ipcRenderer.invoke('desktopBubble:move', { x: x, y: y }),
});
