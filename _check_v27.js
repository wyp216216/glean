/* v2.7 迭代专项自检（源级断言 + 行为模拟）
   R1 主题面板双根因 · D1 列表指示条口径 · D2 快捷键面板限高 · D3 路径常显
   R2 编辑器 AI · R3 模板类型体系 · R4 粒子动效 · R5 语法参考大弹窗 · R6 悬浮球滑入
   口径：源级断言证明「代码按契约写法」，行为模拟证明「契约本身成立」（不依赖 Electron 运行时） */
'use strict';
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
};

let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

// ★ 换行归一（_check_eol.js E2 哨兵要求的同款）：本文件大量用跨行锚切片，
//   源文件一旦变 CRLF，indexOf 找不到锚 → 切到文件尾 → 谓词判到邻居代码上。
const rd = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8').replace(/\r\n/g, '\n');
const R = rd('renderer.js');
const S = rd('styles.css');
const H = rd('index.html');
const M = rd('main.js');
const P = rd('preload.js');
const AI = rd('ai/index.js');

/* ============================ R1 主题面板（v2.16 M6 R3：浮层 → 共享大弹窗） ============================ */
console.log('\n--- R1 主题面板（浮层形态退役 → 共享大弹窗承载 + 点击不再自关） ---');
// ① 浮层形态三处零残留（DOM / CSS / JS）
ok(H.indexOf('id="theme-panel"') < 0, 'R1a index.html 无 #theme-panel 浮层节点（改共享大弹窗承载）');
ok(S.indexOf('.theme-panel') < 0 && S.indexOf('#theme-panel') < 0,
  'R1b styles.css 无 .theme-panel / #theme-panel 残留（.theme-wrap 承接内容区）');
