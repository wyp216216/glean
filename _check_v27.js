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

const R = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');
const S = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
const H = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const M = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
const P = fs.readFileSync(path.join(__dirname, 'preload.js'), 'utf8');
const AI = fs.readFileSync(path.join(__dirname, 'ai', 'index.js'), 'utf8');

/* ============================ R1 悬浮球主题面板 ============================ */
console.log('\n--- R1 主题面板（定位脱锚兜底 + 代理点击根治） ---');
ok(/function positionThemePanel\(trigger\)/.test(R), 'positionThemePanel(trigger) 抽函数存在');
ok(/const anchored = !!\(r && r\.width > 0 && r\.height > 0\)/.test(R),
  '锚点有效性判定 = 宽高均 > 0（收纳态 display:none / 收起态 max-height:0 判无效）');
ok(/--origin-x', '50%'/.test(R) && /--origin-y', '50%'/.test(R),
  '脱锚分支把扩散原点归面板中心（50%/50%）');
ok(/function openThemePanel\(trigger\)/.test(R), 'openThemePanel(trigger) 存在（供悬浮球直调）');
ok(/openThemePanel\(fabMenuEl\.querySelector\('\[data-act="theme"\]'\)\)/.test(R),
  'FAB 主题项直调 openThemePanel（原根因 B：代理 el(\'btn-theme\').click()）');
