'use strict';
// ============================================================================
// desktop-bubble/index.js —— v2.18 M9 二期：桌面悬浮球（V18-10）
//
// 目标：把 M9 一期已交付的**应用内球**（主窗 DOM 的 #bubble）升级为**桌面球** ——
//   一个独立的、置顶（alwaysOnTop）、不占任务栏（skipTaskbar）的无边框透明小窗体，
//   覆盖在其他应用之上，点开显示同一套快捷动作。
//
// ★★ 架构决策（开工前清单 §2.1）：桌面球窗体是**独立渲染进程** —— 它**不能**直接调
//   主窗 renderer.js 里的 `CMD_ITEMS`（那些 run 全是操作主窗 DOM 的）。
//   故本模块只做两件事：① 球窗生命周期；② **把动作 id 转发给主窗**由主窗执行。
//   → 动作真源仍是主窗的 `CMD_ITEMS`（总表口径「共用同一套动作真源」，桌面球只发 id）。
//
// 挂载方式与 db/sync/ai/cloud 同口径：main.js 只
//   `require('./desktop-bubble/index').register(ipcMain, ctx)`，
//   因此 **main.js 的 `ipcMain.handle(` 计数保持 33 不变**（4 条通道全在本模块内 register）。
//
// 5 条通道：
//   desktopBubble:get    —                            → { ok, on, pos }
//   desktopBubble:set    { on?, pos? }                → { ok, settings }
//   desktopBubble:cmd    { id }                       → { ok, forwarded }（转发给主窗执行）
//   desktopBubble:toggle —                            → { ok, on }（主窗设置页开关）
//   desktopBubble:move   { x, y }                     → { ok, pos }（球窗无边框 → 拖拽需主进程 setPosition）
//
// ★ 拍板口径（用户 2026-10-15）：
//   A③ 简化让位（**不做**前台全屏检测，也就没有自动让位）+ C **默认关闭** + D **不做系统托盘**。
//   → 球窗默认不创建；主窗关闭时球窗一并关闭（否则 app 因「还有窗口」而不退出）。
// ============================================================================

const path = require('path');

/* v2.18_M9D_PURE_BEGIN */
// ---- 纯逻辑区（不依赖 electron 运行时，供门禁 require 真跑 / new Function 抽取）----

/** 归一位置：只接受 { left, top } 的有限数；其余（null/坏对象/NaN）→ null（= 默认右下角，CSS 兜底） */
function normalizePos(p) {
  if (!p || typeof p !== 'object') return null;
  const l = p.left, t = p.top;
  if (typeof l !== 'number' || !isFinite(l) || typeof t !== 'number' || !isFinite(t)) return null;
  return { left: Math.round(l), top: Math.round(t) };
}

/** 开关归一：**默认关闭**（false）；只有显式 true 才开 */
function normalizeOn(v) {
  return v === true;
}

/** 球窗几何钳制：把 { left, top } 夹进给定工作区（多屏时用球所在的显示器 bounds） */
function clampPos(pos, bounds) {
  const p = normalizePos(pos);
  if (!p || !bounds) return p;
  const W = 56; // 球窗边长（与 desktop-bubble.html 的 #dbubble 尺寸同口径；只用于边界钳制）
  const maxX = Math.max(0, (bounds.width || 0) - W);
  const maxY = Math.max(0, (bounds.height || 0) - W);
  return {
    left: Math.min(maxX, Math.max(0, p.left)),
    top: Math.min(maxY, Math.max(0, p.top)),
  };
}
/* v2.18_M9D_PURE_END */

/**
 * createDesktopBubble(ctx)
 *   ctx.diag          : (msg) => void
 *   ctx.settings      : object          —— settings 对象（读写 desktopBubbleOn / desktopBubblePos）
 *   ctx.saveSettings  : () => void      —— 落盘
 *   ctx.mainWindow    : () => BrowserWindow|null  —— 主窗（转发动作目标）
 *   ctx.preloadPath   : () => string|null         —— 球窗 preload 绝对路径（由 main.js 传入；
 *                                                      本模块不 require electron，保持纯净）
 */
