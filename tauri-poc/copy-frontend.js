/*
 * 把真实前端资源从 Electron 工程复制到 tauri-poc/frontend，并注入 bridge.js（在 renderer.js 之前）。
 * 确定性脚本：仅复制前端运行时真正需要的子集，避免把整个 node_modules（含主进程依赖）带进 Tauri 包。
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(__dirname, '..');            // /d/project/excerpt-reader
const DST = path.resolve(__dirname, 'frontend');

const STATIC = ['renderer.js', 'styles.css', 'wysiwyg.js', 'icons.js', 'mindmap-edit.js', 'qa-cite.js', 'feihua.js'];
const DIRS = ['fonts', 'lib', 'samples'];

function cpDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const f = path.join(from, e.name);
    const t = path.join(to, e.name);
    if (e.isDirectory()) cpDir(f, t);
    else fs.copyFileSync(f, t);
  }
}

// 1) 静态文件
for (const f of STATIC) {
  fs.copyFileSync(path.join(SRC, f), path.join(DST, f));
}

// 1.1) bridge.js：Tauri 专用桥接层（真源在 tauri-poc/bridge.js，不来自 Electron 工程 SRC）。
//      放在 tauri-poc 根目录纳入版本库；此处拷入生成目录 frontend/（frontend/ 整体 gitignore）。
//      v3.15.0：拷贝时替换版本占位 __GLEAN_VERSION__（单真源 = 根 package.json），
//      供设置 →「关于」页展示；Electron 侧由 preload 用 app.getVersion() 同形注入。
{
  const bridgeSrc = fs.readFileSync(path.join(__dirname, 'bridge.js'), 'utf8');
  const ver = JSON.parse(fs.readFileSync(path.join(SRC, 'package.json'), 'utf8')).version || '';
  fs.writeFileSync(path.join(DST, 'bridge.js'), bridgeSrc.replaceAll('__GLEAN_VERSION__', ver), 'utf8');
}

// 1.2) readonly-export.js：P2-1 只读 Web 伴随视图构建器（UMD，后端/前端共用同一份源码）。
//      前端经下方注入的 <script> 挂 window.GleanReadonly，与 bridge/tauri-render 同规矩。
fs.copyFileSync(path.join(SRC, 'tools', 'readonly-export.js'), path.join(DST, 'readonly-export.js'));

// 2) 目录
for (const d of DIRS) {
  cpDir(path.join(SRC, d), path.join(DST, d));
}
// 2.1) katex：必须避开 node_modules（Tauri frontendDist 禁止含 node_modules），单独拷到 frontend/katex/dist
cpDir(path.join(SRC, 'node_modules/katex/dist'), path.join(DST, 'katex', 'dist'));

// 2.2) markdown 渲染三件套（tauri-render.js 依赖；见 tauri-poc/tauri-render.js 头注）：
//   marked —— node_modules 自带 UMD 浏览器构建，直拷。
fs.mkdirSync(path.join(DST, 'vendor'), { recursive: true });
fs.copyFileSync(path.join(SRC, 'node_modules/marked/lib/marked.umd.js'), path.join(DST, 'vendor', 'marked.umd.js'));

//   highlight.js —— npm 包只有 CJS（lib/core.js + lib/languages/*），无浏览器单文件。
//   这里**构建期拼接**成一份 IIFE bundle（运行时零 eval / 零 new Function，CSP script-src 'self' 可过）：
//   mini require 只认 common.js 里的两种形态（'./core' 与 './languages/xxx'）。
function buildHljs() {
  const HL = path.join(SRC, 'node_modules/highlight.js/lib');
  const read = (f) => fs.readFileSync(path.join(HL, f), 'utf8');
  const core = read('core.js');
  const common = read('common.js');
  const langs = [...common.matchAll(/require\('\.\/languages\/([\w-]+)'\)/g)].map((m) => m[1]);
  let out = '/* 由 tauri-poc/copy-frontend.js 生成：highlight.js common（core + '
    + langs.length + ' 语言）CJS→IIFE 拼接，勿手改 */\n(function(){\n';
  out += 'var __m = {};\n';
  out += 'function __req(n){ var k = n.replace(/^\\.\\//, ""); var mod = __m[k]; if (!mod) throw new Error("hljs bundle: missing module " + n); return mod.exports; }\n';
  const wrap = (key, src) => {
    out += '__m[' + JSON.stringify(key) + '] = { exports: {} };\n';
    out += '(function(module, exports, require){\n' + src
      + '\n})(__m[' + JSON.stringify(key) + '], __m[' + JSON.stringify(key) + '].exports, __req);\n';
  };
  wrap('core', core);
  for (const l of langs) wrap('languages/' + l, read('languages/' + l + '.js'));
  wrap('common', common);
  out += 'window.hljs = __req("common");\n})();\n';
  return out;
}
fs.writeFileSync(path.join(DST, 'vendor', 'hljs-common.js'), buildHljs(), 'utf8');

//   tauri-render.js —— Tauri 专用渲染层（真源在 tauri-poc/，与 bridge.js 同规矩）。
fs.copyFileSync(path.join(__dirname, 'tauri-render.js'), path.join(DST, 'tauri-render.js'));

// 3) 生成 index.html：注入渲染三件套 + bridge.js + tauri-render.js 于 renderer.js 之前，
//    并把 katex 从 node_modules/ 改到独立 katex/ 目录
const orig = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
let html = orig;
if (!html.includes('bridge.js')) {
  html = html.replace(
    /(<script src="renderer\.js"><\/script>)/,
    '<script src="katex/dist/katex.min.js"></script>\n'
    + '  <script src="vendor/marked.umd.js"></script>\n'
    + '  <script src="vendor/hljs-common.js"></script>\n'
    + '  <script src="bridge.js"></script>\n'
    + '  <script src="tauri-render.js"></script>\n'
    + '  <script src="readonly-export.js"></script>\n'
    + '  $1'
  );
  if (html === orig) {
    throw new Error('未找到 <script src="renderer.js"> 注入点');
  }
}
// node_modules/katex/dist -> katex/dist（frontendDist 禁止含 node_modules）
html = html.replace(/node_modules\/katex\/dist\//g, 'katex/dist/');

// Tauri 前端的 meta CSP 改写（v3.5.3 #3，v3.14.5 补 macOS 形态）：根 index.html:11 的 meta CSP
// 被 _check_v214_csp 逐项钉死（Electron 白名单），不能动 —— 但它对 Tauri 页面同样生效（meta 与 conf
// CSP 叠加执行），img-src 没有 asset 协议域 → <img src="http://asset.localhost/…"> 必被拦（真机探针 P3 实证）。
// 此处只在**生成的 frontend/index.html** 里追加，Electron 根文件零改动：
//   · img-src   += http://asset.localhost（convertFileSrc 在 Windows 产 http://asset.localhost/…）
//                  asset:               （macOS/Linux 的 convertFileSrc 产 asset://localhost/…，scheme 源）
//   · media-src  显式加 'self' http://asset.localhost asset:（素材视频；无 media-src 时回落 default-src 会被拦）
html = html.replace(
  /<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/,
  (m, c) => {
    let out = String(c);
    if (/img-src/.test(out)) out = out.replace(/img-src([^;]*)/, 'img-src$1 http://asset.localhost asset:');
    else out += "; img-src 'self' data: http://asset.localhost asset:";
    if (/media-src/.test(out)) out = out.replace(/media-src([^;]*)/, 'media-src$1 http://asset.localhost asset:');
    else out += "; media-src 'self' http://asset.localhost asset:";
    return '<meta http-equiv="Content-Security-Policy" content="' + out + '" />';
  });
if (!html.includes('http://asset.localhost') || !/img-src[^;""]*asset:/.test(html)) {
  throw new Error('meta CSP 未含 asset 协议域（改写失败，注入点可能变了）');
}
fs.writeFileSync(path.join(DST, 'index.html'), html, 'utf8');

console.log('frontend 复制完成 ->', DST);
