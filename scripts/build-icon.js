#!/usr/bin/env node
/* build-icon.js —— 图标构建管线
   链路：SVG（scripts/icon.svg）→ sharp 渲染 PNG（16/32/48/64/128/256/512/1024）
        → png-to-ico 合成 build/icon.ico（Windows 多尺寸真彩 ico，取 ≤256 六档）
        → 1024 档另存 build/icon.png（electron-builder 生成 mac 图标时的兜底来源）
        → darwin 上再用系统 iconutil 合成 build/icon.icns（mac dmg 用真 icns，不吃兜底锯齿）
   用法：npm run build:icon  或  node scripts/build-icon.js [自定义.svg]
   选型理由：
     - sharp：libvips 绑定，SVG 栅格化质量与体积最佳，Electron 生态事实标准，含 win32/darwin 预编译二进制（无编译链依赖）
     - png-to-ico：零依赖纯 JS 的 PNG→ICO 封装（ico 直接内嵌 PNG，Vista+ 支持），比 electron-icon-maker 少一层配置
     - iconutil：macOS 自带官方工具，唯一能产出系统级合法 icns 的途径，不引第三方 icns 包
     - 不用 inkscape/imagemagick 外部进程：CI/换机要额外装系统软件，不可控 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.resolve(ROOT, process.argv[2] || 'scripts/icon.svg');
const PNG_DIR = path.join(ROOT, 'build', 'png');
const ICO_OUT = path.join(ROOT, 'build', 'icon.ico');
const PNG_OUT = path.join(ROOT, 'build', 'icon.png');
const ICNS_OUT = path.join(ROOT, 'build', 'icon.icns');
// ico 内嵌档位：256 是 ico 格式上限，再大无效
const ICO_SIZES = [16, 32, 48, 64, 128, 256];
// 全档位：后两档只服务 mac（icns / icon.png）
const PNG_SIZES = [16, 32, 48, 64, 128, 256, 512, 1024];
// icns 的 iconset 命名表，iconutil 靠文件名识别语义，含 @2x 高清档
const ICNSET = [
  [16, 'icon_16x16.png'],
  [32, 'icon_16x16@2x.png'],
  [32, 'icon_32x32.png'],
  [64, 'icon_32x32@2x.png'],
  [128, 'icon_128x128.png'],
  [256, 'icon_128x128@2x.png'],
  [256, 'icon_256x256.png'],
  [512, 'icon_256x256@2x.png'],
  [512, 'icon_512x512.png'],
  [1024, 'icon_512x512@2x.png'],
];

function pngPath(size) {
  return path.join(PNG_DIR, 'icon-' + size + '.png');
}

/* 组装 iconset → iconutil -c icns。非 darwin 或缺 iconutil 时跳过（不阻断 Windows 侧流程） */
function buildIcns() {
  if (process.platform !== 'darwin') {
    console.log('  · 跳过 icns（非 macOS，electron-builder 可用 build/icon.png 兜底）');
    return;
  }
  const setDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'glean-iconset-')), 'icon.iconset');
  try {
    fs.mkdirSync(setDir, { recursive: true });
    for (const [size, name] of ICNSET) {
      fs.copyFileSync(pngPath(size), path.join(setDir, name));
    }
    execFileSync('iconutil', ['-c', 'icns', setDir, '-o', ICNS_OUT]);
    const kb = (fs.statSync(ICNS_OUT).size / 1024).toFixed(1);
    console.log('  ✓ ICNS（10 档 iconset）→ ' + path.relative(ROOT, ICNS_OUT) + '（' + kb + ' KB）');
  } catch (e) {
    console.warn('  ! icns 生成失败（不影响 ico/icon.png）：' + (e && e.message));
  } finally {
    fs.rmSync(path.dirname(setDir), { recursive: true, force: true });
  }
}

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
  // 小尺寸变体（≤48px）：scripts/icon-small.svg 存在时启用——笔画加粗、细节精简，防 16px 糊成一团
  const SMALL_SRC = path.resolve(ROOT, 'scripts/icon-small.svg');
  const smallSvg = fs.existsSync(SMALL_SRC) ? fs.readFileSync(SMALL_SRC, 'utf8') : null;
  for (const size of PNG_SIZES) {
    const out = pngPath(size);
    const src = size <= 48 && smallSvg ? smallSvg : svg;
    await sharp(Buffer.from(src), { density: 300 })
      .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toFile(out);
    console.log('  ✓ PNG ' + size + 'x' + size + (size <= 48 && smallSvg ? '（small 变体）' : '') + ' → ' + path.relative(ROOT, out));
  }

  const ico = await png2ico(ICO_SIZES.map(pngPath));
  fs.writeFileSync(ICO_OUT, ico);
  const kb = (fs.statSync(ICO_OUT).size / 1024).toFixed(1);
  console.log('  ✓ ICO（' + ICO_SIZES.join('/') + '）→ ' + path.relative(ROOT, ICO_OUT) + '（' + kb + ' KB）');

  fs.copyFileSync(pngPath(1024), PNG_OUT);
  console.log('  ✓ PNG（mac 兜底源）→ ' + path.relative(ROOT, PNG_OUT) + '（1024x1024）');
  buildIcns();

  console.log('管线完成。重打包（npm run dist / dist:mac）后 exe/dmg、窗口、任务栏即用新图标。');
}

main().catch((e) => {
  console.error('✗ 图标管线失败：', e && e.message);
  process.exit(1);
});
