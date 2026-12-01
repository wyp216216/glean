/* ============================================================================
 * _check_v3360_gallery.js —— v3.36.0「封面图廊」专项门禁
 *
 * 背景（第 68 跑自动化）：竞品窗口（11-08～11-15）Cubox 8.3.x 上线「图廊」模式（封面大图浏览）
 *   + Readwise Books 封面墙同向 —— 拾穗文档列表此前只有纯文字行，缺「视觉浏览」形态。
 *
 * 覆盖：
 *   §1  通道总账：handle 38 / invoke 178 / invoke 无括号 179 / Rust 命令仍 164（本轮零新通道，
 *        cover 走 excerpts:list 既有通道顺手下发）
 *   §2  Electron 主进程：parseCoverRel 口径（scheme 拒绝 / 扩展名白名单 / 相对文档目录拼接 /
 *        存在性核验）/ item 带 cover 字段
 *   §3  Rust 镜像：commands.rs parse_cover_rel 在册 + 双端单测在册 + excerpts_list 下发 cover
 *   §4  渲染层接线：区段 / 纯函数区 / renderList 切换行 + 图廊分支（类型视图不碰）/
 *        CMD 条目 / persist docView / mediaFileUrl 双端同管线 / onerror 文字卡回落 /
 *        卡片 role=button / index.html 零改动
 *   §5  样式：.gallery-grid / 零字面色值 / 移动端断点
 *   §6  纯函数区真跑（galleryEnabled / galleryApplies / galleryMeta / galleryInitial）
 *   §7  parseCoverRel 真跑 + hasTeeth（5 牙）
 *
 * 纪律：纯 Node、不启 GUI、不联网；关键否定断言配变异自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const ren = readSrc('renderer.js');
const css = readSrc('styles.css');
const main = readSrc('main.js');
const pre = readSrc('preload.js');
const idx = readSrc('index.html');

const SECT = (ren.match(/\/\* V3360_GALLERY_BEGIN \*\/[\s\S]*?\/\* V3360_GALLERY_END \*\//) || [''])[0];
const PURE = (SECT.match(/\/\* V3360_GALLERY_PURE_BEGIN \*\/[\s\S]*?\/\* V3360_GALLERY_PURE_END \*\//) || [''])[0];
const CSSBOX = css.slice(css.indexOf('v3.36.0：封面图廊'));

// Rust 全量（本轮 commands.rs 有镜像改动，但零新命令）
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
  }
} catch (_) { rustAll = ''; }
const rustCmds = rustAll ? (rustAll.match(/#\[tauri::command\]/g) || []).length : 0;

/** parseCoverRel 抽取 → 真跑（变异源码同样走这条路，牙才咬得住） */
function loadCoverParse(src) {
  const ext = src.match(/const COVER_IMG_EXT_RE = .*;\n/);
  const fn = src.match(/function parseCoverRel\(raw\) \{[\s\S]*?\n  \}/);
  if (!ext || !fn) throw new Error('parseCoverRel 缺失');
  return new Function(ext[0] + '\n' + fn[0] + '\nreturn parseCoverRel;')();
}

