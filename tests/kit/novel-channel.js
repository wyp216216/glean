/* ============================================================================
 * tests/kit/novel-channel.js —— novel/index.js 通道沙箱（批 7c 沉淀块 #2）
 *
 * 为什么有它：6c / 7a 两批里，「把 novel/index.js 的真源码装进沙箱 + 假 ipcMain + 真 fs 临时库
 * + 注入式 safeJoin」这段写了两遍（check_v3_submission F 段、check_v2216/7a 那批），
 * 第二次手写时就该抽出来。
 *
 * 设计要点（都是踩过的坑）：
 *   · **装源码不 require**：门禁的牙要跑「变异后的源码」，require 缓存给不了这个能力 →
 *     一律 new Function('module','exports','require','__dirname', src) 装。
 *   · **相对 require 改指仓库目录**：源码里 require('./ooxml') 之类要能解析到 novel/ 下。
 *   · **safeJoin 注入**：与 main.js 同口径（resolve + 前缀判定，越界抛 403），
 *     这样「越界拒绝」是被测代码的行为，不是沙箱自己拦的。
 *   · **freshDir 每次清空重建**：牙的原始态会真落盘，不清目录 → 变异态读到上次的残留 →
 *     pristine/mutated 双 true = 假牙（7a 第一次跑就踩了）。
 *
 * 用法：
 *   const kit = require('../../tests/kit/novel-channel');
 *   const api = kit.loadNovel({ root: __dirname, libRoot: dir });   // { handlers, register, lib, ctx }
 *   const r = api.call('novel:submissionPacket', payload);           // 走假 ipcMain 的真实 handler
 *   const pack = kit.packOf(src, libRoot);                            // 取 register._submissionPacket 出口
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

/** 与 main.js 同口径的 safeJoin：resolve + 前缀判定，越界抛 403（带 code） */
function safeJoinStrict(root, rel) {
  const base = path.resolve(root);
  const full = path.resolve(base, String(rel == null ? '' : rel));
  if (full !== base && !full.startsWith(base + path.sep)) {
    const e = new Error('路径越界，已拒绝');
    e.code = 403;
    throw e;
  }
  return full;
}

/** 每次清空重建（牙的原始态会真落盘 —— 不清 = 假牙） */
function freshDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 目录列举（不抛）：用于「拒绝之后一个文件都没落盘」这类反向证据 */
function listDirSafe(root, rel) {
  try { return fs.readdirSync(path.join(root, rel || '')).sort(); } catch (_) { return []; }
}

/**
 * 把 novel/index.js 源码装进沙箱并 register 一次。
 * @param {string} src   novel/index.js 源码（可以是变异后的）
 * @param {string} libRoot 真 fs 临时库根
 * @param {object} [opts] { root: 仓库根（默认按本文件位置推两级）, lib: 自定义库对象 }
 * @returns {{handlers, register, lib, ctx, call}}
 */
function loadNovel(src, libRoot, opts) {
  const o = opts || {};
  const ROOT = o.root || path.resolve(__dirname, '..', '..');
  const mod = { exports: {} };
  const handlers = {};
  const lib = o.lib || { id: 'lib-kit', name: '沙箱库', path: libRoot };
  const ctx = {
    activeLib: () => lib,
    findLib: () => lib,
    safeJoin: safeJoinStrict,
    scheduleIndex: () => { },
    diag: () => { },
  };
  // 相对 require 改指仓库 novel/ 目录（源码里的 './ooxml' 等要能解析）
  const req = (p) => (String(p).charAt(0) === '.' ? require(path.resolve(ROOT, 'novel', p)) : require(p));
  new Function('module', 'exports', 'require', '__dirname', src)(mod, mod.exports, req, path.join(ROOT, 'novel'));
  const register = mod.exports.register;
  if (typeof register !== 'function') {
    const e = new Error('novel/index.js 未导出 register(ipcMain, ctx)');
    e.code = 'NO_REGISTER';
    throw e;
  }
  register({ handle: (ch, fn) => { handlers[ch] = fn; } }, ctx);
  const call = (channel, ...args) => {
    const h = handlers[channel];
    if (typeof h !== 'function') {
      return { ok: false, code: 'NO_CHANNEL', message: '通道未注册：' + channel, data: null };
    }
    return h({}, ...args);
  };
  return { handlers, register, lib, ctx, call };
}

/**
 * 取「出包落盘」这一段的**同步**出口（register._submissionPacket）。
 * ★ 红态护栏：没实现时返回恒失败桩 —— 让后续断言逐条红，而不是整段崩掉。
 */
function packOf(src, libRoot, opts) {
  let api = null;
  try { api = loadNovel(src, libRoot, opts); } catch (e) {
    return () => ({ ok: false, code: (e && e.code) || 'LOAD_FAIL', message: String(e && e.message), data: null });
  }
  const fn = (api.register && typeof api.register._submissionPacket === 'function') ? api.register._submissionPacket : null;
  if (!fn) return () => ({ ok: false, code: 'NO_IMPL', message: 'register._submissionPacket 未导出', data: null });
  return (a) => fn(api.lib, a);
}

module.exports = { loadNovel, packOf, safeJoinStrict, freshDir, listDirSafe };
