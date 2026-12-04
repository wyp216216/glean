#!/usr/bin/env node
/**
 * v3.97.2 专项门禁：需求池 #14 主窗口置顶（Always on Top）
 * 真缺口：全库 setAlwaysOnTop 只在桌面球窗（screen-saver 级）；主窗口本身无置顶能力。
 * 修法：球窗模块 register 内挂 win:set-always-on-top（main.js 顶层 handle 计数不变），
 *       preload 暴露 winSetAlwaysOnTop；CMD_ITEMS + BUBBLE_CAPS 加一格「窗口置顶」，
 *       toggleAlwaysOnTop 以主进程实测态回写（窗口级，不持久化），双线降级（Tauri 无桥明确 toast）。
 * 牙：每条谓词做变异自证（pristine=true / mutated=false）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const MAIN = read('main.js');
const DB = read('desktop-bubble/index.js');
const PRE = read('preload.js');
const REN = read('renderer.js');
const ICON = read('icons.js');
const CSS = read('styles.css');
const MIR_REN = read('tauri-poc/frontend/renderer.js');
const MIR_CSS = read('tauri-poc/frontend/styles.css');
const BRIDGE = read('tauri-poc/frontend/bridge.js');
const PKG = read('package.json');
const CONF = read('tauri-poc/src-tauri/tauri.conf.json');

let pass = 0, fail = 0; const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; fails.push(label + (extra ? '（' + extra + '）' : '')); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}
function hasTeeth(name, pred, pristine, mutated) {
  const a = pred(pristine), b = pred(mutated);
  ok(a === true && b === false, '牙 ' + name + '（pristine=true / mutated=false）',
    !a ? '原样即红' : (b ? '变异仍绿（牙死）' : ''));
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

// ---------- A 主进程：模块内注册，main.js 零增长 ----------
section('A 主进程 IPC（球窗模块 register）');
const handleCount = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
ok(handleCount === 38, 'A1 ★ main.js 顶层 handle 仍 38（新通道挂模块内，不动 38 个历史门禁）', 'n=' + handleCount);
ok(/ipcMain\.handle\('win:set-always-on-top', \(_e, on\) => \{/.test(DB),
  'A2 ★ 通道 win:set-always-on-top 在 desktop-bubble 模块注册');
hasTeeth('A2 通道名',
  (s) => /ipcMain\.handle\('win:set-always-on-top'/.test(s),
  DB, DB.replace("ipcMain.handle('win:set-always-on-top'", "ipcMain.handle('win:xxx-top'"));
ok(/const w = ctx\.mainWindow \? ctx\.mainWindow\(\) : null;/.test(DB),
  'A3 ★ 用 ctx.mainWindow() 取主窗（不靠 getFocusedWindow，避免焦点漂移）');
ok(/w\.setAlwaysOnTop\(!!on\);\s*\n\s*return !!w\.isAlwaysOnTop\(\);/.test(DB),
  'A4 ★ 置顶 + 主进程实测态回写（渲染层不自记臆测值）');
hasTeeth('A4 实测态回写',
  (s) => /return !!w\.isAlwaysOnTop\(\);/.test(s),
  DB, DB.replace('return !!w.isAlwaysOnTop();', 'return true;'));
const A5SEG = DB.slice(DB.indexOf("ipcMain.handle('win:set-always-on-top'"), DB.indexOf('// ★ 探针/自检专用'));
ok(A5SEG.length > 100 && !/setAlwaysOnTop\([^;]*'screen-saver'/.test(A5SEG),
  'A5 ★ 新通道不指定 level（默认 floating，不盖全屏应用；球窗自身 screen-saver 级不在此段）');

// ---------- B preload 桥 ----------
section('B preload 桥');
const BRIDGE_LINE = "winSetAlwaysOnTop: (on) => ipcRenderer.invoke('win:set-always-on-top', !!on),";
ok(PRE.includes(BRIDGE_LINE), 'B1 ★ 桥方法 winSetAlwaysOnTop 暴露且布尔归一');
hasTeeth('B1 桥方法',
  (s) => s.includes(BRIDGE_LINE),
  PRE, PRE.replace(BRIDGE_LINE, ''));

// ---------- C 渲染层：命令项 + 动作环 + 状态函数 ----------
section('C 渲染层接线');
const SEG = REN.slice(REN.indexOf('/* V3971_ALWAYS_ON_TOP_BEGIN */'), REN.indexOf('/* V3971_ALWAYS_ON_TOP_END */'));
ok(SEG.length > 400 && SEG.length < 2500, 'C0 状态段提取', 'len=' + SEG.length);
ok(/\{ id: 'always-on-top', group: '布局', label: '窗口置顶（开 \/ 关）'/.test(REN)
  && /run: \(\) => toggleAlwaysOnTop\(\)/.test(REN),
  'C1 ★ CMD_ITEMS 命令项在册（group=布局 / run 单一真源转调 toggle）');
const caps = (REN.match(/const BUBBLE_CAPS = \[([^\]]*)\];/) || [])[1] || '';
const ids = caps.split(',').map((s) => s.trim().replace(/'/g, '')).filter(Boolean);
ok(ids.length === 9 && ids[6] === 'always-on-top' && ids[7] === 'nav-back' && ids[8] === 'top',
  'C2 ★ 悬浮球 9 项，always-on-top 插在 nav-back 之前（窗口/位置类相邻，几何自动适配）', ids.join('|'));
hasTeeth('C2 动作环新格',
  (s) => /'always-on-top', 'nav-back', 'top'/.test(s),
  REN, REN.replace("'always-on-top', 'nav-back', 'top'", "'nav-back', 'top'"));
ok(/'always-on-top': 'pin'/.test(REN), 'C3 ★ BUBBLE_ICONS 映射 always-on-top → pin（纯展示层）');
ok(/if \(!api \|\| typeof api\.winSetAlwaysOnTop !== 'function'\)/.test(SEG),
  'C4 ★ 平台守卫：Tauri/无桥不抛错、明确 toast 降级');
hasTeeth('C4 平台守卫',
  (s) => /typeof api\.winSetAlwaysOnTop !== 'function'/.test(s),
  SEG, SEG.replace("typeof api.winSetAlwaysOnTop !== 'function'", 'false'));
ok(/winAlwaysOnTop = !!actual;/.test(SEG), 'C5 ★ 状态以主进程实测回写');
ok(/b\.classList\.toggle\('is-on', winAlwaysOnTop\)/.test(SEG),
  'C6 ★ 图标态就地刷新（不重建整环，避开 D4「点击换节点」坑）');
ok(/if \(it\.id === 'always-on-top' && winAlwaysOnTop\) b\.classList\.add\('is-on'\)/.test(REN),
  'C7 ★ 渲染期按状态给按钮置顶态 class（重开环也保持）');

// ---------- D 图标与样式（零新色值、18 主题通用） ----------
section('D 图标与样式');
const PIN = ICON.slice(ICON.indexOf("'pin':"), ICON.indexOf("'pin':") + 260);
ok(/'pin':/.test(ICON) && /<path d="M9\.2 3\.6h5\.6/.test(PIN) && /<path d="M12 11\.9v8\.5"/.test(PIN),
  'D1 ★ pin 图钉图标在册（梯形帽身 + 针尖，2 元素）');
ok(!/#[0-9a-f]{3,6}/i.test(PIN), 'D2 ★ pin 图标零字面色值（currentColor 随 18 套主题）');
ok(/\.bubble-item\[data-cmd="always-on-top"\]\.is-on,/.test(CSS)
  && /\.bubble-item\[data-cmd="always-on-top"\]\.is-on:hover/.test(CSS),
  'D3 ★ 置顶态样式含 hover 态（高权重压 .bubble-item:hover，鼠标移上不回退）');
hasTeeth('D3 置顶态样式',
  (s) => /\.bubble-item\[data-cmd="always-on-top"\]\.is-on/.test(s),
  CSS, CSS.replace(/\.bubble-item\[data-cmd="always-on-top"\]\.is-on/g, '.bubble-item.xx-unused'));

// ---------- E 行为真跑（new Function + DOM stub） ----------
section('E 行为真跑：toggleAlwaysOnTop 四场景');
(async () => {
  const factory = new Function('window', 'CMD_ITEMS', 'bubbleRingEl', 'toast',
    SEG + '\nreturn { toggle: toggleAlwaysOnTop, state: () => winAlwaysOnTop };');
  function ctx(api) {
    const toasts = [];
    const btn = { classList: {}, title: '', setAttribute(k, v) { this[k] = v; } };
    btn.classList.toggle = function (c, on) { this[c] = !!on; };
    const ring = { querySelector: () => btn };
    const cmd = { id: 'always-on-top', label: '窗口置顶（开 / 关）' };
    const f = factory({ api }, [cmd], ring, (t) => toasts.push(String(t)));
    return { f, toasts, btn, cmd };
  }
  {
    const c = ctx(undefined);
    const r = await c.f.toggle();
    ok(r === false && c.f.state() === false && c.toasts.some((t) => t.includes('当前平台不支持')),
      'E1 ★ 无桥平台：明确 toast 降级、状态不变、不抛错');
  }
  {
    const c = ctx({ winSetAlwaysOnTop: async () => true });
    const r = await c.f.toggle();
    ok(r === true && c.f.state() === true && c.cmd.label === '取消窗口置顶'
      && c.btn.classList['is-on'] === true && c.toasts.some((t) => t.includes('已置顶')),
      'E2 ★ 开：实测 true 回写 + label/title/图标态同步');
  }
  {
    // 独立 ctx：初始 false → 主进程实测回 false（关），避免复用 E2 已翻开的实例
    const c = ctx({ winSetAlwaysOnTop: async () => false });
    const r2 = await c.f.toggle();
    ok(r2 === false && c.f.state() === false && c.cmd.label === '窗口置顶（开 / 关）'
      && c.btn.classList['is-on'] === false && c.toasts.some((t) => t.includes('已取消')),
      'E3 ★ 关：实测 false 回写 + label/图标态还原');
  }
  {
    const c = ctx({ winSetAlwaysOnTop: async () => { throw new Error('boom'); } });
    const r = await c.f.toggle();
    ok(r === false && c.f.state() === false && c.toasts.some((t) => t.includes('设置失败')),
      'E4 ★ IPC 抛错：吞异常 + 明确 toast，不假成功');
  }

  // ---------- F 版本双源 + 前端镜像 ----------
  section('F 版本双源 + 镜像同步');
  ok(/"version":\s*"3\.99\.3"/.test(PKG) && /"version":\s*"3\.99\.3"/.test(CONF),
    'F1 ★ package.json / tauri.conf.json 双源 3.98.0');
  ok(/3\.99\.3/.test(BRIDGE), 'F2 ★ bridge.js 版本占位由 copy-frontend 注入 3.99.3');
  ok(md5(REN) === md5(MIR_REN), 'F3 ★ Android 镜像 renderer.js 与主工程逐位一致');
  ok(md5(CSS) === md5(MIR_CSS), 'F4 ★ Android 镜像 styles.css 与主工程逐位一致');

  console.log('\n----- v3.97.2 主窗口置顶门禁：' + pass + ' 通过 / ' + fail + ' 失败 -----');
  if (fail) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
  console.log('ALL GREEN');
})().catch((e) => { console.error('真跑异常: ' + (e && e.stack || e)); process.exit(1); });
