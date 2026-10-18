'use strict';
// novel/index.js —— v3.0 批 6a（REQ-2202/2203）：创作内核写侧（设定卡升格 / 并入）
//
// 定位：**文档写操作单点模块**（与 office / history / prompts 同范式）。
//   渲染层只算「新内容该长什么样」（纯函数，沙箱可测），主进程只做**IO + 守卫**：
//     ① 路径越界（safeJoin）② 目标已存在不覆盖（R-05 同口径）③ 卡名同作品内唯一（重名报错不静默）
//   ★ 为什么把文本改写留在渲染层：解析器主实现在 renderer（splitCards / parseCardHeader），
//     主进程再写一套 = 第二真源。这里只留「取卡名」的最小规则（novel/cardname.js），
//     同规则由门禁 G9「同一批 fixture 两侧逐个相等」钉住。
//
// 通道（5 条）：
//   novel:cardMove { mode:'promote'|'merge', fromRel, toRel, name, content, fromContent }
//     promote = 升格（L0→L1 / L1→L2）：写新文件 + 从源册里摘掉该卡
//     merge   = 并入（L2→L1）：把卡追加到目标册尾 + 删掉单卡文件
//     ★ 两种 mode 共用**同一段**移动/落盘逻辑，只在前置校验与目标写入形态上分支。
//   novel:cards      只读：设定册里有哪些卡（UI 选择器数据源）
//   novel:outlineBuild 大纲落成（批 6a）
//   novel:relScan    批 6b（REQ-2206）：关系图**扫库**这一步（唯一需要 IO 的一步）。
//     ★ 只扫 `设定/` 子树（见 listCardFiles / cardname.isCardFile）：大纲与正文章节里的双链是
//       「引用」，不进图（那是写作台侧栏的活）。②–⑤ 的图构建是纯函数，在渲染层（见
//       renderer.js 的 V3_RELATIONS 区）—— 卡片解析器主实现在渲染层，主进程再实现一套
//       = 第二真源，与 cardname.js 头注释同一口径。
//   novel:submissionPacket 批 7a（REQ-2301）：投稿出包**落盘**（见下方 submissionPacket）。
//     ★★ 同样只是「把渲染层算好的东西写到磁盘」：不套缩进、不替换占位符、不清洗文件名。
//
// 无新增依赖：只用 fs / path。模块内零 require('electron')（ctx 注入，无头可测）。

const fs = require('fs');
const path = require('path');
const cardname = require('./cardname');

const E = {
  PARAM: 400,
  PATH_ESCAPE: 403,
  LOCAL_IO: 500,
  CARD_EXISTS: 'CARD_EXISTS',   // 目标已存在（含目标卡名已占用）：不覆盖，交用户处理
  CARD_DUP: 'CARD_DUP',         // 卡名重复：同作品内唯一，重名必须报错不静默
  UNKNOWN: 599,
};

