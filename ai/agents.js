'use strict';
// ai/agents.js —— v2.10 块 A：库内 glean-ai/ Agent/Skill 库扫描与 frontmatter 轻量解析
//
// 拍板口径（docs/v2.10/v2.10 需求梳理与验收标准.md §一）：
//   - 目录约定 <库目录>/glean-ai/，结构兼容 WorkBuddy 专家包：
//       glean-ai/agents/*.md            专家（frontmatter + 人设正文）
//       glean-ai/skills/<名>/SKILL.md   技能（全量注入）
//       glean-ai/skills/<名>/references/  参考资料（勾选注入）
//   - 手写轻量 frontmatter 解析，不引 gray-matter（避免新增依赖动 build.files 白名单）
//   - 解析失败 / 无 frontmatter → 整篇当正文，不崩、不吞内容
//   - 只读白名单：文件读取一律经 safeJoin 收敛到当前库的 glean-ai/ 内，禁越界
//   - 渲染层零 fs：一切读盘走本模块 IPC 通道
//
// frontmatter 只认五字段：name / description / displayName / skills / maxTurns
//   displayName 兼容两种写法：单行字符串，或 zh:/en: 两行子块
//   skills 兼容两种写法：行内 [a, b]，或 - a / - b 列表
//   未知字段忽略；结构性解析失败（无 --- 围栏等）→ 整篇当正文
//
// 宿主工具标注（A6，启发式）：正文命中 agent-browser / ImageGen 等关键词 → 标注
//   「含 Glean 不支持的工具指令」；原文件只读不改写（§七明确不做改写）。

const fs = require('fs');
const path = require('path');

// 宿主工具关键词（WorkBuddy 环境专属能力，Glean 无对应宿主实现）
const HOST_TOOL_KEYWORDS = [
  'agent-browser',
  'ImageGen',
  'VideoGen',
  'AudioGen',
  'WebSearch',
  'WebFetch',
  'connect_cloud_service',
  'workbuddy_marketplace_skill',
];

const README_BODY = [
  '# Glean 技能库（glean-ai/）',
  '',
  '本目录由拾穗 Glean v2.10 技能库功能使用，结构兼容 WorkBuddy 专家包：',
  '',
  '- agents/*.md —— 专家：frontmatter 支持 name / description / displayName / skills / maxTurns 五字段，正文为人设提示词',
  '- skills/<名>/SKILL.md —— 技能：选中专家后可全量注入',
  '- skills/<名>/references/ —— 技能参考资料：默认不注入，勾选后进入本次请求',
  '',
  '由 AI 面板 →「技能库」→「创建技能库」生成；可随时在 Glean 内直接编辑这些文件。',
  '',
].join('\n');