function createDesktopBubble(ctx) {
  const diag = (msg) => { try { ctx.diag(msg); } catch {} };

  let bubbleWin = null;
  // 球窗渲染进程就绪前收到的动作 id 先排队（球窗刚开时用户不可能这么快点，但防极端时序）
  let pending = [];

  function settingsOn() {
    return normalizeOn(ctx.settings && ctx.settings.desktopBubbleOn);
  }

  function sendToMainWindow(id) {
    const w = ctx.mainWindow ? ctx.mainWindow() : null;
    if (!w || (typeof w.isDestroyed === 'function' && w.isDestroyed())) return false;
    try {
      w.webContents.send('app:bubble-cmd', { id: String(id == null ? '' : id) });
      return true;
    } catch (err) {
      diag('桌面球转发动作失败: ' + (err && err.message));
      return false;
    }
  }

  // ---- 动作清单 / 主题的**缓存回填** ----
  // ★★ 架构要点（开工前清单 §2.1）：动作真源在**主窗 renderer.js 的 CMD_ITEMS**，球窗与主进程
  //   都拿不到它（那是渲染层闭包）。故由**主窗主动回填**：主窗启动/主题变化时经
  //   `desktopBubble:sync`（ipcMain.on，不占 handle 计数）把 { items, theme } 缓存到这里，
  //   球窗 `desktopBubble:get` 时取缓存。→ 零第二套动作表，且主进程不做跨进程同步请求（无超时风险）。
  let cachedItems = [];
  let cachedTheme = '';

  function setCached(payload) {
    const p = payload || {};
    if (Array.isArray(p.items)) {
      cachedItems = p.items
        .filter((it) => it && typeof it.id === 'string' && it.id)
        .slice(0, 12)
        .map((it) => ({
          id: it.id,
          label: String(it.label == null ? it.id : it.label),
          hint: String(it.hint == null ? '' : it.hint),
        }));
    }
    if (typeof p.theme === 'string' && p.theme) cachedTheme = p.theme;
  }
  function bubbleItems() { return cachedItems; }
  function currentTheme() { return cachedTheme; }

  /** 创建球窗（幂等：已存在则只 show + 置顶复核） */
  function ensureBubbleWindow() {
    const { BrowserWindow, screen } = require('electron');
    if (bubbleWin && typeof bubbleWin.isDestroyed === 'function' && !bubbleWin.isDestroyed()) {
      try { bubbleWin.show(); } catch {}
      return bubbleWin;
    }
    const preloadPath = ctx.preloadPath ? ctx.preloadPath() : null;
    const pos = clampPos(ctx.settings && ctx.settings.desktopBubblePos, null);
    const opts = {
      width: 56,
      height: 56,
      frame: false,            // 无边框（球是自己画的）
      transparent: true,       // 透明底（圆形）
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,       // 不占任务栏
      alwaysOnTop: true,       // ★ 置顶常驻（口径 A③：不做自动让位，用户不需要就关掉）
      hasShadow: false,
      show: false,             // 等 ready-to-show 再显示，避免闪白
      ...(pos ? { x: pos.left, y: pos.top } : {}),
    };
    opts.webPreferences = {
      preload: preloadPath || undefined,
      contextIsolation: true,
      nodeIntegration: false,
    };
    bubbleWin = new BrowserWindow(opts);
    // 置顶层级：'screen-saver' 是最高层（普通窗之上；仍不盖任务栏本身）
    try { bubbleWin.setAlwaysOnTop(true, 'screen-saver'); } catch {}
    try { bubbleWin.setVisibleOnAllWorkspaces(true); } catch {}
    bubbleWin.once('ready-to-show', () => {
      try { bubbleWin.show(); } catch {}
      // 就绪后补发排队的动作 id
      const q = pending; pending = [];
      for (const id of q) sendToMainWindow(id);
    });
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
    diag('桌面球窗体已创建（置顶 / 不占任务栏 / 无边框透明）');
    return bubbleWin;
  }

  /** 关闭球窗（主窗关闭 / 开关关闭时调用） */
  function closeBubbleWindow() {
    if (!bubbleWin) return;
    try { if (typeof bubbleWin.isDestroyed === 'function' && bubbleWin.isDestroyed()) { bubbleWin = null; return; } } catch {}
    try { bubbleWin.close(); } catch (err) { diag('关闭桌面球失败: ' + (err && err.message)); }
    bubbleWin = null;
  }

  /** 按 settings 同步球窗存续（唯一收口：开则建、关则销） */
  function applyBubbleOn() {
    if (settingsOn()) ensureBubbleWindow();
    else closeBubbleWindow();
  }

  /** 主题联动：主窗切主题时把解析后的主题推给球窗（球窗独立进程，不继承主窗 body.dataset.theme） */
  function pushTheme(theme) {
    if (!bubbleWin) return;
    try { bubbleWin.webContents.send('app:theme-changed', String(theme || '')); } catch {}
  }

  function register(ipcMain, rctx) {
    const c = rctx || ctx;

    ipcMain.handle('desktopBubble:get', () => {
      const s = (c.settings) || {};
      return {
        ok: true,
        on: normalizeOn(s.desktopBubbleOn),
        pos: normalizePos(s.desktopBubblePos),
        items: bubbleItems(),          // 动作清单（从主窗 CMD_ITEMS 取回；取不到则空 → 球窗用自带 id 兜底）
        theme: currentTheme(),         // 当前主题（球窗首帧用；后续变化走 desktopBubble:theme 推送）
      };
    });

    ipcMain.handle('desktopBubble:set', (_e, patch) => {
      const p = patch || {};
      if (Object.prototype.hasOwnProperty.call(p, 'on')) {
        c.settings.desktopBubbleOn = normalizeOn(p.on);
      }
      if (Object.prototype.hasOwnProperty.call(p, 'pos')) {
        c.settings.desktopBubblePos = normalizePos(p.pos);
      }
      try { c.saveSettings && c.saveSettings(); } catch {}
      applyBubbleOn();
      const s = c.settings || {};
      return { ok: true, on: normalizeOn(s.desktopBubbleOn), pos: normalizePos(s.desktopBubblePos) };
    });

    ipcMain.handle('desktopBubble:cmd', (_e, arg) => {
      const id = arg && arg.id;
      if (!id) return { ok: false, error: '缺少动作 id' };
      const okv = sendToMainWindow(id);
      if (!okv) { try { pending.push(id); } catch {} }
      return { ok: okv, forwarded: okv };
    });

    ipcMain.handle('desktopBubble:toggle', () => {
      c.settings.desktopBubbleOn = !normalizeOn(c.settings.desktopBubbleOn);
      try { c.saveSettings && c.saveSettings(); } catch {}
      applyBubbleOn();
      return { ok: true, on: normalizeOn(c.settings.desktopBubbleOn) };
    });

    // 球窗无边框（frame:false）→ 无法用系统拖拽；拖拽由球窗渲染层算坐标后调本通道 setPosition。
    ipcMain.handle('desktopBubble:move', (_e, arg) => {
      const a = arg || {};
      const x = Math.round(Number(a.x) || 0);
      const y = Math.round(Number(a.y) || 0);
      const w = bubbleWin;
      if (!w || (typeof w.isDestroyed === 'function' && w.isDestroyed())) return { ok: false, error: '球窗不存在' };
      try { w.setPosition(x, y, false); } catch (err) { return { ok: false, error: (err && err.message) || 'setPosition 失败' }; }
      const pos = normalizePos({ left: x, top: y });
      c.settings.desktopBubblePos = pos;
      return { ok: true, pos: pos };
    });

    // 主窗回填：动作清单 + 主题（走 ipcMain.on **不占 handle 计数**）。
    //   主窗 renderer.js 在启动与每次 applyTheme() 时下发 → 球窗 get 时读到最新缓存。
    ipcMain.on('desktopBubble:sync', (_e, payload) => {
      try { setCached(payload); } catch {}
      // 主题变化即时推送（不等球窗下一次 get）
      try { if (payload && typeof payload.theme === 'string') pushTheme(payload.theme); } catch {}
    });

    // 主窗切主题 → 转发给球窗（fire-and-forget，走 ipcMain.on **不占 handle 计数**）。
    // 主窗渲染层由 applyTheme() → applyTitleBarOverlay() 单点下发 → 不会漏推。
    ipcMain.on('desktopBubble:theme', (_e, theme) => {
      try { if (typeof theme === 'string' && theme) cachedTheme = theme; } catch {}
      try { pushTheme(theme); } catch {}
    });

    diag('desktop-bubble 模块已挂载（5 通道：get / set / cmd / toggle / move）');
  }

  return {
    register: register,
    ensureWindow: ensureBubbleWindow,
    closeWindow: closeBubbleWindow,
    applyBubbleOn: applyBubbleOn,
    pushTheme: pushTheme,
    window: () => bubbleWin,
  };
}

module.exports = { createDesktopBubble, normalizePos, normalizeOn, clampPos };
