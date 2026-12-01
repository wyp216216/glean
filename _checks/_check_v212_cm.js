/* ============================================================================
 * _check_v212_cm.js —— v2.12 前端专项核验（编辑器内核 CodeMirror 5 + Ctrl+F 改向）
 *
 * 命名说明：同目录已有 `_check_v212.js`，属**主进程**工作流（三层文件式模板 + AI 文档模板，
 *   实施人：后端老陈）。本前端工作流（编辑器内核 / 键位改向）另起一名，避免覆盖他人门禁。
 *
 * 覆盖（docs/v2.12/v2.12 需求差距分析与方案.md 需求 1 / 4）：
 *   ① CodeMirror 5 单文件**随包**（禁 CDN）：文件在场 + index.html 里全部走 lib/codemirror/ 相对路径
 *   ② 编辑器内核替换：`<textarea id="editor">` 下线，#editor 降级为 div + CM 挂载容器；
 *      且 textarea 同形代理接口（value / selectionStart / selectionEnd / scrollTop / clientHeight / focus）在场
 *   ③ 键位让渡：CM 的 extraKeys 把与全局冲突的默认键（Ctrl-F / Ctrl-G / Shift-Ctrl-G / Shift-Ctrl-F /
 *      Shift-Ctrl-R / Shift-Ctrl-Z）显式解绑为 false；Tab 由本块自实现
 *   ④ 键位改向：Ctrl+F=文档内查找 / Ctrl+Shift+F=全库搜索 / Ctrl+Shift+Z=无干扰（且旧绑定已移除）
 *   ⑤ 查找条能力全集：命中高亮 markText / n-m 计数 / 三开关 / 替换·全部替换 / Esc 关闭
 *   ⑥ 零新增 npm 依赖（package.json dependencies/devDependencies 无 codemirror，无打包器）
 *   ⑦ 有牙自证（每条否定断言：原样 PASS、变异必须 FAIL）
 *   ⑧ 行为级：抽出 buildFindRegex 真跑「字面量转义 / 大小写 / 全词 / 正则 / 非法正则」三开关语义
 *
 * 纪律（DEV-NOTES #2/#3/#8）：
 *   · 纯 Node 可跑，不启 GUI
 *   · 断言锚点先剥注释（HTML 注释 / JS 行注释块注释），防注释毒化
 *   · 断言值独立推导，不回读被测实现
 *   · 收尾显式 process.exit
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const stripC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');
const stripJs = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const stripHtmlC = (s) => String(s == null ? '' : s).replace(/<!--[\s\S]*?-->/g, '');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
// 有牙自证：同一判定在原样输入上必须过、在变异输入上必须挂
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
// 取「下一个顶格（2 空格缩进）if」之前的整段 —— 用于切出 keydown 里的单个分支
function kdBranch(src, needle) {
  const i = src.indexOf(needle);
  if (i < 0) return '';
  const j = src.indexOf('\n  if (', i + needle.length);
  return src.slice(i, j < 0 ? src.length : j);
}
function sliceBetween(s, a, b) {
  const i = s.indexOf(a);
  if (i < 0) return '';
  const j = b ? s.indexOf(b, i + a.length) : -1;
  return s.slice(i, j < 0 ? s.length : j);
}
// 从 renderer.js 里抽出 SHORTCUTS 数组并求值（纯数据字面量，eval 安全）——独立推导，不回读实现
function extractShortcuts(src) {
  const i = src.indexOf('const SHORTCUTS = [');
  if (i < 0) return [];
  const j = src.indexOf('];', i);
  if (j < 0) return [];
  return new Function(src.slice(i, j + 2) + '\nreturn SHORTCUTS;')();
}

const R = readSrc('renderer.js');
const HTML = readSrc('index.html');
const CSS = readSrc('styles.css');
const PKG = JSON.parse(readSrc('package.json'));
const CMJS = readSrc(path.join('lib', 'codemirror', 'lib', 'codemirror.js'));
const Rs = stripJs(R);
const Hh = stripHtmlC(HTML);

(async () => {
  console.log('v2.12 前端核验：编辑器内核 CodeMirror 5 + Ctrl+F 改向');
  console.log('='.repeat(66));

  /* ======================= 一、CodeMirror 5 单文件随包 ======================= */
  section('一、CodeMirror 5 单文件随包（禁 CDN）');
  // 只保留运行时真正被引用的文件（被剔除的 4 个未接线 addon 不许回流，见下方专项断言）
  const CM_FILES = [
    'lib/codemirror/lib/codemirror.js',
    'lib/codemirror/lib/codemirror.css',
    'lib/codemirror/addon/edit/closebrackets.js',
    'lib/codemirror/addon/edit/matchbrackets.js',
    'lib/codemirror/addon/display/placeholder.js',
    'lib/codemirror/mode/xml/xml.js',
    'lib/codemirror/mode/javascript/javascript.js',
    'lib/codemirror/mode/markdown/markdown.js',
  ];
  const CM_REMOVED = [
    'lib/codemirror/addon/search/search.js',
    'lib/codemirror/addon/search/searchcursor.js',
    'lib/codemirror/addon/dialog/dialog.js',
    'lib/codemirror/addon/dialog/dialog.css',
  ];
  for (const f of CM_FILES) {
    const abs = path.join(ROOT, f);
    const exists = fs.existsSync(abs);
    ok(exists && fs.statSync(abs).size > 200, '随包文件在场且非空：' + f,
      exists ? fs.statSync(abs).size + 'B' : 'MISSING');
  }
  ok(/CodeMirror\.version = "5\.65\.16"/.test(CMJS), '随包版本为 5.65.16（独立推导：从库源码读 version 串）');
  ok(/typeof exports === 'object'/.test(CMJS) && /define\.amd/.test(CMJS),
    'lib/codemirror.js 为 UMD 单文件（无打包器可直接 <script> 引入）');
  ok(PKG.build.files.includes('lib/codemirror/**'), 'package.json build.files 含 lib/codemirror/**（模块随包）');
  ok(PKG.build.files.includes('lib/markmap/**') && PKG.build.files.includes('lib/echarts/**'),
    '既有 lib/markmap/** 与 lib/echarts/** 白名单未被破坏');
  // index.html：所有 src/href 必须本地相对路径（CSP default-src 'self' 禁止外链）
  const attrUrls = (HTML.match(/(?:src|href)\s*=\s*"([^"]*)"/g) || []);
  const remote = attrUrls.filter((a) => /https?:\/\//.test(a));
  ok(attrUrls.length > 0 && remote.length === 0, 'index.html 所有 src/href 均为本地相对路径（无 CDN 外链）',
    remote.length ? remote.join(' ') : attrUrls.length + ' 个属性');
  // index.html 引入的 CM 脚本清单必须**恰为**运行时真正被引用的那 7 个（多一个都算「备着」）
  const EXPECT_SCRIPTS = [
    'lib/codemirror/lib/codemirror.js',
    'lib/codemirror/addon/edit/closebrackets.js',
    'lib/codemirror/addon/edit/matchbrackets.js',
    'lib/codemirror/addon/display/placeholder.js',
    'lib/codemirror/mode/xml/xml.js',
    'lib/codemirror/mode/javascript/javascript.js',
    'lib/codemirror/mode/markdown/markdown.js',
  ];
  const cmScripts = (HTML.match(/<script[^>]+src="(lib\/codemirror\/[^"]+)"/g) || [])
    .map((s) => (s.match(/src="([^"]+)"/) || [])[1]);
  ok(cmScripts.length === EXPECT_SCRIPTS.length && EXPECT_SCRIPTS.every((s) => cmScripts.indexOf(s) >= 0),
    'index.html 引入的 CodeMirror 脚本恰为「运行时真正被引用」的 7 个', cmScripts.length + ' 个');
  // 未接线文件必须从 lib/ 与 index.html 双双剔除（不许回流）
  for (const f of CM_REMOVED) {
    ok(!fs.existsSync(path.join(ROOT, f)), '未接线文件已剔除（不在 lib/）：' + f);
    ok(HTML.indexOf(f) < 0, '未接线文件已剔除（不在 index.html 引入清单）：' + f);
  }
  // 保留的 3 个 addon 必须由对应构造参数**真正打开**——有 option 才算「被引用」，不是「备着」
  ok(/autoCloseBrackets: true/.test(Rs) && /matchBrackets: true/.test(Rs)
    && /placeholder: '在此撰写 Markdown…'/.test(Rs),
    '保留的 3 个 addon 各被对应构造参数打开（autoCloseBrackets / matchBrackets / placeholder）');

  /* ======================= 二、引入顺序 ======================= */
  section('二、引入顺序（内核 → 模式 → renderer；样式先 CM 后 styles.css）');
  const posCM = HTML.indexOf('src="lib/codemirror/lib/codemirror.js"');
  const posXml = HTML.indexOf('src="lib/codemirror/mode/xml/xml.js"');
  const posMd = HTML.indexOf('src="lib/codemirror/mode/markdown/markdown.js"');
  const posR = HTML.indexOf('src="renderer.js"');
  ok(posCM >= 0 && posXml > posCM, '内核 lib/codemirror.js 先于 mode/xml');
  ok(posXml > 0 && posMd > posXml, 'mode/xml 先于 mode/markdown（markdown 的 htmlMode = text/html 依赖它）');
  ok(posMd > 0 && posR > posMd, '全部 CodeMirror 脚本先于 renderer.js（initCodeMirror 依赖全局 CodeMirror）');
  const posCssCM = HTML.indexOf('href="lib/codemirror/lib/codemirror.css"');
  const posCss = HTML.indexOf('href="styles.css"');
  ok(posCssCM >= 0 && posCss > 0 && posCssCM < posCss,
    'CodeMirror 样式先于 styles.css（本应用的 .CodeMirror 主题变量覆盖靠后者胜）');

  /* ======================= 三、编辑器内核替换（textarea 下线） ======================= */
  section('三、编辑器内核替换：<textarea id="editor"> 下线 + 同形代理接口');
  ok(/<div id="editor"[^>]*><\/div>/.test(Hh), '#editor 已降级为 div（CM 挂载容器，保留原 id/class）');
  ok(!/<textarea[^>]*id="editor"/.test(Hh), '#editor 不再是 textarea（edit 链已无 textarea 内核）');
  ok(/id="editor" class="hidden"/.test(Hh), '#editor 保留原 class="hidden"（显隐规则零改动）');
  ok(/window\.CodeMirror\(editorEl, \{/.test(Rs), 'initCodeMirror 把 CM 实例挂进 editorEl');
  ok(/function initCodeMirror\(/.test(Rs) && /initCodeMirror\(\);/.test(Rs), 'initCodeMirror 定义并调用');
  // textarea 同形代理（对外口径不变，既有全链路与门禁断言零改）
  for (const prop of ['value', 'selectionStart', 'selectionEnd', 'scrollTop', 'scrollHeight', 'clientHeight', 'focus']) {
    ok(new RegExp("Object\\.defineProperty\\(editorEl, '" + prop + "'").test(Rs),
      'textarea 同形代理接口：editorEl.' + prop);
  }
  ok(/editorEl\.innerHTML = ''/.test(Rs), 'initCodeMirror 先清空容器再挂载（幂等）');
  ok(/cm\.on\('change', \(\) => \{/.test(Rs) && /editorEl\.dispatchEvent\(new Event\('input', \{ bubbles: true \}\)\)/.test(Rs),
    'change→input 桥在场（既有 input 链路继续走同一条路径）');
  ok(/cm\.on\('scroll', \(\) => \{/.test(Rs) && /editorEl\.dispatchEvent\(new Event\('scroll'\)\)/.test(Rs),
    'scroll→容器 scroll 事件桥在场（预览同频 / 滚动记忆）');
  ok(/if \(cmSilent\) return;/.test(Rs), 'cmSilent 抑制闸（程序化写入不误标脏，等价旧 textarea 赋值不发 input）');
  ok(/new ResizeObserver\(/.test(Rs) && /cm\.refresh\(\)/.test(Rs), 'ResizeObserver + refresh 兜住容器尺寸变化');
  // 关键旧锚点未误伤（_check_v27 / _check_v28 / _probe_v29_view 依赖）
  ok(/editorEl\.value = currentRaw;/.test(Rs), '保留 editorEl.value = currentRaw（_check_v28 锚点）');
  ok(/editorEl\.clientHeight <= 0/.test(Rs), '保留 editorEl.clientHeight <= 0（滚动恢复判定锚点）');
  ok(/function insertText\(text, opts\) \{[\s\S]{0,1400}?cm\.replaceRange\(/.test(Rs),
    'insertText 已改走 CM 区间替换');
  ok(/function wrapSelection\(token\) \{[\s\S]{0,400}?cm\.replaceRange\(/.test(Rs),
    'wrapSelection 已改走 CM 区间替换');
  ok(/function aiWriteEditor\([\s\S]{0,600}?cm\./i.test(Rs), 'aiWriteEditor 已改走 CM API');

  /* ======================= 四、键位让渡（CM 不抢全局键） ======================= */
  section('四、键位让渡：CM extraKeys 显式解绑冲突键');
  ok(/extraKeys: \{/.test(Rs), 'initCodeMirror 声明 extraKeys（键位让渡集中在一处）');
  for (const k of ['Ctrl-F', 'Shift-Ctrl-F', 'Ctrl-G', 'Shift-Ctrl-G', 'Shift-Ctrl-R', 'Shift-Ctrl-Z', 'Shift-Tab']) {
    ok(new RegExp("'" + k + "': false").test(Rs), 'CM 显式解绑「' + k + '」（false → 不 preventDefault/不截流，事件继续冒泡）');
  }
  ok(/Tab: function \(c\) \{ c\.replaceSelection\('  '\); \}/.test(Rs),
    'CM Tab 自实现（插两空格 / 替换选区 / 走 CM 撤销栈，与旧 textarea 行为等价）');
  // 独立推导：CM 默认键图确实绑定了这些键 —— 否则「解绑」无意义（有牙）
  ok(/"Ctrl-F": "find"/.test(CMJS) && /"Ctrl-G": "findNext"/.test(CMJS)
    && /"Shift-Ctrl-F": "replace"/.test(CMJS) && /"Shift-Ctrl-R": "replaceAll"/.test(CMJS)
    && /"Shift-Ctrl-Z": "redo"/.test(CMJS) && /"Shift-Tab": "indentAuto"/.test(CMJS),
    '独立核验：CM pcDefault/basic 默认确实绑定 Ctrl-F/G/Shift-Ctrl-F/R/Z 与 Shift-Tab（解绑是必需项，非装饰）');

  /* ======================= 五、键位改向（Ctrl+F / Ctrl+Shift+F / Ctrl+Shift+Z） ======================= */
  section('五、键位改向：Ctrl+F=文档内查找 / Ctrl+Shift+F=全库搜索 / Ctrl+Shift+Z=无干扰');
  const bSF = kdBranch(Rs, "if (mod && e.shiftKey && e.key.toLowerCase() === 'f')");
  const bZ = kdBranch(Rs, "if (mod && e.shiftKey && e.key.toLowerCase() === 'z')");
  const bF = kdBranch(Rs, "if (mod && e.key.toLowerCase() === 'f')");
  // v2.18 M2（迁移项）：Ctrl+Shift+F 全库搜索**面板化** —— 分支落点由「聚焦/全选侧栏搜索框 #search」
  //   改「gotoSearchTab()：切到 search 标签 + 聚焦 #search-pane 输入框」。断言随实现搬家（重基线原则②）。
  //   ★ #search 的 DOM 位置/id 未动（_probe_v216_cmdpalette.js:150-152 焦点锚仍成立），仅行为指向迁移。
  ok(bSF.length > 0 && /gotoSearchTab\(\)/.test(bSF),
    'Ctrl+Shift+F → gotoSearchTab（切到搜索标签 + 聚焦 #search-pane；v2.18 M2 面板化迁移）');
  ok(bSF.length > 0 && !/toggleZen/.test(bSF), 'Ctrl+Shift+F 分支已不再触发无干扰（旧绑定移除）');
  ok(bZ.length > 0 && /toggleZen\(\)/.test(bZ), 'Ctrl+Shift+Z → toggleZen（无干扰新键位）');
  ok(bZ.length > 0 && !/ensureSideToolsOpen/.test(bZ), 'Ctrl+Shift+Z 不兼做全库搜索（职责单一）');
  ok(bF.length > 0 && /openFindBar\(\)/.test(bF), 'Ctrl+F → openFindBar（文档内查找）');
  ok(bF.length > 0 && /await requestMode\('edit'\)/.test(bF) && /if \(!isWritable\(\)\)/.test(bF),
    'Ctrl+F 阅读态**自动切编辑态**（§C1：await requestMode(\'edit\')，非「弹提示等用户再按 Ctrl+E」）');
  ok(bF.length > 0 && !/ensureSideToolsOpen/.test(bF), 'Ctrl+F 分支不再回落到侧栏搜索（同键单一心智）');
  ok(/function openFindBar\([\s\S]{0,900}?findInputEl\.focus\(\);[\s\S]{0,40}?findInputEl\.select\(\);/.test(Rs),
    'openFindBar 把焦点落到查找输入框（自动切编辑后焦点不停留在编辑器，键盘可达）');
  // 优先级：Shift+F 必须判在无 shift 的 Ctrl+F 之前
  const pSF = R.indexOf("e.shiftKey && e.key.toLowerCase() === 'f'");
  const pF = R.indexOf("if (mod && e.key.toLowerCase() === 'f')");
  ok(pSF >= 0 && pF > 0 && pSF < pF, '键位判定顺序：Ctrl+Shift+F 先于 Ctrl+F（否则被无 shift 分支抢走）');
  // 快捷键一览：单一数据源同步改向
  const SH = extractShortcuts(R);
  const flatSh = SH.reduce((a, g) => a.concat(g.items.map((it) => ({ g: g.group, k: it.keys.join('+'), l: it.label }))), []);
  ok(flatSh.some((x) => x.k === 'Ctrl+F' && /文档内查找/.test(x.l)), '快捷键面板：Ctrl+F = 文档内查找（编辑组）');
  ok(flatSh.some((x) => x.k === 'Ctrl+Shift+F' && /全库搜索/.test(x.l)), '快捷键面板：Ctrl+Shift+F = 全库搜索（视图组）');
  ok(flatSh.some((x) => x.k === 'Ctrl+Shift+Z' && /无干扰/.test(x.l)), '快捷键面板：Ctrl+Shift+Z = 无干扰模式（视图组）');
  ok(!flatSh.some((x) => x.k === 'Ctrl+Shift+F' && /无干扰/.test(x.l)), '快捷键面板：Ctrl+Shift+F 已不再标为无干扰');
  ok(!flatSh.some((x) => x.k === 'Ctrl+F' && /搜索文档/.test(x.l)), '快捷键面板：Ctrl+F 已不再标为「搜索文档」');
  // 按钮 tooltip
  ok(/id="status-zen" class="icon-btn" title="无干扰模式（Ctrl\+Shift\+Z）"/.test(Hh),
    '状态栏无干扰按钮 tooltip 已改为 Ctrl+Shift+Z');
  ok(/无干扰模式（Ctrl\+Shift\+Z）/.test(Rs) && /退出无干扰模式（Esc \/ Ctrl\+Shift\+Z）/.test(Rs),
    '无干扰按钮 title 同步（syncStatusButtons 两态）');
  ok(/\{ id: 'zen',[\s\S]{0,140}?hint: 'Ctrl\+Shift\+Z'/.test(Rs),
    'v2.16 M5-a：Ctrl+K 命令面板「无干扰」项 hint = Ctrl+Shift+Z（原 FAB 项 title 已随 #fab 退役）');
  ok(/id="zen-exit" title="退出无干扰模式（Esc \/ 再按 Ctrl\+Shift\+Z）"/.test(Hh), '无干扰退出钮 tooltip 含新键位');

  /* ======================= 六、查找条实现（能力全集） ======================= */
  section('六、文档内查找条：#cm-find 容器 + 能力全集');
  ok(/<div id="cm-find" class="cm-find hidden" role="search" aria-label="文档内查找"><\/div>/.test(Hh),
    'index.html 有 #cm-find 容器（role=search 无障碍标注）');
  for (const fn of ['buildFindBar', 'openFindBar', 'closeFindBar', 'runFind', 'scheduleFindRun',
    'findStep', 'findReplaceCurrent', 'findReplaceAll', 'buildFindRegex']) {
    ok(new RegExp('function ' + fn + '\\(').test(Rs), '查找条函数：' + fn + '()');
  }
  ok(/let findOpen = false;/.test(Rs), 'findOpen 状态量在场');
  ok(/findCountEl\.textContent = total \? \(\(findIndex \+ 1\) \+ '\/' \+ total\) : '0\/0';/.test(R),
    'n/m 计数（形如「3/12」，无命中显示 0/0）');
  ok(/markText\(m\.from, m\.to, \{ className: 'cm-find-hit' \}\)/.test(R), '全部命中高亮：markText + .cm-find-hit');
  ok(/markText\(m\.from, m\.to, \{ className: 'cm-find-hit-current' \}\)/.test(R), '当前命中单独高亮：.cm-find-hit-current');
  ok(/findIndex = \(findIndex \+ dir \+ findMatches\.length\) % findMatches\.length/.test(Rs), '上/下一次命中首尾循环');
  ok(/scrollIntoView\(\{ from: m\.from, to: m\.to \}, 60\)/.test(Rs), '定位当前命中：scrollIntoView（带 margin）');
  // 三开关
  ok(/findOpts = \{ caseSensitive: false, wholeWord: false, regex: false \}/.test(Rs), '三开关状态：caseSensitive / wholeWord / regex');
  ok(/if \(!findOpts\.caseSensitive\) flags \+= 'i'/.test(Rs), '区分大小写 → 影响正则 i 旗标');
  ok(/if \(findOpts\.wholeWord\) src = '\\\\b\(\?:' \+ src \+ '\)\\\\b'/.test(Rs), '全词匹配 → 词边界包裹');
  ok(/if \(!findOpts\.regex\) src = src\.replace\(\/\[\.\*\+\?\^\$\{\}\(\)\|\[\\\]\\\\\]\/g, '\\\\\$&'\)/.test(Rs),
    '字面量模式：转义全部正则元字符');
  // 替换
  ok(/cm\.replaceRange\(out, m\.from, m\.to\)/.test(Rs), '替换单处：cm.replaceRange');
  ok(/for \(let i = findMatches\.length - 1; i >= 0; i--\)/.test(Rs), '全部替换：从后往前替换（前替不影响后命中下标）');
  ok(/\$\(\\d\)\/g/.test(Rs), '正则替换支持 $1 反向引用展开');
  // 开关 / 输入 / 关闭的交互
  ok(/findInputEl\.addEventListener\('input', \(\) => \{ findIndex = -1; scheduleFindRun\(50\); \}\)/.test(Rs),
    '输入防抖重算（50ms）');
  ok(/e\.key === 'Enter'\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); findStep\(e\.shiftKey \? -1 : 1\)/.test(Rs),
    'Enter=下一处 / Shift+Enter=上一处');
  ok(/if \(findOpen\) \{ closeFindBar\(\); return; \}/.test(Rs), 'Esc 关闭查找条（document 级统一分支）');
  // v3.1 重基线：cmRefresh 条件随 WYSIWYG 改造变为 `isWritable() && !isWys()`（WYSIWYG 档 CM 隐藏，
  //   无需 refresh；else 分支 closeFindBar(false) 语义不变——收起查找条且不抢焦点）
  ok(/if \(isWritable\(\) && !isWys\(\)\) cmRefresh\(\);[\s\S]{0,40}?else closeFindBar\(false\)/.test(Rs),
    '离开可写档自动收起（且不抢焦点 —— closeFindBar(false)；v3.1 CM refresh 加 !isWys 限定）');
  ok(/if \(findOpen\) scheduleFindRun\(\);/.test(Rs), '文档变化时查找命中联动重算');
  ok(/if \(mt\[0\]\.length === 0\) re\.lastIndex\+\+/.test(Rs), '空匹配防死循环（lastIndex 前进）');
  ok(/findMatches\.length >= FIND_MAX/.test(Rs) && /const FIND_MAX = 3000;/.test(Rs), '命中上限保险阀 FIND_MAX');
  // CSS
  ok(/\.cm-find \{/.test(CSS) && /\.cm-find \.cf-input/.test(CSS) && /\.cm-find \.cf-count/.test(CSS),
    'styles.css 含 .cm-find 面板 / 输入框 / 计数样式');
  ok(/#editor \.cm-find-hit \{/.test(CSS) && /#editor \.cm-find-hit-current \{/.test(CSS),
    'styles.css 含两种命中高亮样式（均在 #editor 作用域内）');
  ok(/\.cm-find button\.cf-toggle\.active/.test(CSS), 'styles.css 含开关「激活」态样式');
  // §15.2.4 浮层动效收口：开走 playOpen / 关走 closeFloat（与本项目其余浮层同款，不自造动画）
  ok(/findBarEl\.classList\.remove\('hidden'\);\s*playOpen\(findBarEl\);/.test(Rs),
    '开启走 playOpen(findBarEl)（§15.2.4 浮层开启动效收口）');
  ok(/closeFloat\(findBarEl\);/.test(Rs), '关闭走 closeFloat(findBarEl)（§15.2.4 统一关闭收口）');

  /* ======================= 七、零新增 npm 依赖 ======================= */
  section('七、零新增 npm 依赖 / 无打包器');
  const DEP = Object.assign({}, PKG.dependencies);
  const DEV = Object.assign({}, PKG.devDependencies);
  ok(!DEP.codemirror && !DEV.codemirror, 'dependencies/devDependencies 均无 codemirror（走 lib/ 随包，不引包）');
  const BUNDLERS = ['vite', 'webpack', 'esbuild', 'rollup', 'parcel', '@swc/core'];
  ok(!BUNDLERS.some((b) => DEP[b] || DEV[b]), '无打包器（vite/webpack/esbuild/rollup/parcel 均不在依赖表）');
  ok(!BUNDLERS.some((b) => new RegExp(b.replace(/[/@]/g, '.?')).test((PKG.scripts || {}).start + (PKG.scripts || {}).dist)),
    'scripts 里也无打包步骤（start=electron . / dist=electron-builder）');

  /* ======================= 八、有牙自证（变异 → 必须 FAIL） ======================= */
  section('八、有牙自证（篡改哪个表达式会让断言 FAIL）');
  hasTeeth('CM 显式解绑 Ctrl-F', (s) => new RegExp("'Ctrl-F': false").test(s),
    Rs, R.replace("'Ctrl-F': false", "'Ctrl-F': 'find'"));
  hasTeeth('index.html 无 CDN 外链', (s) => (s.match(/(?:src|href)\s*=\s*"([^"]*)"/g) || []).every((a) => !/https?:\/\//.test(a)),
    HTML, HTML.replace('src="renderer.js"', 'src="https://cdn.jsdelivr.net/npm/x.js"'));
  hasTeeth('edit 链无 textarea#editor', (s) => !/<textarea[^>]*id="editor"/.test(stripHtmlC(s)),
    HTML, HTML.replace('<div id="editor" class="hidden"></div>', '<textarea id="editor" class="hidden"></textarea>'));
  hasTeeth('build.files 含 lib/codemirror/**', (o) => (o.build.files || []).includes('lib/codemirror/**'),
    PKG, { build: { files: PKG.build.files.filter((x) => x !== 'lib/codemirror/**') } });
  hasTeeth('Ctrl+Shift+F → 全库搜索（面板化落点）',
    (s) => /gotoSearchTab\(\)/.test(kdBranch(s, "if (mod && e.shiftKey && e.key.toLowerCase() === 'f')")),
    Rs, Rs.replace(kdBranch(Rs, "if (mod && e.shiftKey && e.key.toLowerCase() === 'f')"),
      kdBranch(Rs, "if (mod && e.shiftKey && e.key.toLowerCase() === 'f')").replace('gotoSearchTab()', 'toggleZen()')));
  hasTeeth('Ctrl+Shift+Z → 无干扰',
    (s) => /toggleZen\(\)/.test(kdBranch(s, "if (mod && e.shiftKey && e.key.toLowerCase() === 'z')")),
    Rs, Rs.replace(kdBranch(Rs, "if (mod && e.shiftKey && e.key.toLowerCase() === 'z')"),
      kdBranch(Rs, "if (mod && e.shiftKey && e.key.toLowerCase() === 'z')").replace('toggleZen()', 'noopZen()')));
  hasTeeth('Ctrl+F → 文档内查找',
    (s) => /openFindBar\(\)/.test(kdBranch(s, "if (mod && e.key.toLowerCase() === 'f')")),
    Rs, Rs.replace(kdBranch(Rs, "if (mod && e.key.toLowerCase() === 'f')"),
      kdBranch(Rs, "if (mod && e.key.toLowerCase() === 'f')").replace('openFindBar()', 'ensureSideToolsOpen()')));
  hasTeeth('Ctrl+F 阅读态自动切编辑态',
    (s) => /await requestMode\('edit'\)/.test(kdBranch(s, "if (mod && e.key.toLowerCase() === 'f')")),
    Rs, Rs.replace(kdBranch(Rs, "if (mod && e.key.toLowerCase() === 'f')"),
      kdBranch(Rs, "if (mod && e.key.toLowerCase() === 'f')").replace("await requestMode('edit')", "toast('x')")));
  hasTeeth('未接线 addon 未回流 index.html',
    (s) => s.indexOf('lib/codemirror/addon/search/search.js') < 0,
    HTML, HTML.replace('src="lib/codemirror/lib/codemirror.js"', 'src="lib/codemirror/addon/search/search.js"'));
  hasTeeth('保留 addon 必须被构造参数打开',
    (s) => /autoCloseBrackets: true/.test(s) && /matchBrackets: true/.test(s),
    Rs, Rs.replace('autoCloseBrackets: true,', 'autoCloseBrackets: false,'));
  hasTeeth('n/m 计数在场', (s) => /\(findIndex \+ 1\) \+ '\/' \+ total/.test(s),
    R, R.replace("findCountEl.textContent = total ? ((findIndex + 1) + '/' + total) : '0/0';", "findCountEl.textContent = '0/0';"));
  hasTeeth('命中高亮 markText', (s) => /className: 'cm-find-hit'/.test(s),
    R, R.replace("{ className: 'cm-find-hit' }", "{ className: 'cm-hit-x' }"));
  hasTeeth('快捷键面板 Ctrl+Shift+Z=无干扰',
    (s) => extractShortcuts(s).some((g) => g.items.some((it) => it.keys.join('+') === 'Ctrl+Shift+Z' && /无干扰/.test(it.label))),
    R, R.replace("{ keys: ['Ctrl', 'Shift', 'Z'], label: '无干扰模式' },", "{ keys: ['Ctrl', 'Shift', 'Z'], label: '别的动作' },"));

  /* ======================= 九、行为级：buildFindRegex 三开关语义（真跑） ======================= */
  section('九、行为级：buildFindRegex 字面量/大小写/全词/正则（真跑，非静态锚）');
  const fnSrc = R.slice(R.indexOf('function buildFindRegex(q) {'), R.indexOf('// 正则替换词展开'));
  ok(fnSrc.indexOf('function buildFindRegex') === 0 && fnSrc.length > 60, '成功抽出 buildFindRegex 源码', fnSrc.length + 'B');
  const mk = (opt) => new Function('findOpts', fnSrc + '\nreturn buildFindRegex;')(opt);
  const LIT = { caseSensitive: false, wholeWord: false, regex: false };

  // 字面量转义：'.' 不当通配符
  ok(mk(LIT)('a.b').test('xa.b') === true, '字面量：a.b 命中 xa.b');
  ok(mk(LIT)('a.b').test('axb') === false, '字面量：a.b **不**命中 axb（. 被转义，非通配）');
  ok(mk({ caseSensitive: false, wholeWord: false, regex: true })('a.b').test('axb') === true,
    '反向对照：同串在正则模式下 a.b 命中 axb（证明上一条判的是「转义」而非巧合）');

  // 大小写
  ok(mk({ caseSensitive: false, wholeWord: false, regex: false })('abc').test('ABC') === true, '默认不区分大小写：abc 命中 ABC');
  ok(mk({ caseSensitive: true, wholeWord: false, regex: false })('abc').test('ABC') === false, '区分大小写：abc 不命中 ABC');
  ok(mk({ caseSensitive: true, wholeWord: false, regex: false })('abc').test('abc') === true, '区分大小写：abc 仍命中 abc');

  // 全词
  ok(mk({ caseSensitive: false, wholeWord: true, regex: false })('cat').test('a cat here') === true, '全词：cat 命中 "a cat here"');
  ok(mk({ caseSensitive: false, wholeWord: true, regex: false })('cat').test('category') === false, '全词：cat **不**命中 category');
  ok(mk({ caseSensitive: false, wholeWord: false, regex: false })('cat').test('category') === true,
    '反向对照：关掉全词后 cat 命中 category（证明上一条判的是词边界）');

  // 正则
  ok(mk({ caseSensitive: false, wholeWord: false, regex: true })('a\\d+').test('xa12y') === true, '正则：a\\d+ 命中 a12');
  ok(mk({ caseSensitive: false, wholeWord: false, regex: true })('^#\\s').test('# 标题') === true, '正则：^#\\s 命中行首 # 空格');

  // 非法正则 → null（不抛）
  let threw = false, res = 'x';
  try { res = mk({ caseSensitive: false, wholeWord: false, regex: true })('('); } catch (_) { threw = true; }
  ok(!threw && res === null, '非法正则返回 null（不抛异常，调用点提示「正则错误」）');
  ok(mk({ caseSensitive: false, wholeWord: false, regex: true })('(') === null && mk(LIT)('(') !== null,
    '反向对照：同串「(」在字面量模式下是合法匹配（证明上一条判的是正则编译失败）');

  // 全局旗标：可连续 exec（全部命中枚举依赖 g）
  const g = mk(LIT)('ab'); const txt = 'ababab'; let n = 0, m;
  while ((m = g.exec(txt))) { n++; if (m[0].length === 0) g.lastIndex++; }
  ok(n === 3, '全局旗标 g：ab 在 ababab 中枚举出 3 处（runFind 全部命中依赖）');

  /* ======================= 收尾 ======================= */
  console.log('\n========== RESULT ==========');
  console.log('PASS=' + pass + ' FAIL=' + fail);
  if (fails.length) { console.log('FAILED:'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('结果：' + (fail === 0 ? 'ALL PASS' : 'HAS FAIL'));
  process.exit(fail === 0 ? 0 : 1);
})();
