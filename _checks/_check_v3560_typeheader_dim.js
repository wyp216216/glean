/* ============================================================================
 * _check_v3560_typeheader_dim.js —— v3.56.0「分组标题用色语义」专项门禁
 *
 * 背景（界面优化问题清单 #9，2026-09-20 登记，本轮第 1 跑自动化消化）：
 *   侧栏列表组头 .type-header 用 var(--accent) 着色——暖黑、松烟入墨这类 accent 偏红/
 *   偏暖的主题下，列表里会同时出现多块红色文字。红色在界面语言里是「告警/错误」语义，
 *   用户第一眼误读成异常（登记原话：「我第一眼也当成了告警」）。
 *   本轮拍板：.type-header 改 var(--text-dim)，层级靠既有字重 600 + 字距 1px 区分；
 *   accent 留给交互态（选中/hover）。模板弹窗档标题 .tpl-group-title 注释自称
 *   「与侧栏 .type-header 同族」，随本条一起改，保持同族同语义不漂移。
 *   studio 组头 .card-group（v2.16 B 段落地的同形态实现）早已是 --text-dim，本条对齐它。
 *
 * 覆盖：
 *   §1  现场对表（.type-header / .tpl-group-title / .card-group 三处颜色，正向存在断言）
 *   §2  零字面色值（规则体内 color 全走 var()，hex 色值不得混入）
 *   §3  hasTeeth（3 牙：text-dim 变异回 accent 必红 ×2 + v3.56 注释锚被删必红；还原 md5 一致复跑绿）
 *
 * 纪律：纯 Node、不启 GUI、不联网；readSrc 归一换行；收尾显式 process.exit。
 *   本门只切 styles.css（不切 renderer.js），故不进 _check_eol.js 的 THIS_ROUND，
 *   切 renderer 门禁计数 131 不变。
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

const css0 = readSrc('styles.css');

// 规则体抽取：锚定「选择器 + 空白 + {」，到第一个配平的 }（规则体内注释无 }，安全）
function ruleBody(src, sel) {
  const re = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{');
  const m = src.match(re);
  if (!m) return '';
  const start = m.index + m[0].length;
  const end = src.indexOf('}', start);
  return end < 0 ? '' : src.slice(start, end);
}
// 从规则体里取 color 行（允许行内注释）
function colorLine(body) {
  const m = body.match(/color:\s*([^;]+);/);
  return m ? m[1].trim() : '';
}

const thBody = ruleBody(css0, '.type-header');
const tgBody = ruleBody(css0, '.tpl-group-title');
const cgBody = ruleBody(css0, '.card-group');

// ============================================================
section('§1 现场对表（组头用色语义：中性次级色 + 层级靠字重字距）');
ok(thBody.length > 60,
  '★ .type-header 规则体在场且非空（防选择器写错 → 扫不到恒过）',
  'len=' + thBody.length);
ok(colorLine(thBody) === 'var(--text-dim)',
  '★ 清单 #9：.type-header 组头 color = var(--text-dim)（accent 让给交互态）',
  'color=' + colorLine(thBody));
ok(!/var\(--accent\)/.test(thBody),
  '.type-header 规则体内不再引用 --accent（含注释外的任何残留）');
ok(/font-weight:\s*600/.test(thBody) && /letter-spacing:\s*1px/.test(thBody),
  '层级区分三件套之二在场：字重 600 + 字距 1px（v2.8 #8 的留白规则不动）');
ok(colorLine(tgBody) === 'var(--text-dim)',
  '★ 同族对齐：.tpl-group-title 档标题 color = var(--text-dim)（注释自称「与 .type-header 同族」不许漂移）',
  'color=' + colorLine(tgBody));
ok(cgBody.indexOf('var(--text-dim)') >= 0 && cgBody.indexOf('var(--accent)') < 0,
  '.card-group（studio 组头，同形态先行实现）仍为 --text-dim（防反向回退造成两族分裂）');
ok(/v3\.56\.0（界面优化问题清单 #9 用色语义）/.test(thBody),
  'v3.56 变更注释锚在场（正向存在断言：改动理由要留在代码现场）');

// ============================================================
section('§2 零字面色值（改的两条规则体内 color 全走变量表）');
ok(!/#[0-9a-fA-F]{3,8}\b/.test(thBody) && !/#[0-9a-fA-F]{3,8}\b/.test(tgBody),
  '.type-header / .tpl-group-title 规则体内零 hex 字面色（零新色值红线）');
ok(!/rgba?\(/i.test(thBody) && !/rgba?\(/i.test(tgBody),
  '规则体内零 rgba() 字面色（含 color-mix 也不用——本轮只换 token 不调混色）');

// ============================================================
section('§3 hasTeeth（3 牙：变异后本节断言必红，还原 md5 一致复跑绿）');
// 断言工厂：对给定 src 重新执行 §1 的两条核心判定
function check(src) {
  const th = ruleBody(src, '.type-header');
  const tg = ruleBody(src, '.tpl-group-title');
  return colorLine(th) === 'var(--text-dim)' && colorLine(tg) === 'var(--text-dim)';
}
ok(check(css0) === true, '牙0（原样）：核心判定在 pristine 源码上为真');
// 牙1：.type-header 的 text-dim 悄悄改回 accent（整行替换，模拟「静默回退」）
const mut1 = css0.replace('color: var(--text-dim);\n  /* v2.8 #8', 'color: var(--accent);\n  /* v2.8 #8');
ok(mut1 !== css0 && check(mut1) === false,
  '牙1 ★ .type-header color 回退 accent → 判定必红（有牙：篡改这行门禁就响）');
// 牙2：.tpl-group-title 的 text-dim 改回 accent
const mut2 = css0.replace(
  '.tpl-group-title { font-size: 12px; font-weight: 600; color: var(--text-dim);',
  '.tpl-group-title { font-size: 12px; font-weight: 600; color: var(--accent);');
ok(mut2 !== css0 && check(mut2) === false,
  '牙2 ★ .tpl-group-title color 回退 accent → 判定必红（同族漂移照样拦）');
// 牙3：v3.56 变更注释锚被删 → 正向存在断言必红
const mut3 = css0.replace('v3.56.0（界面优化问题清单 #9 用色语义）', 'v3.56.0（锚已删）');
ok(mut3 !== css0 && !/v3\.56\.0（界面优化问题清单 #9 用色语义）/.test(ruleBody(mut3, '.type-header')),
  '牙3 ★ 变更注释锚被抹 → 存在断言必红（防「改动理由」被静默清走）');
// 还原核验：三份变异互不等价 + 原样 md5 不变
const crypto = require('crypto');
const md5 = (s) => crypto.createHash('md5').update(s, 'utf8').digest('hex');
ok(md5(css0) === md5(readSrc('styles.css')) && check(css0) === true,
  '还原核验：pristine 源码 md5 一致且判定仍真（变异只在内存里做，不碰盘）');

// ============================================================
console.log('\n============================================');
console.log('v3.56.0 分组标题用色语义专项门禁：' + pass + ' 通过 / ' + fail + ' 失败' +
  (fail ? '\n失败清单：\n  - ' + fails.join('\n  - ') : ''));
process.exit(fail ? 1 : 0);
