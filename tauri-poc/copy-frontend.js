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

const STATIC = ['renderer.js', 'styles.css', 'wysiwyg.js', 'icons.js', 'mindmap-edit.js'];
const DIRS = ['fonts', 'lib'];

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
fs.copyFileSync(path.join(__dirname, 'bridge.js'), path.join(DST, 'bridge.js'));

// 2) 目录
for (const d of DIRS) {
  cpDir(path.join(SRC, d), path.join(DST, d));
}
// 2.1) katex：必须避开 node_modules（Tauri frontendDist 禁止含 node_modules），单独拷到 frontend/katex/dist
cpDir(path.join(SRC, 'node_modules/katex/dist'), path.join(DST, 'katex', 'dist'));

// 3) 生成 index.html：注入 bridge.js 于 renderer.js 之前，并把 katex 从 node_modules/ 改到独立 katex/ 目录
const orig = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
let html = orig;
if (!html.includes('bridge.js')) {
  html = html.replace(
    /(<script src="renderer\.js"><\/script>)/,
    '<script src="katex/dist/katex.min.js"></script>\n  <script src="bridge.js"></script>\n  $1'
  );
  if (html === orig) {
    throw new Error('未找到 <script src="renderer.js"> 注入点');
  }
}
// node_modules/katex/dist -> katex/dist（frontendDist 禁止含 node_modules）
html = html.replace(/node_modules\/katex\/dist\//g, 'katex/dist/');
fs.writeFileSync(path.join(DST, 'index.html'), html, 'utf8');

console.log('frontend 复制完成 ->', DST);
