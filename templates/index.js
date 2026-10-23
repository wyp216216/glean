'use strict';
// templates/index.js —— v2.12 三层文件式模板引擎（主进程侧）
//
// 需求来源：docs/v2.12/v2.12 需求差距分析与方案.md 需求 2（md 编辑要有 skills / agent 等 AI 文档模板）。
//
// 三层来源与优先级（同名覆盖，高优先级层覆盖低优先级层）：
//   ① 项目级（库内）  <库>/.glean-templates 目录下的 md  —— 随文档库走，用户可自己丢模板文件进去（最高）
//   ② 用户级          <userData>/templates 目录下的 md   —— 跨库跟随用户（中）
//   ③ 内嵌兜底        代码常量（main.js TEMPLATES + templates/builtin.js）（最低）
//
// 红线与约束（与项目既有纪律一致）：
//   - 无新增 npm 依赖：手写轻量 front-matter 解析（不引 gray-matter / js-yaml）
//   - 渲染层零 fs：本模块只被主进程 require；一切读盘在主进程完成
//   - 解析失败不崩：front-matter 坏了 → 降级为「普通 md 模板」（整篇当正文）并回传 error 供 UI 提示
//   - 向后兼容：老库无 .glean-templates/、老 userData 无 templates/ 时，list() 与旧
//     `TEMPLATES.map(...)` 结果逐字段一致（仅多出 source/category/variables/degraded 追加字段）
//
// 本模块**不注册 IPC**：main.js 保留 `templates:list` / `file:createFromTemplate` 两个 handler
// 外壳（磁盘写入 / ensureDir / 后缀保留等 IO 语义留在 main.js），只把「解析 + 三层合并 + 渲染」
// 委派给本模块。这样 _check_v27 / _check_v210 里以 main.js 为锚点的既有断言不受影响。

const fs = require('fs');
const path = require('path');
const { BUILTIN_AI_TEMPLATES } = require('./builtin');

// 目录约定（对外可见，写进改造记录与用户文档）
const PROJECT_DIR = '.glean-templates'; // ① 项目级（库内）
const USER_DIR = 'templates';           // ② 用户级（userData）
// v3.0 批 6c（REQ-2216/2217）：投稿目标是**工具级资源**（跟全局模板同类），不是作品资产 ——
//   所以它有自己的一对目录，绝不混进 templates/（混进去就会出现在「新建文档」模板列表里）。
//   内嵌兜底放仓库 templates/submissions 目录下的 md（build.files 的 templates 递归白名单已覆盖，无需改）。
const SUBMISSIONS_USER_DIR = 'submissions';                  // ② 用户级（userData/submissions）
const SUBMISSIONS_PROJ_DIR = '.glean-templates/submissions'; // ① 库级覆盖
const SUBMISSIONS_BUILTIN_DIR = path.join(__dirname, 'submissions');
const KIND_SUBMISSION = 'submission';
// v3.0 批 7b（REQ-2304）：计划层模板（工作场景·项目管理）—— **仍属「作品模板」，不是工具级资源**。
//   所以它不走 kind 扩展位，而是并进 builtins()（内嵌兜底层），照常出现在「新建文档」模板列表里，
//   靠 front-matter 的 `scene: project` 被渲染层 orderTemplatesForScene 置顶。
//   ★ 数据不是代码：正文在仓库 templates/plans 目录下的 md（build.files 的 templates 递归白名单已覆盖，
//     无需改白名单）—— 与 submissions 同口径，改骨架不用改 js。
//   ★ 刻意**不**塞进 BUILTIN_AI_TEMPLATES：那个常量的「8 套 AI 文档模板」是另一条契约
//     （_check_v212.js 钉住，且要求每套 body 含 {{title}}、type 为空），混进去会把两条口径搅在一起。
const PLANS_BUILTIN_DIR = path.join(__dirname, 'plans');
// v3.0 批 7b（REQ-2306）：交付规格卡 —— **工具级资源**（与投稿目标同类，不是作品模板）。
//   三层与 SUBMISSIONS_* 完全同构（同名覆盖：库级 > 用户级 > 内嵌兜底）：
//     ① 库级覆盖   <库>/.glean-templates/deliveries
//     ② 用户级     <userData>/deliveries
//     ③ 内嵌兜底   仓库 templates/deliveries 目录下的 md（templates 递归白名单已覆盖）
//   ★ 同样在**数据源**把 kind=delivery 从普通模板池剔出去（跟 submission 同处，不在渲染层筛）：
//     不然用户把交付卡误丢进 <userData>/templates/，它就会变成「新建文档」模板。
const DELIVERIES_USER_DIR = 'deliveries';                  // ② 用户级（userData/deliveries）
const DELIVERIES_PROJ_DIR = '.glean-templates/deliveries'; // ① 库级覆盖
const DELIVERIES_BUILTIN_DIR = path.join(__dirname, 'deliveries');
const KIND_DELIVERY = 'delivery';

