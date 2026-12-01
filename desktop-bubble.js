'use strict';
// ============================================================================
// desktop-bubble.js —— 桌面客户端图标的渲染逻辑（v2.18 M9 二期【修订版】/ V18-10）
//
// ★★ 职责面极小（用户 2026-10-15 二次拍板）：
//   · 点击图标 → 还原被最小化的主窗（window.api.dbActivate）。
//   · 拖动图标 → 换位置（无边框窗，坐标算好后经主进程 setPosition；松手落盘）。
//   · 主题跟随主窗（独立进程不继承 body.dataset.theme，靠主窗推送）。
//   ✗ 无动作环、无快捷动作、无 CMD_ITEMS 依赖 —— 原「展开一圈动作」整族已拆除。
//
// ★ 本文件不 require 任何 Node 模块（contextIsolation + 球窗 preload 只暴露 api 五项）。
// ============================================================================
(function () {
  const el = (id) => document.getElementById(id);
  const iconEl = el('dbubble-icon');

  let dragging = null;     // { ox, oy, sx, sy, moved } | null
  let suppressClick = false;

  // ---------- 点击：还原主窗 ----------
  function activate() {
    try {
      if (window.api && typeof window.api.dbActivate === 'function') window.api.dbActivate();
    } catch (_) { /* 主窗可能已关：静默 */ }
  }
  function onClick(e) {
    if (e && e.stopPropagation) e.stopPropagation();
    if (suppressClick) { suppressClick = false; return; }
    activate();
  }

  // ---------- 拖拽：无边框窗体 → 算坐标后经主进程 setPosition ----------
  function onDown(e) {
    suppressClick = false;
    if (!e || e.button !== 0) return;
    // sx/sy = 拖拽起点时**窗体左上角的屏幕坐标** = 鼠标屏幕坐标 - 鼠标在窗体内的偏移。
    const sx = (typeof e.screenX === 'number' ? e.screenX : 0) - (typeof e.clientX === 'number' ? e.clientX : 0);
    const sy = (typeof e.screenY === 'number' ? e.screenY : 0) - (typeof e.clientY === 'number' ? e.clientY : 0);
    dragging = { ox: e.screenX, oy: e.screenY, sx: sx, sy: sy, moved: false, lastX: sx, lastY: sy };
  }
  function onMove(e) {
    if (!dragging) return;
    const dx = e.screenX - dragging.ox;
    const dy = e.screenY - dragging.oy;
    if (!dragging.moved) {
      if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      dragging.moved = true;
      if (iconEl) iconEl.classList.add('is-dragging');
    }
    const nx = dragging.sx + dx, ny = dragging.sy + dy;
    dragging.lastX = nx; dragging.lastY = ny;
    try {
      if (window.api && typeof window.api.dbMove === 'function') window.api.dbMove(nx, ny);
    } catch (_) {}
    if (e.preventDefault) e.preventDefault();
  }
  function onUp() {
    if (!dragging) return;
    const moved = dragging.moved;
    const lx = dragging.lastX, ly = dragging.lastY;
    dragging = null;
    if (iconEl) iconEl.classList.remove('is-dragging');
    if (moved) {
      suppressClick = true;
      // 松手落盘位置（主进程侧 normalizePos 归一后再写 settings）
      try {
        if (window.api && typeof window.api.dbSavePos === 'function') {
          window.api.dbSavePos({ left: lx, top: ly });
        }
      } catch (_) {}
    }
  }

  // ---------- 主题联动（独立进程，需主窗推送）----------
  function applyTheme(name) {
    if (!name) return;
    try { document.body.dataset.theme = String(name); } catch (_) {}
  }

  // ---------- 启动 ----------
  function boot() {
    try {
      if (window.api && typeof window.api.dbGet === 'function') {
        window.api.dbGet().catch(() => {});
      }
    } catch (_) {}
    if (window.api && typeof window.api.onThemeChanged === 'function') {
      window.api.onThemeChanged((th) => applyTheme(th));
    }
  }

  if (iconEl) {
    iconEl.addEventListener('click', onClick);
    iconEl.addEventListener('mousedown', onDown);
  }
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  window.addEventListener('blur', onUp);
  // 键盘可达：Enter / Space 等于点击（button 元素本身已处理 Enter；Space 在 button 上也会 click）
  window.addEventListener('keydown', (e) => {
    if (e && e.key === 'Escape') { try { window.blur(); } catch (_) {} }
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
