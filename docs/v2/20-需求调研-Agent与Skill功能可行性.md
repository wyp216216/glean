# 需求调研：Glean 编辑器增加 Agent 与 Skill 功能（WorkBuddy 平移可行性）

- 日期：2026-09-28
- 提出人：若云老师
- 状态：**已拍板（2026-09-28）——做 R1，目录定「库目录/glean-ai/」**。下一步出《R1 需求梳理与验收标准》。
- 关联提问：「我们的编辑器中可以增加 agent 和 skill 功能吗？最好是可以把 WorkBuddy 的平移过去」

---

## 〇、拍板记录与追问实锤（2026-09-28）

若云老师拍板：
1. **先做 R1**（格式平移 + 选择器注入，纯 prompt 运行时；R2/R3 挂台账）
2. **目录定「库目录/glean-ai/」**（跟着库走、可在 Glean 内直接编辑；不进 asar，零打包链改动）

追问三个问题的代码实锤结论：

| 问题 | 结论 | 证据 |
|---|---|---|
| ① AI 能对当前 md 增删改查吗 | **读✅ 改✅（受控）删/建❌**。当前文档全文/选区自动进上下文（`aiScope`）；AI 输出走 `aiAppendDiff` 变更预览卡（+x/−y 行），用户点「替换全文/替换选区/插入到光标」三选一才写入编辑器（须先 Ctrl+E 编辑模式），无 AI 直接改文件。删除文档/新建文档/跨文档批处理均无。本质：无工具调用，靠「diff 预览 + 人工按钮」闭环 | renderer.js:3844-3898、renderer.js:3902-3908 |
| ② AI 支持上传附件吗 | **❌ 不支持**。请求体 messages 纯文本（无 image_url/file）；面板无附件入口。图片通道（图床/BG_EXTS 选图）与 AI 对话完全无关 | ai/index.js:150-165 |
| ③ 可以增加阅读文件类型吗 | **可以，分档**。库扫描现只认 `.md/.markdown`（多处硬编码）。`.txt` 近零成本（纯文本直显）；`.html→md` 中成本（需转换）；`.pdf/.docx` 高成本（解析库 + 打包链白名单 + 渲染适配），不建议本轮做 | main.js:604/760/969 |

追问新增台账候选：
- **R-A4**：AI 附件/多模态（选文件或图片进对话上下文）——候选，未拍板
- **R-A5**：阅读文件类型扩展（`.txt` 优先）——候选，未拍板

---

## 一、结论先行

**可行，且成本比想象低。** 但要把「平移」两个字拆开说清楚：

| 能平移 | 不能平移 |
|---|---|
| ✅ **格式**：WorkBuddy 专家包的目录结构与 frontmatter（agents/*.md + skills/*/SKILL.md + references/），文件本身就是普通 Markdown，**直接拷贝进 Glean 就能被解析** | ❌ **运行时**：WorkBuddy 的工具生态（ImageGen、agent-browser、SkillManage、connector）、多成员团队协作、多 turn agent loop |
| ✅ **Agent 本体**：一份 MD 人设 = system prompt，Glean 的 AI 面板注入即可「变身」 | ❌ 专家 prompt 里写的工具指令（如「用 agent-browser 截图」）在 Glean 里是**死文字**，需要为 Glean 定义自己的工具集 |
| ✅ **Skill 本体**：SKILL.md（方法论）+ references/（规范文档）+ templates/（模板资产），本质是**分层的上下文注入** | ❌ WorkBuddy 的向量检索/RAG——**注意：WorkBuddy 根本不用向量库**，它靠「目录约定 + agent 按指令读文件」，所以外站资料说的 Embedding/ChromaDB 那套方案对平移 WorkBuddy 格式**不需要** |

一句话：**平移的是「人设+技能文档」这套格式约定，不是 WorkBuddy 的执行引擎。** 引擎要在 Glean 里长一个轻量的——好消息是 Glean 已经长了一半（见下）。

---

## 二、WorkBuddy 机制实锤（读了真实专家包）

以 `poster-artisan`（海报图匠）包为例，磁盘结构：

```
poster-artisan/
├── agents/
│   └── poster-artisan.md      # YAML frontmatter + 人设正文
├── skills/
│   └── poster-toolkit/
│       ├── SKILL.md           # 技能方法论（触发条件+操作步骤）
│       ├── references/style-guide.md   # 风格包规范（按需查阅）
│       └── templates/poster.html       # 可复用模板资产
├── avatars/expert.png
├── README.md
└── .codebuddy-plugin/plugin.json
```

agent MD 的 frontmatter 关键字段：

```yaml
name: poster-artisan
description: ...            # 触发条件描述
displayName: { en, zh }
maxTurns: 60
skills: [poster-toolkit]    # 挂载的技能清单
```

**运行时本质**（没有魔法）：
1. `agents/*.md` 正文 → 拼进 system prompt
2. `skills: [...]` → 告诉模型「有这些技能文档可查」
3. `references/`、`templates/` → agent 执行中按指令读取后注入上下文
4. maxTurns / 多轮循环 / 工具调用 → 这是宿主（WorkBuddy）提供的运行时能力

## 三、Glean 现状盘点（AI 底座已有什么）

