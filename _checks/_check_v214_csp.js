/* ============================================================================
 * _check_v214_csp.js —— v2.14「图床外链图显示」的 CSP 最小放行专项门禁
 *
 * 背景（真机实证，2026-10-08 CDP）：
 *   原 CSP `img-src 'self' data:` 把**所有** https/http 外链图拦死（securitypolicyviolation 为证），
 *   而「粘贴图 → 上传图床 → md 落外链」这条**既有链路**产出的图全是外链 →
 *   用户看到的预览里图片全是裂的。本门禁钉住修复后的**放行集合**：
 *   只放行本应用图床实际产出的两个域名（GitHub raw / Gitee raw），**不放 https: 全域**。
 *
 * 覆盖：
 *   A CSP 逐指令基线：default-src / style-src 未变；img-src 白名单**集合逐项相等**
 *   B 最小放行：无裸 https: / http: / * 源；无 unsafe-eval / wasm-unsafe-eval；无 script-src（回落 default-src）
 *   C 白名单与实现锚定：两个域名必须真出现在 sync/rest-github.js / sync/rest-gitee.js 的 URL 构造里
 *     （防止门禁与实现脱钩——改了图床域名却忘了改 CSP，或反之）
 *
 * 纪律（沿用 _check_v213_*.js）：
 *   · 纯 Node 可跑，不启 GUI、不联网
 *   · 关键断言配「有牙」自证（原样 PASS / 变异 FAIL）
 *   · 收尾显式 process.exit
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const IDX = readSrc('index.html');
const GH = readSrc('sync/rest-github.js');
const GT = readSrc('sync/rest-gitee.js');

// ---- 解析器：从一份 index.html 文本里取 CSP 内容与各指令源集合 ----
function cspOf(src) {
  const m = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(src);
  return m ? m[1] : null;
}
function directives(csp) {
  const out = {};
  if (!csp) return out;
  csp.split(';').forEach((seg) => {
    const parts = seg.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return;
    out[parts[0]] = parts.slice(1);
  });
  return out;
}
const CSP = cspOf(IDX);
const D = directives(CSP);

// ---- 期望的放行集合（改这一行即改基线；门禁会因此翻红，强制有意识地改）----
const EXPECT_IMG_SRC = ["'self'", 'data:', 'https://*.githubusercontent.com', 'https://gitee.com'];
const sameSet = (a, b) => {
  if (!a || !b) return false;
  const A = a.slice().sort(), B = b.slice().sort();
  return A.length === B.length && A.every((x, i) => x === B[i]);
};

// ============================================================
section('A. CSP 指令基线（default-src / style-src 未变；img-src 集合相等）');
// ============================================================
ok(CSP !== null, 'A0 定位到 CSP meta（index.html 唯一一处）', CSP ? '(' + CSP.length + ' 字符)' : '(未找到)');
ok(!!D['default-src'] && D['default-src'].join(' ') === "'self'", 'A1 default-src 仍为 \'self\'（未放宽）', JSON.stringify(D['default-src'] || null));
ok(!!D['style-src'] && D['style-src'].join(' ') === "'self' 'unsafe-inline'", 'A2 style-src 未变', JSON.stringify(D['style-src'] || null));
ok(sameSet(D['img-src'], EXPECT_IMG_SRC), 'A3 ★ img-src 白名单**集合逐项相等**（多一项/少一项都算失败）', JSON.stringify(D['img-src'] || null));
ok(!!D['img-src'] && D['img-src'].indexOf('data:') >= 0, 'A4 img-src 仍放行 data:（背景图 / dataURL 通路依赖）');
ok(!!D['img-src'] && D['img-src'].indexOf("'self'") >= 0, 'A5 img-src 仍放行 \'self\'');

// ============================================================
section('B. 最小放行：无裸 scheme 源、无 unsafe-eval、无 script-src');
// ============================================================
const imgSrc = D['img-src'] || [];
const bareScheme = imgSrc.filter((s) => s === 'https:' || s === 'http:' || s === '*' || s === 'https://*' || s === 'http://*');
ok(bareScheme.length === 0, 'B1 ★ img-src 无裸 https:/http:/* 源（否则等于全放开）', bareScheme.join(',') || '(none)');
ok(IDX.indexOf('unsafe-eval') < 0, 'B2 全文件无 unsafe-eval（红线）');
ok(IDX.indexOf('wasm-unsafe-eval') < 0, 'B3 全文件无 wasm-unsafe-eval');
ok(!D['script-src'], 'B4 无 script-src 指令（继续回落 default-src \'self\' —— 禁内联/禁 CDN）');
const hosts = imgSrc.filter((s) => /^https:\/\//.test(s) && s !== 'https:');
ok(hosts.length === 2, 'B5 只放行 2 个域名（最小放行）', hosts.join(' '));

hasTeeth('B 最小放行', (src) => {
  const d = directives(cspOf(src));
  const list = d['img-src'] || [];
  return list.filter((s) => s === 'https:' || s === 'http:' || s === '*').length === 0;
}, IDX,
  // 变异：把白名单换成「全放 https:」（最容易发生的偷懒放宽）→ 必 FAIL
  IDX.replace('img-src \'self\' data: https://*.githubusercontent.com https://gitee.com', "img-src 'self' data: https:"));

hasTeeth('A img-src 集合相等', (src) => {
  const d = directives(cspOf(src));
  return sameSet(d['img-src'], EXPECT_IMG_SRC);
}, IDX,
  // 变异：删掉 gitee 白名单（少一项）→ 必 FAIL
  IDX.replace(' data: https://*.githubusercontent.com https://gitee.com', ' data: https://*.githubusercontent.com'));

hasTeeth('B 无 unsafe-eval', (src) => src.indexOf('unsafe-eval') < 0, IDX,
  IDX.replace('img-src', "script-src 'unsafe-eval'; img-src"));

// ============================================================
section('C. 白名单与图床实现锚定（防门禁与实现脱钩）');
// ============================================================
ok(/raw\.githubusercontent\.com/.test(GH), 'C1 sync/rest-github.js 的图片外链构造确实用 raw.githubusercontent.com（与白名单对齐）');
ok(/https:\/\/gitee\.com\//.test(GT), 'C2 sync/rest-gitee.js 的图片外链构造确实用 gitee.com（与白名单对齐）');
ok(/^\s*(const|let|var)\s+|raw\.githubusercontent\.com/.test(GH) && /gitee\.com/.test(GT), 'C3 两处锚点均取自真实源码（非本门禁自造）');
// 反向提醒：配置里可自定义域名（customDomain / cdnPrefix）—— 若用户启用自定义域名，
// 需同步把该域名加进 EXPECT_IMG_SRC，否则自定义域的图仍会裂（见 index.html 注释与 v2.14 提案 §五.2）。
const customDom = /customDomain/.test(GH) || /customDomain/.test(GT) || /cdnPrefix/.test(GH);
ok(customDom, 'C4 已确认图床支持自定义域名（customDomain / cdnPrefix）→ 该场景需另行追加白名单（本门禁已注释说明）');

// ============================================================
console.log('\n============================================');
console.log('  v2.14 CSP 图片最小放行门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail ? 1 : 0);
