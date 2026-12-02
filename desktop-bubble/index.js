'use strict';
// ============================================================================
// desktop-bubble/index.js —— v2.18 M9 二期【修订版】：桌面客户端图标（V18-10）
//
// ★★ 修订说明（v2.19.1 快修，用户 2026 年反馈「球太大、是方的」→ 对标豆包桌面球）：
//   ① **样式**：桌面球 = **正圆小珠**（56×56 透明窗 + 50px CSS 正圆球体 + 28px 图标居中 56%）。
//      原「客户端应用图标方形铺满」口径退役；build/icon.png 仍复用，只是收进圆里。
//   ② **作用**：点击 = **还原（restore + focus）被最小化的主窗**（不变）。
//   ③ **触发**：**仅主窗最小化时显示**（主窗还原/关闭时自动隐藏）（不变）。
//      → 不再是一个用户开关（原 desktopBubbleOn 退役）；球窗存续由**主窗 minimize/restore 事件**驱动。
//
// 设计要点：
//   · 球窗是独立 BrowserWindow（无边框 / 透明 / 置顶 / 不占任务栏 / 可拖动）。
//   · 主窗 minimize → 创建并显示球窗；主窗 restore/show/focus/closed → 隐藏并销毁球窗。
//   · 球窗点击 → 经 IPC `desktopBubble:activate` → 主进程 `win.restore() + win.focus()`。
//   · 挂载方式与 db/sync/ai/cloud 同口径：main.js 只 `require(...).register(ipcMain)`，
//     故 **main.js 的 `ipcMain.handle(` 计数不变**（通道全在本模块内 register）。
//
// 通道（4 条 handle + 3 条 on）：
//   desktopBubble:get          —            → { ok, visible }（球窗自取，用于渲染就绪前的兜底）
//   desktopBubble:activate     —            → { ok }（球窗点击 → 还原主窗）
//   desktopBubble:move         { x, y }     → { ok, pos }（无边框球窗拖拽需主进程 setPosition）
//   desktopBubble:minimizeMain —            → { ok }（把主窗最小化；触发 minimize → 球窗出现）
//   desktopBubble:persistPos (pos)        ← ipcMain.on：拖拽结束落盘位置（不入 handle 计数）
//   desktopBubble:syncVisibility —        ← ipcMain.on：渲染层兜底请求同步球窗存续（不入 handle 计数）
//   desktopBubble:theme      (theme)      ← ipcMain.on：主窗切主题时转推球窗（不入 handle 计数）
// ============================================================================

const path = require('path');

/* v2.18_M9D_PURE_BEGIN */
// ---- 纯逻辑区（不依赖 electron 运行时，供门禁 require 真跑 / new Function 抽取）----

/** 球窗边长（px）：v2.19.1 快修正圆小珠 —— 球体 50 + 四周各 3px（给 hover 放大与投影留余量） */
const BUBBLE_WIN = 56;
/** 球体视觉直径（px，与 desktop-bubble.css 的 .dbubble-icon 同口径） */
const BUBBLE_ICON = 50;
/** 球心图标边长（px，与 desktop-bubble.css 的 .dbubble-img 同口径）= 球体的 56% */
const BUBBLE_ICON_IMG = 28;

/** 归一位置：只接受 { left, top } 的有限数；其余（null/坏对象/NaN）→ null（= 默认右下角，CSS 兜底） */
function normalizePos(p) {
  if (!p || typeof p !== 'object') return null;
  const l = p.left, t = p.top;
  if (typeof l !== 'number' || !isFinite(l) || typeof t !== 'number' || !isFinite(t)) return null;
  return { left: Math.round(l), top: Math.round(t) };
}

/** 球窗几何钳制：把 { left, top } 夹进给定工作区（多屏时用球所在的显示器 bounds）
 *  ★ 窗体边长 = BUBBLE_WIN（56px）—— 与 ensureBubbleWindow 的 width/height 同口径。
 *  ★ v2.19.1：支持带 x/y 原点的工作区（screen X Display.workArea）——
 *    副屏/左置屏的 workArea.x/y 非 0，夹取必须带原点平移，否则球会被夹回主屏象限。 */