| 能力 | 现状 | 位置 |
|---|---|---|
| OpenAI 兼容请求 | ✅ baseURL + 模型名 + ApiKey，支持 DeepSeek/Kimi/Ollama 等 | renderer.js:3681 `aiCfg`、renderer.js:3991 `openAiConfig()` |
| Key 安全 | ✅ safeStorage 加密落盘，明文只进主进程，渲染层不带 key，主进程代理请求 + SSE 流式回推 | main.js:2061-2086 |
| AI 面板 | ✅ 作用域感知（当前文档/选区/待办只读/通用问答），Ctrl+Shift+A，顶栏入口 | renderer.js `runAi` / `aiScope`（v2.9 块 B） |
| 系统提示词 | ✅ 已有，按作用域切换（目前是硬编码在 renderer.js 里的一段文字） | renderer.js `runAi` |
| Markdown 编辑器 | ✅ **这是天然优势**：agent/skill 文件本身就是 md，用户可以直接在 Glean 里浏览和编辑它们 | 现有编辑器 |
| 多轮对话历史 | ❌ 目前是单轮上下文拼接 | 二期再做 |
| Function Calling 执行器 | ❌ 无 | 二期再做 |

**结论：Agent/Skill = 「换 system prompt + 分层注入上下文」，恰好落在现有 AI 底座的能力圈里，核心改动集中在渲染层 + 一点主进程 IPC。**

---

## 四、方案分期

### R1（一期，推荐先做）：格式平移 + 选择器注入 —— 纯 prompt 运行时

**目录约定**（兼容 WorkBuddy 专家包，直接拷贝即用）：

```
<库目录>/glean-ai/            # 或 userData/ai/，定一个即可
├── agents/
│   ├── 设计小张.md           # 可直接放 WorkBuddy 的 ui-designer.md
│   └── 海报图匠.md
└── skills/
    ├── ui-standard/
    │   ├── SKILL.md
    │   └── references/*.md
    └── poster-toolkit/
        ├── SKILL.md
        └── templates/*.html
```

**功能点**：
1. **frontmatter 解析**：主进程轻量解析（`---` 分隔 + 简单 YAML 键值，只认 name/description/displayName/skills/maxTurns 五个字段，不引 gray-matter 依赖——字段是平的，几十行够了）
2. **AI 面板加「专家/技能选择器」**：面板头部下拉选 agent（默认=现在的通用助手）；选中的 agent 正文替换 system prompt，挂载的 skill 只注入 SKILL.md 的 frontmatter + 目录清单（告诉模型「可查什么」，正文按需）
3. **references/templates 的读取方式**：一期不做工具调用，改为——agent 请求时用户可勾选注入哪些参考文档（或全量注入小文件），像现在的「当前文档上下文」一样拼进 prompt
4. **Glean 内管理界面**：一个「AI 技能库」入口，列表展示已装 agent/skill，点击直接用现有 Markdown 编辑器打开编辑（天然协同：**Glean 是 md 管理器，管理 md 格式的 agent 天经地义**）
5. **兼容性处理**：WorkBuddy 专家 prompt 里的工具指令（agent-browser/ImageGen 等）平移后失效——一期不改写原文，只在选择器旁标注「该专家含 Glean 不支持的工具指令」；真正要用某专家时再人工改写

**工作量估算**：1 个版本迭代（参考 v2.9 块 B 的体量），不碰请求链路/CSP/safeStorage 红线。

### R2（二期，可选）：Glean 原生工具集 + Function Calling 循环

让 agent 真正能「查资料」而不是靠人工注入：
1. 主进程注册 2-3 个**只读工具**：`search_docs`（搜库内文档，走现有 SQLite 查询）、`read_doc`（读指定文档）、`get_context`（当前视图状态）
2. 渲染层/主进程做 Function Calling 解析 + 执行 + 结果回传的小循环（带轮次上限，吃掉 frontmatter 里的 maxTurns）
3. **写类工具（改文档/建文档）明确不做**——AI 改用户文档风险太高，等真实需求出现再说

### R3（三期，大概率不做）：多轮对话 + 对话历史持久化

消息历史存储、上下文窗口裁剪、多轮意图跟踪。Glean 的定位是文档工具，聊天形态走到 R1+R2 基本够用，这条先挂账。

---

## 五、风险与坑（预登记）

| 风险 | 对策 |
|---|---|
| WorkBuddy 专家 prompt 引用宿主工具 → 平移后指令失效、模型幻觉执行 | 选择器明示「宿主指令不兼容」；重点专家人工改写成 Glean 版 |
| skill 文件是用户可编辑的指令 → 提示注入 | 本地单机可接受；key 永不回渲染层（现有架构已兜底）；不提供任意路径读取，只读 glean-ai/ 目录白名单 |
| 注入全文超上下文窗口 | 一期按「SKILL.md 全量 + references 勾选」控制；长文档提示用户按需勾 |
| 打包链白名单 | glean-ai/ 是用户数据目录不是程序目录，**不进 asar**，零打包链改动（这是选 userData/库目录方案的额外好处） |

---

## 六、台账登记

- **R-A1（已拍板进入实施）**：Agent/Skill 功能一期（R1：目录约定「库目录/glean-ai/」+ frontmatter 解析 + 选择器注入 + 技能库管理界面，兼容 WorkBuddy 专家包格式）
- **候选 R-A2**：R2 原生只读工具集 + Function Calling 循环（挂账）
- **候选 R-A3**：R3 多轮对话（挂账）
- **候选 R-A4**：AI 附件/多模态（2026-09-28 追问新增，挂账）
- **候选 R-A5**：阅读文件类型扩展，`.txt` 优先（2026-09-28 追问新增，挂账）
- 排期：R-A1 走「需求梳理与验收标准 → 实现 → 门禁 → 验证」流程；R-A2~R-A5 未拍板不动代码