ok(R.indexOf('positionThemePanel') < 0, 'R1c renderer.js 无 positionThemePanel（浮层定位/脱锚兜底逻辑随形态退役）');
ok(R.indexOf('themePanelEl') < 0, 'R1d renderer.js 无 themePanelEl 顶层句柄（面板引用随开关生灭）');
// ② 弹窗形态要件：openModal + 局部宿主 + 单一 open 判据 + 内容区内部滚动
ok(/function openThemePanel\(\)/.test(R), 'R1e openThemePanel() 存在（无参：弹窗自带居中/遮罩，不再需要锚点）');
ok(/openModal\(\{ title: '主题与外观', size: 'l'[\s\S]{0,200}?body: host/.test(R),
  "R1f openThemePanel 走共享弹层 openModal({ size: 'l', body: host })（800px 大档）");
ok(/let themePanelHost = null;/.test(R)
  && /function themePanelOpen\(\) \{ return !!\(themePanelHost && themePanelHost\.isConnected\); \}/.test(R),
  'R1g themePanelHost + themePanelOpen() 为唯一「面板是否开着」判据（宿主被 detach 也算关）');
ok(/const host = document\.createElement\('div'\);[\s\S]{0,140}?host\.className = 'theme-wrap';/.test(R),
  'R1h 内容宿主在打开函数内**局部创建**（closeModal 清空 #modal-body，禁模块顶层缓存）');
ok(/function closeThemePanel\(\)/.test(R) && /if \(themePanelOpen\(\)\) closeModal\(null\);/.test(R),
  'R1i closeThemePanel() = 关承载弹窗（收口单一，Esc/遮罩/「关闭」三路同源）');
ok(/\.theme-wrap \{[\s\S]{0,200}?max-height:[\s\S]{0,120}?overflow-y: auto;/.test(S),
  'R1j styles.css .theme-wrap 定高 + 内部滚动（不把共享弹层撑爆）');
ok(/openModal\(\{ title: '主题与外观', size: 'l', body: host, hideOk: true, cancelText: '关闭' \}\)\s*\n\s*\.then\(\(\) => \{ themePanelHost = null; \}\);/.test(R),
  'R1k 弹层 promise 结算 → 释放宿主引用（themePanelHost = null）');
// ③ 行为模拟：宿主 isConnected 判据（防「别的弹窗占用共享 #modal-box 时误判面板还开着」）
{
  const host = { isConnected: true };
  const open = () => !!(host && host.isConnected);
  ok(open() === true, 'R1l 模拟·宿主挂在文档上 → 面板算开着');
  host.isConnected = false; // closeModal 清空 #modal-body / 别的弹窗接管
  ok(open() === false, 'R1m 模拟·宿主被 detach → 立刻算关闭（不误判、不再对它渲染）');
}
// ④ 有牙自证：宿主判据退化 → 立刻翻红
hasTeeth('R1 themePanelHost 局部创建 + isConnected 单一判据',
  (src) => /let themePanelHost = null;/.test(src) && /themePanelHost\.isConnected/.test(src),
  R, R.replace('let themePanelHost = null;', 'let themePanelLegacyEl = null;'));
// ⑤ Ctrl+K「主题」入口不变（仍走 btn-theme 点击；形态变了，入口没变）
ok(/\{ id: 'theme',[\s\S]{0,220}?const b = el\('btn-theme'\); if \(b\) b\.click\(\)/.test(R),
  "v2.16 M5-a 保留：Ctrl+K「主题」项走 el('btn-theme') 点击");
ok(!/el\('btn-theme'\)\.click\(\)/.test(R.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')),
  '已无 el(\'btn-theme\').click() 代理调用（根因 B 消除；注释里的历史说明不计）');

/* ============================ D1 列表指示条口径 ============================ */
console.log('\n--- D1 列表高亮错位（测量口径改布局值） ---');
ok(/bar\.style\.height = active\.offsetHeight \+ 'px'/.test(R), '指示条高度取 active.offsetHeight（布局值）');
ok(/bar\.style\.transform = 'translateY\(' \+ Math\.round\(active\.offsetTop\) \+ 'px\)'/.test(R),
  '指示条位移取 active.offsetTop（布局值，免疫 transform）');
{
  // place() 函数体内不得再出现 getBoundingClientRect
  const i = R.indexOf('function updateListIndicator');
  const body = R.slice(i, i + 2600);
  const placeIdx = body.indexOf('const place = (noAnim) => {');
  const endIdx = placeIdx >= 0 ? body.indexOf('\n  };', placeIdx) : -1;
  const placeBody = placeIdx >= 0 && endIdx > placeIdx ? body.slice(placeIdx, endIdx) : '';
  const placeCode = placeBody.replace(/\/\/[^\n]*/g, ''); // 注释里的历史说明不计
  ok(placeCode.length > 0 && !/getBoundingClientRect/.test(placeCode),
    'place() 内零 getBoundingClientRect（stagger/hover 的 translateY 不再污染测量）');
}
ok(/updateListIndicator\(true\); \/\/ v2\.7 D1：动画结束后补测兜底/.test(R),
  'stagger 动画结束后补测一次（渲染瞬间量到的是中间态）');
ok(/\.list-enter \.item\.active \{\s*animation: none;\s*\}/.test(S),
  'styles.css：.list-enter .item.active 不参与进场动画（active 项零中间态）');
{
  // 行为模拟：条目处在 stagger 中间态（translateY 8px）时两种口径的差异
  const rows = [
    { offsetTop: 0,  offsetHeight: 40 },
    { offsetTop: 40, offsetHeight: 40 },
  ];
  const stagMid = 8; // list-enter 动画进行中的 translateY 残余
  const active = rows[1];
  const byRect = Math.round((active.offsetTop + stagMid));
  const byOffset = Math.round(active.offsetTop);
  ok(byRect !== byOffset && byOffset === 40,
    '模拟·stagger 中间态下 rect 口径偏移 ' + (byRect - byOffset) + 'px，offsetTop 口径恒准', 'rect=' + byRect + ' offset=' + byOffset);
  // hover 浮起 translateY(-2px) 同理
  const hover = Math.round(active.offsetTop + (-2));
  ok(hover !== byOffset, '模拟·hover 浮起 -2px 同样不会污染 offsetTop 口径', 'rect=' + hover);
}

/* ============================ D2 快捷键面板 ============================ */
console.log('\n--- D2 快捷键提示窗遮挡底部 ---');
ok(/max-height: calc\(100vh - 56px\);/.test(S) && /\.shortcut-panel \{[\s\S]{0,400}?overflow-y: auto;/.test(S),
  'styles.css：.shortcut-panel 限高 calc(100vh - 56px) + 内部滚动');
{
  const oi = R.indexOf('function openShortcuts()');
  const body = R.slice(oi, oi + 600);
  const showAt = body.indexOf("classList.remove('hidden')");
  const posAt = body.indexOf('positionShortcutPanel()');
  ok(showAt >= 0 && posAt > showAt, 'openShortcuts 先 remove(\'hidden\') 再定位（原顺序在 hidden 态测量恒为 0）');
}
ok(/const maxH = Math\.max\(160, window\.innerHeight - 56\)/.test(R), 'positionShortcutPanel 计算 maxH（视口 - 状态栏留白）');
ok(/const h = Math\.min\(shortcutPanelEl\.offsetHeight \|\| 360, maxH\)/.test(R), '实际高度被 maxH 钳制（不会向下溢出）');
ok(/if \(top < 8\) top = 8;/.test(R), '上方空间不足 → 贴顶（超高交给 max-height 内部滚动）');
{
  // 行为模拟：矮窗口（vh=400）下放得下与否
  const vh = 400, btnTop = 390;
  const maxH = Math.max(160, vh - 56);            // 344
  const panelH = 520;                              // 面板自然高度
  const h = Math.min(panelH, maxH);                // 344
  let top = btnTop - h - 8;                        // 38
  if (top < 8) top = 8;
  ok(h <= vh - 8 && top >= 8 && top + h <= vh - 8 + 0.001,
    '模拟·矮窗口 400：面板不出屏（top=' + top + ', h=' + h + ', 底=' + (top + h) + ' ≤ ' + (vh - 8) + '）');
  const tallVh = 900;
  const maxH2 = Math.max(160, tallVh - 56), h2 = Math.min(520, maxH2);
  let top2 = 880 - h2 - 8;
  if (top2 < 8) top2 = 8;
  ok(top2 === 352, '模拟·高窗口 900：仍优先贴在按钮上方', 'top=' + top2);
}

/* ============================ D3 文档路径常显 ============================ */
console.log('\n--- D3 文档路径不展示 ---');
// v2.16 M2-b2b：#lib-path 已撤下侧栏 → 原「#lib-path 在 #side-tools 之前」判据前提消失；
//   改为「#lib-path 已不在 index.html」+「＋库 已在新落点（#lib-select 之后）」。
{
  const libSelAt = H.indexOf('id="lib-select"'), addAt = H.indexOf('id="btn-add-lib"');
  ok(H.indexOf('id="lib-path"') < 0, '#lib-path 已不在 index.html（整行删除）');
  ok(libSelAt >= 0 && addAt > libSelAt, '#btn-add-lib 在新落点（#lib-select 之后，顶栏左区）');
}
// v2.16 M2-b2b：.lib-path 规则整段已删 → 原 137「三件套」/139「cursor:pointer」两条正向判据前提消失，
//   合并为一条反向钉（防死选择器回流）；140/141 两条否定式天然仍绿，保留为防御性断言。
ok(!/\.lib-path \{/.test(S), '.lib-path 规则已删（原 nowrap/hidden/ellipsis 三件套 + cursor 前提消失，改反向钉）');
ok(!/\.lib-path \{[\s\S]{0,300}?word-break: break-all;/.test(S), '.lib-path 已去掉 word-break: break-all（前提消失，保留为防御性断言）');
ok(!/\.lib-path \{[\s\S]{0,300}?max-height: 28px;/.test(S), '.lib-path 已去掉 max-height: 28px（前提消失，保留为防御性断言）');

/* ============================ R4 侧栏内容折叠钮删除（v2.16 M6） ============================ */
console.log('\n--- R4 侧栏内容折叠钮删除 ---');
// 反向钉：折叠钮 + 其整套机制（容器 / class / 持久化键 / 三个函数）已从活源码消失。
//   ★ 含注释一并 0 命中（本批纪律：被删标识符在源码任何位置——含注释——都不得残留字面串）。
const R4_GONE = ['btn-lib-path', 'lib-caret', 'lib-row', 'side-tools-folded', 'sidebarPanelFold', 'toggleSideFold', 'applySideFold', 'ensureSideToolsOpen'];
ok(R4_GONE.every((t) => H.indexOf(t) < 0 && R.indexOf(t) < 0 && S.indexOf(t) < 0 && M.indexOf(t) < 0),
  '★ R4 ' + R4_GONE.length + ' 个折叠标识符在 index.html/renderer.js/styles.css/main.js 全 0 命中');
ok(H.indexOf('id="side-tools"') >= 0, '★ R4 #side-tools 仍在（改常显，#btn-lib-path 移除后仍承载搜索/视图/分类）');
ok(H.indexOf('id="lib-select"') >= 0 && H.indexOf('id="btn-add-lib"') >= 0,
  '★ R4 库切换 #lib-select / #btn-add-lib 仍在（只删折叠钮，不误删库切换簇）');
ok(!/body\.side-tools-folded/.test(S), '★ R4 styles.css 无 body.side-tools-folded 选择器（折叠机制全删）');
ok(!/function applySideFold\(/.test(R) && !/function ensureSideToolsOpen\(/.test(R),
  '★ R4 renderer.js 已无折叠三个函数（applySideFold / ensureSideToolsOpen）');

hasTeeth('R4 折叠钮 id 已从 index.html 删除',
  (s) => s.indexOf('btn-lib-path') < 0,
  H, H.replace('<div id="side-tools">', '<button id="btn-lib-path"></button>\n        <div id="side-tools">'));
hasTeeth('R4 styles.css 折叠态选择器已全删',
  (s) => !/body\.side-tools-folded/.test(s),
  S, S.replace('.sidebar-head {', 'body.side-tools-folded #side-tools { display: none; }\n.sidebar-head {'));
hasTeeth('R4 renderer.js 折叠持久化键已删',
  (s) => s.indexOf('sidebarPanelFold') < 0,
  R, R.replace("const libSelect = el('lib-select');", "const libSelect = el('lib-select');\nsettings.sidebarPanelFold = false;"));

/* ============================ R2 编辑器 AI ============================ */
console.log('\n--- R2 编辑器 AI（凭据 / 流式 / diff 落盘） ---');
for (const m of ['aiGetConfig', 'aiSetConfig', 'aiTest', 'aiChat', 'aiAbort', 'onAiStream']) {
  ok(new RegExp(m + ':').test(P), 'preload 暴露 ' + m);
}
ok(/require\('\.\/ai\/index'\)\.createAi\(/.test(M), 'main.js 挂载 ai 模块（与 sync 同构的依赖注入）');
ok(/function publicCfg\(\)/.test(AI), 'ai 模块提供 publicCfg() 安全视图');
{
  const i = AI.indexOf('function publicCfg()');
  const body = AI.slice(i, i + 500);
  const ret = body.slice(body.indexOf('return {'), body.indexOf('};'));
  ok(/hasKey: !!c\.keyEncrypted/.test(ret) && /keyTail: c\.keyTail/.test(ret)
    && !/keyEncrypted\s*:/.test(ret) && !/\bkey\s*:/.test(ret),
    'publicCfg 只回 baseUrl/model/hasKey/keyTail——hasKey 走布尔强转，无任何字段携带 key 本体');
}
ok(/isEncryptionAvailable\(\)/.test(AI) && /code: 1006/.test(AI),
  'isEncryptionAvailable() 为 false → 返回 1006 拒存（绝不降级明文落盘）');
ok(/safeStorage\.encryptString\(k\)/.test(AI), '落盘走 safeStorage.encryptString（Windows DPAPI）');
ok(/function endpointOf\(base\)/.test(AI), 'endpointOf(base) 收敛用户填的 baseURL');
ok(/keyTail/.test(AI), '配置只记 keyTail（尾 4 位）用于界面回显');
ok(/res\.body\.getReader\(\)/.test(AI) && /ai:stream/.test(AI), 'SSE 流式：主进程 getReader 逐段读 + 事件推送');
ok(/AbortController/.test(AI) && /ai:abort/.test(AI), '可中止：AbortController + ai:abort 通道');
ok(/function lineDiff\(a, b\)/.test(R), 'renderer 有 lineDiff（LCS 行级 diff）');
ok(/function aiAppendDiff\(before, after, scope\)/.test(R), 'AI 结果先出 diff 预览卡片（替换/插入/丢弃三键）');
ok(/editorEl\.dispatchEvent\(new Event\('input', \{ bubbles: true \}\)\)/.test(R),
  'aiWriteEditor 写入后补发 input 事件（脏标记/字数/预览走同一路径）');
ok(!/<aside id="ai-pane" class="ai-pane hidden"/.test(H) && /<aside id="ai-pane" class="ai-pane"/.test(H),
  '#ai-pane 初始无 hidden 类（收起靠 CSS transform+visibility，避免语义冲突）');
ok(/body\[data-ai-state='hidden'\] #ai-pane \{ display: none; \}/.test(S)
  && /body\[data-ai-state='rail'\] #ai-pane \{ width: var\(--rail\); \}/.test(S),
  'v2.16 M5-b1：.ai-pane 三态载体改 body[data-ai-state]（hidden→display:none / rail→48px；原浮层 visibility+transform 退役）');
{
  // 行为模拟：endpointOf 三分支
  const endpointOf = (b) => {
    b = String(b || '').replace(/\/+$/, '');
    if (!b) return '';
    if (/\/chat\/completions$/.test(b)) return b;
    if (/\/v\d+$/.test(b)) return b + '/chat/completions';
    return b + '/v1/chat/completions';
  };
  ok(endpointOf('https://api.openai.com/v1/chat/completions') === 'https://api.openai.com/v1/chat/completions',
    '模拟·已带 /chat/completions → 原样');
  ok(endpointOf('https://api.deepseek.com/v1') === 'https://api.deepseek.com/v1/chat/completions',
    '模拟·带 /v1 → 补 /chat/completions');
  ok(endpointOf('https://api.moonshot.cn') === 'https://api.moonshot.cn/v1/chat/completions',
    '模拟·裸域名 → 补 /v1/chat/completions');
  ok(endpointOf('http://localhost:11434') === 'http://localhost:11434/v1/chat/completions',
    '模拟·本地 Ollama → 同一规则（通吃自建）');
}

/* ============================ R3 模板类型体系 ============================ */
console.log('\n--- R3 模板关联与类型工具列（三处一致链） ---');
// ① main.js TEMPLATES 的 type 与 ② body 标签 与 ③ renderer TYPE_DEFS.label 必须一致
{
  const tplBlock = M.slice(M.indexOf('const TEMPLATES'), M.indexOf('templates:list') > 0 ? M.indexOf('templates:list') : M.length);
  const defs = M.match(/id: '([a-z]+)',[\s\S]{0,400}?type: '([a-z]*)'/g) || [];
  const pairs = defs.map((s) => { const m = s.match(/id: '([a-z]+)',[\s\S]*?type: '([a-z]*)'/); return { id: m[1], type: m[2] }; });
  ok(pairs.length >= 7, 'TEMPLATES 七套均补 type 字段', pairs.map((p) => p.id + '=' + (p.type || '∅')).join(' '));
  const typed = pairs.filter((p) => p.type);
  ok(typed.length === 6, '六套参与类型归档（blank 无类型归属）', typed.map((p) => p.id + ':' + p.type).join(' '));
  // 编排 id → type
  const typeOf = {}; pairs.forEach((p) => { typeOf[p.id] = p.type; });
  // 每套非 blank 模板的 body 必须含 **标签：** 行，且与 type 对应的 label 一致
  const labels = { diary: '日记', note: '摘抄笔记', meeting: '会议周报', todo: '待办事项' }; // v2.8 #4：+待办
  for (const p of typed) {
    const at = tplBlock.indexOf("id: '" + p.id + "'");
    const seg = tplBlock.slice(at, at + 1600);
    const tagM = seg.match(/\*\*标签：\*\*\s*([^\s',]+)/);
    ok(!!tagM && tagM[1] === labels[p.type],
      '模板 ' + p.id + '（type=' + p.type + '）body 标签 = ' + labels[p.type],
      tagM ? '实测「' + tagM[1] + '」' : '缺 **标签：** 行');
  }
  // ③ renderer TYPE_DEFS 一致性
  const RDefs = R.slice(R.indexOf('const TYPE_DEFS'), R.indexOf('function typeDef'));
  for (const [k, lb] of Object.entries(labels)) {
    ok(new RegExp("key: '" + k + "'[^}]*label: '" + lb + "'").test(RDefs),
      'TYPE_DEFS[' + k + '].label = ' + lb + '（与模板标签同字才能归到同一列）');
  }
  ok(/key: 'diary'[\s\S]{0,120}?defPath: '日记'/.test(RDefs) && /key: 'note'[\s\S]{0,120}?defPath: '笔记'/.test(RDefs)
    && /key: 'meeting'[\s\S]{0,120}?defPath: '会议'/.test(RDefs),
    'TYPE_DEFS 三类 defPath 缺省 日记/笔记/会议');
}
ok(/typePaths: \{ diary: '日记', note: '笔记', meeting: '会议', todo: '待办' \}/.test(M), 'defaults 预置 typePaths 四键（v2.8 #4 +待办）');
ok(/<div id="type-ops" class="type-ops hidden"><\/div>/.test(H), 'index.html 有 #type-ops 类型操作条容器（v2.19 B1 承接原 #type-dock）');
ok(/\.type-ops \{/.test(S) && /\.type-ops-row \{/.test(S) && /\.tadd/.test(S) && /\.type-bind \{/.test(S),
  'styles.css：类型操作条 / 行 / ＋钮 / ⚲绑定钮 样式齐备（＋钮默认隐藏，hover 显形）');
ok(/function renderTypeOps\(\)/.test(R) && /function editTypePath\(key\)/.test(R),
  'renderer：renderTypeOps + editTypePath（右键改归档路径）');
ok(/function newFile\(parentRel, opts\)/.test(R) && /parent = typePathOf\(tpl\.type\); ensureDir = true;/.test(R),
  'newFile 走模板时落到类型归档路径 + 置 ensureDir');
ok(/ensureDir,?/.test(P) || /createFromTemplate\(parent, picked\.name, picked\.templateId, ensureDir\)/.test(P),
  'preload createFromTemplate 透传 ensureDir');
ok(/fs\.mkdirSync\(dirAbs, \{ recursive: true \}\)/.test(M) && /if \(!ensureDir\)/.test(M),
  'main.js：ensureDir 才建目录（否则保持「目录不存在即拒绝」原语义）');
ok(/#tpl-archive-hint/.test(H) || /tpl-archive-hint/.test(R), '新建弹窗有归档路径提示条');

/* ============================ R4 粒子动效 ============================ */
console.log('\n--- R4 粒子动效（预算 / 总闸 / 四场景） ---');
ok(/const FX_MAX = 200;/.test(R), 'FX_MAX = 200（同屏粒子硬预算）');
// v2.9 P4-A：fxAllowed 追加粒子强度档判断（&& 链），故改钉语义——motionReduce() 在 fxAllowed 体内短路即可，
// 不再钉整行字面量（v2.9 实现已变为 !!fxCtx && !motionReduce() && fxLevelOf() !== 'off'，一票否决语义未丢）
ok(/function fxAllowed\(\) \{[^}]*motionReduce\(\)/.test(R),
  'fxAllowed() 含 motionReduce() 短路（reduced-motion 一票否决）');
ok(/if \(!fxAllowed\(\)\) return;/g.test(R) || /if \(!fxAllowed\(\)\) return;/.test(R),
  'FX 各方法入口先过 fxAllowed');
ok(/if \(fxParticles\.length >= FX_MAX\) fxParticles\.shift\(\)/.test(R),
  '池满丢最老（硬保证不超预算）');
ok(/if \(fxParticles\.length\) fxRaf = requestAnimationFrame\(fxTick\);/.test(R),
  'rAF 只在有活粒子时续帧（清空即停，不常驻空转）');
ok(/Math\.min\(window\.devicePixelRatio \|\| 1, 2\)/.test(R), 'DPR 上限 2x（防 4K 屏像素爆炸）');
{
  const i = S.indexOf('#fx-layer {');
  const blk = S.slice(i, i + 200);
  ok(/z-index: 15;/.test(blk) && /pointer-events: none;/.test(blk) && /position: fixed;/.test(blk),
    '#fx-layer：fixed 全屏 + z-index 15（低于浮层 20+）+ pointer-events:none');
}
for (const [call, scene] of [['FX.burst(bx, by)', '主题切换迸发'], ['FX.sparkle()', '保存星屑'],
  ['FX.shatter(fxRect)', '删除碎裂']]) {
  ok(R.includes(call), '场景挂钩：' + scene + '（' + call.replace('(', '') + '）');
}
// v2.16 M5-a：#fab 退役 → 待机氛围断言（fab-breath / fab-mote / .fab-aura / .fab-motes）删除；
//   粒子层本体（#fx-layer 样式 + FX.trail 方法）保留（见派单 §7.1）。
{
  // 行为模拟：池上限
  const FX_MAX = 200, pool = [];
  const spawn = (x, y) => { if (pool.length >= FX_MAX) pool.shift(); pool.push({ x, y }); };
  for (let i = 0; i < 300; i++) spawn(i, i);
  ok(pool.length === FX_MAX, '模拟·连续 spawn 300 次 → 池内恒为 ' + FX_MAX + '（不涨）');
  // tick 清空即停
  let frames = 0, alive = pool.length, raf = true;
  while (raf) { frames++; alive = 0; raf = alive > 0; }
  ok(raf === false && frames === 1, '模拟·粒子清空后 rAF 立即停（第 ' + frames + ' 帧后不再续）');
}
{
  // 动效区零字面量（与 _probe_v23 同口径，此处复算一次防回归）
  const bi = S.indexOf('v2.3 动效区 begin'), ei = S.indexOf('v2.3 动效区 end');
  const zone = S.slice(bi, ei);
  const gateRe = /body\[data-reduced-motion\]\s*\*\s*\{\s*transition-duration:\s*0s !important;\s*animation-duration:\s*0s !important;\s*\}/;
  const scan = zone.replace(gateRe, '');
  const badColors = [...scan.matchAll(/#[0-9A-Fa-f]{3,8}\b|rgba?\(/g)].map((m) => m[0]);
  ok(badColors.length === 0, '动效区零裸色值（含 R4 新增氛围层）', badColors.slice(0, 3).join(' '));
  const declRe = /(?:transition|animation)[a-z-]*\s*:\s*([^;]+);/g;
  let m, bad = [];
  while ((m = declRe.exec(scan))) {
    const v = m[1].replace(/var\([^)]*\)/g, '');
    if (/(?:\d+(?:\.\d+)?)m?s\b/.test(v) || /\bease(?:-in|-out)?\b|\blinear\b|cubic-bezier\(/.test(v)) bad.push(m[1].trim());
  }
  ok(bad.length === 0, '动效区零字面量时长/缓动（含 R4 新增氛围层）', bad.slice(0, 3).join(' | '));
  ok(/--motion-breath: 4200ms/.test(zone),
    '氛围动效周期已 Token 化（--motion-breath 保留；v2.16 M5-a 删 -mote/-mote-d1/-mote-d2，随 #fab 微光粒退役）');
}

/* ============================ R5 语法参考大弹窗 ============================ */
console.log('\n--- R5 语法参考弹窗加大 ---');
{
  const i = R.indexOf('function showSyntaxHelp()');
  const seg = R.slice(i, i + 1400);
  ok(/size: 'l'/.test(seg), 'showSyntaxHelp 改走 size: \'l\'（800px 大档）');
  ok(!/wide: true/.test(seg), 'showSyntaxHelp 内已无 wide: true（560px 窄档）');
}
ok(/\.modal\.wide \{/.test(S) && /\.modal--l \{/.test(S), 'wide 本体保留（同步/图床设置共用，未被波及）');

/* ============================ M5-a ★ 反向钉：#fab 已退役 ============================ */
console.log('\n--- M5-a 反向钉：#fab 悬浮球退役（DOM / CSS / JS 三处零残留） ---');
ok(!/const FAB_ACTIONS/.test(R), 'M5-a R1 renderer.js 无 FAB_ACTIONS 残留');
ok(!/function initFab|initFab\(\)/.test(R), 'M5-a R2 renderer.js 无 initFab 残留');
ok(!/fabPlaceItems|fabRingCenter|syncFabItems|openFab|closeFab|toggleFab/.test(R), 'M5-a R3 renderer.js 无 FAB 函数残留');
ok(!/fabEl|fabBallEl|fabMenuEl|fabMaskEl/.test(R), 'M5-a R4 renderer.js 无 FAB 句柄残留');
ok(H.indexOf('id="fab"') < 0 && H.indexOf('fab-ball') < 0 && H.indexOf('fab-menu') < 0, 'M5-a R5 index.html 无 #fab 子树');
ok(!/\.fab-ball|\.fab-item|#fab\b|#fab-menu|#fab-mask/.test(S), 'M5-a R6 styles.css 无 .fab-* / #fab* 残留');
ok(H.indexOf('id="sidebar-hotzone"') >= 0 && H.indexOf('id="topbar-hotzone"') >= 0, 'M5-a R7 ★ .edge-hotzone 两条未被误删');
ok(typeof todayISOStr !== 'undefined' || /const todayISOStr/.test(R), 'M5-a R8 ★ todayISOStr 未随 FAB 段被删');

/* ============================ v3.0 外壳批次 REQ-S02：文件夹行三态可见 ============================ */
console.log('\n--- v3.0 外壳批次 REQ-S02：文件夹「像不可选中」修复（DOM 态 + CSS 三态） ---');
{
  // ① DOM：renderNodes 必须把「已展开」写进 data-open（此前展开态只在 caret 字形上，整行零反馈）
  ok(/row\.dataset\.open\s*=\s*\(expanded\.has\(node\.rel\)\s*\|\|\s*kw\)\s*\?\s*'1'\s*:\s*'0'/.test(R),
    'S02-1 ★ renderNodes 给文件夹行写 row.dataset.open（展开态进 DOM）');
  ok(/if \(node\.kind === 'dir'\) row\.dataset\.open/.test(R),
    'S02-2 ★ data-open 只写在文件夹行（文件行不受影响）');
  // ② CSS：文件夹行 hover 与文件行**同一组变量**（req ②「不得弱化」）
  ok(/\.node:hover \{ background: var\(--accent-soft\); \}/.test(S),
    'S02-3 ★ .node:hover 用 var(--accent-soft)（文件夹行与文件行同一组变量）');
  // ③ CSS：展开态选择器存在且走变量表
  ok(/\.node\.dir\[data-open="1"\]/.test(S), 'S02-4 ★ CSS 承接 .node.dir[data-open="1"] 展开态');
  {
    const i = S.indexOf('.node.dir[data-open="1"] {');
    const seg = i < 0 ? '' : S.slice(i, S.indexOf('}', i) + 1);
    ok(seg.indexOf('var(--accent-soft)') >= 0 && seg.indexOf('var(--accent)') >= 0,
      'S02-5 ★ 展开态色值全走变量（--accent-soft / --accent），无硬编码');
    ok(!/#[0-9a-fA-F]{3,8}\b/.test(seg) && !/rgba?\(/.test(seg),
      'S02-6 ★ 反向钉：展开态块内零字面色值（02 §5.2 禁硬编码）');
  }
  // ④ CSS：active（当前库/聚焦）覆盖 open，且不靠 !important
  ok(/\.node\.dir\.active,\s*\n?\.node\.dir\.active:hover/.test(S),
    'S02-7 ★ 文件夹 active 态显式定义（含 :hover 变体，防 hover 把它盖回浅底）');
  ok(!/\.node\.dir[^{]*\{[^}]*!important/.test(S), 'S02-8 ★ 反向钉：文件夹态样式零 !important（优先级靠顺序）');
  // ⑤ 有牙：删掉 data-open 写入 → S02-1 红；CSS 展开态色值改字面色 → S02-6 红
  hasTeeth('S02 文件夹展开态进 DOM',
    (src) => /row\.dataset\.open\s*=\s*\(expanded\.has\(node\.rel\)\s*\|\|\s*kw\)\s*\?\s*'1'\s*:\s*'0'/.test(src),
    R, R.replace("row.dataset.open = (expanded.has(node.rel) || kw) ? '1' : '0';", ''));
  hasTeeth('S02 展开态零字面色值',
    (src) => {
      const i = src.indexOf('.node.dir[data-open="1"] {');
      const seg = i < 0 ? '' : src.slice(i, src.indexOf('}', i) + 1);
      return seg.length > 0 && !/#[0-9a-fA-F]{3,8}\b/.test(seg) && !/rgba?\(/.test(seg);
    },
    S, S.replace('.node.dir[data-open="1"] {\n  background: var(--accent-soft);',
      '.node.dir[data-open="1"] {\n  background: #e7dccb;'));
}

/* ============================ v3.0 外壳批次 REQ-S03：文件夹/文件标签类型区分 ============================ */
console.log('\n--- v3.0 外壳批次 REQ-S03：标签类型 + 交互双层区分 ---');
{
  // ① 文件夹：图形标记（此前全仓无 folder 图标，只有 10px caret 箭头）
  ok(/di\.className = 'dir-mark'/.test(R) && /row\.insertBefore\(di, caret\)/.test(R),
    'S03-1 ★ 文件夹行插入 .dir-mark 图形标记（位于 caret 之前）');
  ok(/\.dir-mark \{/.test(S), 'S03-2 ★ CSS .dir-mark 已定义');
  // ② 文件：后缀类型徽标（零额外 IO，只看 node.name）
  ok(/function fileExtBadge\(/.test(R), 'S03-3 ★ fileExtBadge() 已定义（后缀 → 徽标文案，纯本地零 IO）');
  ok(/const TREE_BADGE_EXT = \{/.test(R), 'S03-4 ★ 后缀映射表 TREE_BADGE_EXT 单一真源');
  ok(/b\.className = 'node-ext' \+ \(node\.binary \? ' ro' : ''\)/.test(R),
    'S03-5 ★ 文件行挂 .node-ext 徽标，只读文件加 .ro 档');
  ok(/\.node-ext \{/.test(S) && /\.node-ext\.ro \{/.test(S), 'S03-6 ★ CSS .node-ext / .node-ext.ro 已定义');
  // ③ md 主力格式不挂徽标（否则每行都是 MD = 噪声）
  {
    const i = R.indexOf('function fileExtBadge(');
    const seg = R.slice(i, R.indexOf('/* V3_S03_EXT_BADGE_END */', i));
    ok(/ext === 'md' \|\| ext === 'markdown'/.test(seg) && /return '';/.test(seg),
      'S03-7 ★ md / markdown 返回空串（不挂徽标，保持纯 md 目录树清爽）');
  }
  // ④ 交互层：文件夹 click = 展开/收起，文件 click = 打开（既有实现，反向钉住别被改坏）
  //   ★ 切成**整个函数体**，不写死 4200 字符窗口：窗口式切片在函数体增长时会把断言
  //     挤出窗口，症状是「我没动这块代码，它却红了」（S-1 加注释时实测踩到：偏移 4200→4336）。
  {
    const i = R.indexOf('function renderNodes(');
    const end = i < 0 ? -1 : R.indexOf('\nfunction ', i + 10);
    const seg = (i >= 0) ? R.slice(i, end > i ? end : R.length) : '';
    ok(seg.length > 0, 'S03-8 前置：切到 renderNodes 整个函数体', 'len=' + seg.length);
    ok(/row\.addEventListener\('click', \(\) => openFile\(node\.rel\)\)/.test(seg),
      'S03-8 ★ 文件行 click = openFile（打开文档）');
    ok(/expanded\.has\(node\.rel\)\) expanded\.delete\(node\.rel\);/.test(seg),
      'S03-9 ★ 文件夹行 click = 切换展开态（不打开文档）');
  }
  // ⑤ 右键首项不同：文件夹分支无「打开」，有「打开文件夹位置」
  ok(R.indexOf("addCtxItem('打开', () => openFile(node.rel));") > R.indexOf("} else if (node.kind === 'dir') {"),
    'S03-10 ★ 反向钉：「打开」项只在文件分支（文件夹分支不出现）');
  // ⑦ S-1 整改：文件夹标记用 icons.js 的 folder 图标，不用 emoji
  //   ★ 判据钉**代码**不钉注释（注释里为了让后人看懂会提到 emoji 字样）：
  //     ① 标记区内 iconSvg('folder') 存在
  //     ② 标记区**代码**内零 emoji 字面量赋值（textContent = '<emoji>'）
  //     ③ icons.js 真有 'folder' 这个键（否则 iconSvg 会静默回落 dot，图形一样是错的）
  {
    const i = R.indexOf('/* V3_S03_TYPE_MARK_BEGIN */');
    const j = i < 0 ? -1 : R.indexOf('/* V3_S03_TYPE_MARK_END */', i);
    const seg = (i >= 0 && j > i) ? R.slice(i, j) : '';
    const segCode = seg.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    ok(/iconSvg\('folder'/.test(segCode),
      'S03-11 ★★ 文件夹标记走 iconSvg(\'folder\')（跨平台同形、跟随 currentColor）');
    ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(segCode),
      'S03-12 ★★ 标记区**代码**内零 emoji（emoji 不吃 currentColor，active 反色会割裂）');
    const ICONS = rd('icons.js');
    ok(/^\s*'folder':/m.test(ICONS),
      'S03-13 ★ icons.js 真注册了 folder 路径（缺键时 iconSvg 静默回落 dot = 图形错但不报错）');
    ok(/\.dir-mark svg \{/.test(S) && /\.node\.dir\.active \.dir-mark svg/.test(S),
      'S03-14 ★ CSS 给 .dir-mark svg 定尺寸 + active 反色继承（否则 active 行图标不反色）');
  }
  // ⑧ S-1 返工：两行前置链必须对称（静态可抓「结构不对称」的那条判据）
  //   ★ 上一版为什么门禁全绿却错位 18px：S03-1/11 只查「文件夹分支有 dir-mark」，
  //     而错位来自「文件分支**没有**」。存在性断言挡不住结构不对称。
  //     .node 是 flex + gap:4，前置链长度就是名字的起点 → 两链不等长 = 必然错位。
  {
    const i = R.indexOf('/* V3_S03_TYPE_MARK_BEGIN */');
    const j = i < 0 ? -1 : R.indexOf('/* V3_S03_TYPE_MARK_END */', i);
    const zone = (i >= 0 && j > i) ? R.slice(i, j) : '';
    const zc = zone.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    // 两个分支各自「在 caret 之前插入过什么」：统计 insertBefore(<x>, caret)
    const dirIns = /insertBefore\(\s*di\s*,\s*caret\s*\)/.test(zc);
    const fileIns = /insertBefore\(\s*fi\s*,\s*caret\s*\)/.test(zc);
    ok(dirIns && fileIns,
      '★★★ S03-15 dir 分支与 file 分支**都**在 caret 之前插入行首图形（缺一边 = 名字错位 16+4=20px）',
      'dir=' + dirIns + ' file=' + fileIns);
    // 两枚图形必须同 class（否则尺寸不同 → 仍错位）
    const sameClass = (zc.match(/className = 'dir-mark'/g) || []).length >= 2;
    ok(sameClass, '★★ S03-16 两枚行首图形共用同一个 class（尺寸相同才可能对齐）',
      'n=' + (zc.match(/className = 'dir-mark'/g) || []).length);
    // 两枚图形的 iconSvg 尺寸必须显式相同（写成常量，禁止一边 13 一边 15）
    const sizes = (zc.match(/iconSvg\('(?:folder|file)',\s*(\d+)\)/g) || []);
    const nums = sizes.map((s) => Number((s.match(/,\s*(\d+)\)/) || [])[1]));
    ok(nums.length === 2 && nums[0] === nums[1] && nums[0] > 0,
      '★★ S03-17 folder / file 图标尺寸显式相同（一边 13 一边 15 也会错位）',
      'sizes=' + JSON.stringify(nums));
    // 文件行图标必须真的画出来（守卫范式与既有 19458/19818 一致）
    ok(/fi\.innerHTML = \(typeof iconSvg === 'function'\) \? iconSvg\('file'/.test(zc),
      '★ S03-18 文件行图标走 iconSvg(\'file\')（icons.js 现成图形，零新造）');
    const ICONS2 = rd('icons.js');
    ok(/^\s*'file':/m.test(ICONS2),
      '★ S03-19 icons.js 真注册了 file 路径（缺键会静默回落 dot → 两行图形变得一样）');
    // caret 居中（消除三字形宽度差导致的横向抖动）
    ok(/\.node \.caret \{[^}]*text-align:\s*center/.test(S),
      '★ S03-20 .node .caret 加 text-align:center（·/▸/▾ 三字形宽度不同，不居中会抖）');
  }
  // ⑥ 有牙：md 也挂徽标 → S03-7 红；文件夹不再插 dir-mark → S03-1 红
  hasTeeth('S03 md 不挂徽标',
    (src) => {
      const i = src.indexOf('function fileExtBadge(');
      const seg = i < 0 ? '' : src.slice(i, src.indexOf('/* V3_S03_EXT_BADGE_END */', i));
      return /ext === 'md' \|\| ext === 'markdown'/.test(seg) && /return '';/.test(seg);
    },
    R, R.replace("if (ext === 'md' || ext === 'markdown') return '';", ''));
  hasTeeth('S03 文件夹图形标记',
    (src) => /row\.insertBefore\(di, caret\)/.test(src),
    R, R.replace('row.insertBefore(di, caret);', 'row.appendChild(di);'));
  // S-1 牙：图标换回 emoji 字面量 → 「零 emoji」翻红。
  //   ★ 变异限定在标记区内 + 判据只看代码（注释里有 emoji 字样不算违规），
  //     否则注释一写就被蹭成恒红/恒绿。
  const markZone = (src) => {
    const i = String(src == null ? '' : src).indexOf('/* V3_S03_TYPE_MARK_BEGIN */');
    const j = i < 0 ? -1 : String(src).indexOf('/* V3_S03_TYPE_MARK_END */', i);
    return (i >= 0 && j > i) ? String(src).slice(i, j) : '';
  };
  const markCode = (src) => markZone(src).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  hasTeeth('S03 文件夹图标不用 emoji',
    (src) => /iconSvg\('folder'/.test(markCode(src)) && !/[\u{1F300}-\u{1FAFF}]/u.test(markCode(src)),
    R, (() => {
      const seg = markZone(R);
      return R.replace(seg, seg.split("iconSvg('folder', 15)").join("'\\u{1F4C1}'"));
    })());
  // S-1 返工牙：删掉文件分支的 insertBefore → 「两分支都插」必红。
  //   ★ 变异限在标记区内：文件夹分支有同款 insertBefore(di, caret)，全局替换会把它也改掉
  //     → 两分支同时缺失 → 判据仍可能不变，牙形同虚设。
  hasTeeth('S03 文件行也插行首图形',
    (src) => /insertBefore\(\s*fi\s*,\s*caret\s*\)/.test(markCode(src)),
    R, (() => {
      const seg = markZone(R);
      return R.replace(seg, seg.split('row.insertBefore(fi, caret);').join(''));
    })());
  // S-1 返工牙：把 file 图标尺寸改成与 folder 不同 → 「尺寸相同」必红
  hasTeeth('S03 两枚图标尺寸相同',
    (src) => {
      const z = markCode(src);
      const sizes = (z.match(/iconSvg\('(?:folder|file)',\s*(\d+)\)/g) || [])
        .map((s) => Number((s.match(/,\s*(\d+)\)/) || [])[1]));
      return sizes.length === 2 && sizes[0] === sizes[1];
    },
    R, (() => {
      const seg = markZone(R);
      return R.replace(seg, seg.split("iconSvg('file', 15)").join("iconSvg('file', 13)"));
    })());
}

console.log('\n==================================================================');
console.log('断言：' + pass + ' 通过 / ' + fail + ' 失败');
console.log(fail === 0 ? '结果：ALL PASS' : '结果：FAIL');
process.exit(fail === 0 ? 0 : 1);