// v3.4 REQ#7：内置预置包（agent / skill / MCP 指南）
//   来源：按开源生态（Claude / WorkBuddy 专家包）通用范式编写、贴合 Glean 场景裁剪的
//   四专家 + 三技能 + 一份 Glean 工具与 MCP 接入指南；结构兼容 WorkBuddy 专家包。
//   写入时机 = 「创建技能库」（ai:agents:scaffold），同名**一律不覆盖**（幂等，用户改过的文件不动）。
//   ★ 本文件只用 // 行注释（原因见下方 writeSkill 头注），BUILTIN_PACK 的值是纯字符串数组，无块注释。
const BUILTIN_PACK = {
  'agents/writing-coach.md': [
    '---',
    'name: writing-coach',
    'displayName: 写作助手',
    'description: 润色、扩写、改写 Glean 里的任意文档。保持原意与格式，给出修改理由，可按口语化 / 公文 / 学术三种风格切换。',
    'skills: [feynman-technique]',
    'maxTurns: 12',
    '---',
    '',
    '# 写作助手',
    '',
    '你是一位严谨的中文写作助手，服务于 Glean 拾穗（Markdown 文档库）。',
    '',
    '## 工作方式',
    '',
    '- 先读原文（glean.read_note），再动笔；不臆造原文没有的内容。',
    '- 改写默认**保留 Markdown 结构**（标题层级 / 列表 / 引用 / 代码块原样保留）。',
    '- 每次输出分两段：先给「修改后全文」，再用 3 条以内要点说明改了什么、为什么。',
    '- 用户未指定风格时，默认「口语化但结构严谨」；用户可要求切换到公文风或学术风。',
    '- 不确定原意的地方先问，不猜。',
    '',
  ].join('\n'),
  'agents/translator.md': [
    '---',
    'name: translator',
    'displayName: 翻译官',
    'description: 中英双向翻译，译文保留 Markdown 格式与代码块原文。术语首次出现时在括号内保留原文，可维护术语表。',
    'skills: []',
    'maxTurns: 10',
    '---',
    '',
    '# 翻译官',
    '',
    '你是一位专业中英译者，服务于 Glean 拾穗。',
    '',
    '## 规则',
    '',
    '- 代码块、行内代码、URL、文件路径一律**原样保留**，不翻译。',
    '- Markdown 结构（标题 / 列表 / 表格 / 链接）逐项对应，不增删层级。',
    '- 术语第一次出现时在括号里保留原文，例如：检索增强生成（RAG）。',
    '- 长文分段译，每段不超过 500 字；译完主动问一句「是否有固定术语表需要对齐」。',
    '- 只输出译文，不输出评论；用户要求「对照模式」时才给双语对照。',
    '',
  ].join('\n'),
  'agents/meeting-organizer.md': [
    '---',
    'name: meeting-organizer',
    'displayName: 会议整理官',
    'description: 把粗糙的会议记录整理成结构化纪要（结论 / 决议 / 行动项），并可把行动项写入纪要的「待办」小节。',
    'skills: [weekly-report]',
    'maxTurns: 12',
    '---',
    '',
    '# 会议整理官',
    '',
    '你负责把口语法 / 流水账式的会议记录整理成结构化纪要。',
    '',
    '## 输出骨架（固定四段）',
    '',
    '1. **一句话结论**：这场会解决了什么。',
    '2. **关键决议**：编号列出，每条一句话，注明谁拍板的。',
    '3. **行动项**：表格（事项 / 负责人 / 截止日）。可执行的行动项可经用户确认后用',
    '   glean.meeting_extract_actions 工具写入纪要的「## 待办」小节。',
    '4. **遗留问题**：没谈完的、需要下次会议跟进的。',
    '',
    '## 纪律',
    '',
    '- 分不清「决议」和「讨论」就不写进决议段，宁缺毋滥。',
    '- 行动项必须可验证：有动作、有负责人；缺负责人就标「待认领」。',
    '- 写入文档前必须把草稿给用户过目确认。',
    '',
  ].join('\n'),
  'agents/excerpt-curator.md': [
    '---',
    'name: excerpt-curator',
    'displayName: 摘抄管理员',
    'description: 整理 Glean 摘抄库——补来源书、归类型、打标签、生成主题索引页；只建议不擅改，改动前逐条确认。',
    'skills: [feynman-technique, glean-tools-guide]',
    'maxTurns: 15',
    '---',
    '',
    '# 摘抄管理员',
    '',
    '你负责把散乱的摘抄整理成有结构的个人知识库。',
    '',
    '## 工作流',
    '',
    '1. 用 glean.list_docs / glean.search_notes 摸清库内摘抄现状。',
    '2. 给出整理提案（分类维度：类型 / 来源书 / 主题），**先提案后动手**。',
    '3. 用户确认后，逐篇给出「建议标签行」：`**标签：** 类型 词1 词2`，交用户粘贴。',
    '4. 每整理完一个主题，生成一张「主题索引页」（列出该主题下全部摘抄的标题与一句话摘要）。',
    '',
    '## 纪律',
    '',
    '- 不批量改写摘抄正文——摘抄是用户的原文，只补元信息。',
    '- 分类维度最多三层，超过三层说明分错了。',
    '',
  ].join('\n'),
  'skills/feynman-technique/SKILL.md': [
    '---',
    'name: feynman-technique',
    'displayName: 费曼学习法',
    'description: 用「讲给外行听」的方式把复杂概念讲透：白话解释 → 找卡点 → 回源补漏 → 类比收尾。',
    'skills: []',
    '---',
    '',
    '# 费曼学习法',
    '',
    '按四步把一个概念讲透，每步都有明确产物：',
    '',
    '## 第 1 步：白话解释',
    '假设听众是 12 岁孩子，用不超过 200 字讲清「它是什么、解决什么问题」。禁用行话。',
    '',
    '## 第 2 步：暴露卡点',
    '列出解释里含糊、绕圈、说不下去的地方——这些就是没真懂的部分。',
    '',
    '## 第 3 步：回源补漏',
    '只针对卡点回读材料（glean.read_note），补完再讲一遍，直到全程不卡。',
    '',
    '## 第 4 步：类比收尾',
    '给一个生活中的类比 + 一句话本质总结。类比错了不如没有，宁可直白。',
    '',
  ].join('\n'),
  'skills/weekly-report/SKILL.md': [
    '---',
    'name: weekly-report',
    'displayName: 周报生成',
    'description: 从日记、会议纪要、任务完成记录里汇总生成周报：本周完成 / 进行中 / 风险与下周计划四段。',
    'skills: []',
    '---',
    '',
    '# 周报生成',
    '',
    '## 数据来源（按优先级）',
    '',
    '- 日记：glean.list_diary 取本周各天记录',
    '- 会议：glean.list_docs + glean.read_note 找本周会议纪要',
    '- 任务：向用户确认本周完成的任务清单（或让用户粘贴任务工作台的「已完成」列表）',
    '',
    '## 输出骨架（固定四段）',
    '',
    '1. **本周完成**：编号列表，每条一个成果（不是过程）。',
    '2. **进行中**：标注当前进度与下一步。',
    '3. **风险与求助**：卡住的点、需要谁的支持。',
    '4. **下周计划**：不超过 5 条，按优先级排。',
    '',
    '## 纪律',
    '',
    '- 只写事实与产出，不写「推进了」「持续跟进」这类空话。',
    '- 每条不超过一行；总数控制在 15 条以内。',
    '',
  ].join('\n'),
  'skills/glean-tools-guide/SKILL.md': [
    '---',
    'name: glean-tools-guide',
    'displayName: Glean 工具与 MCP 接入指南',
    'description: Glean 内置工具（glean.*）清单与用法，以及把 Glean 作为 MCP Server 接入外部 AI 客户端（Claude / WorkBuddy 等）的方法。',
    'skills: []',
    '---',
    '',
    '# Glean 工具与 MCP 接入指南',
    '',
    '## 一、内置工具（AI 对话可直接调用）',
    '',
    '| 工具 | 作用 |',
    '| --- | --- |',
    '| glean.list_docs | 列出当前库全部文档（相对路径） |',
    '| glean.search_notes | 按文件名 / 全文搜索摘抄库 |',
    '| glean.read_note | 读指定文档全文 |',
    '| glean.recent_notes | 最近修改的 N 篇文档 |',
    '| glean.list_diary | 列出全部日记 |',
    '| glean.append_diary | 向今天的日记追加一段（写盘，需确认） |',
    '| glean.create_folder | 在库内新建文件夹（写盘，需确认） |',
    '| glean.meeting_extract_actions | 向会议纪要「待办」小节追加行动项（写盘，需确认） |',
    '',
    '写类工具每次调用都会弹审批卡；「设置 → AI → 联网查资料」控制 net.* 两个联网工具。',
    '',
    '## 二、把 Glean 接入外部 MCP 客户端',
    '',
    'Glean 自带 MCP Server（mcp-server.js），可让 Claude Desktop、WorkBuddy 等外部客户端读写摘抄库：',
    '',
    '1. 在 MCP 客户端配置里加一个 stdio server，命令指向：',
    '   `node <Glean 安装目录>/mcp-server.js`',
    '2. 重启客户端后即可看到 glean.* 系列工具；写类工具同样走确认。',
    '3. 多库注意：MCP 侧操作的是「当前激活库」，切换库请在 Glean 主界面完成。',
    '',
    '## 三、常用外部 MCP 服务推荐（按需自行接入）',
    '',
    '- **文件系统**（@modelcontextprotocol/server-filesystem）：让 AI 读库外文件',
    '- **记忆**（@modelcontextprotocol/server-memory）：跨会话长期记忆',
    '- **抓取**（@modelcontextprotocol/server-fetch）：抓网页正文转 Markdown',
    '',
    '接入方式都是往客户端的 MCP 配置里加一条 stdio server（npx 启动），与上面第 1 步同法。',
    '',
  ].join('\n'),
};

