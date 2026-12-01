/* ============================================================================
 * v2.10 专项核验（四块：A Agent/Skill 库 · B AI 建/删文档 · C 附件/文件引用 · D .txt 阅读）
 *
 * 用法：node _check_v210.js
 * 门槛（docs/v2.10/v2.10 需求梳理与验收标准.md §四第 21 条）：
 *   glean-ai 扫描 / frontmatter 五字段 / 选择器在场 / 注入链路含 skills /
 *   宿主工具标注 / 删前走 trashItem + safeJoin / 建文档确认卡门控 /
 *   引用注入带上限 / .txt 在 scanTree / txt 走纯文本分支 / 渲染层零 fs
 *
 * 约束（沿用项目既有探针纪律）：
 *   · 纯 Node 可跑，不启 GUI；ai/agents.js 无 electron 依赖 → 可直接 require 做真解析
 *   · 临时目录造真实的 glean-ai/ 结构，跑「真扫描」而不是只做静态锚
 *   · 否定断言（!/…/）一律先过 stripC / stripJs 剥注释（A-META 纪律，防注释毒化假失败）
 *   · 收尾显式 process.exit
 * ========================================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const stripC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');
const stripJs = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

let pass = 0;
let fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

(async () => {
  const M = readSrc('main.js');
  const R = readSrc('renderer.js');
  const PRE = readSrc('preload.js');
  const HTML = readSrc('index.html');
  const CSS = readSrc('styles.css');
  const MCP = readSrc('mcp-server.js');
  const GT = readSrc('tools/glean-tools.js'); // v2.13 M1.1：MCP 工具实现已抽至此（walk 扫描闸口 / resolveDoc 寻址锚点随迁）
  const AIIDX = readSrc('ai/index.js');
  const AG = readSrc('ai/agents.js');
  const PKG = JSON.parse(readSrc('package.json'));
  const Rs = stripJs(R);
  const Ms = stripJs(M);
  const AGs = stripJs(AG);
  const AIs = stripJs(AIIDX);

  // ==========================================================================
  section('A. 块 A —— glean-ai 扫描 / frontmatter 五字段 / 选择器 / 注入 / 宿主工具标注');

  ok(fs.existsSync(path.join(ROOT, 'ai', 'agents.js')), 'ai/agents.js 存在（主进程，ai/** 已白名单）');
  ok(PKG.build.files.includes('ai/**'), 'build.files 白名单含 ai/**（agents.js 随包，不静默失效）');
  ok(/function parseAgentDoc\(/.test(AG), '手写轻量 frontmatter 解析入口 parseAgentDoc');
  ok(!/gray-matter/.test(AGs) && !/gray-matter/.test(Ms), '不引 gray-matter（零新依赖，验收 2）');
  ok(/charCodeAt\(0\) === 0xfeff/.test(AGs), '吃 UTF-8 BOM（stripBom）');
  ['name', 'description', 'displayName', 'skills', 'maxTurns'].forEach((k) =>
    ok(new RegExp("key === '" + k + "'").test(AGs), 'frontmatter 五字段之一：' + k));
  ok(/return \{ ok: false, body: text \}/.test(AGs), '解析失败 → 整篇当正文（不崩不吞内容）');
  ok(/HOST_TOOL_KEYWORDS\s*=\s*\[/.test(AGs) && /agent-browser/.test(AG) && /ImageGen/.test(AG),
    '宿主工具关键词表（agent-browser / ImageGen 等）');
  ok(/function detectHostTools\(/.test(AGs) && /hostTools:/.test(AGs), '宿主工具启发式标注（只标注不改写）');
  // v3.0 批 6c：写盘点由 1 处变 2 处（骨架 README + 设定卡生成的 SKILL.md）。
  //   v3.4 REQ#7 重基线：再加第三处 = 内置预置包写入（scaffold 时幂等播种 4 专家 + 3 技能 + MCP 指南，
  //   同名不覆盖）。★ 仍是**精确计数**：多出第四处写盘立刻红 —— 新写盘口必须在这里登记，不能悄悄长出来。
  ok(/fs.writeFileSync\(readme, README_BODY/.test(AGs) && /fs.writeFileSync\(abs, String\(text/.test(AGs)
    && /fs.writeFileSync\(abs, BUILTIN_PACK/.test(AGs)
    && (AGs.match(/writeFileSync/g) || []).length === 3,
    'agents.js 写盘恰 3 处 = 骨架 README + 技能 SKILL.md + v3.4 内置预置包（专家原文件仍零改写；多第四处即红）');
  ok(/function scanLibrary\(/.test(AGs) && /safeJoin\(libPath, 'glean-ai'\)/.test(AGs),
    'glean-ai/ 扫描 + 根目录 safeJoin 收敛（禁越界）');
  ok(/'agents\/' \+ n/.test(AGs) && /'skills\/' \+ d \+ '\/SKILL\.md'/.test(AGs), 'agents 与 skills（含 SKILL.md）都进扫描');
  ok(/references/.test(AGs) && /'skills\/' \+ d \+ '\/references\/'/.test(AGs), 'skills/<名>/references/ 清单进扫描');
  ['ai:agents:list', 'ai:agents:get', 'ai:agents:reveal', 'ai:agents:scaffold'].forEach((c) =>
    ok(AIs || AG.includes("'" + c + "'"), 'agents 模块通道：' + c));
  ok(/safeJoin\(root, String\(rel/.test(AGs), 'agents:get 单文件读取同样 safeJoin 收敛（越界拒绝）');
  ok(/aiAgentsList|aiAgentsGet|aiAgentsReveal|aiAgentsScaffold/.test(PRE), 'preload 暴露 agents 四通道（渲染层零 fs）');
  ok(/createAgents\(\{/.test(Ms) && /activeLib,/.test(Ms), 'main.js 挂载 createAgents（注入 activeLib/safeJoin）');
  // v2.18 M11（V18-09 二期）：技能库按钮由顶排 #ai-lib-btn 迁入活动栏 #ai-acts（AI_ACT_ITEMS 单一真源）。
  //   断言随实现搬家：顶排只留选择器，技能库入口改钉 AI_ACT_ITEMS 的 lib 项。
  ok(/id="ai-agent-sel"/.test(HTML) && /id: 'lib'[\s\S]{0,80}?openAiLibManager\(\)/.test(Rs),
    '选择器在场（AI 面板内）+ 技能库入口已迁 #ai-acts（AI_ACT_ITEMS.lib → openAiLibManager）');
  ok(/function renderAiAgentSel\(/.test(Rs) && /function loadAiAgents\(/.test(Rs), '渲染层专家选择器装配逻辑');
  ok(/persist\(\{ aiAgent:/.test(Rs), '专家选择持久化 settings.aiAgent（重启保留）');
  ok(/function buildAiLibBody\(/.test(Rs) && /双击|dblclick/.test(R), '技能库管理：列表 + 双击编辑器打开');
  ok(/aiAgentsScaffold\(\)/.test(Rs), '无 glean-ai/ 时「创建技能库」一键骨架');
  ok(/aiAgentsReveal\(\)/.test(Rs) && /刷新/.test(R), '「打开目录」+「刷新」在场（刷新无需重启）');
  ok(/ai-lib-badge/.test(CSS) && /含 Glean 不支持的工具指令/.test(R), '宿主工具标注上界面（badge，原文件不改写）');
  ok(/注入 SKILL\.md/.test(R) && /aiMountedSkills/.test(R) && /aiMountedRefs/.test(R),
    '技能挂载 + references 默认不勾、勾选注入');
  ok(/AI_AGENT_REF_BUDGET\s*=\s*12288/.test(Rs), 'references 单次注入预算 12K 字（超限截断并提示）');
  // v3.84.0 R10 重基线：agentSys 命中改块语句形态（命中专家 → 用专家人设；未命中 → 追加全局个性化 aiPersonalBlock）
  ok(/四种作用域|agentSys/.test(Rs) && /if \(agentSys\) \{/.test(Rs)
    && /const personal = aiPersonalBlock\(\);/.test(Rs)
    && /if \(personal\) sys = sys \+ '\\n\\n' \+ personal;/.test(Rs),
    '选中专家 → system 换人设（所有作用域生效）；未选专家 → R10 全局个性化追加');

  // —— 真解析（纯 Node，不启 GUI）——
  const { createAgents } = require(path.join(__dirname, '..', 'ai/agents'));
  const inst = createAgents({ activeLib: () => null, safeJoin: null, shell: null, diag: null });
  const t1 = inst.parseAgentDoc('---\nname: poster-artisan\ndescription: 海报图匠\ndisplayName:\n  zh: 海报图匠\n  en: Poster Artisan\nskills:\n  - poster-toolkit\nmaxTurns: 8\n---\n\n正文 HERE');
  ok(t1.ok && t1.meta.name === 'poster-artisan' && t1.meta.displayName && t1.meta.displayName.zh === '海报图匠'
    && t1.meta.displayName.en === 'Poster Artisan' && Array.isArray(t1.meta.skills) && t1.meta.skills[0] === 'poster-toolkit'
    && t1.meta.maxTurns === 8 && t1.body.trim().indexOf('正文 HERE') === 0,
    '真解析：五字段全生效（zh/en 子块 + 列表 + maxTurns）');
  const t2 = inst.parseAgentDoc('\uFEFF---\nname: bom-test\n---\nBOM body');
  ok(t2.ok && t2.meta.name === 'bom-test' && t2.body === 'BOM body', '真解析：带 BOM 的 md 正常（验收 7）');
  const t3 = inst.parseAgentDoc('无 frontmatter 整篇当正文');
  ok(!t3.ok && t3.body === '无 frontmatter 整篇当正文', '真解析：无 frontmatter → 整篇当正文');
  const t4 = inst.parseAgentDoc('---\nname: x\nskills: 误格式\n---\nbody 保留');
  ok(!t4.ok && t4.body.indexOf('---') === 0, '真解析：坏 frontmatter → 整篇当正文（不崩不吞）');
  const t5 = inst.parseAgentDoc('---\ndisplayName: 单行\nmaxTurns: abc\nskills: [a, b]\n---\nX');
  ok(t5.ok && t5.meta.displayName === '单行' && t5.meta.maxTurns === 0 && t5.meta.skills.join(',') === 'a,b',
    '真解析：单行 displayName / 非法 maxTurns=0 / 行内 skills 列表');

  // —— 真扫描（临时目录造 glean-ai/）——
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v210-'));
  const ga = path.join(tmp, 'glean-ai');
  fs.mkdirSync(path.join(ga, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(ga, 'skills', 'poster-toolkit', 'references'), { recursive: true });
  fs.writeFileSync(path.join(ga, 'agents', 'poster-artisan.md'),
    '---\nname: poster-artisan\ndescription: 海报\nskills:\n  - poster-toolkit\nmaxTurns: 8\n---\n请用 agent-browser 与 ImageGen', 'utf-8');
  fs.writeFileSync(path.join(ga, 'skills', 'poster-toolkit', 'SKILL.md'), '---\nname: poster-toolkit\n---\n技能正文', 'utf-8');
  fs.writeFileSync(path.join(ga, 'skills', 'poster-toolkit', 'references', 'palette.md'), '色板', 'utf-8');
  const fakeSafeJoin = (root, rel) => {
    const base = path.resolve(root);
    const full = path.resolve(base, rel || '');
    if (full !== base && !full.startsWith(base + path.sep)) throw new Error('路径越界，已拒绝');
    return full;
  };
  const instScan = createAgents({ activeLib: () => null, safeJoin: fakeSafeJoin, shell: null, diag: null });
  const scan = instScan.scanLibrary(tmp);
  ok(scan.exists && scan.agents.length === 1 && scan.skills.length === 1, '真扫描：agents 与 skills 各 1 条');
  ok(scan.agents[0].title === '海报图匠' || scan.agents[0].title === 'poster-artisan', '真扫描：展示名解析（displayName.zh → name → 文件名）');
  ok(Array.isArray(scan.agents[0].hostTools) && scan.agents[0].hostTools.indexOf('agent-browser') >= 0
    && scan.agents[0].hostTools.indexOf('ImageGen') >= 0, '真扫描：宿主工具标注命中 agent-browser / ImageGen');
  ok(scan.skills[0].references.length === 1 && scan.skills[0].references[0].rel === 'skills/poster-toolkit/references/palette.md',
    '真扫描：references 清单（含 rel）');
  ok(fs.existsSync(path.join(ga, 'agents', 'poster-artisan.md')), '真扫描后原文件仍在（只读不改写）');
  let escapeBlocked = false;
  try { fakeSafeJoin(path.join(tmp, 'glean-ai'), '../outside.md'); } catch (e) { escapeBlocked = true; }
  ok(escapeBlocked, 'safeJoin 对 ../ 越界拒绝');

  // ==========================================================================
  section('B. 块 B —— AI 建/删 md（确认卡门控 + 回收站 + 安全护栏）');

  ok(/function runAiNewDoc\(/.test(Rs) && /aiAppendNewDocCard\(/.test(Rs), 'B1 链路：AI 生成 → 新建确认卡（同构 ai-diff）');
  ok(/确认前不会写入磁盘/.test(R), '确认卡明示「确认前不会写入磁盘」（验收 9）');
  ok(/新建并写入/.test(R) && /uniqueRel\(sanitizeDocName\(topic\) \+ '\.md'\)/.test(Rs),
    '确认后才 writeFile 落盘（门控：writeFile 只在确认回调内）');
  ok(/function runAiDeleteDoc\(/.test(R) && /aiAppendDeleteCard\(currentRel\)/.test(R),
    'B2 删除确认走 §4.2 的 .ai-diff 删除卡（不再复用通用 askConfirm）');
  ok(/function aiAppendDeleteCard\(/.test(R) && /className = 'ai-diff ai-del-card'/.test(R) && /className = 'btn-danger-text'/.test(R),
    'S4 删除卡：.ai-diff 骨架 + 危险钮复用 .btn-danger-text（不填充实底红）');
  ok(/ai-del-name/.test(R) && /split\('\/'\)\.pop\(\)/.test(R) && /文件将移入系统回收站，可恢复/.test(R),
    'S4 删除卡：只显纯文件名（不摊 rel 路径）+ 回收站可恢复说明（验收 10）');
  ok(/cancel\.focus\(\)/.test(R), 'S4 删除卡：卡出现时焦点落「取消」（危险操作默认键＝安全键）');
  ok(/file:delete/.test(M) && /shell\.trashItem\(abs\)/.test(M) && /safeJoin\(lib\.path, rel\)/.test(Ms),
    '删除通道 file:delete = safeJoin + shell.trashItem（进回收站可恢复）');
  ok(/if \(dirty && !\(await guardDirty\(\)\)\) return;/.test(R),
    '删前未保存改动走 guardDirty 兜底（保存或放弃，不静默丢，验收 11）');
  ok(/当前没有打开的文档/.test(R), '无当前文档时给出提示（按钮 disabled + 点击兜底）');
  // —— M2①：file:delete 加 isFile 守卫（目录不进回收站） ——
  ok(/if \(!fs\.statSync\(abs\)\.isFile\(\)\)/.test(Ms) && /仅支持删除文件/.test(M), 
    'M2①：file:delete 加 isFile 守卫（目录拒绝进回收站）');
  // —— M2②：树右键「目录」分支无删除入口（负向），文件分支仍保留（正向对照） ——
  const dirSeg = /node\.kind === 'dir'\) \{[\s\S]*?\} else if \(node\.rel\)/.exec(Rs);
  ok(!!dirSeg && dirSeg[0].length > 80 && !/删除（移入回收站）/.test(dirSeg[0]),
    'M2②：树右键「目录」分支无删除入口（只留 新建文档/新建文件夹/重命名）');
  // v3.0 批 5：文件分支新增「导出为 Office」整组，删除项被推远 → 由「400 字窗口」改为
  //   「按分支切片」断言（语义不变：删除入口必须在文件分支内，且「打开」也在同一分支）。
  const fileSeg = /\} else if \(node\.rel\) \{([\s\S]*?)\n\s{2}\} else \{/.exec(Rs);
  ok(!!fileSeg && fileSeg[1].length > 80
    && /addCtxItem\('删除（移入回收站）'/.test(fileSeg[1])
    && /addCtxItem\('打开', /.test(fileSeg[1]),
    'M2② 正向对照：文件分支仍保留删除入口（按分支切片判定，菜单项增多不失效）');
  // v2.18 M11（V18-09 二期）：入口由顶排迁入 #ai-acts；禁用态字面量随之搬家（b./act./legacy. 三形态任一在场）。
  ok(/function syncAiDocActions\(/.test(Rs)
    && (/(?:b|act|legacy)\.disabled = !currentRel/.test(Rs) || /if \(!currentRel\) b\.disabled = true/.test(Rs)),
    '「删除文档」禁用态跟随当前文档（验收 8）');
  // v2.18 M11：顶排 4 按钮退役 → 改为「顶排已无该 id」（语义反转，断言随实现搬家）。
  ok(/id="ai-new-doc"/.test(HTML) === false && /id="ai-del-doc"/.test(HTML) === false,
    '顶排「新建文档 / 删除文档」按钮已退役（v2.18 M11 迁入 #ai-acts 单一入口）');
  ok(/已移入回收站/.test(R) || /已新建/.test(R), '操作可追溯：删除 / 新建后 toast 反馈（验收 12）');

  // ==========================================================================
  section('C. 块 C —— 附件 / 文件引用（上限 + 渲染层零 fs + 会话不泄漏）');

  ok(/ai:refs:pick/.test(AIIDX) && /extensions:\s*\['md',\s*'markdown'\]/.test(AIIDX),
    'refs:pick 系统对话框过滤器锁死 md（选不到别的格式，验收 16）');
  ok(/multiSelections/.test(AIIDX), '本地 md 可多选');
  ok(/REF_FILE_MAX_CHARS\s*=\s*8192/.test(AIIDX) && /truncated: (true|false)/.test(AIIDX)
    && /Object\.assign\(\{ kind: 'library', rel \}, c\)/.test(AIIDX),
    '引用单文件 8K 字上限（主进程截断并带 truncated 标记）');
  ok(/ai:refs:read/.test(AIIDX) && /safeJoin\(lib\.path, rel\)/.test(AIIDX),
    'refs:read 库内引用走 safeJoin（读盘只在主进程）');
  ok(/仅支持引用 md 文档|仅支持 md 文件/.test(AIIDX), 'refs:read 拒绝非 md（双保险）');
  ok(/aiRefsPick|aiRefsRead/.test(PRE), 'preload 暴露引用两通道（渲染层零 fs）');
  ok(/AI_REF_TOTAL_MAX\s*=\s*24576/.test(Rs), '引用总量 24K 字上限（渲染层控制）');
  ok(/超出总量 24K 字上限，已截断/.test(R) && /已省略 ' \+ omitted \+ ' 篇/.test(Rs),
    '总量超限截断且明确提示（不静默截断）');
  ok(/id="ai-refs-row"/.test(HTML) && /function renderAiRefsRow\(/.test(R) && /ai-ref-chip/.test(CSS),
    '引用 chips 行在场（可单个移除 + 清空）');
  ok(/chip-x/.test(R) && /清空/.test(R), 'chips 单个移除（×）+ 一键清空');
  ok(/function clearAiRefs\(/.test(R) && /function closeAiPane\(\) \{[\s\S]{0,300}?clearAiRefs\(\)/.test(R),
    '关闭面板清空引用列表（不跨会话泄漏，验收 15）');
  ok(/clearAiRefs\(\); \/\/ v2.10 C/.test(R) || /clearAiRefs\(\);\s*loadAiAgents\(\)/.test(Rs),
    '切库即清引用（rel 属于旧库，不产生跨库悬空引用）');
  ok(!/引用列表.*settings|persist\(\{ aiRefs/.test(Rs), '引用列表不写 settings（验收 15）');
  ok(/function openAiRefPicker\(/.test(R) && /aiRefsPick\(\)/.test(R), '引用选择器：库内搜索多选 + 本地 dialog 双入口');

  // ==========================================================================
  section('D. 块 D —— .txt 入库与纯文本阅读');

  ok(/\\\.\(md\|markdown\|txt\)\$\/i\.test\(e\.name\)/.test(Ms), 'scanTree 唯一闸口纳入 .txt（树/列表/索引全通）');
  ok(/function txtToHtml\(/.test(Ms) && /class="txt-view"/.test(M), 'file:read txt 纯文本分支（txtToHtml）');
  ok(/function escapeHtmlAll\(/.test(Ms) && /&amp;/.test(M), 'txt 渲染 HTML 全转义（Markdown 语法不解析）');
  ok(/docKind: isJson \? 'json' : \(isTxt \? 'txt' : 'md'\)/.test(Ms), 'file:read 回传 docKind（json/txt/md 三态区分，v3.70.0 加 json）');
  ok(/\\\.\(md\|markdown\|txt\|json\)\$\/i\.test\(target\)/.test(Ms), '重命名不自动给 txt/json 加 .md 后缀（其余仍补 .md）');
  ok((Ms.match(/\\\.\(md\|markdown\|txt\)\$\/i/g) || []).length >= 2 && /'导出为 HTML'/.test(M) && /'导出为 PDF'/.test(M),
    'HTML/PDF 导出基名兼容 .txt（导出名不带后缀）');
  // —— M1 / S2：钉死 MCP 的「扫描闸口表达式」本身 ——
  //   旧断言只查 .txt 字样（命中的是 resolveDoc 的寻址代码）→ 假阳性，把 M1 洗白成 PASS。
  //   v3.79.0 重基线：json 与 txt 同权入库（与 GUI v3.70 口径一致），锚定表达式同步扩 json。
  const mcpGate = /else if \(e\.isFile\(\) && \/\\\.\(md\|markdown\|txt\|json\)\$\/i\.test\(e\.name\)\) \{/.test(GT);
  ok(mcpGate, 'M1/S2：mcp-server walk() 扫描闸口本身纳入 .txt/.json（锚定闸口表达式，非字样；v3.79.0 加 json）');
  ok(mcpGate && /d\.rel === k \+ '\.md' \|\| d\.rel === k \+ '\.txt' \|\| d\.rel === k \+ '\.json'/.test(GT),
    'M1：txt/json 既进扫描闸口、又进 resolveDoc 寻址（漏闸口则寻址是死代码）');
  // —— S7：新建已带 `.md/.markdown/.txt` 后缀 → 原样保留（消除「笔记.txt.md」双后缀怪名） ——
  ok((Ms.match(/\\\.\(md\|markdown\|txt\|json\)\$\/i\.test\(v\.name\) \? v\.name : v\.name \+ '\.md'/g) || []).length >= 2,
    'S7：file:create 与 file:createFromTemplate 双入口都「带后缀原样保留」（v3.70.0 加 json）');
  ok(!/\\\.\(md\|markdown\)\$\/i\.test\(v\.name\)/.test(Ms),
    'S7 反向对照：不再残留 md-only 的新建后缀判定（改回即 FAIL）');
  ok(/\\\.\(md\|markdown\)\$\/i\.test\(currentRel/.test(Rs), '脑图按钮保持 md-only（txt 不出脑图，天然正确）');
  ok(/diary:ensure/.test(M) && /日记\//.test(M), '日记链路保持 .md（本轮未触碰，回归不变）');
  // v3.71.0 重基线：json 从「与 txt 合并成一条纯文本分支」拆成独立分支（走主进程 jsonToHtml 着色），
  //   txt 仍留纯文本分支。两者都不进 marked 的口径不变，分别钉住。
  ok(/\\\.txt\$\/i\.test\(currentRel \|\| ''\)\) \{/.test(Rs), 'renderPreview txt 纯文本分支保留（编辑双栏预览不解析 Markdown）');
  ok(/\\\.json\$\/i\.test\(currentRel \|\| ''\)\) \{/.test(Rs), 'renderPreview json 独立分支（v3.71.0 起走主进程着色，同样不解析 Markdown）');

  // —— S1①：旧断言写 `#txt-view`（不存在的 id，实际是 `.txt-view`）→ 负向永真。改为对真实规则块断言 ——
  const tvM = /(?:^|\n)[^\n{}]*\.txt-view\s*\{([^}]*)\}/.exec(CSS);
  const tvBody = tvM ? stripC(tvM[1]) : '';
  ok(!!tvM && tvBody.length > 40, 'S1：.txt-view 规则块切到实文（长度下限 >40，防空壳恒真）', 'len=' + tvBody.length);
  ok(!!tvM && !/#[0-9A-Fa-f]{3,8}\b/.test(tvBody) && !/\brgba?\(|\bhsla?\(/.test(tvBody),
    'S1：.txt-view 块零硬编码色值（对真实块断言，替换原「选择器写错→负向永真」）');
  // —— S1②：旧断言在 stripC 后的文本里 indexOf 一个「注释内的 marker」→ -1 → slice(-1) 只剩 1 字符 → 恒真。
  //    改为 raw CSS 取首锚 + 尾部锚（下个 section 注释）限界 + 长度下限，再对切片过 stripC 跑动效检查 ——
  const v210Start = CSS.indexOf('v2.10 AI 面板扩展');
  const v210End = CSS.indexOf('快捷键一览面板', v210Start < 0 ? 0 : v210Start);
  const v210Block = (v210Start >= 0 && v210End > v210Start) ? CSS.slice(v210Start, v210End) : '';
  ok(v210Block.length > 3000, 'S1：v2.10 样式段切到实文（首末双锚 + 长度下限 >3000，防空壳恒真）', 'len=' + v210Block.length);
  ok(v210Block.length > 3000 && !/\banimation\b|\btransition\b/.test(stripC(v210Block)),
    'S1：v2.10 新增样式零动效（对真实段断言，替换原 slice(-1) 恒真）');
  // —— S5：v2.10 段不得引入新字号（§0.5：12 正文 / 11 辅助与按钮 / 10 角标；本面板另有 13px 标题档） ——
  ok(v210Block.length > 3000 && !/font-size:\s*\d+\.\d+px/.test(stripC(v210Block)),
    'S5：v2.10 段零新字号（无小数 px，全归 10/11/12/13 阶梯）');

  // ==========================================================================
  section('E. 横切红线 —— 渲染层零 fs / CSP 不放宽 / 作用域与选择器共存');

  ok(!/require\('fs'\)/.test(Rs) && !/require\("fs"\)/.test(Rs), '渲染层零 require fs');
  ok(!/\bfs\.(readFileSync|writeFileSync|readdirSync|statSync|existsSync|mkdirSync|unlinkSync)/.test(Rs),
    '渲染层零 fs.* 直调（全走 IPC，验收 7）');
  ok(/default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:/.test(HTML),
    'CSP 未放宽（与 v2.9 基线逐字一致）');
  ok(/id="ai-agent-row"/.test(HTML), 'v2.10 控件全部长在 #ai-pane 内（不动侧栏/顶栏/悬浮球）');
  ok(/aiAppendBubble\('note'/.test(Rs), '截断 / 读取失败提示走 note 气泡（界面明确提示）');
  ok(/v210notes\.length/.test(Rs), '注入链路的提示最终都落到界面');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}

  console.log('\n========== RESULT ==========');
  console.log('PASS=' + pass + ' FAIL=' + fail);
  if (fails.length) {
    console.log('FAILED:');
    fails.forEach((f) => console.log('  - ' + f));
  } else {
    console.log('ALL PASS');
  }
  process.exit(fail ? 1 : 0);
})().catch((err) => {
  console.error('RUNNER ERROR: ' + (err && err.stack || err));
  process.exit(2);
});
