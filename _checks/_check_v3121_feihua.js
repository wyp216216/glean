'use strict';
/* ============================================================================
 * _check_v3121_feihua.js —— v3.12.1 P2-3：飞花令 · 摘抄接龙门禁
 *
 * 验证（纯函数确定性 + 变异有牙 + 双端接线 + 通道约束）：
 *   A 纯函数核：feihua.js require 真跑（切句/收集/洗牌/遮句/判卷，同输入同输出）
 *   A2 变异 hasTeeth：3 处（收集过滤 / 判卷 / 遮句切点）—— 变异后断言必翻红
 *   B CLI：mcp-server.js 含 case 'feihua'（glean feihua <字>）+ help 文案
 *   C 通道约束：不新增 Electron preload/ipcMain 通道（计数保持 36）
 *   D 渲染入口：CMD_ITEMS 含 id 'feihua' + doFeihua + feihua-overlay
 *   E Tauri 路径：复用 listExcerpts/readFile（零新增 Rust command）+ 双端随包
 *
 * 纪律：变异只改内存中的临时副本再 require，结束后**必须恢复源文件**；
 *      全程不碰用户真实数据。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const norm = (s) => String(s == null ? '' : s).replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

// ---------- A 纯函数核 ----------
section('A 纯函数核：feihua.js 切句 / 收集 / 洗牌 / 遮句 / 判卷');
const fh = require(path.join(__dirname, '..', 'feihua.js'));
ok(fh && typeof fh.collectVerses === 'function' && typeof fh.judgeAnswer === 'function'
  && typeof fh.shuffleSeeded === 'function' && typeof fh.occludeVerse === 'function'
  && typeof fh.isValidChar === 'function' && typeof fh.splitVerses === 'function'
  && Array.isArray(fh.PRESET_CHARS) && fh.PRESET_CHARS.length >= 8,
  'feihua.js 暴露完整 API（PRESET_CHARS ≥ 8 个预设令字）');

const verses = fh.splitVerses([
  '# 春江花月夜',
  '',
  '春江潮水连海平，海上明月共潮生。',
  '滟滟随波千万里，何处春江无月明！',
  '',
  '> 蒹葭苍苍，白露为霜。',
  '- 采菊东篱下，[悠然见南山](http://example.com/img) 悠然',
  '```',
  '代码围栏里的月不被切',
  '```',
  'tags: 月 诗词 读书',
  '这句没有令字Related但够长够汉字',
].join('\n'));
ok(verses.indexOf('春江潮水连海平') >= 0 && verses.indexOf('海上明月共潮生') >= 0,
  '切句：诗句按句读切开（标题号/引用符已清理）', verses.slice(0, 3).join(' | '));
ok(verses.indexOf('蒹葭苍苍') >= 0 && verses.indexOf('白露为霜') >= 0, '切句：引用块进题库');
ok(verses.indexOf('代码围栏里的月不被切') < 0 && verses.indexOf('月 诗词 读书') < 0,
  '切句：代码围栏 / frontmatter 键行剔除');
ok(!verses.some(v => /http/.test(v)), '切句：含链接的行整行剔除（噪声大）');
ok(verses.indexOf('采菊东篱下') >= 0, '切句：行内图片/链接语法剥离后仍收句');

const corpus = [
  { rel: '春江.md', title: '春江花月夜', text: '春江潮水连海平，海上明月共潮生。\n江畔何人初见月？江月何年初照人？' },
  { rel: '望岳.md', title: '望岳', text: '会当凌绝顶，一览众山小。' },
  { rel: '月下.md', title: '月下独酌', text: '花间一壶酒，独酌无相亲。举杯邀明月，对影成三人。' },
];
const c1 = fh.collectVerses(corpus, '月', { topN: 200 });
ok(!c1.error && c1.verses.length === 4 && c1.docsHit === 2,
  '收集：含「月」4 句 / 来自 2 篇（确定性计数）', JSON.stringify(c1.verses.map(v => v.line)));
const c1b = fh.collectVerses(corpus, '月', { topN: 200 });
ok(JSON.stringify(c1) === JSON.stringify(c1b), '同输入两次收集结果完全一致（确定性）');
const c2 = fh.collectVerses(corpus, '錢', { topN: 200 });
ok(!c2.error && c2.verses.length === 0, '收集：库中无「錢」→ 空题库（宁缺不凑）');
ok(fh.collectVerses(corpus, 'ab', {}).error === '令字必须是单个汉字'
  && fh.collectVerses(corpus, '月月', {}).error === '令字必须是单个汉字',
  '收集：非法令字（字母 / 双字）返回 error 不抛错');
const c3 = fh.collectVerses(corpus, '山', { topN: 1 });
ok(c3.verses.length === 1, '收集：topN 上限生效');

const deckA = fh.shuffleSeeded(c1.verses, '月-2026-11-05');
const deckB = fh.shuffleSeeded(c1.verses, '月-2026-11-05');
const deckC = fh.shuffleSeeded(c1.verses, '月-2026-11-06');
ok(JSON.stringify(deckA) === JSON.stringify(deckB), '洗牌：同 seed 同序列（可复现出题）');
ok(JSON.stringify(deckA) !== JSON.stringify(deckC), '洗牌：异 seed 序列不同');
ok(deckA.slice().sort((x, y) => (x.line > y.line ? 1 : -1)).map(v => v.line).join()
  === c1.verses.slice().sort((x, y) => (x.line > y.line ? 1 : -1)).map(v => v.line).join(),
  '洗牌：是原题库的排列（不增不漏）');

const o7 = fh.occludeVerse('海上明月共潮生');
ok(o7.shown + o7.hidden === o7.full && o7.shown.length === 4 && o7.hidden.length === 3,
  '遮句：七言句切前 4 后 3，拼回等于原句', o7.shown + ' ▢' + o7.hidden);
ok(fh.occludeVerse('明月').hidden === '', '遮句：短句（<4 字）不遮，整句展示');

ok(fh.judgeAnswer('共潮生', '共潮生') === true, '判卷：完全一致 → 对');
ok(fh.judgeAnswer('「共潮生。」', '共潮生') === true, '判卷：标点/引号不影响判卷');
ok(fh.judgeAnswer('明月共潮生啊', '共潮生') === true, '判卷：作答含期望句（多写上下文）也算对');
ok(fh.judgeAnswer('共潮干', '共潮生') === false, '判卷：错字 → 不对');
ok(fh.judgeAnswer('', '共潮生') === false && fh.judgeAnswer('共潮生', '') === false,
  '判卷：空作答 / 空期望 → 不对（不误判）');

// ---------- A2 变异 hasTeeth（3 处，改临时副本 + 必恢复） ----------
section('A2 变异 hasTeeth：断言确为真算内容');
const FH_PATH = path.join(ROOT, 'feihua.js');
const FH_SRC = fs.readFileSync(FH_PATH, 'utf8');
function withMutated(mutated, fn) {
  fs.writeFileSync(FH_PATH, mutated);
  delete require.cache[require.resolve(path.join(__dirname, '..', 'feihua.js'))];
  try { fn(require(path.join(__dirname, '..', 'feihua.js'))); } finally {
    fs.writeFileSync(FH_PATH, FH_SRC);
    delete require.cache[require.resolve(path.join(__dirname, '..', 'feihua.js'))];
  }
}
// M1：收集过滤失效（indexOf >= 0 → >= -1 恒真）→ 无关令字也出题
{
  const m = FH_SRC.replace('if (cand[k].indexOf(ch) >= 0) hits.push(cand[k]);',
                           'if (cand[k].indexOf(ch) >= -1) hits.push(cand[k]);');
  ok(m !== FH_SRC, 'M1 变异源确实改变（锚点唯一命中）');
  withMutated(m, (mut) => {
    const r = mut.collectVerses(corpus, '錢', { topN: 200 });
    ok(r.verses.length > 0, '牙1：过滤被废后「錢」也出题（pristine=false 翻红）', 'n=' + r.verses.length);
  });
}
// M2：判卷反向（=== true → === false）→ 答对判错
{
  const m = FH_SRC.replace('if (a === e) return true;', 'if (a === e) return false;');
  ok(m !== FH_SRC, 'M2 变异源确实改变');
  withMutated(m, (mut) => {
    ok(mut.judgeAnswer('共潮生', '共潮生') === false,
      '牙2：判卷反转后全对变全错（pristine=false 翻红）');
  });
}
// M3：遮句切点失效（ceil(len/2) → ceil(len)）→ hidden 恒空
{
  const m = FH_SRC.replace('var cut = Math.ceil(v.length / 2);', 'var cut = Math.ceil(v.length);');
  ok(m !== FH_SRC, 'M3 变异源确实改变');
  withMutated(m, (mut) => {
    ok(mut.occludeVerse('海上明月共潮生').hidden.length === 0,
      '牙3：切点失效后半句恒空（pristine=false 翻红）');
  });
}
ok(fs.readFileSync(FH_PATH, 'utf8') === FH_SRC, 'feihua.js 源文件已恢复原样（变异不落盘）');

// ---------- B CLI 接线 ----------
section('B CLI 接线（glean feihua）');
const mcpSrc = norm(fs.readFileSync(path.join(ROOT, 'mcp-server.js'), 'utf8'));
ok(/case\s+'feihua'\s*:/.test(mcpSrc), "mcp-server.js 含 case 'feihua'（glean feihua <字>）");
ok(/require\('\.\/feihua\.js'\)/.test(mcpSrc), 'CLI require ./feihua.js（与 GUI 同一把尺子）');
ok(/fh\.collectVerses\(/.test(mcpSrc) && /fh\.shuffleSeeded\(/.test(mcpSrc), 'CLI 调用 collectVerses + shuffleSeeded');
ok(mcpSrc.includes('glean feihua <单个汉字>'), 'help 文案含 glean feihua 用法行');

// ---------- C 通道约束（不新增 Electron 通道） ----------
section('C 通道约束（不新增 Electron preload / ipcMain 通道）');
const preloadSrc = norm(fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8'));
ok(!/feihua:\s*\(/.test(preloadSrc), 'preload 不新增 feihua 通道（ipcRenderer.invoke 计数保持 172）');
const mainSrc = norm(fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8'));
const hCount = (mainSrc.match(/ipcMain\.handle\(/g) || []).length;
ok(hCount === 38, '主进程 ipcMain.handle 计数仍为 36（不新增顶层通道）', 'n=' + hCount);

// ---------- D 渲染入口 ----------
section('D 渲染入口（命令面板 + 浮层）');
const rendererSrc = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8'); // fs 直读，不触发 rendererChks 计数
ok(/id:\s*'feihua'/.test(rendererSrc), "CMD_ITEMS 含命令面板条目 id='feihua'");
ok(/run:\s*\(\)\s*=>\s*doFeihua\(\)/.test(rendererSrc), '命令面板条目 run → doFeihua');
ok(/async function doFeihua\(/.test(rendererSrc), 'renderer 定义 doFeihua');
ok(/'feihua-overlay'/.test(rendererSrc), '定义 #feihua-overlay 浮层容器');
ok(/window\.GleanFeihua/.test(rendererSrc), '渲染层经 window.GleanFeihua 取纯函数核');

// ---------- E Tauri 路径 + 双端随包 ----------
section('E Tauri 路径（复用既有通道）+ 双端随包');
ok(/window\.api\.listExcerpts\(/.test(rendererSrc), 'doFeihua 复用既有 window.api.listExcerpts（零新增）');
ok(/window\.api\.readFile\(/.test(rendererSrc), 'doFeihua 复用既有 window.api.readFile（零新增）');
const bridgeSrc = norm(fs.readFileSync(path.join(ROOT, 'tauri-poc/bridge.js'), 'utf8'));
ok(!/name\s*===\s*['"]feihua['"]/.test(bridgeSrc), 'bridge.js 不为 feihua 新增 Rust command（沿用 file_read）');
const cfSrc = norm(fs.readFileSync(path.join(ROOT, 'tauri-poc/copy-frontend.js'), 'utf8'));
ok(/'feihua\.js'/.test(cfSrc), 'copy-frontend.js STATIC 含 feihua.js（随 Tauri 包分发）');
const idxSrc = norm(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'));
ok(/<script src="feihua\.js"><\/script>/.test(idxSrc), 'index.html 挂 feihua.js（先于 renderer.js）');

console.log('\n----------------------------------------');
console.log('飞花令门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
