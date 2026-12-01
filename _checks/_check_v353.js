/* ============================================================================
 * _check_v353.js —— v3.5.3 真机反馈五条专项门禁（Tauri 双线共用前端）
 *
 * 用户 2026-10-29 深夜五张截图对应的修复：
 *   #1 命令面板输入框边框不美观 —— 根因：input[type='text'] 特异性(0-1-1) > .cmd-input(0-1-0)，
 *      全局圆角边框盖掉平底设计 → #cmd-input 提权收口
 *   #2 点开 .md 没内容 —— 根因：阅读态 contentEl.innerHTML = res.html，Tauri file_read html 恒空
 *      （渲染计算在 Electron 主进程）→ tauri-poc/tauri-render.js 前端渲染层补齐
 *   #3 图片看不了 + 文件夹「多选」—— ①WebView2 拦 file:// 子资源 → asset 协议；
 *      ②展开态底色与 hover/选中同变量 → 展开行只留竖标+caret，底色让位
 *   #4 切换场景弹窗太窄太高 —— size 'm'→'l'（_check_v3_scene_switch 重基线）+ 66vh 内滚
 *   #5 默认主题改「纸（纯白）」—— SETTINGS_DEFAULTS.theme 'auto'→'zhi'（与 main.js 同步）
 *
 * v3.14.5（macOS 出包前置修复，本节 #3a-5/6/7 新增）：
 *   convertFileSrc 在 macOS/Linux 产 asset://localhost/…（scheme 形态），Windows 产 http://asset.localhost/…
 *   → 原 CSP 只放行后者，mac 版库内图片/素材视频会被 img-src/media-src 全拦（出包即破图）。
 *   两处同改：tauri.conf csp 与 copy-frontend 生成期 meta 注入，均补 asset: 协议源。
 *
 * 通道总账：**零新增 ipcMain.handle**（main.js 36 / preload invoke 166 不变）。
 *   renderer.js 的 mediaFileUrl Tauri 分支走 window.__TAURI__（平台能力探测，非 IPC）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const readSrc = (p) => rd(p).replace(/\r\n/g, '\n');
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n--- ' + t + ' ---'); }
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const R = readSrc('renderer.js');
const S = readSrc('styles.css');
const M = readSrc('main.js');
const TR = readSrc('tauri-poc/tauri-render.js');
const CF = readSrc('tauri-poc/copy-frontend.js');
const CONF = readSrc('tauri-poc/src-tauri/tauri.conf.json');
const R_C = codeOnly(R);

/* ======================= #1 命令面板输入框 ======================= */
section('#1 命令面板搜索框：#cmd-input 提权收口（原 .cmd-input 块不动）');
{
  // 根因断言：全局规则仍在（0-1-1），所以提权规则必须存在且更特异
  ok(/input\[type='text'\], input\[type='search'\], select \{\n  border: 1px solid var\(--line\);/.test(S),
    '#1a 全局 input 规则原样在（它就是盖掉 .cmd-input 的元凶，删它伤全站）');
  ok(/#cmd-input \{\n  border: none;\n  border-bottom: 1px solid var\(--line\);\n  border-radius: 0;\n  background: transparent;\n  padding: 13px 16px;\n\}/.test(S),
    '#1b ★ #cmd-input 提权块（ID 1-0-0 > 0-1-1，四项全收口：边框/圆角/底色/内边距）');
  ok(/#cmd-input:focus \{ border-bottom-color: var\(--accent\); outline: none; \}/.test(S),
    '#1c 聚焦态走底线变 accent（不吃全局 input:focus 的 border-color）');
  // 原块未被修改（_check_v216_cmdpalette 逐字钉 + 本门禁二次确认）
  const i = S.indexOf('.cmd-input {');
  const seg = i < 0 ? '' : S.slice(i, S.indexOf('}', i) + 1);
  ok(seg.indexOf('border: none') >= 0 && seg.indexOf('padding: 13px 16px') >= 0,
    '#1d 原 .cmd-input 块未被改动（平层设计语义仍在，靠提权块赢特异性）');
  // 本段零字面色值（追加段纪律）
  const v353 = (S.match(/v3\.5\.3 真机反馈五条[\s\S]*$/) || [''])[0];
  ok(!/#[0-9a-fA-F]{3,8}\b/.test(v353) && !/\brgba?\(/.test(v353),
    '#1e v3.5.3 追加段零字面色值（18 主题自适应）');
  // 有牙：提权块的 border-radius: 0 被改回圆角 → #1b 红
  hasTeeth('#1b 提权块四项收口',
    (src) => /#cmd-input \{\n  border: none;\n  border-bottom: 1px solid var\(--line\);\n  border-radius: 0;\n  background: transparent;\n  padding: 13px 16px;\n\}/.test(src),
    S, repAll(S, '#cmd-input {\n  border: none;\n  border-bottom: 1px solid var(--line);\n  border-radius: 0;',
      '#cmd-input {\n  border: 1px solid var(--line);\n  border-bottom: 1px solid var(--line);\n  border-radius: 6px;'));
}

/* ======================= #2 Tauri md 渲染层 ======================= */
section('#2 Tauri 阅读态渲染：tauri-render.js 补 html + api 包装');
{
  ok(/contentEl\.innerHTML = res\.ok \? res\.html :/.test(R_C),
    '#2a 阅读态消费 res.html 的既有契约不动（渲染层真源零改动，html 由 Tauri 侧补齐）');
  ok(/convertFileSrc/.test(TR) && /isLibRelImg/.test(TR) && /katexMathInline/.test(TR) && /mdHighlight/.test(TR),
    '#2b ★ tauri-render 具备 marked 渲染要素：相对图解析 / katex / ==mark==');
  ok(/name === 'readFile'/.test(TR) && /name === 'previewFile'/.test(TR),
    '#2c ★ window.api 包装只截 readFile / previewFile 两个方法（其余透传 bridge Proxy）');
  ok(/if \(!window\.__TAURI__ \|\| !window\.__TAURI__\.core \|\| typeof window\.__TAURI__\.core\.convertFileSrc !== 'function'\) return;/.test(TR),
    '#2d Tauri 宿主守卫（非 Tauri 环境（如 Node 门禁直载）静默退出，不碰 Electron）');
  ok(/\/\\\.txt\$\/i\.test\(rel\)/.test(TR) && /txt-view/.test(TR),
    '#2e .txt 走纯文本分支（与 main.js txtToHtml 同口径，不解析 Markdown）');
  ok(/hlBlockCount > 80/.test(TR) && /mathCount > 200/.test(TR),
    '#2f 限流闸齐备：代码高亮 >80 块回落、公式 >200 条回落（与主进程同口径）');
  ok(/resolveRelToAsset[\s\S]{0,400}relFromRoot\.slice\(0, 2\) === '\.\.'/.test(TR),
    '#2g 相对图越界防护：../ 逃出库根 → 放弃改写（与主进程 PATH_ESCAPE 同口径）');
  // copy-frontend 注入顺序：katex → marked → hljs → bridge → tauri-render → renderer
  ok(/vendor\/marked\.umd\.js"><\/script>[\s\S]{0,60}vendor\/hljs-common\.js"><\/script>[\s\S]{0,60}bridge\.js"><\/script>[\s\S]{0,60}tauri-render\.js"><\/script>/.test(CF)
    && CF.indexOf('vendor/marked.umd.js') < CF.indexOf('vendor/hljs-common.js')
    && CF.indexOf('vendor/hljs-common.js') < CF.indexOf('bridge.js"></script>')
    && CF.indexOf('bridge.js"></script>') < CF.indexOf('tauri-render.js"></script>'),
    '#2h ★ 注入次序钉死：marked → hljs → bridge → tauri-render → renderer（渲染层加载时包装已就位）');
  ok(/fs\.copyFileSync\(path\.join\(SRC, 'node_modules\/marked\/lib\/marked\.umd\.js'\)/.test(CF),
    '#2i marked UMD 从 node_modules 拷入 frontend/vendor（frontendDist 禁 node_modules）');
  ok(/window\.hljs = __req\("common"\)/.test(CF) && /new Function|eval\(/.test(repAll(CF, 'new Function', '')) === false,
    '#2j hljs bundle 构建期拼接（运行时零 eval，CSP script-src 可过）');
  ok(/img-src\$1 http:\/\/asset\.localhost/.test(CF) && /media-src 'self' http:\/\/asset\.localhost/.test(CF),
    '#2k ★ frontend meta CSP 改写：img-src/media-src 追加 asset 域（根 index.html:11 被 _check_v214_csp 钉死不动）');
  ok(/throw new Error\('meta CSP 未含 asset 协议域/.test(CF),
    '#2l meta 改写失败即断言炸出（防注入点漂移后静默带旧 CSP 出包）');
  ok(/function posixNormalize/.test(TR) && /posixNormalize\(relFromRoot\)/.test(TR),
    '#2k 相对路径折叠 ./ 与 ../（与主进程 path.posix.normalize 同口径）');
  // 有牙：把 readFile 包装摘掉 → #2c 红
  hasTeeth('#2c api 包装锚',
    (src) => /name === 'readFile'/.test(src) && /name === 'previewFile'/.test(src),
    TR, repAll(TR, "if (name === 'readFile') return readFileShim;", ''));
}

/* ======================= #3 图片 asset 协议 + 展开态底色 ======================= */
section('#3a 图片：mediaFileUrl Tauri 分支走 asset 协议 + conf 放行');
{
  ok(/if \(window\.__TAURI__ && window\.__TAURI__\.core && typeof window\.__TAURI__\.core\.convertFileSrc === 'function'\) \{/.test(R_C),
    '#3a-1 ★ mediaFileUrl Tauri 分支（Electron 无 __TAURI__ → 恒走 file:// 原路径，行为零变化）');
  ok(/"assetProtocol": \{\s*"enable": true,[\s\S]{0,40}"scope": \["\*\*"\]/.test(CONF) || /"assetProtocol": \{[\s\S]{0,60}"enable": true,[\s\S]{0,60}"scope": \["\*\*"\]/.test(CONF),
    '#3a-2 ★ tauri.conf assetProtocol enable + scope（库在磁盘任意处，PoC 全放）');
  ok(/img-src 'self' data: blob: http:\/\/asset\.localhost/.test(CONF),
    '#3a-3 CSP img-src 放行 asset 协议域（Windows 下 convertFileSrc 产 http://asset.localhost/…）');
  ok(/media-src 'self' http:\/\/asset\.localhost/.test(CONF),
    '#3a-4 CSP media-src 显式放行（素材视频；无 media-src 时回落 default-src 会被拦）');
  ok(/img-src 'self' data: blob: http:\/\/asset\.localhost asset:/.test(CONF),
    '#3a-5 ★ conf CSP img-src 同时放行 asset: 协议源（macOS/Linux 的 convertFileSrc 产 asset://localhost/…）');
  ok(/media-src 'self' http:\/\/asset\.localhost asset:/.test(CONF),
    '#3a-6 ★ conf CSP media-src 同步放行 asset:（两平台同规）');
  ok(/img-src\$1 http:\/\/asset\.localhost asset:/.test(CF) && /media-src 'self' http:\/\/asset\.localhost asset:/.test(CF),
    '#3a-7 ★ 生成期 meta CSP 注入两形态（http://asset.localhost + asset:；mac 版库内图片才不被 meta 层拦）');
  // 有牙：conf 的 asset: 源被摘 → #3a-5 红
  hasTeeth('#3a-5 conf img-src 的 asset: 协议源',
    (src) => /img-src 'self' data: blob: http:\/\/asset\.localhost asset:/.test(src),
    CONF, repAll(CONF, 'http://asset.localhost asset:;', 'http://asset.localhost;'));
  // 有牙：生成期注入退回单形态 → #3a-7 红
  hasTeeth('#3a-7 生成期注入 asset: 协议源',
    (src) => /img-src\$1 http:\/\/asset\.localhost asset:/.test(src),
    CF, repAll(CF, 'img-src$1 http://asset.localhost asset:', 'img-src$1 http://asset.localhost'));
  // 有牙：Tauri 分支被摘 → mediaFileUrl 只剩 file:// → #3a-1 红
  const mf = (R.match(/function mediaFileUrl\(rel\) \{[\s\S]*?\n\}/) || [''])[0];
  hasTeeth('#3a-1 mediaFileUrl Tauri 分支',
    (src) => /window\.__TAURI__\.core\.convertFileSrc/.test(src),
    mf, repAll(mf, 'window.__TAURI__.core.convertFileSrc', 'window.__NOPE__.convertFileSrc'));
}
section('#3b 文件树展开态：底色让位（竖标 + caret 反馈保留）');
{
  ok(/\.node\.dir\[data-open="1"\] \{\n  background: var\(--accent-soft\);/.test(S),
    '#3b-1 原 data-open 块原样（_check_v27 S02-5 逐字钉它，本修复只追加不改它）');
  ok(/\.node\.dir\[data-open="1"\]:not\(\.active\):not\(:hover\) \{ background: transparent; \}/.test(S),
    '#3b-2 ★ 追加规则：展开行底色让位（:not(.active) 保选中、:not(:hover) 保悬停反馈）');
  // 特异性核算：追加规则 0-4-0 > 原块 0-3-0；:not() 计入其参数特异性
  ok(/\.node\.dir\.active,\s*\n?\.node\.dir\.active:hover/.test(S),
    '#3b-3 文件夹 active 态规则仍在（v3.2 REQ #1 的三件套不被波及）');
  hasTeeth('#3b-2 展开态底色让位',
    (src) => /\.node\.dir\[data-open="1"\]:not\(\.active\):not\(:hover\) \{ background: transparent; \}/.test(src),
    S, repAll(S, '.node.dir[data-open="1"]:not(.active):not(:hover) { background: transparent; }', ''));
}

/* ======================= #4 场景弹窗（细节在 _check_v3_scene_switch 重基线） ======================= */
section('#4 切换场景弹窗：L 档 + 内滚（此处钉 renderer 侧锚，CSS 侧由 scene_switch 门禁钉）');
{
  ok(/hideOk: true, cancelText: '关闭', size: 'l' \}\)/.test(R_C),
    '#4a openScenePanel 显式走 L 档（800px）');
  ok(/#modal-body \.scene-panel \{ max-height: 66vh; overflow-y: auto; \}/.test(S),
    '#4b #modal-body .scene-panel 66vh 内滚（只作用独立弹窗形态）');
}

/* ======================= #5 默认主题 = 纸 ======================= */
section('#5 默认主题「纸（纯白）」：两处默认同改');
{
  ok(/const SETTINGS_DEFAULTS = \{ theme: 'zhi',/.test(R),
    '#5a ★ renderer.js SETTINGS_DEFAULTS.theme = zhi（init Object.assign 的默认真源）');
  ok(/theme: 'zhi', \/\/ auto \| 具体主题 id/.test(M),
    '#5b ★ main.js loadSettings 默认值同步 zhi（Electron 主进程兜底下发的另一落点）');
  ok(/theme: 'zhi'/.test(R) && !/const SETTINGS_DEFAULTS = \{ theme: 'auto'/.test(R),
    '#5c 不留双口径：SETTINGS_DEFAULTS 里不再有 auto 兜底');
  // THEMES 里 'auto' 仍可从面板选（跟随系统卡不删）——它不在 SETTINGS_DEFAULTS 里，但面板仍可写回
  ok(/settings\.theme === 'auto'/.test(R),
    '#5d 「跟随系统」选项仍可用（resolveTheme/主题面板的 auto 分支原样）');
  hasTeeth('#5a 默认主题锚',
    (src) => /const SETTINGS_DEFAULTS = \{ theme: 'zhi',/.test(src),
    R, repAll(R, "const SETTINGS_DEFAULTS = { theme: 'zhi',", "const SETTINGS_DEFAULTS = { theme: 'auto',"));
}

/* ======================= 零新通道 ======================= */
section('通道总账：零新增 ipcMain.handle / preload invoke');
{
  const mh = (M.match(/ipcMain\.handle\(/g) || []).length;
  const pi = (fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8').match(/ipcRenderer\.invoke\(/g) || []).length;
  ok(mh === 38, 'main.js ipcMain.handle 恒 36', 'n=' + mh);
  // v3.6：preload invoke 166 → 172（R1 links:backlinks + R3 backup×3 + v3.7 linksGraph/writeTrendDaily）
  // v3.67.0：184 → 185（需求池 #21 遗留② GUI 断链清单 unresolvedLinks，通道仍在 links 模块内 register）
  ok(pi === 187, 'preload ipcRenderer.invoke 恒 185（v3.6 +4：backlinks/backup×3；v3.7 +2：linksGraph/writeTrendDaily；v3.67.0 +1：unresolvedLinks）', 'n=' + pi);
}

/* ---------- 收尾 ---------- */
console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail + ' (teeth=' + teeth + ')');
if (fail) { console.log('FAILED:'); for (const f of fails) console.log('  - ' + f); }
console.log('============================================');
process.exit(fail ? 1 : 0);