const FILE_EXT_RE = /\.(md|markdown)$/i;
const DEFAULT_ICON = '📄';
// 自动变量：由主进程在创建时填。v2.12 契约（经 team-lead 裁决放宽）：
//   用户显式传值时可覆盖保留键；覆盖值一律过 sanitizeValue（去换行/控制字符），未传才用自动值。
const AUTO_VAR_KEYS = ['title', 'date', 'time'];

function createTemplates({ legacyTemplates, activeLib, userDataDir, diag }) {
  const log = (m) => { try { if (diag) diag('[templates] ' + m); } catch {} };

  // 内嵌兜底全集 = 内容摘抄类（main.js TEMPLATES，7 套）+ AI 文档类（builtin.js，8 套）
  //   + 计划层（templates/plans 目录下的 md，批 7b / REQ-2304）。
  // 变量一律过 normalizeVariables，保证「内置 / 文件」两类模板的 variables 形状完全一致
  // （否则渲染层要为两种形状写两套分支）。
  function builtins() {
    return [].concat(Array.isArray(legacyTemplates) ? legacyTemplates : [], BUILTIN_AI_TEMPLATES, builtinPlans())
      .map((t) => Object.assign({}, t, { variables: normalizeVariables(t.variables) }));
  }

  // 内嵌计划层模板（仓库 templates/plans 目录下的 md）：**数据不是代码** —— 里程碑/任务/交付物三层骨架
  //   写在这些 md 里，改骨架不用改 js。读不到就返回空数组（出包漏带 → 用户级仍可用，不崩）。
  function builtinPlans() {
    return loadDir(PLANS_BUILTIN_DIR, 'builtin');
  }

  // 内嵌投稿卡（仓库 templates/submissions 目录下的 md）：**数据不是代码** —— 平台名只许出现在这里，
  // 任何 .js 里出现平台名就说明规则被写死了（门禁 E1 反向钉）。
  // 读不到就返回空数组：出包漏带 → 用户级仍可用，不崩。
  function builtinSubmissions() {
    // ★ 不覆盖卡片自己的 `kind`（那是五分类）。资源类别由 list(kind) 的**参数**表达，不塞进条目里。
    return loadDir(SUBMISSIONS_BUILTIN_DIR, 'builtin');
  }

  // 内嵌交付规格卡（仓库 templates/deliveries 目录下的 md）：与 builtinSubmissions 同口径 —— 数据不是代码，
  //   改「汇报对象偏好 / 交付格式 / 提交周期」三组字段只改 md，不改 js。
  function builtinDeliveries() {
    return loadDir(DELIVERIES_BUILTIN_DIR, 'builtin');
  }

  // ---------- 标量 / 列表解析（与 ai/agents.js 同风格，独立实现以免字段集互相牵制）----------

  function stripBom(s) {
    return s && s.charCodeAt(0) === 0xfeff ? s.slice(1) : String(s == null ? '' : s);
  }

  function cleanScalar(s) {
    let v = String(s == null ? '' : s).trim();
    if (v.length >= 2 && ((v[0] === '"' && v[v.length - 1] === '"') || (v[0] === "'" && v[v.length - 1] === "'"))) {
      v = v.slice(1, -1);
    }
    return v.trim();
  }

  function truthy(v) {
    return /^(true|yes|1|是|y)$/i.test(cleanScalar(v));
  }

  // 行内列表：[a, b] → ['a','b']
  function parseInlineList(s) {
    const inner = String(s).replace(/^\[/, '').replace(/\]$/, '').trim();
    if (!inner) return [];
    return inner.split(',').map((x) => cleanScalar(x)).filter(Boolean);
  }

  // variables 子块：- key: xx \n  label: xx \n  required: true \n- key: yy ...
  // 也兼容纯标量简写：- skill_name
  function parseVarBlock(lines, start) {
    const list = [];
    let current = null;
    let i = start;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) break; // 空行结束变量块（块内不要插空行/注释）
      const item = /^\s*-\s+(.*)$/.exec(line);
      if (item) {
        if (current) list.push(current);
        const r = item[1];
        const sub = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(r);
        if (sub) {
          current = {};
          current[sub[1].toLowerCase()] = cleanScalar(sub[2]);
        } else {
          current = { key: cleanScalar(r) }; // 标量简写 → 该字符串即变量 key
        }
        i += 1;
        continue;
      }
      const sub = /^\s+([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
      if (sub && current) {
        current[sub[1].toLowerCase()] = cleanScalar(sub[2]);
        i += 1;
        continue;
      }
      break; // 既不是列表项也不是缩进子键 → 变量块结束
    }
    if (current) list.push(current);
    return { list, next: i };
  }

  // front-matter 字段解析。结构性异常一律向上抛，由 parseTemplateDoc 兜底为「整篇当正文」。
  function parseFrontmatter(block) {
    const lines = block.split('\n');
    const out = { variables: [] };
    // v3.0 批 3（H6/REQ-2010）：新增可选标量键 scene —— 模板归属的场景模板集
    //   （值域 daily/collect/office/project/conference/write，与 renderer SCENE_DEFS[].templateSet 同源）。
    //   ★ 刻意不复用 type：type 已承载「内容类型 → 归档路径」语义，改成场景值会破坏归档链路。
    // v3.0 批 6c（REQ-2216）：加 `kind`（投稿卡的五分类 journal/platform/wechat/site/contest）。
    //   ★ 只往白名单里加一个标量键，**不动解析器结构**（不加子块解析、不加数组类型）。
    const SCALAR_KEYS = ['id', 'name', 'title', 'desc', 'description', 'icon', 'category', 'type', 'scene', 'kind'];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim() || /^\s*#/.test(line)) { i += 1; continue; }
      const m = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
      if (!m) throw new Error('无法识别的行: ' + line);
      const key = m[1].toLowerCase();
      const rest = m[2];
      if (key === 'variables') {
        if (/^\[.*\]$/.test(rest.trim())) {
          out.variables = parseInlineList(rest.trim()).map((k) => ({ key: k }));
          i += 1;
        } else if (rest.trim()) {
          throw new Error('variables 写法无法识别: ' + rest);
        } else {
          const r = parseVarBlock(lines, i + 1);
          if (r.next === i + 1) throw new Error('variables 列表为空');
          out.variables = r.list;
          i = r.next;
        }
      } else if (SCALAR_KEYS.indexOf(key) >= 0) {
        out[key] = cleanScalar(rest);
        i += 1;
      } else {
        i += 1; // 未知字段：只消费本行（不解释其子块）
      }
    }
    return out;
  }

  // 入口：无 front-matter / 围栏不完整 / 解析异常 → { ok:false, body:整篇, error }
  function parseTemplateDoc(raw) {
    const text = stripBom(raw).replace(/\r\n/g, '\n');
    const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
    if (!m) return { ok: false, body: text, error: '未找到 front-matter 围栏（按普通 md 模板处理）' };
    try {
      const meta = parseFrontmatter(m[1]);
      return { ok: true, meta, body: m[2] };
    } catch (err) {
      return { ok: false, body: text, error: err.message };
    }
  }

  // ---------- 归一化 ----------

  function sanitizeId(s) {
    return String(s == null ? '' : s).trim().replace(/[\\/:*?"<>|]+/g, '').trim();
  }

  // variables → [{ key, label, required, default, placeholder }]；key 非法（非标识符）或重复 → 丢弃该项
  function normalizeVariables(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    const seen = new Set();
    for (const raw of list) {
      let key = '';
      let label = '';
      let required = false;
      let def = '';
      let placeholder = '';
      if (typeof raw === 'string') {
        key = raw.trim();
        label = key;
      } else if (raw && typeof raw === 'object') {
        key = String(raw.key || '').trim();
        label = String(raw.label || raw.title || key);
        required = truthy(raw.required);
        def = raw.default != null ? String(raw.default) : '';
        placeholder = raw.placeholder != null ? String(raw.placeholder) : '';
      } else {
        continue;
      }
      if (!/^[A-Za-z0-9_]+$/.test(key) || seen.has(key)) continue;
      seen.add(key);
      out.push({ key, label: label || key, required, default: def, placeholder });
    }
    return out;
  }

  // 单个模板文件 → 模板对象。读写异常 → 降级对象（不抛）。
  function templateFromFile(abs, fileName, source) {
    const base = fileName.replace(FILE_EXT_RE, '');
    let raw = '';
    try {
      raw = fs.readFileSync(abs, 'utf-8');
    } catch (err) {
      return {
        id: sanitizeId(base) || 'tpl', name: base, desc: '（文件读取失败）', icon: DEFAULT_ICON,
        type: '', category: '', scene: '', kind: '', variables: [], body: '', raw: String(raw == null ? '' : raw),
        source, degraded: true, error: err.message, file: abs,
      };
    }
    const r = parseTemplateDoc(raw);
    if (!r.ok) {
      return {
        id: sanitizeId(base) || 'tpl', name: base, desc: '（front-matter 解析失败，按普通 md 模板处理）',
        icon: DEFAULT_ICON, type: '', category: '', scene: '', kind: '', variables: [], body: r.body,
        raw: stripBom(raw).replace(/\r\n/g, '\n'),
        source, degraded: true, error: r.error, file: abs,
      };
    }
    const meta = r.meta;
    return {
      id: sanitizeId(meta.id || base) || 'tpl',
      name: meta.name || meta.title || base,
      desc: meta.desc || meta.description || '',
      icon: meta.icon || DEFAULT_ICON,
      type: meta.type || '',
      category: meta.category || '',
      scene: meta.scene || '',
      // kind 是投稿卡的五分类（journal/platform/wechat/site/contest）；普通模板留空
      kind: meta.kind || '',
      variables: normalizeVariables(meta.variables),
      body: r.body,
      // raw = 整篇原文（含 frontmatter）：投稿卡的卡头解析必须在**渲染层**做（主进程再解析 = 第二真源）
      raw: stripBom(raw).replace(/\r\n/g, '\n'),
      source, degraded: false, file: abs,
    };
  }

  // 列一个模板目录下的所有 *.md（跳过 `.` / `_` 前缀文件：隐藏与草稿）。
  // 目录不存在 / 读失败 → 空数组（老库零配置即走此分支，行为与现状一致）。
  function loadDir(dirAbs, source) {
    if (!dirAbs) return [];
    let names = [];
    try {
      names = fs.readdirSync(dirAbs, { withFileTypes: true })
        .filter((e) => e.isFile() && FILE_EXT_RE.test(e.name) && !e.name.startsWith('.') && !e.name.startsWith('_'))
        .map((e) => e.name);
    } catch {
      return [];
    }
    names.sort((a, b) => a.localeCompare(b, 'zh'));
    const out = [];
    for (const n of names) {
      try {
        out.push(templateFromFile(path.join(dirAbs, n), n, source));
      } catch (err) {
        log('模板文件解析异常（跳过）: ' + n + ' → ' + (err && err.message));
      }
    }
    return out;
  }

  // 三层合并：按 id 建 Map，低层先入、高层覆盖（Map 保留首次插入顺序 → 覆盖「就地」，
  // 新 id 追加在末尾；内置顺序稳定，自定义模板随后出现）。
  function resolve() {
    const map = new Map();
    for (const t of builtins()) map.set(t.id, Object.assign({}, t, { source: 'builtin' }));
    const userDir = userDataDir ? path.join(userDataDir(), USER_DIR) : '';
    for (const t of loadDir(userDir, 'user')) map.set(t.id, t);
    const lib = activeLib ? activeLib() : null;
    const projDir = lib ? path.join(lib.path, PROJECT_DIR) : '';
    for (const t of loadDir(projDir, 'project')) map.set(t.id, t);
    return { list: Array.from(map.values()), userDir, projDir };
  }

  // IPC `templates:list` 的返回体：追加 source/category/variables/preview/degraded。
  // 旧字段 id/name/desc/icon/type 逐字段保持，故渲染层无需改动即可继续工作。
  // `preview` = 正文压平后的纯文本摘要（前约 120 字符），供 UI §E2 `.tpl-prev` 预览块用；
  // 刻意**不返回完整 body**，避免 IPC 载荷膨胀。
  // v3.0 批 6c（REQ-2216）：`kind` 可选参 —— **不传时行为与升级前逐字节一致**（老调用点零改动）。
  //   kind === 'submission' → 投稿目标三层（内嵌 / userData/submissions / 库内 .glean-templates/submissions）；
  //   其它 kind → 按 meta.kind 过滤 templates 三层（当前没有别的 kind，留作扩展位）。
  function list(kind) {
    const want = String(kind == null ? '' : kind).trim();
    if (want === KIND_SUBMISSION) return listSubmissions();
    if (want === KIND_DELIVERY) return listDeliveries();
    const r = resolve();
    for (const t of r.list) {
      if (t.degraded) log('降级为普通 md 模板: ' + (t.file || t.id) + '（' + (t.error || '') + '）');
    }
    // ★★ 工具级资源 / 作品模板的分界：**在这里**（数据源）把 kind=submission 的条目剔出去。
    //   为什么不在渲染层筛：模板池条目**不带 kind**（缺省载荷逐字节不变，门禁 A9 钉住），
    //   渲染层拿不到这个事实，只能筛个空气。分界必须做在能看见 front-matter 的那一层。
    //   这也覆盖了「用户把投稿卡误丢进 <userData>/templates/」的情况 —— 它不会变成新建文档模板。
    //   批 7b（REQ-2306）：交付规格卡同处剔除，理由同一份（误丢进 templates/ 也不能变成新建文档模板）。
    const pool = r.list.filter((t) => {
      const k = String(t.kind || '');
      if (k === KIND_SUBMISSION) return false;
      if (k === KIND_DELIVERY) return false;
      return want ? k === want : true;
    });
    return pool.map((t) => ({
      id: t.id,
      name: t.name,
      desc: t.desc || '',
      icon: t.icon || DEFAULT_ICON,
      type: t.type || '',
      category: t.category || '',
      scene: t.scene || '',
      source: t.source || 'builtin',
      variables: Array.isArray(t.variables) ? t.variables : [],
      preview: previewOf(t.body),
      degraded: !!t.degraded,
    }));
  }

  // 投稿目标列表：三层合并（内嵌 < 用户级 < 库级，同名覆盖），
  // ★ 返回 **body**（投稿卡很短，且规则解析必须在渲染层纯函数区做 —— 主进程解析 = 第二真源）。
  function listSubmissions() {
    const map = new Map();
    for (const t of builtinSubmissions()) map.set(t.id, t);
    const userDir = userDataDir ? path.join(userDataDir(), SUBMISSIONS_USER_DIR) : '';
    for (const t of loadDir(userDir, 'user')) map.set(t.id, t);
    const lib = activeLib ? activeLib() : null;
    const projDir = lib ? path.join(lib.path, SUBMISSIONS_PROJ_DIR) : '';
    for (const t of loadDir(projDir, 'project')) map.set(t.id, t);
    return Array.from(map.values()).map((t) => ({
      id: t.id,
      name: t.name,
      desc: t.desc || '',
      icon: t.icon || '📮',
      type: t.type || '',
      category: t.category || '',
      scene: t.scene || '',
      // `kind` 在**列表层**表示「这是哪类资源」= submission；
      // 卡片自己的五分类走 `cardKind`（避免同一个名字在一层里表示两件事）。
      kind: KIND_SUBMISSION,
      cardKind: t.kind || '',
      source: t.source || 'builtin',
      variables: [],
      preview: previewOf(t.body),
      degraded: !!t.degraded,
      // 只有投稿目标带 body / raw（≤ 几 KB），模板列表仍不返回 body（避免载荷膨胀）
      body: t.body || '',
      raw: t.raw || '',
      file: t.file || '',
    }));
  }

  /**
   * 交付规格卡列表（批 7b / REQ-2306）：与 listSubmissions 同构的三层合并。
   * ★ 同样返回 body / raw：字段组（汇报对象偏好 / 交付格式 / 提交周期）的解析在**渲染层**做，
   *   主进程再解析一遍就是第二真源。
   * ★ `kind` 在列表层表示「这是哪类资源」= delivery；卡片自己的周期分类走 `cardKind`
   *   （避免同一个名字在一层里表示两件事 —— 与投稿卡的 cardKind 同一口径）。
   * ★ 本批不做增删改 UI（save/delete）：用户级目录可直接放 md 文件维护；
   *   面板内编辑等后续批次，届时照 saveSubmission 的「同名不覆盖」口径补。
   */
  function listDeliveries() {
    const map = new Map();
    for (const t of builtinDeliveries()) map.set(t.id, t);
    const userDir = userDataDir ? path.join(userDataDir(), DELIVERIES_USER_DIR) : '';
    for (const t of loadDir(userDir, 'user')) map.set(t.id, t);
    const lib = activeLib ? activeLib() : null;
    const projDir = lib ? path.join(lib.path, DELIVERIES_PROJ_DIR) : '';
    for (const t of loadDir(projDir, 'project')) map.set(t.id, t);
    return Array.from(map.values()).map((t) => ({
      id: t.id,
      name: t.name,
      desc: t.desc || '',
      icon: t.icon || '📦',
      type: t.type || '',
      category: t.category || '',
      scene: t.scene || '',
      kind: KIND_DELIVERY,
      cardKind: t.kind || '',
      source: t.source || 'builtin',
      variables: [],
      preview: previewOf(t.body),
      degraded: !!t.degraded,
      body: t.body || '',
      raw: t.raw || '',
      file: t.file || '',
    }));
  }

  /**
   * 写用户级投稿卡（面板内直接增删改，REQ-2216 编辑路①）。
   * ★ 只写 userData/submissions/：库级覆盖由用户自己在库目录里维护（那是「某本书的特殊要求」）。
   * ★ 同名不覆盖：同 R-05 精神，已存在就报错，让用户显式改名或先删。
   */
  function saveSubmission(id, body) {
    const name = sanitizeId(id);
    if (!name) return { ok: false, error: '名字为空或含非法字符' };
    const dir = userDataDir ? path.join(userDataDir(), SUBMISSIONS_USER_DIR) : '';
    if (!dir) return { ok: false, error: '用户目录不可用' };
    try {
      fs.mkdirSync(dir, { recursive: true });
      const abs = path.join(dir, name + '.md');
      if (fs.existsSync(abs)) return { ok: false, error: '同名投稿目标已存在：' + name + '（未覆盖）', exists: true };
      fs.writeFileSync(abs, String(body == null ? '' : body), 'utf-8');
      return { ok: true, file: abs };
    } catch (err) { return { ok: false, error: err.message }; }
  }

  function deleteSubmission(id) {
    const name = sanitizeId(id);
    if (!name) return { ok: false, error: '名字为空或含非法字符' };
    const dir = userDataDir ? path.join(userDataDir(), SUBMISSIONS_USER_DIR) : '';
    try {
      const abs = path.join(dir, name + '.md');
      if (!fs.existsSync(abs)) return { ok: false, error: '用户级没有这张卡（内嵌/库级不可删）' };
      fs.unlinkSync(abs);
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message }; }
  }

  function submissionsUserDir() {
    return userDataDir ? path.join(userDataDir(), SUBMISSIONS_USER_DIR) : '';
  }

  // ---------- v3.5 #4：自定义模板创建（存 / 删 / 目录）----------
  // 口径与 saveSubmission / deleteSubmission 完全同构，只换了目录与字段集：
  //   · 只写 <userData>/templates/（USER_DIR）—— 库级 .glean-templates 由用户自己在库目录里维护
  //   · **同名不覆盖**：已存在就返回 exists，渲染层显式确认后才带 overwrite 重发（不静默覆盖用户的作品）
  //   · front-matter 是「一行一键」结构 → 所有标量必须过 sanitizeValue（值里夹换行就能伪造新键 / 新围栏）
  //   · 正文原样落盘（不做转义）：模板本来就要保留 `**加粗**` / 列表 / 标题等记号
  function templatesUserDir() {
    return userDataDir ? path.join(userDataDir(), USER_DIR) : '';
  }

  function saveTemplate(args) {
    const a = args || {};
    const name = sanitizeValue(a.name);
    if (!name) return { ok: false, error: '模板名为空' };
    const id = sanitizeId(a.id || name);
    if (!id) return { ok: false, error: '模板名含非法字符（\\ / : * ? " < > |）' };
    const dir = templatesUserDir();
    if (!dir) return { ok: false, error: '用户目录不可用' };
    const body = String(a.body == null ? '' : a.body).replace(/\r\n/g, '\n');
    if (!body.trim()) return { ok: false, error: '正文为空（当前文档还没有内容）' };
    const fm = ['---', 'id: ' + id, 'name: ' + name];
    const desc = sanitizeValue(a.desc);
    if (desc) fm.push('desc: ' + desc);
    fm.push('icon: ' + (sanitizeValue(a.icon) || DEFAULT_ICON));
    const type = sanitizeValue(a.type);
    if (type) fm.push('type: ' + type);
    const scene = sanitizeValue(a.scene);
    if (scene) fm.push('scene: ' + scene);
    fm.push('---', '');
    const text = fm.join('\n') + body.replace(/^\n+/, '').replace(/\s*$/, '\n');
    try {
      fs.mkdirSync(dir, { recursive: true });
      const abs = path.join(dir, id + '.md');
      if (fs.existsSync(abs) && !a.overwrite) {
        return { ok: false, error: '同名模板已存在：' + name + '（未覆盖）', exists: true, id };
      }
      fs.writeFileSync(abs, text, 'utf-8');
      return { ok: true, id, name, file: abs };
    } catch (err) { return { ok: false, error: err.message }; }
  }

  // 只删用户级：内置 / 库级模板不归这条通道管（与 deleteSubmission 同口径）
  function deleteTemplate(id) {
    const name = sanitizeId(id);
    if (!name) return { ok: false, error: '名字为空或含非法字符' };
    const dir = templatesUserDir();
    if (!dir) return { ok: false, error: '用户目录不可用' };
    try {
      const abs = path.join(dir, name + '.md');
      if (!fs.existsSync(abs)) return { ok: false, error: '用户级没有这个模板（内置/库级模板不可删）' };
      fs.unlinkSync(abs);
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message }; }
  }

  // 取完整的单模板（含 body）——供 main.js 生成文档时用。
  function resolveOne(id) {
    const key = String(id == null ? '' : id);
    return resolve().list.find((t) => t.id === key) || null;
  }

  function builtinFallback() {
    return Object.assign({}, builtins()[0], { source: 'builtin' });
  }

  // ---------- 用户输入清理（保留键可被用户覆盖，覆盖值必须清理防注入）----------
  // 关键动作是**去掉换行 / 控制字符 / Unicode 行终止符**：占位符可能落在 front-matter 或表格行里，
  // 若值里能夹换行，就可能在成文文档里伪造出新的 `---` 围栏 / 新标题 / 新表格行。折叠空白 + 长度上限（200）为防滥用兜底。
  // **不做 Markdown 转义**（那会破坏用户正常写作，如 `**加粗**`）。
  // 字符集（v2.12 必挂修复）：C0 `\u0000-\u001f` + DEL `\u007f` + **C1 控制区 `\u007f-\u009f`**
  //   + **Unicode 行终止符 `\u2028`(LS) / `\u2029`(PS)**；`\u0085`(NEL) 落在 C1 区已被覆盖。
  //   为什么要连 LS/PS/NEL 一起清：它们是 ECMAScript 的行终止符，Unicode 感知的消费者（换渲染器 / 导出 /
  //   编辑器）会把它们当换行 → 拆行 → 能在成文文档里自造整行 `---`。清洗是变量值的唯一注入防线，不能留缺口。
  function sanitizeValue(v) {
    let s = String(v == null ? '' : v);
    s = s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' '); // C0/C1 + DEL + LS/PS → 空格
    s = s.replace(/[ \u00a0]+/g, ' ').trim();                          // 折叠多余空白（含 nbsp）
    if (s.length > 200) s = s.slice(0, 200);
    return s;
  }

  // 纯文本摘要：给 UI 预览块用（正文压平取前约 120 字符）。刻意不返回完整 body。
  // 去 HTML 注释 / 代码围栏行（含 ```lang，含未闭合）/ ATX 标题记号（含空标题 `###`）/ 引用 / 列表记号。
  function previewOf(body) {
    let s = String(body == null ? '' : body);
    s = s.replace(/\r\n/g, '\n').replace(/<!--[\s\S]*?-->/g, ' '); // 去 HTML 注释
    s = s.replace(/^[ \t]{0,3}(?:`{3,}|~{3,})[^\n]*$/gm, ' ');     // 去代码围栏行（```  / ~~~，含 ```lang）
    s = s.replace(/^[ \t]{0,3}#{1,6}[ \t]*/gm, '');                // 去 ATX 标题记号（含空标题 ###）
    s = s.replace(/^[ \t]{0,3}>[ \t]?/gm, '');                     // 去引用记号
    s = s.replace(/^[ \t]{0,3}[-*+][ \t]+/gm, '');                 // 去列表记号
    s = s.replace(/\s+/g, ' ').trim();                             // 压平为单行
    return s.length > 120 ? s.slice(0, 120) + '…' : s;
  }

  // 占位符渲染。口径（v2.12 契约）：
  //   · 自动变量 title/date/time 打底（系统生成，可信，不清洗）
  //   · **用户显式传值即覆盖**（含保留键）—— 覆盖值一律过 sanitizeValue；未传才用自动值 / 变量默认值
  //   · 未知占位符原样保留（不静默删除）
  //   · 单遍替换（非链式 replace）→ 变量值里若含 `{{x}}` 不会被二次展开（避免注入式替换）
  //   · 只认 `{{var}}` 一种口径，不识别 `${var}`（写盘操作，宽容识别 = 误替换风险，见改造记录 §四）
  function render(tpl, autoVars, customVars) {
    const body = String((tpl && tpl.body) || '');
    const provided = (customVars && typeof customVars === 'object') ? customVars : {};
    // 「传了」= 键存在且非 undefined/null（**含空串 / 纯空白** —— 显式清空也算「传了」）；
    // 只有「未传」（键不存在 / undefined）才回落自动值 / 变量默认值。
    const isProvided = (k) => Object.prototype.hasOwnProperty.call(provided, k)
      && provided[k] !== undefined && provided[k] !== null;
    const map = {};
    for (const k of AUTO_VAR_KEYS) {
      map[k] = String((autoVars && autoVars[k] != null) ? autoVars[k] : '');
    }
    const declared = Array.isArray(tpl && tpl.variables) ? tpl.variables : [];
    for (const v of declared) {
      if (!v || !v.key) continue;
      if (isProvided(v.key)) { map[v.key] = sanitizeValue(provided[v.key]); continue; }
      if (AUTO_VAR_KEYS.indexOf(v.key) >= 0) continue; // 保留键：未被用户覆盖 → 保留自动值
      map[v.key] = (v.default != null) ? String(v.default) : '';
    }
    // 保留键覆盖：即使用户传的 key 未在 variables 里声明，title/date/time 也允许覆盖
    for (const k of AUTO_VAR_KEYS) {
      if (isProvided(k)) map[k] = sanitizeValue(provided[k]);
    }
    return body.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (m, k) =>
      (Object.prototype.hasOwnProperty.call(map, k) ? map[k] : m));
  }

  // 必填变量校验：返回缺失项的 label 数组。仅在调用方**显式传入 vars 对象**时使用
  // （旧渲染层 4 参调用不带 vars → 不校验，保持向后兼容）。
  function missingRequired(tpl, customVars) {
    const declared = Array.isArray(tpl && tpl.variables) ? tpl.variables : [];
    const provided = (customVars && typeof customVars === 'object') ? customVars : {};
    const missing = [];
    for (const v of declared) {
      if (!v || !v.required || !v.key || AUTO_VAR_KEYS.indexOf(v.key) >= 0) continue;
      const val = provided[v.key];
      if (val === undefined || val === null || String(val).trim() === '') missing.push(v.label || v.key);
    }
    return missing;
  }

  return {
    list, resolve, resolveOne, builtinFallback, render, missingRequired,
    listSubmissions, saveSubmission, deleteSubmission, submissionsUserDir,
    // v3.5 #4：自定义模板创建（写 / 删 / 用户级目录）
    saveTemplate, deleteTemplate, templatesUserDir,
    // 纯函数一并导出，便于门禁直接做边界单测（无副作用、不牵动 IO）
    previewOf, sanitizeValue,
    parseTemplateDoc, PROJECT_DIR, USER_DIR,
  };
}

/**
 * 投稿目标的编辑通道（v3.0 批 6c / REQ-2216 编辑路①②）。
 * ★ 挂模块内 register，而不是在 main.js 里再写 `ipcMain.handle(` —— main.js 句柄计数必须保持 33。
 */
function registerSubmissionIpc(ipcMain, { templates, shell }) {
  ipcMain.handle('templates:submission:save', (_e, args) => {
    const a = args || {};
    return templates.saveSubmission(a.id, a.body);
  });
  ipcMain.handle('templates:submission:delete', (_e, args) => {
    const a = args || {};
    return templates.deleteSubmission(a.id);
  });
  // 「打开目录」——用户想自己用编辑器批量改时的出口（不打字也能改）
  ipcMain.handle('templates:submission:openDir', async () => {
    const dir = templates.submissionsUserDir();
    if (!dir) return { ok: false, error: '用户目录不可用' };
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { }
    if (!shell || !shell.openPath) return { ok: false, error: '无法打开目录' };
    const msg = await shell.openPath(dir);
    return msg ? { ok: false, error: msg } : { ok: true, dir: dir };
  });
}

/**
 * v3.5 #4：自定义模板创建 —— 保存 / 删除 / 打开模板目录三条通道。
 * ★ 与 registerSubmissionIpc 同一纪律：挂模块内 register，main.js 只加一行**函数调用**
 *   （不写 `ipcMain.handle(`），顶层句柄计数保持 33 —— 十几个门禁钉着这个数字。
 */
function registerTemplateIpc(ipcMain, { templates, shell }) {
  ipcMain.handle('templates:user:save', (_e, args) => templates.saveTemplate(args || {}));
  ipcMain.handle('templates:user:delete', (_e, args) => templates.deleteTemplate((args || {}).id));
  // 「打开模板目录」——想自己用编辑器批量维护模板时的出口（与投稿目录同一体验）
  ipcMain.handle('templates:user:openDir', async () => {
    const dir = templates.templatesUserDir();
    if (!dir) return { ok: false, error: '用户目录不可用' };
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { }
    if (!shell || !shell.openPath) return { ok: false, error: '无法打开目录' };
    const msg = await shell.openPath(dir);
    return msg ? { ok: false, error: msg } : { ok: true, dir: dir };
  });
}

module.exports = {
  createTemplates,
  registerSubmissionIpc,
  // v3.5 #4：自定义模板创建的编辑通道（同样挂模块内，main.js 顶层句柄计数保持 33）
  registerTemplateIpc,
  PROJECT_DIR,
  USER_DIR,
  SUBMISSIONS_USER_DIR,
  SUBMISSIONS_PROJ_DIR,
  KIND_SUBMISSION,
  // v3.0 批 7b（REQ-2306）：交付规格卡（工具级资源，与 submission 同构）
  DELIVERIES_USER_DIR,
  DELIVERIES_PROJ_DIR,
  KIND_DELIVERY,
  BUILTIN_AI_TEMPLATES,
};