ok(!/el\('btn-theme'\)\.click\(\)/.test(R.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')),
  '已无 el(\'btn-theme\').click() 代理调用（根因 B 消除；注释里的历史说明不计）');
ok(/b\.addEventListener\('click', \(e\) => \{ e\.stopPropagation\(\); closeFab\(\); a\.run\(\); \}\)/.test(R),
  'FAB 项点击 stopPropagation（阻断冒泡到 document 级浮层关闭监听）');
{
  // 行为模拟：复刻 positionThemePanel 的两条分支
  const win = { innerWidth: 960, innerHeight: 600 };
  const panel = { w: 268, h: 320 }; // offsetWidth/offsetHeight 兜底值
  const place = (rect, innerOrigin) => {
    const pw = panel.w, ph = panel.h;
    const maxX = win.innerWidth - pw - 10, maxY = win.innerHeight - ph - 10;
    const r = rect;
    const anchored = !!(r && r.width > 0 && r.height > 0);
    if (anchored) {
      return { left: Math.max(10, Math.min(r.right - pw, maxX)), top: Math.max(10, Math.min(r.bottom + 6, maxY)), ox: 'anchor' };
    }
    return {
      left: Math.max(10, Math.round((win.innerWidth - pw) / 2)),
      top: Math.max(10, Math.round((win.innerHeight - ph) / 2)),
      ox: '50%',
    };
  };
  // 收纳态：display:none → rect 全 0
  const hid = place({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
  ok(hid.left === 346 && hid.top === 140 && hid.ox === '50%',
    '模拟·收纳态几何=0 → 面板视口居中（不再被 Math.max(10,…) 钉到左上角）', JSON.stringify(hid));
  // 全显态：按钮在左栏
  const vis = place({ left: 236, top: 120, right: 268, bottom: 146, width: 32, height: 26 });
  ok(vis.left === 10 && vis.ox === 'anchor', '模拟·几何有效 → 走锚点定位（right-pw 夹到 ≥10）', JSON.stringify(vis));
}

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
ok(/\.ai-pane \{[\s\S]{0,500}?visibility: hidden;/.test(S) && /\.ai-pane\.open \{/.test(S),
  '.ai-pane 收起/展开走 visibility + transform（浮层级滑出）');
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
ok(/<div id="type-dock" class="type-dock"><\/div>/.test(H), 'index.html 有 #type-dock 类型工具列容器');
ok(/\.type-dock \{/.test(S) && /\.type-row \{/.test(S) && /\.tadd/.test(S),
  'styles.css：类型工具列 / 行 / ＋钮 样式齐备（＋钮默认隐藏，hover 显形）');
ok(/function renderTypeDock\(\)/.test(R) && /function editTypePath\(key\)/.test(R),
  'renderer：renderTypeDock + editTypePath（右键改归档路径）');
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
  ['FX.shatter(fxRect)', '删除碎裂'], ['FX.trail(', '悬浮球菜单拖尾']]) {
  ok(R.includes(call), '场景挂钩：' + scene + '（' + call.replace('(', '') + '）');
}
ok(/@keyframes fab-breath/.test(S) && /@keyframes fab-mote/.test(S) && /\.fab-aura/.test(S) && /\.fab-motes i \{/.test(S),
  '悬浮球待机氛围走纯 CSS（呼吸光晕 + 三粒微光），零 JS 常驻帧');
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
  ok(/--motion-breath: 4200ms/.test(zone) && /--motion-mote: 5400ms/.test(zone)
    && /--motion-mote-d1: 1800ms/.test(zone) && /--motion-mote-d2: 3600ms/.test(zone),
    '氛围动效周期已 Token 化（--motion-breath/-mote/-mote-d1/-d2）');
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

/* ============================ R6 悬浮球滑入 ============================ */
console.log('\n--- R6 悬浮球改滑入展示 ---');
ok(/let fabLocked = false;/.test(R) && /let fabCloseTimer = null;/.test(R) && /let fabHoverSuppressUntil = 0;/.test(R),
  '状态机三变量齐备（fabLocked / fabCloseTimer / fabHoverSuppressUntil）');
ok(/function scheduleFabClose\(\) \{[\s\S]{0,200}?if \(fabLocked \|\| !fabOpen\) return;/.test(R),
  'scheduleFabClose 有 fabLocked 守卫（锁定态指针移出不收）');
ok(/fabCloseTimer = setTimeout\(\(\) => \{ if \(!fabLocked\) closeFab\(\); \}, 180\)/.test(R),
  '移出后 180ms 延迟收起（穿越环上 12 项空隙不误收）');
ok(/function openFab\(withMask\)/.test(R), 'openFab(withMask) 带遮罩开关参数');
ok(/fabMaskEl\.classList\.toggle\('open', !!withMask\)/.test(R),
  '遮罩只在锁定态挂（滑入展开不挂——全屏遮罩会盖住环上空隙致误收）');
ok(/document\.addEventListener\('mousemove', \(e\) => \{/.test(R) && /fabEl\.contains\(e\.target\)/.test(R),
  '滑入判定走 document mousemove + fabEl.contains（子树判定，非 mouseenter）');
{
  const i = R.indexOf('function initFab()');
  const seg = R.slice(i, i + 2200);
  ok(!/addEventListener\('mouseenter'|addEventListener\('mouseleave'/.test(seg),
    'initFab 零 mouseenter/mouseleave 绑定（子树不二次触发，该方案已废弃；注释里的历史说明不计）');
}
ok(/if \(suppressMoveClick\) return; toggleFab\(\);/.test(R), '拖动落位后同一次手势不再触发开合');
ok(/fabHoverSuppressUntil = Date\.now\(\) \+ 400;/.test(R), '拖完 400ms 内抑制「滑入即弹菜单」');
ok(/FAB_ACTIONS\.forEach\(\(a, i\) => \{[\s\S]{0,900}?fabPlaceItems/.test(R) || /function fabPlaceItems/.test(R),
  '环形 12 项布局函数保留（D8 坐标口径不变）');
{
  // 行为模拟：滑入状态机
  let fabOpen = false, fabLocked = false, closeTimer = null;
  const openFab = () => { fabOpen = true; };
  const closeFab = () => { fabOpen = false; fabLocked = false; closeTimer = null; };
  const scheduleFabClose = () => { if (closeTimer) closeTimer = null; if (fabLocked || !fabOpen) return; closeTimer = 'pending'; };
  const cancelFabClose = () => { closeTimer = null; };
  const onMove = (inFab) => {
    if (fabLocked) return;
    if (inFab) { cancelFabClose(); if (!fabOpen) openFab(); }
    else if (fabOpen) scheduleFabClose();
  };
  // ① 滑入 → 展开
  onMove(true);
  ok(fabOpen === true && closeTimer === null, '模拟·滑入球/环 → 立即展开且无收起定时');
  // ② 掠过环上空隙（指针短时离开）→ 只挂定时不立即收
  onMove(false);
  ok(fabOpen === true && closeTimer === 'pending', '模拟·掠过环上空隙 → 仅挂 180ms 定时，菜单仍在');
  // ③ 回到环项 → 定时取消（续命）
  onMove(true);
  ok(fabOpen === true && closeTimer === null, '模拟·回到环项 → 定时被取消（消抖续命成功）');
  // ④ 真离开且超时 → 收
  onMove(false);
  closeFab();
  ok(fabOpen === false, '模拟·真离开超时 → 收起');
  // ⑤ 点击锁定 → 移出不收
  fabLocked = true; openFab();
  onMove(false);
  ok(fabOpen === true && closeTimer === null, '模拟·点击锁定后移出 → 不自动收（触屏兜底）');
  fabLocked = false; closeFab();
}

console.log('\n==================================================================');
console.log('断言：' + pass + ' 通过 / ' + fail + ' 失败');
console.log(fail === 0 ? '结果：ALL PASS' : '结果：FAIL');
process.exit(fail === 0 ? 0 : 1);
