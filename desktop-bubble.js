'use strict';
// ============================================================================
// desktop-bubble.js —— 桌面球窗体的渲染逻辑（v2.18 M9 二期 / V18-10）
//
// ★★ 单一真源：本文件**不写第二套动作表**。
//   动作清单与文案全部来自主窗的 CMD_ITEMS（经主进程转发 `desktopBubble:list` 取回
//   { id, label, hint } 只读视图）；点击只发 id 回主窗执行。
//   → 与主窗应用内球（BUBBLE_CAPS 只列 id + 运行期解析 CMD_ITEMS）**同一口径**。
//
// ★ 本文件不 require 任何 Node 模块（contextIsolation + 球窗 preload 只暴露 api 五项）。
// ============================================================================
(function () {
  const el = (id) => document.getElementById(id);
  const dbubbleEl = el('dbubble');
  const ballEl = el('dbubble-ball');
  const ringEl = el('dbubble-ring');

  // 桌面球动作清单：id 与主窗 BUBBLE_CAPS 同源（主进程转发时按此过滤 + 补 label）
  //   ★ 这里只列 id；label/hint 一律由主进程从主窗 CMD_ITEMS 取回（本文件零文案）。
  const DB_CAPS = ['search', 'save', 'diary-today', 'random', 'theme', 'top'];

  let items = [];          // 主进程回填的 [{ id, label, hint }]
  let dragging = null;     // 拖拽会话 { ox, oy, sx, sy, moved } | null
  let suppressClick = false;

  function renderRing() {
    if (!ringEl) return;
    ringEl.innerHTML = '';
    const list = items.length ? items : DB_CAPS.map((id) => ({ id: id, label: id, hint: '' }));
    const step = list.length > 1 ? 90 / (list.length - 1) : 0;
    list.forEach((it, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dbubble-item';
      b.dataset.cmd = it.id;
      b.textContent = it.label;
      b.title = it.label + (it.hint ? '（' + it.hint + '）' : '');
      b.setAttribute('aria-label', it.label);
      // 桌面球靠窗体左上角 → 环朝右下展开：0° → 90°
      b.style.setProperty('--a', (0 + i * step) + 'deg');
      b.style.setProperty('--i', String(i));
      b.addEventListener('click', (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        // ★ 顺序硬契约（同主窗应用内球）：先执行动作、再收环。
        //   动作由主窗执行（本窗只发 id），故无「重建导致 click 丢失」问题；
        //   但收环放最后仍是对的：让位给即将出现的界面。
        fly(it.id);
        hideRing();
      });
      ringEl.appendChild(b);
    });
  }

  function ringOn() { return !!(dbubbleEl && dbubbleEl.classList.contains('ring-on')); }
  function showRing() {
    if (!dbubbleEl) return;
    if (!dbubbleEl.classList.contains('ring-on')) {
      renderRing();
      dbubbleEl.classList.add('ring-on');
    }
    if (ballEl) ballEl.setAttribute('aria-expanded', 'true');
  }
  function hideRing() {
    if (!dbubbleEl) return;
    dbubbleEl.classList.remove('ring-on');
    if (ballEl) ballEl.setAttribute('aria-expanded', 'false');
  }
  function toggleRing() { if (ringOn()) hideRing(); else showRing(); }

  /** 转发动作 id 给主进程 → 主窗从 CMD_ITEMS 执行 */
  function fly(id) {
    try {
      if (window.api && typeof window.api.dbCmd === 'function') window.api.dbCmd(id);
    } catch (_) { /* 主窗可能已关：静默（球仍在，点了没反应） */ }
  }

  // ---------- 拖拽：无边框窗体 → 算坐标后经主进程 setPosition ----------
  function onDown(e) {
    suppressClick = false;
    if (!e || e.button !== 0) return;
    // sx/sy = 拖拽起点时**窗体左上角的屏幕坐标** = 当前鼠标屏幕坐标 - 鼠标在窗体内的偏移。
    //   球窗 56×56 且无边框 → 鼠标在窗体内的偏移可直接用 clientX/clientY。
    const sx = (typeof e.screenX === 'number' ? e.screenX : 0) - (typeof e.clientX === 'number' ? e.clientX : 0);
    const sy = (typeof e.screenY === 'number' ? e.screenY : 0) - (typeof e.clientY === 'number' ? e.clientY : 0);
    dragging = { ox: e.screenX, oy: e.screenY, sx: sx, sy: sy, moved: false };
    if (dbubbleEl) dbubbleEl.classList.add('dragging');
    hideRing();
  }
  function onMove(e) {
    if (!dragging) return;
    const dx = e.screenX - dragging.ox;
    const dy = e.screenY - dragging.oy;
    if (!dragging.moved) {
      if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      dragging.moved = true;
    }
    // 绝对屏幕坐标 = 起始屏幕坐标 + 位移（窗体外坐标由主进程 setPosition 落定）
    try {
      if (window.api && typeof window.api.dbMove === 'function') {
        window.api.dbMove(dragging.sx + dx, dragging.sy + dy);
      }
    } catch (_) {}
    if (e.preventDefault) e.preventDefault();
  }
  function onUp() {
    if (!dragging) return;
    const moved = dragging.moved;
    dragging = null;
    if (dbubbleEl) dbubbleEl.classList.remove('dragging');
    if (moved) {
      suppressClick = true;
      // 拖拽结束落盘位置（主进程在 dbMove 里已写 settings；这里只确保最终值落定）
      try {
        if (window.api && typeof window.api.dbSet === 'function') window.api.dbSet({});
      } catch (_) {}
    }
  }

  function onClick(e) {
    if (e && e.stopPropagation) e.stopPropagation();
    if (suppressClick) { suppressClick = false; return; }
    toggleRing();
  }

  // ---------- 主题联动（独立进程，需主窗推送）----------
  function applyTheme(name) {
    if (!name) return;
    try { document.body.dataset.theme = String(name); } catch (_) {}
  }

  // ---------- 启动 ----------
  function boot() {
    // 动作清单 + 开关 + 位置 一次取回；主题跟随主窗
    try {
      if (window.api && typeof window.api.dbGet === 'function') {
        window.api.dbGet().then((r) => {
          if (!r || !r.ok) return;
          // 位置由主进程 setPosition 决定（窗体已就位）；此处只处理动作清单与主题
          if (Array.isArray(r.items)) items = r.items;
          if (r.theme) applyTheme(r.theme);
          renderRing();
        }).catch(() => {});
      }
    } catch (_) {}
    if (window.api && typeof window.api.onThemeChanged === 'function') {
      window.api.onThemeChanged((th) => applyTheme(th));
    }
    renderRing();
  }

  if (ballEl) {
    ballEl.addEventListener('click', onClick);
    ballEl.addEventListener('mousedown', onDown);
  }
  if (dbubbleEl) {
    dbubbleEl.addEventListener('mouseleave', hideRing);
    dbubbleEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && ringOn()) { e.preventDefault(); hideRing(); if (ballEl) ballEl.focus(); }
    });
  }
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  window.addEventListener('blur', onUp);
  document.addEventListener('click', (e) => {
    if (!ringOn() || !dbubbleEl || !e) return;
    if (dbubbleEl.contains(e.target)) return;
    hideRing();
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
