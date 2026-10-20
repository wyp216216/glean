'use strict';
// cards/index.js —— v3.1 批次二（REQ #12）：创作模式设定卡的**结构化存储**
//
// 用户原话：「设定卡…数据存储到 sq 里…在点击创作模式的时候，里面有几个固定的页面，
//   设定，然后里面分人物、背景、等等，当然也有关系图，再往下就是正文创作」
//
// 定位：与 novel / office / history 同范式 —— **IO 单点模块**，渲染层不碰 fs/sqlite。
// 通道（8 条）：
//   cards:list      { libId, typeKey?, keyword? }        → { cards:[...], total }
//   cards:get       { libId, id }                        → { card, relations:[] }
//   cards:save      { libId, id?, typeKey, name, aliases, oneLine, fields, body, rel? }
//                                                        → { id, created }（id 缺省 = 新建）
//   cards:remove    { libId, id }                        → { removed }（连带其关系，md 文件不动）
//   cards:relAdd    { libId, fromId, toId, label, note, directed } → { id }
//   cards:relRemove { libId, id }                        → { removed }
//   cards:importScan{ libId }                            → { groups:[{ rel, typeKey, name, … }] }
//   cards:layout    { libId, pages?, activePage?, viewMode? } → { layout }
//
// ★★ 三条不可越的线：
//   ① **md 仍是真源**。cards 表是投影 + 增量；`cards:remove` 只删表行，**绝不删用户磁盘上的 md**
//      （删文件走既有的树右键删除，那条路径有回收站/确认，不能在这里另开一条静默删除）。
//   ② **导入不静默**。`cards:importScan` 只做「扫出有哪些 md 卡还没入库」，
//      真正写表由用户逐条/全选确认后走 `cards:save`（source='import'）。老库打开时不会被改一个字节。
//   ③ 关系表 from/to 都 FK 到 cards.id 且 ON DELETE CASCADE —— 删卡必须连带删边，
//      否则关系图会画出指向虚空的边。
//
// 无新增依赖：sqlite 句柄由 ctx 注入（`ctx.db`），模块内零 require('electron')（无头可测）。

const E = {
  PARAM: 400,
  NO_DB: 503,
  NOT_FOUND: 404,
  UNKNOWN: 599,
};

// 类型键白名单：与渲染层 CARD_TYPES 的 key 同域。
// ★ 主进程不 require renderer，故这里只能列一份；**两处一致性由门禁钉住**
//   （_check_v31_workbench.js 的 K 段：本数组 ⟷ renderer 的 CARD_TYPES 键逐个相等）。
const TYPE_KEYS = ['character', 'faction', 'place', 'item', 'system', 'event',
  'client', 'project', 'colleague', 'supplier', 'term', 'contract', 'storyboard', 'custom'];

