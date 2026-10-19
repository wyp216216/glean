'use strict';
// storyboard/index.js —— v3.0 批 9b-1（REQ-2506 / REQ-2510）：AI 素材「产出目录」三通道
//
// 定位：批 9a 是**零 IO 的纯函数层**（蓝图解析 / 适配器注册表 / 编译），本模块是它的落盘端。
//   main.js 只 `require('./storyboard/index').register(ipcMain, ctx)`，
//   因此 **main.js 的 `ipcMain.handle(` 计数保持 33 不变**（3 条通道全在本模块内 register）。
//
// 目录布局：`<库>/素材/<分镜名>/`
//   · `<分镜名>` = 分镜卡标题（md 里 `## S01-山巅月下` 的 `S01-山巅月下`），**不是**文档 rel。
//     通道入参字段名叫 `rel` 是沿用本项目既有参数位命名（history / office 同形），语义上是「分镜名」。
//     净化（Windows 非法字符 / 控制字符 / 尾点尾空格 / 长度）**在本层完成**，下游拿到的一定是安全单段名。
//   · 「素材」是**顶层目录名**（`SB_ROOT`），不是通用词。路径判据一律用 `isMaterialRel()`（带斜杠的顶层前缀），
//     裸词 `素材` 不命中 —— 否则 `正文/素材.txt` 这类只是名字里含「素材」的普通文档会被误当成素材路径。
//
// 三条通道（统一响应 { ok, code, message, data }，错误码复用 sync/errors 的 E.*）：
//   storyboard:outputs     { libId, rel }         → { dir, files:[{name,size,mtimeMs}] }   sideEffect=read（免审批）
//   storyboard:ensureDir   { libId, rel }         → { dir, created }                       sideEffect=write（走审批）
//   storyboard:openOutput  { libId, rel, name }   → { path }                               sideEffect=write（走审批）
//   · outputs 在**目录不存在时返回空数组而不是报错**：没有素材是正常状态（新分镜一张图都没生成），
//     不是错误。报错会让 UI 把「还没做」显示成「坏了」，这是两种完全不同的用户动作。
//     同理，本模块自己写的 `.gitignore` 不进 `files`（它是记账文件，不是素材产出）。
//   · openOutput 交系统默认播放器（`ctx.shell.openPath`），成功判定照 Electron 语义：
//     该 API 返回**非空字符串**表示失败、空串表示成功。
//
// 批 9b-2（REQ-2507）在 ensureDir 上加了**可选** `adapter`：带它就是「准备产出 + 编译提示词」。
//   ★ 为什么不新开一条 storyboard:generate：主理人裁决 B9-6「不开新 IPC 通道」——
//     preload 的 storyboard 桥是**闭集三条**（_check_v3_storyboard F10 逐条钉死），
//     且 handle / invoke 计数必须保持 33 / 128。生成动作做成**注册表工具** `glean.storyboard_generate`
//     （sideEffect='danger' → 每次都要用户点头），本模块只把请求转交给 `ctx.gateInvoke`
//     （与 cloud 模块的 syncViaGate / gateInvoke 同一注入口径），**自己绝不执行、不编译、不联网**。
//   ★ 顺序是「先闸门、后落盘」：拒绝或未实现 → **零副作用**（连素材目录都不建），
//     免得用户点了「拒绝」却发现自己库里多了一个目录。
//   ★ 注入缺失 → fail-closed（NO_GATE），绝不因为没注入就自己直连或假装成功。
//
// git 隔离双保险之一（本模块负责的 ①）：
//   ① `ensureDir` 在**分镜目录内**自写 `.gitignore`，内容就一行 `*` —— 产品只动自己创建的目录，
//      素材（几十 MB 的 mp4 / png）不进版本库。
//   ② `sync/git-engine.js` 的 `collectChanges()` 另有运行时过滤（`isMaterialRel()` 命中即跳过）——
//      因为 isomorphic-git 的 `statusMatrix` **默认不应用 gitignore**，只靠 ① 不够。
//   ★ 库根 `.gitignore` 与 `sync/git-engine.js` 的 `GITIGNORE` 常量都不属于本模块，一个字节都不碰。
//
// 纪律：CommonJS、零第三方依赖、**不 require('electron')**、不写 stdout（诊断一律走 ctx.diag）。
//   不 require('electron') 是为了门禁能直接 `require()` 本模块、用假 ipcMain 跑真 handler。

const fs = require('fs');
const path = require('path');
const { E, redactSecrets } = require('../sync/errors');

