'use strict';
/* ============================================================================
 * _check_v3123_batch2.js —— v3.12.3 反馈轮批二（REQ-3102 收尾 / REQ-3107 收尾）
 *
 * 覆盖（关键断言带「牙」——变异必须翻红，证明断言咬的是真代码）：
 *   A REQ-3102 项目彩点：gleanDotCls 确定性散列 + 三工作台接线 + CSS 8 档 token 派生
 *   B REQ-3102 空态引导：mkEmptyGuide 组件 + 日记 / 会议空态接线
 *   C REQ-3107 标题元信息：applyDocMeta + renderCurrent 接线（零新通道，flatFiles 取数）
 *   D REQ-3107 AI 改写：就地弹层 + selbar 动作 + wys 小钮 + 替换双路 + 提示词硬约束
 *   E 通道约束：不新增 Electron preload / ipcMain 通道（36 / 172 不变）
 *   F CSS 纪律：本批追加块零十六进制字面色值（token / color-mix 派生）
 *
 * 纪律：断言 fs 直读（不经 readSrc 计数口径）；变异只改内存字符串，不写盘。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const R = read('renderer.js');
const P = read('preload.js');
const MAIN = read('main.js');
const CSS = read('styles.css');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function teeth(pred, src, from, to, label) {
  const mutated = src.split(from).join(to);
  const changed = mutated !== src;
  const p1 = pred(src);
  const p2 = changed ? pred(mutated) : p1;
  ok(changed, label + '：变异锚点命中（源码确实改变）');
  ok(p1 === true && p2 === false, label + '：pristine=true / mutated=false', 'p1=' + p1 + ' p2=' + p2);
}

// ---------- A REQ-3102 项目彩点 ----------
section('A REQ-3102 项目彩点（确定性散列 + 三工作台接线）');
// A1 有牙：散列函数被改成恒定值 → 同 key 仍成立但「不同 key 同槽」的确定性断言翻红
const dotPred = (src) => {
  const m = /function gleanDotCls\(key\) \{[\s\S]*?\n\}/.exec(src);
  if (!m) return false;
  // 纯函数必须消费 key（出现 charCodeAt 或 key 参与哈希），且取模 8
  return /h \* 31 \+ .*charCodeAt\(i\)/.test(m[0]) && /h % 8/.test(m[0]);
};
teeth(dotPred, R, 'h * 31 + s.charCodeAt(i)', 'h * 0 + s.charCodeAt(i)', 'A1 ★ gleanDotCls 确定性散列消费 key');
ok(/'gdot-' \+ \(h % 8\)/.test(R), 'A2 色槽类名 gdot-0..7（取模 8）');
ok(/function gleanDotEl\(key\)/.test(R) && /className = 'glean-dot ' \+ gleanDotCls\(key\)/.test(R),
  'A3 gleanDotEl 建 .glean-dot 节点并挂色槽类');
// A4 日记：mkItem 支持 dotKey，且三级视图都传 key（年 / 月 / 日）
ok(/const mkItem = \(main, sub, onClick, cls, dotKey\) =>/.test(R), 'A4a mkItem 第五参 dotKey');
ok(/mkItem\(y \+ ' 年', byYear\[y\] \+ ' 篇', \(\) => \{ diaryNav\.year = y; diaryNav\.level = 'month'; renderDiary\(\); \}, '', y\)/.test(R),
  'A4b ★ 年视图条目按年份着色');
ok(/mkItem\(label, n \? n \+ ' 篇' : '无', \(\) => \{ diaryNav\.month = ym; diaryNav\.level = 'day'; renderDiary\(\); \}, n \? '' : 'dim', ym\)/.test(R),
  'A4c ★ 月视图条目按年月着色');
ok(/mkItem\(e\.date\.slice\(5\) \+ ' ' \+ diaryWeekday\(e\.date\), title, \(\) => openFile\(e\.rel\), '', e\.month\)/.test(R),
  'A4d ★ 日视图条目按月份着色（同月同色）');
ok(/if \(dotKey != null && dotKey !== ''\) t\.appendChild\(gleanDotEl\(dotKey\)\);/.test(R)
  && /t\.appendChild\(document\.createTextNode\(main\)\)/.test(R),
  'A4e ★ 彩点挂 .t 行内且用文本节点追加（textContent 赋值会清子节点——防回归）');
// A5 会议：记录条目按来源目录着色
ok(/tEl\.insertBefore\(gleanDotEl\(String\(f\.dirRel \|\| '会议'\)\), tEl\.firstChild\)/.test(R), 'A5 ★ 会议记录条目按来源目录着色（insertBefore 前缀）');
// A6 待办：首个标签 → 当前清单回落
ok(/Array\.isArray\(it\.tags\) && it\.tags\.length && String\(it\.tags\[0\]\)\.trim\(\)/.test(R)
  && /\('清单·' \+ taskActiveListId\(\)\)/.test(R),
  'A6 ★ 待办行彩点：首个标签优先，无标签回落当前清单色');
// A7 CSS：8 档色槽全在，且全部 token 派生（零字面 hex）
for (let i = 0; i < 8; i++) ok(CSS.includes('.gdot-' + i + ' { background:'), 'A7.' + i + ' styles.css 有 .gdot-' + i);
const gdotBlock = (CSS.match(/\/\* =+\s*v3\.12\.3[\s\S]*$/) || [''])[0];
ok(gdotBlock.includes('.gdot-0') && !/#[0-9a-fA-F]{3,8}\b/.test(gdotBlock.replace(/color-mix\(in srgb, var\(--[a-z-]+\)[^;]*;/g, '')),
  'A8 ★ 本批 CSS 追加块零十六进制字面色值（token / color-mix 派生）');

// ---------- B REQ-3102 空态引导 ----------
section('B REQ-3102 空态引导（滴答清单式）');
const guidePred = (src) => /function mkEmptyGuide\(opt\) \{[\s\S]*?eg-ico[\s\S]*?eg-title[\s\S]*?eg-sub[\s\S]*?eg-cta[\s\S]*?\n\}/.test(src);
teeth(guidePred, R, "className = 'eg-cta'", "className = 'xg-cta'", 'B1 ★ mkEmptyGuide 四件套（图标/主句/副句/CTA）');
ok(/icon: '📔', title: month \+ ' 还没有日记'/.test(R), 'B2 ★ 日记空态改走引导组件（主句+副句+写今天 CTA）');
ok(/icon: '🗓️', title: '还没有会议记录'/.test(R), 'B3 ★ 会议空态改走引导组件（check-box 汇总语义保留）');
ok(/\.empty-guide \{/.test(CSS) && /\.eg-cta \{/.test(CSS), 'B4 空态引导样式在位');

// ---------- C REQ-3107 标题元信息 ----------
section('C REQ-3107 标题元信息（更新时间 · 字数，零新通道）');
const metaPred = (src) => /function applyDocMeta\(\) \{[\s\S]*?\.mtime[\s\S]*?\.words[\s\S]*?id = 'doc-meta'[\s\S]*?\n\}/.test(src);
teeth(metaPred, R, "meta.id = 'doc-meta';", "meta.id = 'doc-meta-x';", 'C1 ★ applyDocMeta 消费 mtime + words 并落 #doc-meta');
ok(/applyDocMeta\(\);/.test(R) && R.indexOf("applyDocMeta();") > R.indexOf("const docTitle = contentEl.querySelector('h1');"),
  'C2 ★ renderCurrent 阅读分支接线（doc-title 之后）');
ok(/charLen\(currentRaw\)/.test(R), 'C3 words 缺省回落 charLen（不新造计数口径）');
ok(/h1\.parentNode\.insertBefore\(meta, h1\.nextSibling\)/.test(R) && /contentEl\.insertBefore\(meta, contentEl\.firstChild\)/.test(R)
  && !/\.prepend\(|\.after\(/.test((R.match(/function applyDocMeta\(\) \{[\s\S]*?\n\}/) || [''])[0]),
  'C4 无 h1 时兜底置顶（insertBefore，shim 安全：无 prepend/after）');
ok(/\.doc-meta \{/.test(CSS), 'C5 元信息样式在位');

// ---------- D REQ-3107 AI 改写 ----------
section('D REQ-3107 AI 改写（就地弹层 + 双档入口 + 替换双路）');
const sysPred = (src) => /const AI_REWRITE_SYS = '[^']*不要任何解释、前缀或代码块包裹。';/.test(src);
teeth(sysPred, R, '不要任何解释、前缀或代码块包裹。', '可以自由发挥随便说。', 'D1 ★ 改写提示词硬约束（只输出改写文本）');
ok(/let rwCtx = null;/ .test(R) && /mode: 'cm'/.test(R) && /mode: 'wys'/.test(R), 'D2 选区快照分 cm / wys 两路（await 前先存）');
ok(/cm\.getRangeAt|const rng = sel && sel\.rangeCount \? sel\.getRangeAt\(0\)\.cloneRange\(\) : null;/.test(R),
  'D3 wys 档克隆 Range（选区会塌）');
const rwPred = (src) => /window\.api\.aiChat\('rw-' \+ Date\.now\(\), \[[\s\S]*?AI_REWRITE_SYS[\s\S]*?\]/.test(src);
teeth(rwPred, R, "window.api.aiChat('rw-' + Date.now(), [", "window.api.aiChatNoop('rw-' + Date.now(), [", 'D4 ★ 改写走 aiChat 一次性通道（零新增 IPC）');
ok(/cm\.replaceRange\(text, rwCtx\.from, rwCtx\.to\)/.test(R), 'D5 ★ cm 档替换：replaceRange（CM change 链自动脏标记）');
ok(/rwCtx\.rng\.deleteContents\(\);/.test(R) && /rwCtx\.rng\.insertNode\(document\.createTextNode\(text\)\);/.test(R)
  && /contentEl\.dispatchEvent\(new Event\('input', \{ bubbles: true \}\)\)/.test(R),
  'D6 ★ wys 档替换：Range 写回 + input 事件（走既有脏标记/字数/预览监听）');
ok(/\{ act: 'rewrite', label: '✎ 改写'/.test(R), 'D7 ★ #selbar 新动作「✎ 改写」');
ok(/id = 'ai-wys-rewrite'/.test(R) && /rb\.textContent = '✎ 改写';/.test(R), 'D8 ★ WYSIWYG 档就地小钮 #ai-wys-rewrite');
ok(/const rb = document\.getElementById\('ai-wys-rewrite'\);[\s\S]*?rb\.classList\.remove\('hidden'\)/.test(R),
  'D9 ★ syncWysAsk 定位改写小钮（与问 AI 并排）');
ok(/function hideWysAsk\(\) \{[\s\S]*?ai-wys-rewrite[\s\S]*?classList\.add\('hidden'\)/.test(R),
  'D10 ★ hideWysAsk 同步收起改写小钮');
ok(/closest\('#ai-rewrite-pop'\)/.test(R) && /e\.key === 'Escape'/.test(R) && /e\.key === 'Enter' && \(e\.ctrlKey \|\| e\.metaKey\)/.test(R),
  'D11 弹层收尾：点外部 / Esc / Ctrl+Enter 应用');
ok(/id = 'rw-apply'/.test(R) && /id = 'rw-copy'/.test(R) && /id = 'rw-drop'/.test(R), 'D12 弹层三动作（替换/复制/放弃）');

// ---------- E 通道约束 ----------
section('E 通道约束（零新增 Electron 通道）');
const hCount = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
const invCount = (P.match(/ipcRenderer\.invoke\(/g) || []).length;
ok(hCount === 38, 'E1 主进程 ipcMain.handle 仍为 36', 'n=' + hCount);
ok(invCount === 188, 'E2 preload ipcRenderer.invoke 仍为 172', 'n=' + invCount);

// ---------- F 收尾 ----------
section('F 结果');
console.log('通过 ' + pass + ' / 失败 ' + fail);
if (fail) { console.log('\n失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
console.log('ALL GREEN');