function normType(raw) {
  const k = String(raw == null ? '' : raw).trim();
  return TYPE_KEYS.indexOf(k) >= 0 ? k : 'custom';
}
// aliases：数组或「a、b, c」字符串都吃（与渲染层 splitCardList 同口径）
function normAliases(v) {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean).join(',');
  return String(v == null ? '' : v).split(/[、,，;；\/]+/).map((x) => x.trim()).filter(Boolean).join(',');
}
// fields 一律存 JSON 文本；入参是对象就用，是字符串就原样存（容错，但读侧永远 JSON.parse 兜底）
function normFields(v) {
  if (v == null) return '{}';
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return '{}';
    try { JSON.parse(s); return s; } catch (_) { return '{}'; } // 坏 JSON 不写进去（宁可清空也别存坏数据）
  }
  try { return JSON.stringify(v); } catch (_) { return '{}'; }
}
function parseFields(s) {
  try { return JSON.parse(String(s || '{}')); } catch (_) { return {}; }
}
// 行 → 对外的卡对象（DB 列名与 UI 字段名解耦，改表结构不影响渲染层）
function rowToCard(r) {
  if (!r) return null;
  return {
    id: r.id,
    libraryId: r.library_id,
    rel: r.rel || '',
    typeKey: r.type_key,
    name: r.name,
    aliases: r.aliases ? String(r.aliases).split(',').filter(Boolean) : [],
    oneLine: r.one_line || '',
    fields: parseFields(r.fields),
    body: r.body || '',
    source: r.source || 'ui',
    createdMs: r.created_ms,
    updatedMs: r.updated_ms,
  };
}
function rowToRel(r) {
  if (!r) return null;
  return {
    id: r.id,
    fromId: r.from_id,
    toId: r.to_id,
    label: r.label || '',
    note: r.note || '',
    directed: r.directed ? 1 : 0,
    source: r.source || 'ui',
  };
}

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag('[cards] ' + msg); } catch (_) { } };
  const ok = (data) => ({ ok: true, code: 0, message: '成功', data: data === undefined ? null : data });
  const fail = (code, message, data) => ({ ok: false, code: code, message: message || '失败', data: data === undefined ? null : data });
  const guard = async (fn) => {
    try { return await fn(); } catch (e) {
      if (e && typeof e.code === 'number') return fail(e.code, String(e.message || '失败'));
      return fail(E.UNKNOWN, String((e && e.message) || e));
    }
  };
  // ctx.db 由 main.js 注入（= db/db.js 的薄封装，带 all/get/run + isAvailable）。
  //   ★ 拿不到就明确报 503，不静默降级 —— 静默降级会让 UI 显示「一张卡都没有」，
  //     用户会以为数据丢了（比直接报错更吓人）。
  const dbOf = () => {
    const d = ctx && ctx.db;
    if (!d || typeof d.get !== 'function' || typeof d.all !== 'function' || typeof d.run !== 'function') return null;
    // db.js 不可用时 get/all 会抛；这里提前探一下（isAvailable 存在才探，避免门禁 mock 没这方法）
    if (typeof d.isAvailable === 'function' && !d.isAvailable()) return null;
    return d;
  };
  const libIdOf = (libId) => {
    if (typeof libId === 'string' && libId) return libId;
    const lib = ctx.activeLib && ctx.activeLib();
    return (lib && lib.id) || '';
  };

  // ---- list ----
  ipcMain.handle('cards:list', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const typeKey = a && a.typeKey ? normType(a.typeKey) : '';
    const kw = String((a && a.keyword) || '').trim().toLowerCase();
    const rows = typeKey
      ? db.all('SELECT * FROM cards WHERE library_id = ? AND type_key = ? ORDER BY name', [libId, typeKey])
      : db.all('SELECT * FROM cards WHERE library_id = ? ORDER BY type_key, name', [libId]);
    let cards = rows.map(rowToCard);
    if (kw) {
      cards = cards.filter((c) => String(c.name).toLowerCase().indexOf(kw) >= 0
        || String(c.oneLine).toLowerCase().indexOf(kw) >= 0
        || String(c.body).toLowerCase().indexOf(kw) >= 0
        || c.aliases.some((x) => String(x).toLowerCase().indexOf(kw) >= 0));
    }
    return ok({ cards: cards, total: cards.length });
  }));

  // ---- get（含关系；关系里带上对端卡的 {id,name,typeKey} 供直接渲染）----
  ipcMain.handle('cards:get', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libId);
    const id = Number(a && a.id);
    if (!libId || !id) return fail(E.PARAM, '缺少参数（libId / id）');
    const row = db.get('SELECT * FROM cards WHERE id = ? AND library_id = ?', [id, libId]);
    if (!row) return fail(E.NOT_FOUND, '卡片不存在');
    const rels = db.all(
      'SELECT r.*, '
      + 'f.name AS f_name, f.type_key AS f_type, '
      + 't.name AS t_name, t.type_key AS t_type '
      + 'FROM card_relations r '
      + 'JOIN cards f ON f.id = r.from_id '
      + 'JOIN cards t ON t.id = r.to_id '
      + 'WHERE r.library_id = ? AND (r.from_id = ? OR r.to_id = ?) '
      + 'ORDER BY r.id', [libId, id, id]);
    return ok({
      card: rowToCard(row),
      relations: rels.map((r) => {
        const out = rowToRel(r);
        out.fromName = r.f_name || '';
        out.fromType = r.f_type || 'custom';
        out.toName = r.t_name || '';
        out.toType = r.t_type || 'custom';
        // 站在「当前这张卡」的角度给一个方向：out = 本卡指向对方，in = 对方指向本卡
        out.dir = (Number(r.from_id) === id) ? 'out' : 'in';
        return out;
      }),
    });
  }));

  // ---- save（新建 / 更新）----
  ipcMain.handle('cards:save', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const name = String((a && a.name) || '').trim();
    if (!name) return fail(E.PARAM, '卡名不能为空');
    const typeKey = normType(a && a.typeKey);
    const aliases = normAliases(a && a.aliases);
    const oneLine = String((a && a.oneLine) || '').trim();
    const fields = normFields(a && a.fields);
    const body = String((a && a.body) == null ? '' : a.body);
    const rel = String((a && a.rel) || '');
    const now = Date.now();
    const id = Number(a && a.id) || 0;

    if (id) {
      const cur = db.get('SELECT * FROM cards WHERE id = ? AND library_id = ?', [id, libId]);
      if (!cur) return fail(E.NOT_FOUND, '卡片不存在');
      // 重名检测要排除自己
      const dup = db.get('SELECT id FROM cards WHERE library_id = ? AND name = ? AND id <> ?', [libId, name, id]);
      if (dup) return fail(E.PARAM, '卡名重复：' + name + '（同库内唯一）');
      db.run(
        'UPDATE cards SET type_key=?, name=?, aliases=?, one_line=?, fields=?, body=?, rel=?, updated_ms=? '
        + 'WHERE id=? AND library_id=?',
        [typeKey, name, aliases, oneLine, fields, body, rel, now, id, libId]);
      diag('更新卡 id=' + id + ' name=' + name);
      return ok({ id: id, created: false });
    }
    const dup = db.get('SELECT id FROM cards WHERE library_id = ? AND name = ?', [libId, name]);
    if (dup) return fail(E.PARAM, '卡名重复：' + name + '（同库内唯一，要改它请打开已存在的那张）');
    db.run(
      'INSERT INTO cards(library_id, rel, type_key, name, aliases, one_line, fields, body, source, created_ms, updated_ms) '
      + 'VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [libId, rel, typeKey, name, aliases, oneLine, fields, body, String((a && a.source) || 'ui'), now, now]);
    const nid = db.get('SELECT last_insert_rowid() AS id');
    diag('新建卡 id=' + (nid && nid.id) + ' name=' + name);
    return ok({ id: nid ? nid.id : 0, created: true });
  }));

  // ---- remove（只删表行 + 关系；**不删 md**，见头注释 ①）----
  ipcMain.handle('cards:remove', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libId);
    const id = Number(a && a.id);
    if (!libId || !id) return fail(E.PARAM, '缺少参数（libId / id）');
    const row = db.get('SELECT * FROM cards WHERE id = ? AND library_id = ?', [id, libId]);
    if (!row) return fail(E.NOT_FOUND, '卡片不存在');
    // 先删边（虽然 FK 有 CASCADE，但显式删一次更可预期，也不依赖 PRAGMA foreign_keys 必须开）
    db.run('DELETE FROM card_relations WHERE library_id = ? AND (from_id = ? OR to_id = ?)', [libId, id, id]);
    db.run('DELETE FROM cards WHERE id = ? AND library_id = ?', [id, libId]);
    diag('删除卡 id=' + id + '（md 文件保留：' + (row.rel || '无') + '）');
    return ok({ removed: id, rel: row.rel || '' });
  }));

  // ---- relAdd ----
  ipcMain.handle('cards:relAdd', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libId);
    const fromId = Number(a && a.fromId);
    const toId = Number(a && a.toId);
    if (!libId || !fromId || !toId) return fail(E.PARAM, '缺少参数（libId / fromId / toId）');
    if (fromId === toId) return fail(E.PARAM, '不能把一张卡连到它自己');
    const f = db.get('SELECT id FROM cards WHERE id = ? AND library_id = ?', [fromId, libId]);
    const t = db.get('SELECT id FROM cards WHERE id = ? AND library_id = ?', [toId, libId]);
    if (!f || !t) return fail(E.NOT_FOUND, '关系端点卡片不存在');
    const label = String((a && a.label) || '').trim();
    const note = String((a && a.note) || '').trim();
    const directed = (a && a.directed === 0) ? 0 : 1;
    const now = Date.now();
    const ex = db.get(
      'SELECT id FROM card_relations WHERE library_id=? AND from_id=? AND to_id=? AND label=?',
      [libId, fromId, toId, label]);
    if (ex) return ok({ id: ex.id, existed: true }); // 同一条边重复加 → 幂等返回，不报错也不长两条
    db.run(
      'INSERT INTO card_relations(library_id, from_id, to_id, label, note, directed, source, created_ms, updated_ms) '
      + 'VALUES(?,?,?,?,?,?,?,?,?)',
      [libId, fromId, toId, label, note, directed, String((a && a.source) || 'ui'), now, now]);
    const nid = db.get('SELECT last_insert_rowid() AS id');
    return ok({ id: nid ? nid.id : 0, existed: false });
  }));

  // ---- relRemove ----
  ipcMain.handle('cards:relRemove', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libId);
    const id = Number(a && a.id);
    if (!libId || !id) return fail(E.PARAM, '缺少参数（libId / id）');
    db.run('DELETE FROM card_relations WHERE id = ? AND library_id = ?', [id, libId]);
    return ok({ removed: id });
  }));

  // ---- importScan（只读扫盘：找「设定/ 子树里已有、但表里还没有」的 md 卡）----
  //   ★★ 这一步**只读**。真正的写表由用户在 UI 上确认后逐条/全选走 cards:save。
  //      老库打开时绝不会被静默改一个字节（用户明确要求「提示式导入」）。
  //   ★ 为什么自己扫而不再去调 novel:relScan：那条通道是**给渲染层用**的（走 IPC 往返），
  //     主进程内部模块之间再绕一次 IPC 既慢又容易在门禁 mock 里挂。设定册遍历本身只有十几行：
  //     递归 `设定/` 子树取 .md → 读文本 → 交给 ctx.parseCards（渲染层解析器的**主进程侧替身**）。
  //     解析口径若两边不一致，门禁 K 段用同一批 fixture 两侧对表钉住。
  ipcMain.handle('cards:importScan', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libId);
    const lib = (typeof (a && a.libId) === 'string' && a.libId) ? ctx.findLib(a.libId) : ctx.activeLib();
    if (!libId || !lib || !lib.path) return fail(E.PARAM, '库不存在');
    const fs = require('fs');
    const path = require('path');

    // ① 扫 `设定/` 子树下的 .md（目录名固定，与 novel 模块 listCardFiles 同口径）
    const files = [];
    const walk = (abs, rel) => {
      let ents = [];
      try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch (_) { return; }
      for (const e of ents) {
        if (e.name.startsWith('.')) continue;
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) walk(path.join(abs, e.name), r);
        else if (/\.md$/i.test(e.name)) files.push(r);
      }
    };
    walk(path.join(lib.path, '设定'), '设定');

    // ② 已在表里的 rel（用于「还没入库」判定）
    const inDb = {};
    for (const r of db.all('SELECT rel FROM cards WHERE library_id = ? AND rel <> \'\'', [libId])) inDb[r.rel] = true;

    // ③ 解析每篇里有哪些卡（ctx.parseCards 由 main.js 注入；缺了就退化为「整篇当一张卡」）
    const groups = [];
    for (const rel of files) {
      if (inDb[rel]) continue;
      let text = '';
      try { text = fs.readFileSync(path.join(lib.path, rel), 'utf8'); } catch (_) { continue; }
      let cards = [];
      try {
        cards = (typeof ctx.parseCards === 'function') ? ctx.parseCards(text, rel) : [];
      } catch (_) { cards = []; }
      if (!Array.isArray(cards)) cards = [];
      for (const c of cards) {
        if (!c || !c.name) continue;
        groups.push({
          rel: rel,
          typeKey: normType(c.typeKey || c.type),
          name: String(c.name),
          aliases: normAliases(c.aliases || ''),
          oneLine: String(c.oneLine || ''),
          body: String(c.body || ''),
        });
      }
    }
    diag('导入扫描：设定册 ' + files.length + ' 篇，待导入卡 ' + groups.length + ' 张（只读，未写表）');
    return ok({ groups: groups, total: groups.length, scanned: files.length });
  }));

  // ---- layout（工作台分页记忆；读不到就返回内置默认，不报错）----
  //   ★★ 默认页必须是渲染层 STUDIO_PAGES 里真实存在的键。
  //      这里曾写死一个渲染层根本不存在的键（人的那一页叫 character，不是 people），后果是
  //      **全新库第一次进工作台一个分页都不高亮**（页面态与八个键全不等），
  //      而且 studioPageDef 落到兜底页 → 工具条与实际页错位。
  //      门禁 K 段把 DEFAULT_PAGE 与 STUDIO_PAGES 的 key 表钉在一起，防止再写野值。
  const DEFAULT_PAGE = 'character';
  const PAGE_KEYS = ['character', 'faction', 'place', 'item', 'system', 'event', 'rel', 'writing'];
  const pageOf = (v) => (PAGE_KEYS.indexOf(String(v || '')) >= 0 ? String(v) : DEFAULT_PAGE);
  ipcMain.handle('cards:layout', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const cur = db.get('SELECT * FROM workbench_layout WHERE library_id = ?', [libId]);
    const hasWrite = !!(a && (a.pages !== undefined || a.activePage !== undefined || a.viewMode !== undefined));
    if (!hasWrite) {
      return ok({
        layout: cur
          ? { pages: cur.pages || '', activePage: pageOf(cur.active_page), viewMode: cur.view_mode || 'grid' }
          : { pages: '', activePage: DEFAULT_PAGE, viewMode: 'grid' },
        existed: !!cur,
      });
    }
    const pages = a.pages === undefined ? (cur ? cur.pages : '') : String(a.pages || '');
    const activePage = a.activePage === undefined
      ? (cur ? pageOf(cur.active_page) : DEFAULT_PAGE)
      : pageOf(a.activePage);
    const viewMode = a.viewMode === undefined ? (cur ? cur.view_mode : 'grid') : (a.viewMode === 'list' ? 'list' : 'grid');
    const now = Date.now();
    if (cur) {
      db.run('UPDATE workbench_layout SET pages=?, active_page=?, view_mode=?, updated_ms=? WHERE library_id=?',
        [pages, activePage, viewMode, now, libId]);
    } else {
      db.run('INSERT INTO workbench_layout(library_id, pages, active_page, view_mode, updated_ms) VALUES(?,?,?,?,?)',
        [libId, pages, activePage, viewMode, now]);
    }
    return ok({ layout: { pages: pages, activePage: activePage, viewMode: viewMode }, existed: !!cur });
  }));

  diag('创作工作台卡库已挂载（8 通道：list/get/save/remove/relAdd/relRemove/importScan/layout）');
}