/* V3_SB_OUTPUT_PURE_BEGIN */
// ---- 纯逻辑区（不依赖 fs / 模块外状态，门禁直接 require 单测）----
const SB_ROOT = '素材';          // 素材顶层目录名（判据锚，别改成裸词匹配）
const GITIGNORE_NAME = '.gitignore';
const GITIGNORE_BODY = '*\n';    // 目录内 .gitignore 的全部内容：一行 `*`
const NAME_MAX = 80;             // 净化后单段名长度上限（Windows 全路径 260 的老坑，留足余量）
// Windows 九个非法字符 < > : " / \ | ? * + 全部 C0 控制字符（\u0000-\u001f）
const WIN_BAD_RE = /[<>:"/\\|?*\u0000-\u001f]/g;
// Windows 不允许文件名以点或空格结尾（`S01.` / `S01 ` 都会建不出来或建出来删不掉）
const TRAIL_DOT_SPACE_RE = /[. ]+$/;

/**
 * 分镜名净化：非法字符 → `_`，去尾点尾空格，超长截断。
 * 判定顺序是契约的一部分（门禁逐条断言），不要重排。
 * @param {string} title 分镜卡标题
 * @returns {{ok:true,name:string,truncated:boolean}|{ok:false,reason:'empty'|'escape'}}
 */
function sanitizeEntryName(title) {
  if (typeof title !== 'string') return { ok: false, reason: 'empty' };
  let s = title.trim();
  if (!s) return { ok: false, reason: 'empty' };
  s = s.replace(WIN_BAD_RE, '_');
  // 目录穿越：净化后仍是纯 `.` / `..` → 拒（**必须早于去尾点**，否则 `..` 会先被削成空串、
  //   错误原因变成 'empty'，虽然同样拒绝，但「疑似穿越」这个诊断事实就丢了）
  if (s === '.' || s === '..') return { ok: false, reason: 'escape' };
  s = s.replace(TRAIL_DOT_SPACE_RE, '');
  s = s.trim();
  if (!s) return { ok: false, reason: 'empty' };
  let truncated = false;
  if (s.length > NAME_MAX) {
    s = s.slice(0, NAME_MAX).replace(TRAIL_DOT_SPACE_RE, '');
    truncated = true;
    if (!s) return { ok: false, reason: 'empty' };
  }
  return { ok: true, name: s, truncated };
}

/**
 * 「是不是素材顶层目录下的路径」—— git 过滤与路径判据的**唯一真源**。
 * ★ 只认顶层前缀 `素材/`（带斜杠）与目录自身 `素材`：
 *   命中：`素材/a.mp4`、`素材/S01-山巅月下/clip.mp4`、`素材`
 *   不命中：`正文/素材.txt`（只是名字里含「素材」）、`我的素材/a.mp4`、`a/素材/b.md`
 * @param {string} p 仓库内相对路径
 * @returns {boolean}
 */
function isMaterialRel(p) {
  const t = String(p == null ? '' : p).replace(/\\/g, '/');
  return t === SB_ROOT || t.startsWith(SB_ROOT + '/');
}

/** 分镜名 → 库内相对目录（`素材/<分镜名>`） */
function materialRelOf(name) {
  return SB_ROOT + '/' + String(name == null ? '' : name);
}
/* V3_SB_OUTPUT_PURE_END */

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag(redactSecrets(msg)); } catch (_) { } };
  function ok(data) { return { ok: true, code: 0, message: '成功', data }; }
  function fail(code, message, data) {
    return { ok: false, code, message: message || '失败', data: data === undefined ? null : data };
  }
  function guard(fn) {
    return Promise.resolve()
      .then(fn)
      .catch((e) => {
        if (e && typeof e.code === 'number') return fail(e.code, e.message, e.data);
        return fail(E.UNKNOWN, redactSecrets((e && e.message) || String(e)));
      });
  }

  // ---------- 批 9b-2（REQ-2507）：生成动作的转交口 ----------
  // **本模块不实现生成**：编译 + 审批 + 成本明示都在注册表工具 glean.storyboard_generate 里
  //   （tools/glean-tools.js + ai/index.js）。这里只做「注入的函数调用 + 形状归一 + 拒绝语义」。
  const gateInvoke = (typeof ctx.gateInvoke === 'function') ? ctx.gateInvoke : null;
  const GATE_TOOL_ID = 'glean.storyboard_generate';
  /**
   * 经审批闸门跑一次生成。
   * @returns {Promise<{ok:boolean, denied:boolean, code:(string|number|undefined), message:string,
   *                    prompt:string, costNote:string, next:string, warnings:string[], adapter:(object|null)}>}
   * ★ 失败语义分三类，UI 靠它们说三种不同的话（不能混成一句「失败」）：
   *   denied=true  用户拒绝/超时 → 「已取消生成」；
   *   code=NOT_IMPLEMENTED → 「该平台 API 未接入」（不是错误，是本版的能力边界）；
   *   其余          → 真失败（找不到卡 / 不是分镜卡 / 编译异常）。
   */
  async function runGenerate(payload) {
    const empty = {
      ok: false, denied: false, code: undefined, message: '', prompt: '', costNote: '', next: '',
      warnings: [], adapter: null,
    };
    if (!gateInvoke) {
      return Object.assign({}, empty, { code: 'NO_GATE', message: '审批链路未就绪（gateInvoke 未注入），未编译提示词' });
    }
    let r = null;
    try { r = await gateInvoke(GATE_TOOL_ID, payload); } catch (e) {
      diag('生成转交失败: ' + ((e && e.message) || e));
      return Object.assign({}, empty, { code: 'GATE_ERROR', message: '生成失败：' + ((e && e.message) || e) });
    }
    if (!r) return Object.assign({}, empty, { code: 'NO_RESULT', message: '生成无返回' });
    if (r.denied) {
      return Object.assign({}, empty, { denied: true, code: 'DENIED', message: String(r.error || '未获授权') });
    }
    const ex = (r.extra && typeof r.extra === 'object') ? r.extra : {};
    return {
      ok: r.ok === true,
      denied: false,
      code: ex.code,
      message: r.ok === true ? '' : String(r.error || ex.message || '生成失败'),
      prompt: String(ex.prompt || ''),
      costNote: String(ex.costNote || ''),
      next: String(ex.next || ''),
      warnings: Array.isArray(ex.warnings) ? ex.warnings.slice() : [],
      adapter: (ex.adapter && typeof ex.adapter === 'object') ? ex.adapter : null,
    };
  }

  // 公共前置：分镜名净化 + 库存在 + 落在库内（safeJoin 归一后判定）
  function resolveEntry(libId, rel) {    const v = sanitizeEntryName(rel);
    if (!v.ok) {
      return {
        err: fail(E.PARAM,
          v.reason === 'empty' ? '分镜名为空（分镜卡标题必须是有效字符），已拒绝' : '分镜名不合法（疑似目录穿越），已拒绝'),
      };
    }
    const lib = (typeof libId === 'string' && libId) ? ctx.findLib(libId) : null;
    if (!lib || !lib.path) return { err: fail(E.LOCAL_IO, '文档库不存在') };
    let dir;
    try {
      dir = ctx.safeJoin(lib.path, materialRelOf(v.name));
    } catch (_) {
      return { err: fail(E.PATH_ESCAPE, '路径越界，已拒绝') };
    }
    return { lib, name: v.name, truncated: v.truncated, dir };
  }

  // 列目录：不存在 / 不是目录 → 空数组（不是错误）。只收普通文件，逐条兜底层 stat 失败。
  function listFiles(dir) {
    let ents;
    try {
      if (!fs.existsSync(dir)) return [];
      if (!fs.statSync(dir).isDirectory()) return [];
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      diag('读素材目录失败: ' + ((e && e.message) || e));
      return [];
    }
    const out = [];
    for (const ent of ents) {
      if (!ent || !ent.isFile || !ent.isFile()) continue;
      // 本模块自己写的 .gitignore 是**记账文件**，不是「素材产出」→ 不列进 files
      //   （列出来的话 UI 的素材清单里会永远多一个用户从没生成过的条目）
      if (ent.name === GITIGNORE_NAME) continue;
      try {
        const st = fs.statSync(path.join(dir, ent.name));
        out.push({ name: ent.name, size: st.size, mtimeMs: st.mtimeMs });
      } catch (_) { /* 单条读不到就跳过，不连累整次列举 */ }
    }
    out.sort((a, b) => (a.name < b.name ? -1 : (a.name > b.name ? 1 : 0)));
    return out;
  }

  // ==================== storyboard:outputs（read，免审批） ====================
  ipcMain.handle('storyboard:outputs', (_e, args) => guard(async () => {
    args = args || {};
    const r = resolveEntry(args.libId, args.rel);
    if (r.err) return r.err;
    return ok({ dir: r.dir, files: listFiles(r.dir) });
  }));

  // ==================== storyboard:ensureDir（write，走审批） ====================
  // 批 9b-2：可选 `adapter` —— 带它就是「准备产出 + 编译提示词」，见文件头注释。
  ipcMain.handle('storyboard:ensureDir', (_e, args) => guard(async () => {
    args = args || {};
    const r = resolveEntry(args.libId, args.rel);
    if (r.err) return r.err;
    const adapterKey = String(args.adapter == null ? '' : args.adapter).trim();
    let generate = null;
    if (adapterKey) {
      generate = await runGenerate({
        rel: r.name,
        adapter: adapterKey,
        styleId: String(args.styleId == null ? '' : args.styleId),
      });
      if (!generate.ok) {
        // ★ 先闸门、后落盘：拒绝 / 未接入 / 编译失败 → **零副作用**
        const code = generate.denied ? E.FORBIDDEN
          : (generate.code === 'NOT_IMPLEMENTED' ? E.NOT_CONFIGURED : E.UNKNOWN);
        const msg = generate.denied
          ? '已取消生成（未获授权）：未编译提示词、未创建素材目录'
          : String(generate.message || '生成失败');
        return Object.assign(fail(code, msg, { generate: generate }), { denied: generate.denied === true });
      }
    }
    const existed = fs.existsSync(r.dir);
    try {
      fs.mkdirSync(r.dir, { recursive: true });
    } catch (e) {
      diag('建素材目录失败: ' + ((e && e.message) || e));
      return fail(E.LOCAL_IO, '素材目录创建失败: ' + ((e && e.message) || e));
    }
    // git 隔离 ①：只在本分镜目录内写 .gitignore（内容一行 `*`），库根 .gitignore 不归本模块管
    let gi;
    try {
      gi = ctx.safeJoin(r.dir, GITIGNORE_NAME);
    } catch (_) {
      return fail(E.PATH_ESCAPE, '路径越界，已拒绝');
    }
    try {
      fs.writeFileSync(gi, GITIGNORE_BODY, 'utf-8');
    } catch (e) {
      diag('写素材目录 .gitignore 失败: ' + ((e && e.message) || e));
      return fail(E.LOCAL_IO, '素材目录已建，但 .gitignore 写入失败（素材可能被提交）: ' + ((e && e.message) || e));
    }
    return ok({ dir: r.dir, created: !existed, generate: generate });
  }));

  // ==================== storyboard:openOutput（write，走审批） ====================
  ipcMain.handle('storyboard:openOutput', (_e, args) => guard(async () => {
    args = args || {};
    const r = resolveEntry(args.libId, args.rel);
    if (r.err) return r.err;
    const name = String(args.name == null ? '' : args.name).trim();
    if (!name) return fail(E.PARAM, '素材文件名不能为空');
    if (name.indexOf('\0') >= 0) return fail(E.PATH_ESCAPE, '路径越界，已拒绝');
    // 文件名必须是**单段**：任何分隔符 / `..` 段一律拒（不做「净化后凑合用」—— 打开文件的路径不猜）
    if (name.indexOf('/') >= 0 || name.indexOf('\\') >= 0) return fail(E.PATH_ESCAPE, '路径越界，已拒绝');
    if (name === '.' || name === '..') return fail(E.PATH_ESCAPE, '路径越界，已拒绝');
    let abs;
    try {
      abs = ctx.safeJoin(r.dir, name);
    } catch (_) {
      return fail(E.PATH_ESCAPE, '路径越界，已拒绝');
    }
    // 二次收口：safeJoin 只保证在 r.dir 内，这里再自查一次「解析后仍在分镜目录内」
    const rootAbs = path.resolve(r.dir);
    const fileAbs = path.resolve(abs);
    if (fileAbs !== rootAbs && !fileAbs.startsWith(rootAbs + path.sep)) {
      return fail(E.PATH_ESCAPE, '路径越界，已拒绝');
    }
    let isFile = false;
    try { isFile = fs.existsSync(fileAbs) && fs.statSync(fileAbs).isFile(); } catch (_) { isFile = false; }
    if (!isFile) return fail(E.FILE_NOT_FOUND, '素材文件不存在');
    // Electron：openPath 返回非空字符串 = 失败原因；空串 = 成功
    let opened = '';
    try {
      opened = await ctx.shell.openPath(fileAbs);
    } catch (e) {
      opened = (e && e.message) || String(e);
    }
    if (typeof opened === 'string' && opened) {
      diag('openPath 失败: ' + opened);
      return fail(E.LOCAL_IO, '系统播放器无法打开: ' + opened);
    }
    return ok({ path: fileAbs });
  }));

  try { diag('storyboard 模块通道已注册（3 通道：outputs / ensureDir / openOutput）'); } catch (_) { }
  return { outputs: true, ensureDir: true, openOutput: true };
}

module.exports = {
  register,
  sanitizeEntryName,
  isMaterialRel,
  materialRelOf,
  SB_ROOT,
  GITIGNORE_NAME,
  GITIGNORE_BODY,
  NAME_MAX,
};