function clampPos(pos, bounds) {
  const p = normalizePos(pos);
  if (!p || !bounds) return p;
  const bx = Number(bounds.x) || 0;
  const by = Number(bounds.y) || 0;
  const maxX = bx + Math.max(0, (bounds.width || 0) - BUBBLE_WIN);
  const maxY = by + Math.max(0, (bounds.height || 0) - BUBBLE_WIN);
  return {
    left: Math.min(maxX, Math.max(bx, p.left)),
    top: Math.min(maxY, Math.max(by, p.top)),
  };
}

/** 默认落点：工作区右下角（无记忆位置时的兜底；仍在主进程侧算，渲染层只管显示） */
function defaultPos(bounds) {
  if (!bounds) return null;
  const margin = 24;
  return {
    left: Math.max(0, (bounds.width || 0) - BUBBLE_WIN - margin),
    top: Math.max(0, (bounds.height || 0) - BUBBLE_WIN - margin),
  };
}
/* v2.18_M9D_PURE_END */

/**
 * createDesktopBubble(ctx)
 *   ctx.diag          : (msg) => void
 *   ctx.settings      : object          —— settings 对象（读写 desktopBubblePos）
 *   ctx.saveSettings  : () => void      —— 落盘
 *   ctx.mainWindow    : () => BrowserWindow|null  —— 主窗（还原目标）
 *   ctx.preloadPath   : () => string|null         —— 球窗 preload 绝对路径
 */
