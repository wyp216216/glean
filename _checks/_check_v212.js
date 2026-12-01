/* ============================================================================
 * _check_v212.js —— v2.12 三层模板体系专项核验
 *
 * 覆盖（docs/v2.12/v2.12 需求差距分析与方案.md 需求 2）：
 *   ① 三层来源合并（项目级 / 用户级 / 内嵌兜底）+ 同名覆盖优先级 + source 标记
 *   ② front-matter 解析（标量 / variables 列表 / 内联列表 / 缩进子键）
 *   ③ 坏 front-matter 降级为「普通 md 模板」（不崩、给 error）
 *   ④ 变量渲染：自动变量 / 自定义变量 / 默认值 / 未知占位符保留 / 保留键不被覆盖 / 单遍替换防注入
 *   ⑤ 必填变量校验（missingRequired）
 *   ⑥ 向后兼容：老库无模板目录时 list() 与旧实现逐字段一致；legacy body 渲染与旧算法逐字等价
 *   ⑦ 零新增 npm 依赖（解析器本地实现，不引 gray-matter / js-yaml）
 *   ⑧ 静态锚点：main.js 保留既有断言依赖的串（const TEMPLATES / ensureDir / 后缀判定 / 两个通道）
 *
 * 纪律（沿用 DEV-NOTES #2/#3）：
 *   · 纯 Node 可跑，不启 GUI；templates 引擎无 electron 依赖 → 可直接 require 做真行为测试
 *   · 每条否定断言配「有牙」自证：对同一条判定在原样输入上过、在变异输入上必须 FAIL
 *   · 收尾显式 process.exit
 * ========================================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

// 「有牙」自证：同一判定在原样输入上必须过、在变异输入上必须挂
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const M = readSrc('main.js');
const P = readSrc('preload.js');
const PKG = JSON.parse(readSrc('package.json'));
const IDX = readSrc(path.join('templates', 'index.js'));
const BLD = readSrc(path.join('templates', 'builtin.js'));

const tk = require(path.join(__dirname, '..', 'templates'));
const { createTemplates, BUILTIN_AI_TEMPLATES, PROJECT_DIR, USER_DIR } = tk;

// 从 main.js 里取出真实的 TEMPLATES 数组（纯数据字面量，eval 安全）
function extractLegacy() {
  const start = M.indexOf('const TEMPLATES');
  const end = M.indexOf('\n];', start);
  const code = M.slice(start, end + 3);
  return new Function(code + '\nreturn TEMPLATES;')();
}
const LEGACY = extractLegacy();
// v3.0 批 7b（REQ-2304 A2 计划层）：内置兜底多了一层 `templates/plans/*.md`（数据不是代码，
//   与 templates/submissions 同口径）。★ 它**不进** BUILTIN_AI_TEMPLATES（那个常量仍是 8 套，
//   `_` 口径不变），而是由 templates/index.js 的 builtinPlans() 读盘并入 builtins()。
//   故「无任何模板目录时的总条数」口径迁移：LEGACY + 8 → LEGACY + 8 + PLAN_N（纯新增）。
const PLAN_N = 2;

(async () => {
  console.log('v2.12 三层模板体系核验');
  console.log('='.repeat(66));

  /* ======================= 一、内嵌兜底清单 ======================= */
  section('一、内嵌兜底层（内容摘抄 7 + AI 文档 8 + 批 7b 计划层 ' + PLAN_N + '）');
  // v3.0 批 6a（REQ-2205）：内容摘抄类兜底 7 → 8（新增「设定卡」模板，scene: write）。
  //   只增不改：本条守的是「main.js TEMPLATES 数量」这个结构事实，随本批新增一次性 +1。
  ok(Array.isArray(LEGACY) && LEGACY.length === 8, 'main.js TEMPLATES 为 8 套（内容摘抄类 7 + 批 6a 设定卡）', '实测 ' + (LEGACY ? LEGACY.length : 'n/a'));
  ok(LEGACY.every((t) => typeof t.type === 'string'), 'legacy 7 套均带 type 字段（_check_v27 依赖）');
  ok(Array.isArray(BUILTIN_AI_TEMPLATES) && BUILTIN_AI_TEMPLATES.length === 8,
    'templates/builtin.js 含 8 套 AI 文档模板', '实测 ' + BUILTIN_AI_TEMPLATES.length);
  const AI_IDS = ['ai-skill', 'ai-agent', 'ai-prompt', 'ai-system-prompt', 'ai-prd', 'ai-research', 'ai-readme', 'ai-changelog'];
  const bIds = BUILTIN_AI_TEMPLATES.map((t) => t.id);
  for (const id of AI_IDS) ok(bIds.includes(id), '内置 AI 模板含 ' + id);
  ok(BUILTIN_AI_TEMPLATES.every((t) => !t.type), '内置 AI 模板 type 一律为空（不参与类型归档，避免与 _check_v27 六套口径打架）');
  ok(BUILTIN_AI_TEMPLATES.every((t) => Array.isArray(t.variables)), '内置 AI 模板均带 variables 声明');
  ok(BUILTIN_AI_TEMPLATES.every((t) => /\{\{title\}\}/.test(t.body)), '内置 AI 模板 body 均含 {{title}}（冒烟「标题注入」对全部模板成立）');

  /* ======================= 二、front-matter 解析 ======================= */
  section('二、front-matter 解析与降级');
  const engine0 = createTemplates({ legacyTemplates: LEGACY, activeLib: () => null, userDataDir: () => path.join(os.tmpdir(), 'v212-empty-ud'), diag: () => {} });

  const good = engine0.parseTemplateDoc('---\nname: T\ntitle: 标题\ncategory: ai-doc\nvariables:\n  - key: a\n    label: 甲\n    required: true\n  - key: b\n    label: 乙\n---\n# {{title}}\n');
  ok(good.ok === true && good.meta.name === 'T' && good.meta.title === '标题' && good.meta.category === 'ai-doc',
    '合法 front-matter 解析出 name/title/category');
  ok(Array.isArray(good.meta.variables) && good.meta.variables.length === 2 && good.meta.variables[0].key === 'a' && good.meta.variables[0].required === 'true',
    'variables 缩进子键块解析（2 项，key/label/required 就位）', JSON.stringify(good.meta.variables));
  ok(good.body === '# {{title}}\n', 'body 不含 front-matter 围栏（围栏被剥掉）');

  const inline = engine0.parseTemplateDoc('---\nvariables: [topic, tone]\n---\nX\n');
  ok(inline.ok && inline.meta.variables.length === 2 && inline.meta.variables[0].key === 'topic',
    'variables 内联列表 [a, b] 解析为 2 个变量');

  const crlf = engine0.parseTemplateDoc('---\r\nname: R\r\n---\r\nB\r\n');
  ok(crlf.ok && crlf.meta.name === 'R', 'CRLF 换行归一后仍能解析');
  const bom = engine0.parseTemplateDoc('\uFEFF---\nname: B\n---\nBODY\n');
  ok(bom.ok && bom.meta.name === 'B' && bom.body === 'BODY\n', 'UTF-8 BOM 被剥离后再解析');

  const none = engine0.parseTemplateDoc('# {{title}}\n没有 front-matter');
  ok(none.ok === false && none.body.indexOf('没有 front-matter') >= 0, '无 front-matter → 降级（整篇当正文）');
  const broken = engine0.parseTemplateDoc('---\nname: x\n这不是一个合法的 k: v 行 !@#\n---\n# {{title}}\n');
  ok(broken.ok === false && !!(broken.error) && broken.body.indexOf('这不是') >= 0,
    '坏 front-matter → 降级且带 error，整篇当正文（不崩）', 'error=' + (broken.error || ''));

  ok(IDX.indexOf("require('./builtin')") >= 0, 'templates/index.js 只 require 本地 ./builtin');
  ok(!/require\(\s*['"](gray-matter|js-yaml|yaml|front-matter)['"]\s*\)/.test(IDX + BLD),
    '零新增 npm 依赖：未引入任何 front-matter / yaml 解析包');

  /* ======================= 三、三层合并与优先级 ======================= */
  section('三、三层来源合并 / 同名覆盖 / source 标记');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v212-tpl-'));
  const libDir = path.join(tmp, 'lib');
  const projDir = path.join(libDir, PROJECT_DIR);
  const udDir = path.join(tmp, 'userdata');
  const userDir = path.join(udDir, USER_DIR);
  fs.mkdirSync(projDir, { recursive: true });
  fs.mkdirSync(userDir, { recursive: true });

  fs.writeFileSync(path.join(projDir, 'note-card.md'), [
    '---', 'id: my-card', 'name: 我的卡片', 'desc: 项目级示例', 'icon: ⭐', 'category: personal',
    'variables:', '  - key: source', '    label: 来源', '    required: true',
    '  - key: note', '    label: 备注', '---', '# {{title}}', '', '来源：{{source}}', '备注：{{note}}', '',
  ].join('\n'), 'utf-8');
  fs.writeFileSync(path.join(projDir, 'blank.md'), [
    '---', 'id: blank', 'name: 项目·空白文档', 'desc: 覆盖内置', '---', '# {{title}}', '', '项目级覆盖成功', '',
  ].join('\n'), 'utf-8');
  fs.writeFileSync(path.join(projDir, 'broken.md'), '---\nname: 坏\nbad line no colon !@#\n---\n# {{title}}\n', 'utf-8');
  fs.writeFileSync(path.join(projDir, '_draft.md'), '---\nname: 草稿\n---\n不该出现\n', 'utf-8');
  fs.writeFileSync(path.join(projDir, 'readme.txt'), '非 md，应被忽略', 'utf-8');
  fs.writeFileSync(path.join(userDir, 'user-only.md'), '---\nid: user-only\nname: 用户级模板\nvariables: [topic]\n---\n# {{title}}\n\n主题 {{topic}}\n', 'utf-8');
  fs.writeFileSync(path.join(userDir, 'my-card.md'), '---\nid: my-card\nname: 用户级我的卡片\n---\n# {{title}}\n\n用户级版本\n', 'utf-8');

  const engine = createTemplates({
    legacyTemplates: LEGACY,
    activeLib: () => ({ id: 'L', name: 'lib', path: libDir }),
    userDataDir: () => udDir,
    diag: () => {},
  });
  const listed = engine.list();
  const byId = {}; listed.forEach((t) => { byId[t.id] = t; });

  const expectLen = LEGACY.length + 8 + PLAN_N + 3; // 内置 + 批 7b 计划层 + user-only + my-card + broken
  ok(listed.length === expectLen, '合并后总数 = 内置 ' + (LEGACY.length + 8 + PLAN_N) + ' + 用户级/项目级新增 3 = ' + expectLen, '实测 ' + listed.length);
  ok(byId['my-card'] && byId['my-card'].source === 'project', '同名 id 项目级覆盖用户级（my-card → source=project）', byId['my-card'] && byId['my-card'].name);
  ok(byId['blank'] && byId['blank'].source === 'project' && byId['blank'].name === '项目·空白文档',
    '同名 id 项目级覆盖内置（blank → 项目覆盖生效）', byId['blank'] && byId['blank'].name);
  ok(byId['user-only'] && byId['user-only'].source === 'user', '用户级新增模板 source=user（user-only）');
  ok(byId['ai-skill'] && byId['ai-skill'].source === 'builtin', '内置 AI 模板 source=builtin（ai-skill）');
  ok(!byId['_draft'] && !byId['draft'], '`_` 前缀文件被跳过（_draft 不出现）');
  ok(!listed.some((t) => t.id === 'readme'), '非 md 文件被忽略（readme.txt 不出现）');
  ok(byId['broken'] && byId['broken'].degraded === true && byId['broken'].source === 'project',
    '坏 front-matter 文件降级（degraded=true）但仍以项目级模板出现，不崩', byId['broken'] && byId['broken'].error);
  ok(listed.every((t) => ['builtin', 'user', 'project'].indexOf(t.source) >= 0), '所有项均带合法 source 标记');
  ok(listed.every((t) => !('body' in t)), 'templates:list 载荷不含 body（IPC 轻量、不泄漏正文）');
  ok(byId['my-card'] && Array.isArray(byId['my-card'].variables) && byId['my-card'].variables.length === 2
    && byId['my-card'].variables[0].key === 'source' && byId['my-card'].variables[0].required === true
    && byId['my-card'].variables[0].label === '来源',
    '文件模板 variables 归一化（key/label/required）', JSON.stringify(byId['my-card'] && byId['my-card'].variables));
  // 内置 AI 变量也过 normalizeVariables → 形状与文件模板统一（前端无需两套分支）
  const VKEYS = ['key', 'label', 'required', 'default', 'placeholder'];
  ok(byId['ai-skill'].variables.length > 0 && byId['ai-skill'].variables.every((v) => VKEYS.every((k) => k in v) && typeof v.required === 'boolean'),
    '内置 AI 模板 variables 形状统一（key/label/required:bool/default/placeholder）', JSON.stringify(byId['ai-skill'].variables[0]));
  // preview：纯文本单行摘要（≤120+省略号），供 UI .tpl-prev 用；载荷仍不含完整 body
  ok(typeof byId['my-card'].preview === 'string' && byId['my-card'].preview.length > 0 && byId['my-card'].preview.indexOf('\n') < 0,
    'list 载荷带 preview（纯文本单行摘要）', JSON.stringify((byId['my-card'].preview || '').slice(0, 40)));
  ok(listed.every((t) => typeof t.preview === 'string'), '所有模板项均带 preview 字段');
  ok(byId['ai-skill'].preview.length <= 121 && byId['ai-skill'].preview.indexOf('#') < 0,
    'preview 压平去标记且受控截断（≤120+省略号、无 # 记号）', 'len=' + byId['ai-skill'].preview.length);
  ok(byId['ai-readme'].preview.indexOf('`') < 0, 'README 模板 preview 无反引号（代码围栏已清）', JSON.stringify(byId['ai-readme'].preview.slice(0, 40)));

  /* ======================= 四、变量渲染 ======================= */
  section('四、变量渲染（自动 / 自定义 / 默认 / 保留键 / 防注入）');
  const tplCard = engine.resolveOne('my-card');
  const out1 = engine.render(tplCard, { title: 'T', date: '2026-01-01', time: '09:00' }, { source: '某书', note: 'r' });
  ok(out1.indexOf('来源：某书') >= 0 && out1.indexOf('备注：r') >= 0 && out1.indexOf('# T') >= 0,
    '自定义变量 + 自动 title 均被替换');
  const out2 = engine.render(tplCard, { title: 'T', date: '2026-01-01', time: '09:00' }, {});
  ok(out2.indexOf('来源：') >= 0 && !/\{\{source\}\}/.test(out2) && !/\{\{note\}\}/.test(out2), '未提供/空的自定义变量替换为空串（不留占位符）');
  ok(engine.missingRequired(tplCard, {}).length === 1 && engine.missingRequired(tplCard, {})[0] === '来源',
    'missingRequired：非自动变量里 required 的 source 命中（label 回传）', JSON.stringify(engine.missingRequired(tplCard, {})));
  ok(engine.missingRequired(tplCard, { source: 'x' }).indexOf('来源') < 0, 'missingRequired：已提供的必填项不再计入');

  const synth = { id: 's', body: '{{title}}|{{foo}}|{{a}}|{{b}}', variables: [
    { key: 'a', label: 'A', required: false, default: 'DEF' },
    { key: 'title', label: '保留键', required: false },
    { key: 'b', label: 'B', required: false, default: '' },
  ] };
  const out3 = engine.render(synth, { title: 'TT', date: 'd', time: 't' }, { a: '{{date}}', title: '用户改的标题' });
  ok(out3 === '用户改的标题|{{foo}}|{{date}}|',
    '未知占位符保留 / 保留键 title 被用户覆盖生效 / 变量值含 {{date}} 不被二次展开（单遍替换）', out3);
  const out3b = engine.render(synth, { title: 'TT', date: 'd', time: 't' }, {});
  ok(out3b.indexOf('TT|') === 0, '保留键未传 → 回落自动值（title=TT）', out3b);
  // 覆盖值清理（sanitizeValue）：换行/控制字符抹平 → 无法在成文文档里伪造 front-matter 围栏 / 新段落
  const inj = engine.render(synth, { title: 'TT', date: 'd', time: 't' }, { title: 'X\n---\nname: evil' });
  ok(inj.indexOf('X --- name: evil') >= 0 && inj.indexOf('\n---\n') < 0 && !/\{\{title\}\}/.test(inj),
    '保留键覆盖值经 sanitizeValue：换行被抹平、无法伪造 `---` 围栏', JSON.stringify(inj.slice(0, 40)));
  const inj2 = engine.render(tplCard, { title: 'T', date: 'd', time: 't' }, { source: 'a\r\nb\tc' });
  ok(inj2.indexOf('来源：a b c') >= 0 && inj2.indexOf('\r') < 0,
    '自定义变量值同样过 sanitizeValue（\\r\\n\\t → 单空格）', JSON.stringify((inj2.match(/来源：.*/) || [''])[0]));

  // 「传空串 / 纯空白 = 显式清空」——与「未传才回落自动值 / 默认值」区分（team-lead 裁决口径统一）
  const cleared = engine.render(tplCard, { title: 'TT', date: 'd', time: 't' }, { title: '' });
  ok(cleared.indexOf('# \n') === 0 && cleared.indexOf('TT') < 0,
    '保留键显式传空串 = 清空（title 清空 → 成文 H1 为空 `# `；文件名不受影响，仍取文档名输入）', JSON.stringify(cleared.slice(0, 10)));
  const cd = engine.render(synth, { title: 'TT', date: 'd', time: 't' }, { a: '', b: '   ' });
  ok(cd === 'TT|{{foo}}||', '显式传空串 / 纯空白 = 清空，不回落变量默认值（a 不再取 DEF）；未传才取默认', cd);

  // 必挂修复：Unicode 行终止符 NEL(U+0085) / LS(U+2028) / PS(U+2029) 也必须清洗
  // （三者是 ECMAScript 行终止符，Unicode 感知的消费者会当换行 → 拆行 → 可自造整行 `---`）
  const UNITERM = [['U+0085 NEL', '\u0085'], ['U+2028 LS', '\u2028'], ['U+2029 PS', '\u2029']];
  for (const [name, ch] of UNITERM) {
    const o = engine.render(synth, { title: 'TT', date: 'd', time: 't' }, { title: 'A' + ch + 'B' + ch + '---' });
    ok(o.indexOf(ch) < 0 && o.indexOf('A B ---') >= 0,
      '覆盖值清洗掉 ' + name + '（不穿过 → 无法自造整行 `---`）', JSON.stringify(o.slice(0, 24)));
  }
  ok(engine.sanitizeValue('A\u0085B\u2028C\u2029D\r\nE\tF') === 'A B C D E F',
    'sanitizeValue 直测：C0 + C1(NEL) + LS + PS + CRLF + TAB 统一抹平为单空格', JSON.stringify(engine.sanitizeValue('A\u0085B\u2028C\u2029D\r\nE\tF')));

  // previewOf 边界：空 ATX 标题（### 无尾随空格）与代码围栏（含 ```lang、含未闭合）都要清
  const pv = engine.previewOf('# 标题\n\n###\n\n```js\nconst a = 1;\n```\n\n正文');
  ok(pv.indexOf('#') < 0 && pv.indexOf('`') < 0 && pv.indexOf('标题') >= 0 && pv.indexOf('正文') >= 0,
    'previewOf：空 ATX 标题(###) 与代码围栏(```lang) 均被清理', JSON.stringify(pv));
  ok(engine.previewOf('```\nabc').indexOf('`') < 0, 'previewOf：未闭合代码围栏行也被清', JSON.stringify(engine.previewOf('```\nabc')));

  /* ======================= 五、向后兼容（老库零配置） ======================= */
  section('五、向后兼容：老库无模板目录时与旧实现一致');
  const legacyEngine = createTemplates({ legacyTemplates: LEGACY, activeLib: () => null, userDataDir: () => path.join(os.tmpdir(), 'v212-nope-' + Date.now()), diag: () => {} });
  const legacyList = legacyEngine.list();
  ok(legacyList.length === LEGACY.length + 8 + PLAN_N, '无任何模板目录时 = 内置 ' + (LEGACY.length + 8 + PLAN_N) + ' 套（15 + 批 7b 计划层 ' + PLAN_N + '）', '实测 ' + legacyList.length);
  ok(legacyList.every((t) => t.source === 'builtin'), '无任何模板目录时来源全为 builtin');
  ok(legacyList.every((t) => ['id', 'name', 'desc', 'icon', 'type', 'category', 'source', 'variables', 'degraded'].every((k) => k in t)),
    '每项字段集齐（旧 5 字段 + v2.12 4 追加字段）');
  // 渲染等价：legacy body 用引擎渲染 == 旧三步 replace
  const oldAlgo = (body, title, date, time) => body.replace(/\{\{title\}\}/g, title).replace(/\{\{date\}\}/g, date).replace(/\{\{time\}\}/g, time);
  const nowVals = { title: '测试-标题', date: '2026-01-01', time: '09:00' };
  // ★ v3.0 批 7b（REQ-2303）口径迁移：setting-card 的卡头从硬编码「人物」改成 `{{type}}` 并
  //   **声明了 type 变量** → 引擎会用「未传则空串」替换它，而旧三步 replace 根本不认 type。
  //   所以等价范围收到「只用自动变量（title/date/time）的模板」上 —— 那才是这条断言要守的东西
  //   （旧调用点不传 vars 时行为不变）。声明了额外变量的模板另行由 A14 与建卡走查覆盖。
  let equiv = true;
  let equivN = 0;
  for (const t of LEGACY) {
    const extra = (Array.isArray(t.variables) ? t.variables : [])
      .map((v) => String((v && v.key) || ''))
      .filter((k) => k && ['title', 'date', 'time'].indexOf(k) < 0);
    if (extra.length) { console.log('    · 跳过（声明了额外变量 ' + extra.join(',') + '）：' + t.id); continue; }
    const a = legacyEngine.render(t, nowVals, undefined);
    const b = oldAlgo(t.body, nowVals.title, nowVals.date, nowVals.time);
    if (a !== b) { equiv = false; console.log('    · 不等价：' + t.id); }
    equivN++;
  }
  ok(equiv && equivN === 7,
    'legacy 7 套（只用自动变量的那 7 套）body 渲染与旧三步 replace 逐字等价（向后兼容行为级证明）',
    'n=' + equivN);
  const legacyFallback = legacyEngine.builtinFallback();
  ok(legacyFallback && LEGACY.some((t) => t.id === legacyFallback.id) && legacyFallback.id === LEGACY[0].id,
    'builtinFallback() = 第一个内置模板（保留 `|| TEMPLATES[0]` 旧语义）', legacyFallback && legacyFallback.id);

  /* ======================= 六、静态锚点与依赖 ======================= */
  section('六、静态锚点（main.js / preload.js / package.json）');
  ok(M.indexOf('const TEMPLATES = [') >= 0, 'main.js 保留 const TEMPLATES（_check_v27 切块锚点仍在）');
  ok(M.indexOf("ipcMain.handle('templates:list'") >= 0 && M.indexOf("ipcMain.handle('file:createFromTemplate'") >= 0,
    'main.js 两个模板通道仍就地注册（_check_v27 以 main.js 为锚）');
  ok(M.indexOf('if (!ensureDir)') >= 0 && M.indexOf('fs.mkdirSync(dirAbs, { recursive: true })') >= 0,
    'main.js 保留 ensureDir / 按需建目录语义（_check_v27 锚点）');
  ok((M.match(/\\\.\(md\|markdown\|txt\|json\)\$\/i\.test\(v\.name\) \? v\.name : v\.name \+ '\.md'/g) || []).length >= 2,
    'main.js 保留「带后缀原样保留」双入口（_check_v210 锚点，v3.70.0 加 json）');
  ok(M.indexOf('templatesEngine.createTemplates') >= 0 && M.indexOf('templates.render(tpl') >= 0,
    'main.js 委派到 templates 引擎（合并 + 渲染）');
  ok(P.indexOf('createFromTemplate: (parentRel, name, templateId, ensureDir, vars)') >= 0
    && P.indexOf("ipcRenderer.invoke('file:createFromTemplate', parentRel, name, templateId, ensureDir, vars)") >= 0,
    'preload 透传第 5 参 vars');
  ok(Array.isArray(PKG.build.files) && PKG.build.files.includes('templates/**'),
    'package.json build.files 含 templates/**（模块随包，否则模板功能静默失效）');
  // 零新增依赖（覆盖 package.json 本体，而非只看源码没 require）——本轮基线固化
  //   v2.15 批2 留痕（老陈）：基线追加 'katex'（《v2.15 批2 派单稿》§1.2 授权的唯一新增依赖，数学公式渲染）。
  //   v3.1 留痕：基线追加 'turndown'（REQ #7 WYSIWYG 保存链；运行时走 lib/turndown 本地 script，零 require）。
  const DEPS = ['echarts', 'highlight.js', 'isomorphic-git', 'katex', 'marked', 'node-sqlite3-wasm', 'turndown'];
  const DEVDEPS = ['electron', 'electron-builder', 'png-to-ico', 'sharp'];
  const sameSet = (a, b) => Array.isArray(a) && a.slice().sort().join('|') === b.slice().sort().join('|');
  ok(sameSet(Object.keys(PKG.dependencies || {}), DEPS), 'package.json dependencies 与本轮基线一致（零新增）', Object.keys(PKG.dependencies || {}).join(','));
  ok(sameSet(Object.keys(PKG.devDependencies || {}), DEVDEPS), 'package.json devDependencies 与本轮基线一致（零新增）', Object.keys(PKG.devDependencies || {}).join(','));
  ok(!['gray-matter', 'js-yaml', 'yaml', 'front-matter'].some((d) => (PKG.dependencies || {})[d] || (PKG.devDependencies || {})[d]),
    'package.json 未引入任何 front-matter / yaml 解析依赖');
  ok(!/\.glean-templates\/\*|\/templates\/\*/.test(M), 'main.js 无 `path/*` 序列（避免 stripJs 块注释正则吞段——DEV-NOTES #4 同源坑）');

  /* ======================= 七、有牙自证（变异 → 必须 FAIL） ======================= */
  section('七、有牙自证（篡改哪个表达式会让断言 FAIL）');
  hasTeeth('preload 透传 vars', (s) => /createFromTemplate:\s*\(parentRel, name, templateId, ensureDir, vars\)/.test(s),
    P, P.replace('templateId, ensureDir, vars)', 'templateId, ensureDir)'));
  hasTeeth('build.files 含 templates/**', (o) => (o.build.files || []).includes('templates/**'),
    PKG, { build: { files: PKG.build.files.filter((x) => x !== 'templates/**') } });
  hasTeeth('main.js 保留 ensureDir 语义', (s) => s.indexOf('if (!ensureDir)') >= 0, M, M.replace(/if \(!ensureDir\)/g, 'if (ensureDirFlag)'));
  hasTeeth('main.js 无 path/* 序列', (s) => !/\.glean-templates\/\*|\/templates\/\*/.test(s), M, M + '\n// drop <库>/.glean-templates/*.md here\n');
  hasTeeth('零新增解析依赖', (s) => !/require\(\s*['"](gray-matter|js-yaml|yaml|front-matter)['"]\s*\)/.test(s), IDX, IDX + "\nconst g = require('gray-matter');\n");
  hasTeeth('内置 AI 模板 8 套', (s) => (s.match(/id: 'ai-/g) || []).length === 8, BLD, BLD.replace("id: 'ai-skill'", "id: 'zskill'"));
  hasTeeth('合并总数 = 内置 + 文件层新增', (o) => o.length === LEGACY.length + 8 + PLAN_N + 3,
    listed, listed.filter((t) => t.source === 'builtin'));
  hasTeeth('项目级覆盖用户级', (o) => o['my-card'] && o['my-card'].source === 'project',
    byId, (() => { const c = Object.assign({}, byId); c['my-card'] = Object.assign({}, byId['my-card'], { source: 'user' }); return c; })());
  // 三条否定断言配反向对照（项目纪律：否定断言必须能回答「篡改什么会让它 FAIL」）
  hasTeeth('载荷不含 body', (o) => o.every((t) => !('body' in t)),
    listed, listed.map((t, i) => (i === 0 ? Object.assign({}, t, { body: 'leak' }) : t)));
  hasTeeth('`_` 前缀文件被跳过', (o) => !o.some((t) => t.id === 'draft' || t.id === '_draft'),
    listed, listed.concat([{ id: '_draft', source: 'project' }]));
  hasTeeth('非 md 文件被忽略（readme.txt）', (o) => !o.some((t) => t.id === 'readme'),
    listed, listed.concat([{ id: 'readme', source: 'project' }]));
  hasTeeth('零新增依赖（dependencies 基线）', (o) => sameSet(Object.keys(o || {}), DEPS),
    PKG.dependencies, Object.assign({}, PKG.dependencies, { 'gray-matter': '^4.0.3' }));
  hasTeeth('preview 为单行非空摘要', (o) => typeof o === 'string' && o.length > 0 && o.indexOf('\n') < 0,
    byId['ai-skill'].preview, '');
  // 必挂修复的反向对照：从 sanitizeValue 的字符类里各抠掉一段，断言必须 FAIL
  const CLS = (IDX.match(/\[\\u0000-\\u001f[^\]]*\]/) || [''])[0];
  hasTeeth('清洗类含 C1（U+0085 所在区 \\u007f-\\u009f）', (c) => c.indexOf('\\u007f-\\u009f') >= 0, CLS, CLS.replace('\\u007f-\\u009f', ''));
  hasTeeth('清洗类含 U+2028(LS)', (c) => c.indexOf('\\u2028') >= 0, CLS, CLS.replace('\\u2028', ''));
  hasTeeth('清洗类含 U+2029(PS)', (c) => c.indexOf('\\u2029') >= 0, CLS, CLS.replace('\\u2029', ''));

  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}

  console.log('\n========== RESULT ==========');
  console.log('PASS=' + pass + ' FAIL=' + fail);
  if (fails.length) { console.log('FAILED:'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('结果：' + (fail === 0 ? 'ALL PASS' : 'HAS FAIL'));
  process.exit(fail === 0 ? 0 : 1);
})();