/**
 * 设定册 Markdown → 卡清单（**导入扫描专用**的最小解析器）。
 * ★ 渲染层有完整解析器（parseCardHeader 认 frontmatter 与引用块两种形态、认同名多卡），
 *   这里是它在主进程侧的**替身**：只做「一篇 md 里切出几张卡、每张卡的 name/type/aliases/oneLine」。
 *   两边口径必须一致 —— 门禁 _check_v31_workbench.js K 段用同一批 fixture 对表钉住。
 * 支持两种卡头形态（与渲染层同形）：
 *   ① 二级标题卡：`## 卡名` 后紧跟引用块 `> 类型：人物 / 别名：… / 一句话：…`
 *   ② frontmatter 卡：整篇 YAML 头 `name: / type: / aliases: / oneLine:`
 * @returns {Array<{name, typeKey, aliases, oneLine, body}>}
 */
function parseCardsForImport(text, rel) {
  const s = String(text == null ? '' : text).replace(/\r\n/g, '\n');
  const out = [];
  const readHead = (block) => {
    const o = { type: '', aliases: '', oneLine: '' };
    for (const line of String(block || '').split('\n')) {
      const t = line.replace(/^\s*>\s?/, '').trim(); // 引用块前缀剥掉
      if (!t) continue;
      // ★ 卡头两种写法都要吃（与渲染层 parseCardHeader 的 CARD 卡头同口径）：
      //   ① 一行多段：`> 类型：item｜别名：断水｜一句话：镇宅之剑`（`｜` 是分隔符，不是值的一部分）
      //   ② 一行一段：`> 类型：item`
      //   判据先按 `｜` 切开再逐段判键 —— 不先切的话 `类型：item｜别名：…` 会把整串当类型值。
      for (const part of t.split(/[｜|]/)) {
        const m = /^(类型|type|别名|aliases|一句话|one[lL]ine|简介|summary)\s*[：:]\s*(.*)$/i.exec(part.trim());
        if (!m) continue;
        const k = m[1].toLowerCase();
        const v = m[2].trim();
        if (k === '类型' || k === 'type') o.type = v;
        else if (k === '别名' || k === 'aliases') o.aliases = v;
        else o.oneLine = v;
      }
    }
    return o;
  };
  // ① frontmatter（整篇一张卡）
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(s);
  if (fm) {
    const head = readHead(fm[1].replace(/^/gm, '> '));
    const nm = /^\s*(name|卡名|标题)\s*[：:]\s*(.+)$/m.exec(fm[1]);
    if (nm && nm[2].trim()) {
      out.push({
        name: nm[2].trim(),
        typeKey: head.type,
        aliases: head.aliases,
        oneLine: head.oneLine,
        body: s.slice(fm[0].length).trim(),
      });
      return out;
    }
  }
  // ② 二级标题卡
  //   ★ 卡头行（`>` 引用块）是元数据，不是正文 —— 必须从 body 里剔掉，
  //     否则每张导入卡的正文开头都挂着一行「> 类型：item｜别名：…」，用户在编辑器里看得见。
  const isHeadLine = (ln) => {
    const t = String(ln || '').replace(/^\s*>\s?/, '').trim();
    if (!t) return false;
    return /^(类型|type|别名|aliases|一句话|one[lL]ine|简介|summary)\s*[：:]/i.test(t.split(/[｜|]/)[0].trim());
  };
  const lines = s.split('\n');
  let cur = null;
  const flush = () => {
    if (!cur) return;
    const head = readHead(cur.buf.slice(0, 12).join('\n'));
    const rest = cur.buf.filter((ln) => !isHeadLine(ln)).join('\n').trim();
    out.push({
      name: cur.name,
      typeKey: head.type,
      aliases: head.aliases,
      oneLine: head.oneLine,
      body: rest,
    });
    cur = null;
  };
  for (const line of lines) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) { flush(); cur = { name: h[1], buf: [] }; continue; }
    if (cur) cur.buf.push(line);
  }
  flush();
  return out;
}

module.exports = { register, E, TYPE_KEYS, normType, normAliases, parseCardsForImport };