function createDesktopBubble(ctx) {
  const diag = (msg) => { try { ctx.diag(msg); } catch {} };

  let bubbleWin = null;

  /** 主窗是否处于「应当显示桌面球」的状态：存在、未销毁、且已最小化 */
  function shouldShow() {
    const w = ctx.mainWindow ? ctx.mainWindow() : null;
    if (!w || (typeof w.isDestroyed === 'function' && w.isDestroyed())) return false;
    try { return typeof w.isMinimized === 'function' && w.isMinimized(); } catch { return false; }
  }

  /** 点击桌面球 → 还原并聚焦主窗 */
  function activateMainWindow() {
    const w = ctx.mainWindow ? ctx.mainWindow() : null;
    if (!w || (typeof w.isDestroyed === 'function' && w.isDestroyed())) return false;
    try {
      if (typeof w.isMinimized === 'function' && w.isMinimized()) w.restore();
      if (typeof w.show === 'function') w.show();
      if (typeof w.focus === 'function') w.focus();
      diag('桌面球点击 → 已还原主窗');
      return true;
    } catch (err) {
      diag('桌面球还原主窗失败: ' + (err && err.message));
      return false;
    }
  }

  /** 创建球窗（幂等） */
  function ensureBubbleWindow() {
    const { BrowserWindow, screen } = require('electron');
    if (bubbleWin && typeof bubbleWin.isDestroyed === 'function' && !bubbleWin.isDestroyed()) {
      try { bubbleWin.show(); } catch {}
      return bubbleWin;
    }
    const preloadPath = ctx.preloadPath ? ctx.preloadPath() : null;
    let bounds = null;
    try { bounds = screen.getPrimaryDisplay().workArea; } catch { bounds = null; }
    const saved = normalizePos(ctx.settings && ctx.settings.desktopBubblePos);
    // ★ v2.19.1：首次显示前按「记忆点所在显示器」的工作区重新夹取一次 ——
    //   旧坐标（80px 时代落盘 / 换屏后分辨率变化）不得把球挤出屏幕；取不到再回落主屏。
    let clampBounds = bounds;
    if (saved) {
      try { clampBounds = screen.getDisplayNearestPoint({ x: saved.left, y: saved.top }).workArea; } catch { clampBounds = bounds; }
    }
    const pos = clampPos(saved, clampBounds) || defaultPos(bounds);
    const opts = {
      width: BUBBLE_WIN,
      height: BUBBLE_WIN,
      frame: false,            // 无边框（图标自己画）
      transparent: true,       // 透明底
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,       // 不占任务栏
      alwaysOnTop: true,       // 置顶常驻
      hasShadow: false,
      show: false,
      ...(pos ? { x: pos.left, y: pos.top } : {}),
    };
    opts.webPreferences = {
      preload: preloadPath || undefined,
      contextIsolation: true,
      nodeIntegration: false,
    };
    bubbleWin = new BrowserWindow(opts);
    try { bubbleWin.setAlwaysOnTop(true, 'screen-saver'); } catch {}
    try { bubbleWin.setVisibleOnAllWorkspaces(true); } catch {}
    bubbleWin.once('ready-to-show', () => { try { bubbleWin.show(); } catch {} });
    bubbleWin.webContents.on('did-finish-load', () => diag('桌面球窗体加载完成'));
    bubbleWin.webContents.on('render-process-gone', (_e, d) =>
      diag('桌面球渲染进程异常退出: ' + JSON.stringify(d)));
    bubbleWin.on('closed', () => {
      diag('桌面球窗体已关闭');
      bubbleWin = null;
    });
    try {
      bubbleWin.loadFile(path.join(__dirname, '..', 'desktop-bubble.html'));
    } catch (err) {
      diag('桌面球 loadFile 抛错: ' + (err && err.message));
    }
    diag('桌面球窗体已创建（v2.19.1 正圆小珠 56 窗 / 50 球 / 28 图标 / 置顶 / 不占任务栏）');
    return bubbleWin;
  }

  /** 关闭球窗 */
  function closeBubbleWindow() {
    if (!bubbleWin) return;
    try { if (typeof bubbleWin.isDestroyed === 'function' && bubbleWin.isDestroyed()) { bubbleWin = null; return; } } catch {}
    try { bubbleWin.close(); } catch (err) { diag('关闭桌面球失败: ' + (err && err.message)); }
    bubbleWin = null;
  }

  /** ★ 唯一收口：按「主窗是否最小化」同步球窗存续（minimize → 显示 / 否则 → 隐藏） */
  function syncVisibility() {
    if (shouldShow()) ensureBubbleWindow();
    else closeBubbleWindow();
  }

  /** 主题联动：主窗切主题时推给球窗（球窗独立进程，不继承主窗 body.dataset.theme） */
  function pushTheme(theme) {
    if (!bubbleWin) return;
    try { bubbleWin.webContents.send('app:theme-changed', String(theme || '')); } catch {}
  }

  function register(ipcMain) {
    ipcMain.handle('desktopBubble:get', () => ({ ok: true, visible: shouldShow() }));

    ipcMain.handle('desktopBubble:activate', () => ({ ok: activateMainWindow() }));

    // v3.97.1（需求池 #14）：主窗口置顶（Always on Top）。
    // ★ 挂本模块 register（与 db/sync/marks 同口径），main.js 顶层 handle 计数不变。
    // 窗口级状态，不进 settings 持久化，重启恢复默认不置顶（与 Logseq 一致）。
    // ★ 不指定 level —— Electron 默认 floating，不盖全屏应用；球窗自身的 screen-saver 级只用于小球。
    // ★ 不碰焦点行为与既有快捷键（红线自查）；返回主进程实测态，供渲染层回写而非自行假设。
    ipcMain.handle('win:set-always-on-top', (_e, on) => {
      const w = ctx.mainWindow ? ctx.mainWindow() : null;
      if (!w || (typeof w.isDestroyed === 'function' && w.isDestroyed())) return false;
      try {
        w.setAlwaysOnTop(!!on);
        return !!w.isAlwaysOnTop();
      } catch (err) {
        try { ctx.diag && ctx.diag('win:set-always-on-top 失败: ' + (err && err.message)); } catch (_) {}
        return false;
      }
    });

    // ★ 探针/自检专用：最小化主窗（触发 minimize 事件 → 球窗出现）。
    //   走本模块 register（不动 main.js handle 计数）；语义 = 「请主窗进入最小化」。
    //   ★ 也服务于将来「最小化到桌面图标」的显式入口（当前仅有系统标题栏按钮）。
    ipcMain.handle('desktopBubble:minimizeMain', () => {
      const w = ctx.mainWindow ? ctx.mainWindow() : null;
      if (!w || (typeof w.isDestroyed === 'function' && w.isDestroyed())) return { ok: false };
      try { w.minimize(); return { ok: true }; } catch (err) { return { ok: false, error: (err && err.message) || 'minimize 失败' }; }
    });

    // 球窗无边框（frame:false）→ 无法用系统拖拽；拖拽由球窗渲染层算坐标后调本通道 setPosition。
    // ★ v2.19.1：拖拽途中也按「窗体中心所在显示器」的工作区夹取 —— 球任何时刻都完整可见。
    ipcMain.handle('desktopBubble:move', (_e, arg) => {
      const a = arg || {};
      const x = Math.round(Number(a.x) || 0);
      const y = Math.round(Number(a.y) || 0);
      const w = bubbleWin;
      if (!w || (typeof w.isDestroyed === 'function' && w.isDestroyed())) return { ok: false, error: '球窗不存在' };
      let nx = x, ny = y;
      try {
        const { screen } = require('electron');
        const c = clampPos({ left: x, top: y },
          screen.getDisplayNearestPoint({ x: x + Math.round(BUBBLE_WIN / 2), y: y + Math.round(BUBBLE_WIN / 2) }).workArea);
        if (c) { nx = c.left; ny = c.top; }
      } catch { nx = x; ny = y; }
      try { w.setPosition(nx, ny, false); } catch (err) { return { ok: false, error: (err && err.message) || 'setPosition 失败' }; }
      return { ok: true, pos: normalizePos({ left: nx, top: ny }) };
    });

    // 拖拽结束落盘位置（fire-and-forget，走 ipcMain.on **不占 handle 计数**）
    // ★ v2.19.1：落盘前按「落点所在显示器」的工作区夹取 —— 记忆坐标保证球完整在屏内。
    ipcMain.on('desktopBubble:persistPos', (_e, pos) => {
      const p = normalizePos(pos);
      if (!p) return;
      try {
        let wa = null;
        try {
          const { screen } = require('electron');
          wa = screen.getDisplayNearestPoint({ x: p.left, y: p.top }).workArea;
        } catch { wa = null; }
        const clamped = clampPos(p, wa);
        ctx.settings.desktopBubblePos = clamped || p;
        ctx.saveSettings && ctx.saveSettings();
      } catch (err) { diag('桌面球位置落盘失败: ' + (err && err.message)); }
    });

    // 主窗最小化态变化 → 同步球窗存续（fire-and-forget，走 ipcMain.on **不占 handle 计数**）。
    // ★ 由 main.js 在主窗 minimize/restore/show/closed 事件里调用本模块的 syncVisibility()，
    //   不经 IPC；此通道仅留给渲染层「主动请求同步」的兜底（如主窗自查状态后纠偏）。
    ipcMain.on('desktopBubble:syncVisibility', () => {
      try { syncVisibility(); } catch {}
    });

    // ★ 主题联动接缝（fire-and-forget，走 ipcMain.on **不占 handle 计数**）：
    //   主窗 applyTheme/applyTitleBarOverlay 时经 preload `bubbleTheme()` 发来 → 转推球窗。
    //   ★ 必须在 register 内挂监听（不能用返回值 pushTheme —— 主进程侧无人持有模块实例调用它）。
    ipcMain.on('desktopBubble:theme', (_e, theme) => {
      pushTheme(theme);
    });

    diag('desktop-bubble 模块已挂载（4 通道：get / activate / move / minimizeMain）');
  }

  return {
    register: register,
    ensureWindow: ensureBubbleWindow,
    closeWindow: closeBubbleWindow,
    syncVisibility: syncVisibility,
    shouldShow: shouldShow,
    pushTheme: pushTheme,
    window: () => bubbleWin,
  };
}

module.exports = { createDesktopBubble, normalizePos, clampPos, defaultPos, BUBBLE_WIN, BUBBLE_ICON, BUBBLE_ICON_IMG };
