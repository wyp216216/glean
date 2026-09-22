#!/usr/bin/env node
/* build-icon.js —— v2.2 #5 图标构建管线
   链路：SVG（scripts/icon.svg）→ sharp 渲染多尺寸 PNG（16/32/48/64/128/256）
        → png-to-ico 合成 build/icon.ico（Windows 多尺寸真彩 ico）
   用法：npm run build:icon  或  node scripts/build-icon.js [自定义.svg]
   选型理由：
     - sharp：libvips 绑定，SVG 栅格化质量与体积最佳，Electron 生态事实标准，含 win32 x64 预编译二进制（无编译链依赖）
     - png-to-ico：零依赖纯 JS 的 PNG→ICO 封装（ico 直接内嵌 PNG，Vista+ 支持），比 electron-icon-maker 少一层配置
     - 不用 inkscape/imagemagick 外部进程：CI/换机要额外装系统软件，不可控 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.resolve(ROOT, process.argv[2] || 'scripts/icon.svg');
const PNG_DIR = path.join(ROOT, 'build', 'png');
const ICO_OUT = path.join(ROOT, 'build', 'icon.ico');
const SIZES = [16, 32, 48, 64, 128, 256];

async function main() {
  if (!fs.existsSync(SRC)) {
    console.error('✗ 未找到源 SVG：' + SRC);
    process.exit(1);
  }
  const svg = fs.readFileSync(SRC, 'utf8');
  if (!/<svg[\s>]/.test(svg)) {
    console.error('✗ 源文件不是合法 SVG：' + SRC);
    process.exit(1);
  }

  const sharp = require('sharp');
  // png-to-ico v3 是 ESM 包，CJS require 拿到 { default, imagesToIco }
  const _p2i = require('png-to-ico');
  const png2ico = typeof _p2i === 'function' ? _p2i : _p2i.default;

  fs.mkdirSync(PNG_DIR, { recursive: true });
  const pngs = [];
  // 小尺寸变体（≤48px）：scripts/icon-small.svg 存在时启用——笔画加粗、细节精简，防 16px 糊成一团
  const SMALL_SRC = path.resolve(ROOT, 'scripts/icon-small.svg');
  const smallSvg = fs.existsSync(SMALL_SRC) ? fs.readFileSync(SMALL_SRC, 'utf8') : null;
  for (const size of SIZES) {
    const out = path.join(PNG_DIR, 'icon-' + size + '.png');
    const src = size <= 48 && smallSvg ? smallSvg : svg;
    await sharp(Buffer.from(src), { density: 300 })
      .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toFile(out);
    pngs.push(out);
    console.log('  ✓ PNG ' + size + 'x' + size + (size <= 48 && smallSvg ? '（small 变体）' : '') + ' → ' + path.relative(ROOT, out));
  }

  const ico = await png2ico(pngs);
  fs.writeFileSync(ICO_OUT, ico);
  const kb = (fs.statSync(ICO_OUT).size / 1024).toFixed(1);
  console.log('  ✓ ICO（' + SIZES.join('/') + '）→ ' + path.relative(ROOT, ICO_OUT) + '（' + kb + ' KB）');
  console.log('管线完成。重打包（npm run dist）后 exe/窗口/任务栏即用新图标。');
}

main().catch((e) => {
  console.error('✗ 图标管线失败：', e && e.message);
  process.exit(1);
});
