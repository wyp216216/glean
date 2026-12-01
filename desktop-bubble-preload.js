'use strict';
// ============================================================================
// desktop-bubble-preload.js —— 桌面客户端图标的 preload（v2.18 M9 二期【修订版】）
//
// 球窗是**独立渲染进程**：只暴露最小面（自取可见性 + 点击还原主窗 + 拖拽落点 + 主题订阅）。
//   ★ 不暴露任何 fs / 库路径 / 文件通道 / 业务动作 —— 本窗只有「展开客户端」一个职责。
// 与主窗 preload.js 是**两份**（同一 contextBridge 名 `api`，但面不同）：
//   刻意不共用，避免把主窗能力暴露进一个「常驻置顶的小窗体」。
// ============================================================================
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  dbGet: () => ipcRenderer.invoke('desktopBubble:get'),
  dbActivate: () => ipcRenderer.invoke('desktopBubble:activate'),
  dbMove: (x, y) => ipcRenderer.invoke('desktopBubble:move', { x: x, y: y }),
  dbSavePos: (pos) => ipcRenderer.send('desktopBubble:persistPos', pos || {}),
  // ★ 探针/自检专用：请主窗进入最小化（球窗存在的前提态）。业务流中无人调用。
  dbMinimizeMain: () => ipcRenderer.invoke('desktopBubble:minimizeMain'),
  onThemeChanged: (cb) => ipcRenderer.on('app:theme-changed', (_e, v) => cb(String(v || ''))),
});