/** 遍历设定册子树下的 .md（只读，用于卡名唯一性判定） */
function listCardFiles(root) {
  const out = [];
  const walk = (abs, rel) => {
    let ents;
    try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      if (e.name.startsWith('.')) continue;
      const r = rel ? rel + '/' + e.name : e.name;
      const a = path.join(abs, e.name);
      if (e.isDirectory()) { if (e.name === cardname.CARD_ROOT || rel) walk(a, r); continue; }
      if (/\.(md|markdown)$/i.test(e.name) && cardname.isCardFile(r)) out.push(r);
    }
  };
  walk(root, '');
  return out;
}

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag('[novel] ' + msg); } catch (_) { } };
  const ok = (data) => ({ ok: true, code: 0, message: '成功', data: data === undefined ? null : data });
  const fail = (code, message, data) => ({ ok: false, code: code, message: message || '失败', data: data === undefined ? null : data });
  const guard = async (fn) => {
    try { return await fn(); } catch (e) {
      if (e && typeof e.code === 'number') return fail(e.code, String(e.message || '失败'));
      return fail(E.UNKNOWN, String((e && e.message) || e));
    }
  };
  const libOf = (libId) => {
    const lib = (typeof libId === 'string' && libId) ? ctx.findLib(libId) : ctx.activeLib();
    return lib && lib.path ? lib : null;
  };

  /**
   * 卡名唯一性：扫设定册子树（**排除源文件**——它正被搬走，不该自己跟自己冲突）。
   * @returns {Array<{name,rels}>} 命中返回冲突清单（含全部位置）
   */
  function findDuplicates(lib, name, skipRel) {
    const target = String(name || '').trim();
    if (!target) return [];
    const rels = [];
    for (const rel of listCardFiles(lib.path)) {
      if (rel === skipRel) continue;
      let text = '';
      try { text = fs.readFileSync(path.join(lib.path, rel), 'utf8'); } catch (_) { continue; }
      if (cardname.cardNamesIn(text, rel).indexOf(target) >= 0) rels.push(rel);
    }
    return rels.length ? [{ name: target, rels: rels }] : [];
  }

  /**
   * 升格 / 并入的**唯一实现**。
   * @param {object} lib  目标库
   * @param {object} a    { mode, fromRel, toRel, name, content, fromContent }
   */
  async function cardMove(lib, a) {
    const mode = a.mode === 'merge' ? 'merge' : 'promote';
    const fromRel = String(a.fromRel || '');
    const toRel = String(a.toRel || '');
    const name = String(a.name || '').trim();
    const content = String(a.content == null ? '' : a.content);
    if (!fromRel || !toRel || !name) return fail(E.PARAM, '缺少参数（fromRel / toRel / name 必填）');
    if (!content) return fail(E.PARAM, '内容为空');
    if (fromRel === toRel) return fail(E.PARAM, '源与目标相同');

    let fromAbs, toAbs;
    try { fromAbs = ctx.safeJoin(lib.path, fromRel); } catch (_) { return fail(E.PATH_ESCAPE, '路径越界，已拒绝'); }
    try { toAbs = ctx.safeJoin(lib.path, toRel); } catch (_) { return fail(E.PATH_ESCAPE, '路径越界，已拒绝'); }
    if (!fs.existsSync(fromAbs)) return fail(E.LOCAL_IO, '源文件不存在：' + fromRel);

    // ---- 前置校验（两种 mode 的分支只在这里）----
    if (mode === 'promote') {
      // 升格的目标是「一张新卡」：文件已存在 = 已经有这张卡，绝不覆盖
      if (fs.existsSync(toAbs)) {
        return fail(E.CARD_EXISTS, '目标已存在，未覆盖：' + toRel, { rels: [toRel] });
      }
    } else {
      // 并入的目标是「已有的册」：册不在就是走错路了（不静默新建，避免把卡丢进一个空册）
      if (!fs.existsSync(toAbs)) return fail(E.LOCAL_IO, '目标册不存在：' + toRel);
    }
    // 卡名唯一（同作品内）：重名报错不静默，位置随错误一起返回
    const dup = findDuplicates(lib, name, fromRel);
    if (dup.length) {
      return fail(E.CARD_DUP, '卡名重复：' + name + '（已在 ' + dup[0].rels.join(' / ') + '）', { rels: dup[0].rels });
    }

    // ---- 落盘（两种 mode 共用这段）----
    try {
      fs.mkdirSync(path.dirname(toAbs), { recursive: true });
      if (mode === 'merge') {
        let base = '';
        try { base = fs.readFileSync(toAbs, 'utf8'); } catch (_) { base = ''; }
        if (base && !/\n$/.test(base)) base += '\n';
        fs.writeFileSync(toAbs, base + (base ? '\n' : '') + content, 'utf8');
      } else {
        fs.writeFileSync(toAbs, content, 'utf8');
      }
    } catch (e) { return fail(E.LOCAL_IO, '写入失败：' + (e && e.message)); }

    // ---- 源侧收尾：并入 = 单卡文件整体搬走（删）；升格 = 写回「摘掉该卡」的册内容 ----
    try {
      const fromContent = (typeof a.fromContent === 'string') ? a.fromContent : null;
      if (mode === 'merge' && fromContent === null) {
        fs.unlinkSync(fromAbs);
      } else if (fromContent !== null) {
        if (fromContent.trim() === '') fs.unlinkSync(fromAbs);   // 册子已被搬空 → 不留空壳
        else fs.writeFileSync(fromAbs, fromContent, 'utf8');
      }
    } catch (e) { return fail(E.LOCAL_IO, '源文件收尾失败：' + (e && e.message)); }

    diag('卡' + (mode === 'merge' ? '并入' : '升格') + '：' + fromRel + ' → ' + toRel + '（' + name + '）');
    return ok({ mode: mode, from: fromRel, to: toRel, name: name });
  }

  ipcMain.handle('novel:cardMove', (_e, args) => guard(async () => {
    args = args || {};
    const lib = libOf(args.libId);
    if (!lib) return fail(E.LOCAL_IO, '未选择文档库');
    return cardMove(lib, args);
  }));

  // 只读：设定册里现在有哪些卡（含重名冲突清单）—— UI 的「升格/并入」选择器数据源
  ipcMain.handle('novel:cards', (_e, args) => guard(async () => {
    args = args || {};
    const lib = libOf(args.libId);
    if (!lib) return fail(E.LOCAL_IO, '未选择文档库');
    const files = listCardFiles(lib.path);
    const cards = [];
    const byName = {};
    for (const rel of files) {
      let text = '';
      try { text = fs.readFileSync(path.join(lib.path, rel), 'utf8'); } catch (_) { continue; }
      for (const name of cardname.cardNamesIn(text, rel)) {
        cards.push({ name: name, rel: rel });
        if (!byName[name]) byName[name] = [];
        if (byName[name].indexOf(rel) < 0) byName[name].push(rel);
      }
    }
    const duplicates = Object.keys(byName).filter((n) => byName[n].length > 1).map((n) => ({ name: n, rels: byName[n] }));
    return ok({ files: files, cards: cards, duplicates: duplicates });
  }));

  /**
   * 大纲「落成」（基线 §5.4 落成动作 / R-05 / R-07）。
   *   渲染层算好 creates + writeBack（纯函数 planOutline，主进程不重复实现解析），此处**只落盘**：
   *     ① 逐条 create：目标已存在 → 进 skipped（**绝不覆盖**，R-05 在通道层兜底，不靠调用方自觉）
   *     ② writeBack：把加了落成标记的大纲写回（大纲本身是真源，落成动作的一部分）
   *   ★ 先全量校验 rel 再动手：批量写不能成为越界/半截写入的后门（一条非法 = 整批拒绝，零产出）。
   * @returns {{created:string[], skipped:string[], wroteBack:boolean}}
   */
  async function outlineBuild(lib, a) {
    const outlineRel = String(a.outlineRel || '');
    const creates = Array.isArray(a.creates) ? a.creates : [];
    const writeBack = typeof a.writeBack === 'string' ? a.writeBack : null;
    if (!outlineRel) return fail(E.PARAM, '缺少参数（outlineRel 必填）');

    let outlineAbs;
    try { outlineAbs = ctx.safeJoin(lib.path, outlineRel); } catch (_) { return fail(E.PATH_ESCAPE, '路径越界，已拒绝'); }

    // ---- 第一遍：全量校验（任何一条越界 → 整批拒绝，一个文件都不写）----
    const jobs = [];
    for (const item of creates) {
      const rel = String((item && item.rel) || '');
      const content = String((item && item.content != null) ? item.content : '');
      if (!rel) return fail(E.PARAM, 'create 缺 rel');
      let abs;
      try { abs = ctx.safeJoin(lib.path, rel); } catch (_) { return fail(E.PATH_ESCAPE, '路径越界，已拒绝：' + rel); }
      jobs.push({ rel: rel, abs: abs, content: content });
    }

    // ---- 第二遍：落盘（已存在即跳过，绝不覆盖）----
    const created = [];
    const skipped = [];
    try {
      for (const j of jobs) {
        const rel = j.rel;
        const abs = j.abs;
        if (fs.existsSync(abs)) { skipped.push(rel); continue; }   // ★ R-05：存在即跳过，并计入清单
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, j.content, 'utf8');
        created.push(rel);
      }
    } catch (e) { return fail(E.LOCAL_IO, '写入失败：' + (e && e.message)); }

    let wroteBack = false;
    if (writeBack !== null) {
      try {
        fs.mkdirSync(path.dirname(outlineAbs), { recursive: true });
        fs.writeFileSync(outlineAbs, writeBack, 'utf8');
        wroteBack = true;
      } catch (e) { return fail(E.LOCAL_IO, '大纲写回失败：' + (e && e.message), { created: created, skipped: skipped }); }
    }

    diag('大纲落成：新建 ' + created.length + ' 章，跳过 ' + skipped.length + ' 章（' + outlineRel + '）');
    return ok({ created: created, skipped: skipped, wroteBack: wroteBack });
  }

  ipcMain.handle('novel:outlineBuild', (_e, args) => guard(async () => {
    args = args || {};
    const lib = libOf(args.libId);
    if (!lib) return fail(E.LOCAL_IO, '未选择文档库');
    return outlineBuild(lib, args);
  }));

  /**
   * 关系图扫库（REQ-2206 的 ①）—— 只返回 `设定/` 子树下的卡片原文。
   *   ②–⑤（切片 / 建节点 / 建边 / 产出）是纯函数，在渲染层 V3_RELATIONS 区；
   *   本通道只做两件 IO 的事：**限定范围**（不扫全库）与**读原文**（构建器不再回读磁盘）。
   * ★ 范围就是这条通道的责任：改成全库扫 = 正文引用也成边 = 图变毛球，门禁 C 段反向钉住。
   */
  ipcMain.handle('novel:relScan', (_e, args) => guard(async () => {
    args = args || {};
    const lib = libOf(args.libId);
    if (!lib) return fail(E.LOCAL_IO, '未选择文档库');
    const sources = [];
    for (const rel of listCardFiles(lib.path)) {
      let text = '';
      try { text = fs.readFileSync(path.join(lib.path, rel), 'utf8'); } catch (_) { continue; }
      sources.push({ rel: rel, text: text });
    }
    diag('关系图扫库：' + sources.length + ' 篇设定文档');
    return ok({ sources: sources });
  }));

  // ==================== 投稿出包（批 7a / REQ-2301）====================
  // 产物目录：`<库>/投稿/<target>/`（target = 投稿目标卡名）。
  // ★ `投稿/` 已在 main.js 的 SKIP_DIRS 里：产物是**输出物不是素材**，被 scanTree 扫进文档列表
  //   会污染文档池 / 周报骨架 / 关系图扫库。
  const LETTER_NAME = '投稿信.txt';
  const FORMS = ['docx', 'txt'];

  /** 单段名（目标卡名 / 文件名）：不许路径分隔符、不许 `..` —— 越界的第一道闸（先于 safeJoin） */
  function isPlainName(s) {
    const v = String(s == null ? '' : s);
    if (!v || v === '.' || v === '..') return false;
    if (/[\/\\]/.test(v)) return false;
    return v.indexOf('..') < 0;
  }

  /**
   * 投稿出包：把渲染层算好的「正文副本 + 文件名 + 投稿信」**只落盘**。
   * ★★ 主进程**不重算任何内容**：不套首行缩进、不替换占位符、不清洗文件名。
   *   渲染层的 submissionPacket / submissionFileName 是唯一真源 —— 这里再实现一套，
   *   清单里显示的文件名就会和产物文件名算出两个值（批 6c 的 CHG-16 刚栽过这个坑）。
   * @param {object} lib 目标库
   * @param {object} a   { target, fileName, format, text, letter }
   * @returns {{ok:boolean, data:{dir:string, files:Array<{name:string,bytes:number}>}}}
   */
  function submissionPacket(lib, a) {
    const target = String(a.target == null ? '' : a.target).trim();
    const fileName = String(a.fileName == null ? '' : a.fileName).trim();
    const text = String(a.text == null ? '' : a.text);
    const letter = String(a.letter == null ? '' : a.letter).trim();
    if (!target) return fail(E.PARAM, '缺少参数（target 必填）');
    if (!fileName) return fail(E.PARAM, '缺少参数（fileName 必填）');
    if (!isPlainName(target)) return fail(E.PATH_ESCAPE, '目标名不能含路径分隔符或 `..`：' + target);
    if (!isPlainName(fileName)) return fail(E.PATH_ESCAPE, '文件名不能含路径分隔符或 `..`：' + fileName);

    const ext = (/\.([A-Za-z0-9]+)$/.exec(fileName) || [])[1];
    const fmt = String(a.format == null ? '' : a.format).toLowerCase() || String(ext || '').toLowerCase();
    if (FORMS.indexOf(fmt) < 0) return fail(E.PARAM, '不支持的出包格式：' + (fmt || '(空)') + '（只支持 ' + FORMS.join(' / ') + '）');
    // 扩展名与格式矛盾 = 交出一份「叫 .txt 的 docx」这种骗人的产物，宁可直接拒
    if (ext && fmt === 'docx' && ext.toLowerCase() !== 'docx') {
      return fail(E.PARAM, '文件名扩展名与格式不一致：' + fileName + ' 不是 .docx');
    }
    if (ext && fmt === 'txt' && ext.toLowerCase() === 'docx') {
      return fail(E.PARAM, '文件名扩展名与格式不一致：' + fileName + ' 是 .docx 但格式写成 txt');
    }
    // ★ CHG-17（团队裁决 ③）：扩展名本身也必须是本通道真能产出的格式。
    //   渲染层已置灰，但置灰是体验、这里是底线 —— 一份「叫 .pdf 的纯文本」投出去对方打不开，
    //   比拒绝更糟。pdf 走既有 export:pdf（printToPDF，要窗口），不在本通道能力内。
    if (ext && FORMS.indexOf(ext.toLowerCase()) < 0) {
      return fail(E.PARAM, '投稿出包只支持 ' + FORMS.join(' / ') + '：' + fileName);
    }

    const dirRel = '投稿/' + target;
    let dirAbs, fileAbs, letterAbs;
    try {
      dirAbs = ctx.safeJoin(lib.path, dirRel);
      fileAbs = ctx.safeJoin(lib.path, dirRel + '/' + fileName);
      letterAbs = ctx.safeJoin(lib.path, dirRel + '/' + LETTER_NAME);
    } catch (_) { return fail(E.PATH_ESCAPE, '路径越界，已拒绝'); }

    let buf = null;
    try {
      // ★ 复用既有纯函数（与 office 导出同一套实现）：docx 包由 ooxml 生成、md → 段落块由 mdblocks 解析。
      //   再写一套 docx 生成器 = 第二个「真源」，导出与出包迟早产出不一样的文件。
      buf = (fmt === 'docx')
        ? require('../office/ooxml').buildDocx(require('../office/mdblocks').mdToBlocks(text))
        : Buffer.from(text, 'utf8');
    } catch (e) { return fail(E.LOCAL_IO, '出包内容生成失败：' + (e && e.message)); }

    const files = [];
    try {
      fs.mkdirSync(dirAbs, { recursive: true });
      fs.writeFileSync(fileAbs, buf);
      files.push({ name: fileName, bytes: buf.length });
      if (letter) {
        const lbuf = Buffer.from(letter, 'utf8');
        fs.writeFileSync(letterAbs, lbuf);
        files.push({ name: LETTER_NAME, bytes: lbuf.length });
      }
    } catch (e) { return fail(E.LOCAL_IO, '写入失败：' + (e && e.message)); }

    diag('投稿出包：' + dirRel + ' / ' + fileName + '（' + fmt + '，' + files.length + ' 个文件）');
    return ok({ dir: dirRel, files: files });
  }

  // ★ 不受 officeOn 门控：关掉办公能力的人照样要投稿（批 7a 任务书裁决）。
  //   「打开产物目录」不在这里新开通道 —— 复用 workbench:reveal（渲染层 revealInFolder），
  //   它已对 activeLib 内的相对路径做越界守卫并调 shell.showItemInFolder。
  ipcMain.handle('novel:submissionPacket', (_e, args) => guard(async () => {
    args = args || {};
    const lib = libOf(args.libId);
    if (!lib) return fail(E.LOCAL_IO, '未选择文档库');
    return submissionPacket(lib, args);
  }));

  register._cardMove = cardMove;
  register._outlineBuild = outlineBuild;
  register._submissionPacket = submissionPacket;
}
module.exports = { register, E };