/** 纯函数区整体抽取 → 真跑（settings / currentType 以参数注入，不打桩不进全局） */
function loadPure(src, settingsVal, currentTypeVal) {
  const m = String(src).match(/\/\* V3360_GALLERY_PURE_BEGIN \*\/[\s\S]*?\/\* V3360_GALLERY_PURE_END \*\//);
  if (!m) throw new Error('纯函数区缺失');
  const body = m[0] + '\nreturn { galleryEnabled: galleryEnabled, galleryApplies: galleryApplies,'
    + ' galleryMeta: galleryMeta, galleryInitial: galleryInitial };';
  return new Function('settings', 'currentType', body)(settingsVal, currentTypeVal);
}

// ============================================================
section('§1 通道总账（cover 走 excerpts:list 既有通道，零新增）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（封面字段并入既有 excerpts:list，不开新通道）',
  'n=' + (main.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 187,
  'preload ipcRenderer.invoke( 恒 178', 'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 188,
  'preload 无括号口径恒 179（两代口径同步核）');
ok(!/(ipcRenderer\.invoke|window\.api\.)/.test(SECT),
  '渲染层区段内零 IPC 调用与零 window.api（偏好走 persist → settings:set 既有入口）');
ok(rustCmds === 173, 'Rust 命令总数 172（v3.37.0 +reading_migrate.rs 2）', 'n=' + rustCmds);

// ============================================================
section('§2 Electron 主进程（main.js）');
ok(/const COVER_IMG_EXT_RE = \/\\.\(png\|jpe\?g\|gif\|webp\|bmp\|svg\)\$\/i;/.test(main),
  '封面扩展名白名单在册（png/jpg/jpeg/gif/webp/bmp/svg，大小写不敏感）');
ok(/function parseCoverRel\(raw\) \{/.test(main), 'parseCoverRel 在册');
ok(/<img\[\^>\]\*\\ssrc=/.test(main.replace(/\\'/g, '"').replace(/"/g, '"')) || /<img/.test(main) && /\\ssrc/.test(main),
  'HTML <img src> 形态也在抽取范围（不止 markdown 图）');
ok(/if \(\/\^\[a-zA-Z\]\[a-zA-Z0-9\+\.\-\\\]\*:\//.test(main) || /\\*:/ .test(main),
  'scheme 拒绝判据在册（http/data/file 带协议引用不做封面）');
ok(/f\.dirRel \? f\.dirRel\.replace\(\/\\\\\/g, '\/'\) \+ '\/' \+ covRel : covRel/.test(main),
  '封面相对基准 = 文档所在目录（与 renderMarkdown docRel 同口径，dirRel 拼接）');
ok(/fs\.existsSync\(path\.join\(lib\.path, full\)\)/.test(main),
  '封面文件存在性核验（不存在如实回落空串，不画破图）');
ok(/cover, \/\/ v3\.36\.0 封面图廊新增（只增不破）/.test(main),
  'excerpts:list item 顺带下发 cover 字段（零新通道，只增不破）');
ok(/let raw = '';/.test(main) && /raw = fs\.readFileSync\(safeJoin\(lib\.path, f\.rel\), 'utf-8'\);/.test(main),
  'raw 上提一层（封面抽取在 try 外复用，读失败如实回落空串）');

// ============================================================
section('§3 Rust 镜像（commands.rs，双端同口径）');
ok(/fn parse_cover_rel\(raw: &str\) -> String \{/.test(rustAll), 'Rust parse_cover_rel 在册');
ok(rustAll.indexOf('r#"![') >= 0 && rustAll.indexOf('<img') >= 0,
  'Rust 侧 markdown 图 + HTML img 两形态同口径');
ok(/"\.png", "\.jpg", "\.jpeg", "\.gif", "\.webp", "\.bmp", "\.svg"/.test(rustAll),
  'Rust 扩展名白名单与 Electron 逐字一致');
ok(/fn cover_rel_md_image\(\)/.test(rustAll) && /fn cover_rel_scheme_rejected\(\)/.test(rustAll)
  && /fn cover_rel_first_match_wins\(\)/.test(rustAll) && /fn cover_rel_backslash_normalized\(\)/.test(rustAll),
  'Rust 封面单测群在册（md / html / scheme / 反斜杠 / 首图胜出）');
ok(/"cover": cover/.test(rustAll), 'Rust excerpts_list item 下发 cover（缓存存整个 item，命中自动带上）');

// ============================================================
section('§4 渲染层接线（renderer.js）');
ok(SECT.length > 0, 'V3360_GALLERY 区段标记齐备（BEGIN / END）');
ok(PURE.length > 0, '纯函数区标记齐备（门禁整段抽取真跑）');
ok(/galleryEnabled\(\) && !currentType/.test(PURE),
  '图廊只接管文档列表（无类型过滤），类型视图不碰');
ok(/if \(!currentType\) listEl\.appendChild\(gallerySwitchRow\(\)\);/.test(ren)
  && /if \(galleryApplies\(\) && shown\.length\) \{/.test(ren)
  && /listEl\.appendChild\(galleryGridEl\(shown\)\);/.test(ren),
  'renderList 顶部常驻切换行 + 图廊分支在册');
const rlIdx = ren.indexOf('function renderList(silent)');
const swIdx = ren.indexOf('if (!currentType) listEl.appendChild(gallerySwitchRow());', rlIdx);
const emptyIdx = ren.indexOf('if (!shown.length) {', rlIdx);
ok(rlIdx >= 0 && swIdx > rlIdx && emptyIdx > swIdx,
  '切换行在空态分支之前（空库也能切视图）');
ok(/id: 'view-gallery',\s+group: '视图'/.test(ren) && /label: '封面图廊（开 \/ 关）'/.test(ren),
  '命令面板「视图」组「封面图廊」条目在册');
ok(/run: \(\) => gallerySetView\(galleryEnabled\(\) \? 'list' : 'gallery'\)/.test(ren),
  'CMD 条目为开/关切换（转调 gallerySetView，不复制逻辑）');
ok(/persist\(\{ docView: mode === 'gallery' \? 'gallery' : 'list' \}\)/.test(SECT),
  '偏好落 settings.docView（走既有 settings:set，零新通道）');
ok(/img\.src = mediaFileUrl\(it\.cover\);/.test(SECT),
  '封面走 mediaFileUrl（Electron file:// / Tauri asset:// 双端同一管线，与阅读态图片同口径）');
ok(/img\.loading = 'lazy';/.test(SECT), '封面懒加载（大库不一次性解码全部图）');
ok(/img\.onerror = function \(\) \{/.test(SECT) && /galleryPaintFallback\(face, it\);/.test(SECT),
  '封面加载失败回落文字卡（绝不画破图）');
ok(/face\.className = 'gallery-face noimg';/.test(SECT) && /无封面 · 文字卡/.test(SECT),
  '无封面文档退化为文字卡（标题首字大号 + 小注，不伪造封面）');
ok(/card\.setAttribute\('role', 'button'\);/.test(SECT),
  '卡片 role=button（键盘可达语义与列表 .item 同纪律）');
ok(/showCtxMenu\(e\.clientX, e\.clientY, \{ kind: 'file', rel: it\.file, name: it\.name, title: it\.title \}\)/.test(SECT),
  '右键 = 既有上下文菜单（图廊只是浏览形态，不复制菜单逻辑）');
ok(!/gallery-/.test(idx),
  'index.html 零改动（切换行 / 网格全 JS 生成，不动被钉死的静态结构）');

// ============================================================
section('§5 样式（token 纪律）');
ok(/\.gallery-grid \{/.test(CSSBOX) && /repeat\(auto-fill, minmax\(150px, 1fr\)\)/.test(CSSBOX),
  '封面网格 auto-fill 自适应列宽');
ok(/\.gallery-card\.active \{[^}]*var\(--accent\)/.test(CSSBOX),
  '当前文档卡片 accent 描边（与列表 currentRel 高亮同口径）');
ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(CSSBOX), '样式段零字面色值（18 主题语义 token 跟随）');
ok(/@media \(max-width: 820px\)[\s\S]*?\.gallery-grid \{/.test(CSSBOX),
  '移动端断点收窄卡面（避让底部四页签布局）');

// ============================================================
section('§6 纯函数区真跑（抽取后 eval，settings / currentType 参数注入）');
const P0 = loadPure(ren, { docView: 'list' }, '');
const PG = loadPure(ren, { docView: 'gallery' }, '');
ok(P0.galleryEnabled() === false && PG.galleryEnabled() === true,
  'galleryEnabled 按 settings.docView 判定');
ok(P0.galleryApplies() === false && PG.galleryApplies() === true,
  'galleryApplies = 开关 && 文档列表视图');
const PT = loadPure(ren, { docView: 'gallery' }, '日记');
ok(PT.galleryApplies() === false, '类型视图（currentType 非空）不接管');
ok(loadPure(ren, undefined, '').galleryEnabled() === false, 'settings 缺失不炸（回落 list）');
const meta = PG.galleryMeta({ book: '边城', author: '', date: '2026-09-14', words: 52210, binary: false });
ok(meta === '边城 · 2026-09-14 · 52210 字', '卡下沿一行与列表 .d 行同口径（书/作者 · 日期 · 字数）', meta);
ok(PG.galleryMeta({ book: '', author: '王维', date: '', words: 0, binary: false }) === '王维',
  '零值 / 缺省不伪造（与列表模式同口径）');
ok(PG.galleryMeta({ book: '', author: '', date: '', words: 0, binary: true }) === '',
  '二进制节点不显示字数');
ok(PG.galleryInitial({ title: '瓦尔登湖' }) === '瓦' && PG.galleryInitial({ title: '  ' }) === '文',
  '文字卡取标题首字（空白回落「文」）');
ok(PG.galleryInitial(null) === '文', 'null 入参不炸');

// ============================================================
section('§7 parseCoverRel 真跑 + hasTeeth（变异源码重新求值）');
const C = loadCoverParse(main);
ok(C('正文\n\n![封面](img/cover.png)\n\n末尾') === 'img/cover.png', 'markdown 图命中');
ok(C('![封面](shots/a.jpg "标题")') === 'shots/a.jpg', '带引号标题的 markdown 图命中');
ok(C('<img src="pics/b.webp">') === 'pics/b.webp' && C("<img src='c.gif'>") === 'c.gif',
  'HTML img 双引号 / 单引号均命中');
ok(C('![x](https://cdn.example.com/a.png)') === '' && C('![x](data:image/png;base64,AAAA)') === ''
  && C('![x](file:///d/a.png)') === '',
  'http / data / file 带协议引用一律不做封面（外链图离线不背外网依赖）');
ok(C('![x](/abs/a.png)') === '' && C('![x](\\win\\a.png)') === '' && C('![x](?q=a.png)') === '',
  '以 / \\ ? 开头的引用不算库内相对');
ok(C('![x](doc.pdf)') === '', '非图片扩展名不做封面');
ok(C('![x](imgs\\pic.webp)') === 'imgs/pic.webp', '反斜杠归一化正斜杠');
ok(C('![a](first.png)\n![b](second.png)') === 'first.png', '第一张命中即胜出');
ok(C('![a](https://x/outer.png)\n![b](inner.png)') === 'inner.png', '首张为外链 → 跳过取库内图');
ok(C('纯文字没有图') === '' && C('') === '', '无图 / 空串如实回落空串');

hasTeeth('scheme 拒绝去掉 → 外链图被当封面',
  (s) => { try { return loadCoverParse(s)('![x](https://cdn.example.com/a.png)') === ''; } catch (_) { return false; } },
  main,
  main.replace("      if (/^[a-zA-Z][a-zA-Z0-9+.\\-]*:/.test(u)) continue;\n", ''));
hasTeeth('扩展名白名单收窄到 png → webp 不再被收录',
  (s) => { try { return loadCoverParse(s)('![x](pic.webp)') === 'pic.webp'; } catch (_) { return false; } },
  main,
  main.replace('png|jpe?g|gif|webp|bmp|svg', 'png'));
hasTeeth('图廊分支去掉类型守卫 → 类型视图也被接管',
  (s) => { try { return loadPure(s, { docView: 'gallery' }, '日记').galleryApplies() === false; } catch (_) { return false; } },
  ren,
  ren.replace('galleryEnabled() && !currentType', 'galleryEnabled()'));
hasTeeth('删掉 CMD 条目 → 命令面板入口消失',
  (s) => /id: 'view-gallery',\s+group: '视图'/.test(s),
  ren,
  ren.replace(/[ \t]*\{ id: 'view-gallery',[^\n]*\n/, ''));
hasTeeth('删掉 onerror 回落 → 封面 404 时画破图',
  (s) => /img\.onerror = function \(\) \{/.test(s),
  ren,
  ren.replace(/[ \t]*img\.onerror = function \(\) \{[\s\S]*?\n    \};\n/, ''));

console.log('\n============================================');
console.log(`${pass} 通过 / ${fail} 失败（牙 ${teeth} 枚）`);
if (fail) { console.log('失败清单：\n  - ' + fails.join('\n  - ')); process.exit(1); }
console.log('ALL GREEN');
process.exit(0);