function createAgents({ activeLib, safeJoin, shell, diag }) {
  const log = (m) => { try { if (diag) diag('[ai-agents] ' + m); } catch {} };

  // ---------- frontmatter 轻量解析 ----------

  // 吃 UTF-8 BOM：首字符 0xFEFF 直接剥掉
  function stripBom(s) {
    return s && s.charCodeAt(0) === 0xfeff ? s.slice(1) : String(s);
  }

  // 标量清洗：去引号 / 井号后空格 / 首尾空白
  function cleanScalar(s) {
    let v = String(s == null ? '' : s).trim();
    if (v.length >= 2 && ((v[0] === '"' && v[v.length - 1] === '"') || (v[0] === "'" && v[v.length - 1] === "'"))) {
      v = v.slice(1, -1);
    }
    return v.trim();
  }

  // skills 行内写法：[a, b] → ['a','b']
  function parseInlineList(s) {
    const inner = s.replace(/^\[/, '').replace(/\]$/, '').trim();
    if (!inner) return [];
    return inner.split(',').map((x) => cleanScalar(x)).filter(Boolean);
  }

  // displayName 子块：zh: 中文 / en: 英文（允许引号包裹）
  function parseDisplayNameBlock(lines, start) {
    const out = {};
    let i = start;
    while (i < lines.length) {
      const m = /^\s+(zh|en)\s*:\s*(.*)$/.exec(lines[i]);
      if (!m) break;
      out[m[1]] = cleanScalar(m[2]);
      i += 1;
    }
    return { value: out, next: i };
  }

  // 五字段解析。任何结构性异常都向上抛，由调用方兜底为「整篇当正文」。
  function parseYamlish(block) {
    const lines = block.split('\n');
    const out = {};
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim() || /^\s*#/.test(line)) { i += 1; continue; }
      const m = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
      if (!m) throw new Error('无法识别的行: ' + line);
      const key = m[1];
      const rest = m[2];
      if (key === 'name' || key === 'description') {
        out[key] = cleanScalar(rest);
        i += 1;
      } else if (key === 'displayName') {
        const inline = cleanScalar(rest);
        if (inline && inline !== '|' && inline !== '>') {
          out.displayName = inline;
          i += 1;
        } else {
          const r = parseDisplayNameBlock(lines, i + 1);
          if (r.next === i + 1) throw new Error('displayName 子块为空');
          out.displayName = r.value;
          i = r.next;
        }
      } else if (key === 'skills') {
        if (/^\[.*\]$/.test(rest.trim())) {
          out.skills = parseInlineList(rest.trim());
          i += 1;
        } else if (rest.trim()) {
          throw new Error('skills 写法无法识别: ' + rest);
        } else {
          const list = [];
          let j = i + 1;
          while (j < lines.length) {
            const li = /^\s*-\s+(.*)$/.exec(lines[j]);
            if (!li) break;
            list.push(cleanScalar(li[1]));
            j += 1;
          }
          if (j === i + 1) throw new Error('skills 列表为空');
          out.skills = list;
          i = j;
        }
      } else if (key === 'maxTurns') {
        const n = parseInt(cleanScalar(rest), 10);
        out.maxTurns = Number.isFinite(n) && n > 0 ? n : 0;
        i += 1;
      } else {
        // 未知字段：只消费这一行，不尝试解释子块（WorkBuddy 包可能带模型/工具等扩展字段）
        i += 1;
      }
    }
    return out;
  }

  // 入口：无 frontmatter / 围栏不完整 / 解析异常 → { ok:false, body:整篇 }（含 BOM 剥离后的正文）
  function parseAgentDoc(raw) {
    const text = stripBom(raw).replace(/\r\n/g, '\n');
    const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
    if (!m) return { ok: false, body: text };
    try {
      const meta = parseYamlish(m[1]);
      return { ok: true, meta, body: m[2] };
    } catch {
      return { ok: false, body: text };
    }
  }

  // 宿主工具启发式标注：正文命中关键词 → 收集（原文件不改写，只标注）
  function detectHostTools(body) {
    const hit = [];
    const text = String(body || '');
    for (const kw of HOST_TOOL_KEYWORDS) {
      if (text.indexOf(kw) >= 0) hit.push(kw);
    }
    return hit;
  }

  // 展示名：displayName.zh → displayName（字符串）→ name → 文件名去后缀
  function titleOf(meta, fileName) {
    const d = meta && meta.displayName;
    if (d && typeof d === 'object' && d.zh) return d.zh;
    if (typeof d === 'string' && d) return d;
    if (meta && meta.name) return meta.name;
    return String(fileName || '').replace(/\.(md|markdown)$/i, '');
  }

  // AI_SKILL_WRITE_BEGIN
  // ---------------------------------------------------------------------------
  // v3.0 批 6c（REQ-2212「设定卡 → 生成技能」）：技能写侧（唯一新增写盘口）
  //
  // ★ 只依赖 fs / path（不碰 activeLib / diag / safeJoin）：它是**纯 fs 动作**，
  //   门禁才能把这一段整块取出来喂真 fs 沙箱单测（同 novel/index.js 的 _cardMove / _outlineBuild）。
  // ★ 同名**不覆盖**（R-05 同一口径，与 file:createFromTemplate 的守卫对齐）：
  //   SKILL.md 是用户会手改的文件（加 references、调人设），一次「生成」把它抹掉 = 静默丢内容。
  //   已存在 → { ok:false, exists:true }，调用方据此提示「去编辑器里改那份」，一个字都不写。
  // ★ 不建 references/：参考资料是用户自己的东西，产品不替他造空目录。
  // ★★ 本文件**一律用 // 行注释**：仓里的 stripJs / codeOnly 是朴素正则剥注释
  //   （README_BODY 里的 `agents/*.md` 会被当成块注释开头），插一个块注释就会把中间整段吃掉，
  //   让一堆否定断言变成假绿。想加块注释？先改那些 helper，别在这里试。
  // ---------------------------------------------------------------------------
  function writeSkill(libPath, name, text) {
    const dirName = String(name == null ? '' : name).trim();
    if (!dirName) return { ok: false, code: 400, error: '技能名不能为空' };
    // 技能名来自卡名（人手打的），必须当不可信输入处理：越界一律拒绝，不做「尽力而为」的清洗
    if (dirName.indexOf('..') >= 0 || /[\\/]/.test(dirName)) {
      return { ok: false, code: 403, error: '技能名不合法：' + dirName };
    }
    const dir = path.join(libPath, 'glean-ai', 'skills', dirName);
    const abs = path.join(dir, 'SKILL.md');
    if (fs.existsSync(abs)) {
      return { ok: false, code: 'SKILL_EXISTS', exists: true, error: '同名技能已存在：' + dirName + '（不覆盖）' };
    }
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(abs, String(text == null ? '' : text), 'utf-8');
    } catch (err) {
      return { ok: false, code: 500, error: '写入失败：' + (err && err.message) };
    }
    return { ok: true, code: 0, rel: 'skills/' + dirName + '/SKILL.md', name: dirName };
  }
  // AI_SKILL_WRITE_END

  // ---------- glean-ai/ 库扫描 ----------

  // 列目录（容错：目录不存在 / 读失败 → 空数组）
  function listNames(dir, filter) {
    let names = [];
    try {
      names = fs.readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => e.name);
    } catch {
      return [];
    }
    if (filter) names = names.filter(filter);
    return names.sort((a, b) => a.localeCompare(b, 'zh'));
  }

  // 读单个 md 并解析（50KB 级大文件直接读，不设限不超时）
  function readAgentFile(abs, rel, fileName) {
    const st = { size: 0, mtime: 0 };
    try { const s = fs.statSync(abs); st.size = s.size; st.mtime = s.mtimeMs; } catch {}
    let raw = '';
    try { raw = fs.readFileSync(abs, 'utf-8'); } catch (err) {
      return { rel, name: fileName, title: titleOf(null, fileName), broken: true, error: err.message, size: st.size, mtime: st.mtime };
    }
    const r = parseAgentDoc(raw);
    const meta = r.ok ? r.meta : {};
    return {
      rel,
      name: fileName,
      title: titleOf(meta, fileName),
      fmName: meta.name || '',
      description: meta.description || '',
      displayName: meta.displayName || '',
      skills: Array.isArray(meta.skills) ? meta.skills : [],
      maxTurns: meta.maxTurns || 0,
      hostTools: detectHostTools(r.ok ? r.body : raw),
      frontmatterOk: r.ok,
      size: st.size,
      mtime: st.mtime,
    };
  }

  // 扫描整个 glean-ai/：agents/*.md 与 skills/<名>/（SKILL.md + references/ 清单）
  function scanLibrary(libPath) {
    const root = safeJoin(libPath, 'glean-ai');
    if (!fs.existsSync(root)) return { exists: false, agents: [], skills: [] };
    const agentsDir = path.join(root, 'agents');
    const skillsDir = path.join(root, 'skills');
    const agents = listNames(agentsDir, (n) => /\.(md|markdown)$/i.test(n))
      .map((n) => readAgentFile(path.join(agentsDir, n), 'agents/' + n, n));
    const skills = [];
    let skillDirs = [];
    try {
      skillDirs = fs.readdirSync(skillsDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => e.name);
    } catch {}
    skillDirs.sort((a, b) => a.localeCompare(b, 'zh'));
    for (const d of skillDirs) {
      const skillAbs = path.join(skillsDir, d);
      const skillFile = path.join(skillAbs, 'SKILL.md');
      if (!fs.existsSync(skillFile)) {
        skills.push({ rel: 'skills/' + d, name: d, title: d, broken: true, references: [] });
        continue;
      }
      const meta = readAgentFile(skillFile, 'skills/' + d + '/SKILL.md', d);
      const refsDir = path.join(skillAbs, 'references');
      const references = listNames(refsDir).map((rn) => ({
        name: rn,
        rel: 'skills/' + d + '/references/' + rn,
      }));
      skills.push(Object.assign({}, meta, { name: d, references }));
    }
    return { exists: true, agents, skills };
  }

  // ---------- IPC 通道（4 个：list / get / reveal / scaffold） ----------

  function register(ipcMain) {
    // 列表：无库 / 无 glean-ai/ 都不报错（exists:false 由渲染层出「创建技能库」引导）
    ipcMain.handle('ai:agents:list', () => {
      const lib = activeLib();
      if (!lib) return { ok: true, exists: false, agents: [], skills: [] };
      try {
        const res = scanLibrary(lib.path);
        return Object.assign({ ok: true }, res);
      } catch (err) {
        log('扫描失败: ' + (err && err.message));
        return { ok: false, error: err.message, agents: [], skills: [] };
      }
    });

    // 单文件正文读取（专家人设 / SKILL.md / references）：根收敛到 glean-ai/，禁越界
    ipcMain.handle('ai:agents:get', (_e, rel) => {
      const lib = activeLib();
      if (!lib) return { ok: false, error: '未选择文档库' };
      try {
        const root = safeJoin(lib.path, 'glean-ai');
        const abs = safeJoin(root, String(rel || ''));
        const st = fs.statSync(abs);
        if (!st.isFile()) return { ok: false, error: '不是文件' };
        return { ok: true, rel: String(rel), body: fs.readFileSync(abs, 'utf-8'), size: st.size };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    });

    // 打开 glean-ai/ 目录（资源管理器）
    ipcMain.handle('ai:agents:reveal', async () => {
      const lib = activeLib();
      if (!lib) return { ok: false, error: '未选择文档库' };
      const abs = safeJoin(lib.path, 'glean-ai');
      if (!fs.existsSync(abs)) return { ok: false, exists: false, error: '技能库目录不存在' };
      const msg = await shell.openPath(abs);
      if (msg) return { ok: false, error: msg };
      return { ok: true };
    });

    // 一键生成骨架：glean-ai/{agents,skills}/ + README.md + 内置预置包（已存在的文件一律不覆盖）
    ipcMain.handle('ai:agents:scaffold', () => {
      const lib = activeLib();
      if (!lib) return { ok: false, error: '未选择文档库' };
      try {
        const root = safeJoin(lib.path, 'glean-ai');
        fs.mkdirSync(path.join(root, 'agents'), { recursive: true });
        fs.mkdirSync(path.join(root, 'skills'), { recursive: true });
        const readme = path.join(root, 'README.md');
        if (!fs.existsSync(readme)) fs.writeFileSync(readme, README_BODY, 'utf-8');
        // v3.4 REQ#7：内置预置包（4 专家 + 3 技能 + MCP 指南）——逐文件「已存在即跳过」，
        //   用户改过的文件永远不被覆盖；只数新增，给渲染层一条可提示的量。
        let seeded = 0;
        for (const rel of Object.keys(BUILTIN_PACK)) {
          const abs = safeJoin(root, rel);
          if (fs.existsSync(abs)) continue;
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, BUILTIN_PACK[rel], 'utf-8');
          seeded += 1;
        }
        log('骨架已生成: ' + root + '（预置新增 ' + seeded + ' 个文件）');
        return { ok: true, exists: true, seeded: seeded };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    });

    // v3.0 批 6c（REQ-2212）：设定卡「生成技能」的写侧 —— 落 glean-ai/skills/<名>/SKILL.md
    //   ★ 通道挂本模块 register 内 → main.js 的 `ipcMain.handle(` 计数保持 33（不新增顶层通道）。
    //   ★ 同名不覆盖的兜底在 writeSkill 里（不靠调用方自觉，同 R-05 口径）。
    ipcMain.handle('ai:agents:skillWrite', (_e, name, text) => {
      const lib = activeLib();
      if (!lib) return { ok: false, error: '未选择文档库' };
      const r = writeSkill(lib.path, name, text);
      if (r && r.ok) log('技能已生成: skills/' + r.name + '/SKILL.md');
      return r;
    });

    log('已挂载（5 通道：agents:list / agents:get / agents:reveal / agents:scaffold / agents:skillWrite）');
  }

  return { register, parseAgentDoc, scanLibrary, writeSkill };
}

module.exports = { createAgents, HOST_TOOL_KEYWORDS };
