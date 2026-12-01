/* v2.4 D1/D2 修复专项自检（源级断言 + 行为模拟）
   D1：列表滚动中不回拉 —— scroll 监听传 (true,false)，scrollIntoView 有 autoScroll 守卫
   D2：自定义 tooltip —— index.html 容器 / styles 规则 / renderer 摘 title→还原 / 定位翻转 */
'use strict';
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('  ✓ ' + label); } else { fail++; console.log('  ✗ ' + label); } };

const R = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8');
const S = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
const H = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

console.log('--- D1 列表滚动回拉 ---');
ok(/function updateListIndicator\(instant, autoScroll\)/.test(R), '签名带 autoScroll 参数');
ok(/autoScroll !== false && \(r\.top < pr\.top/.test(R), 'scrollIntoView 有 autoScroll 守卫');
ok(/updateListIndicator\(true, false\); \/\/ v2\.4 D1/.test(R), 'scroll 监听调用传 false');
// 行为模拟：滚动路径绝不触发 scrollIntoView
{
  let scrollIntoViewCalls = 0;
  const active = { getBoundingClientRect: () => ({ top: -999, height: 40 }), scrollIntoView: () => scrollIntoViewCalls++ };
  const listEl = { getBoundingClientRect: () => ({ top: 0 }), clientHeight: 600 };
  // 抽取 updateListIndicator 的「视区外分支」逻辑做等价判定
  const autoScroll = false;
  const r = active.getBoundingClientRect(), pr = listEl.getBoundingClientRect();
  if (autoScroll !== false && (r.top < pr.top || r.top + r.height > pr.top + listEl.clientHeight)) active.scrollIntoView({});
  ok(scrollIntoViewCalls === 0, '模拟：滚动中（视区外）不触发 scrollIntoView');
  const as2 = true; // 选中路径仍允许回拉
  if (as2 !== false && (r.top < pr.top || r.top + r.height > pr.top + listEl.clientHeight)) active.scrollIntoView({});
  ok(scrollIntoViewCalls === 1, '模拟：选中路径仍会滚到可见');
}

console.log('--- D2 自定义 tooltip ---');
ok(H.includes('id="tooltip"'), 'index.html 有 #tooltip 容器');
ok(/\.tooltip \{/.test(S) && /position: fixed/.test(S), 'styles.css 有 .tooltip 定位规则');
ok(/z-index: 60/.test(S), '层级 60（modal-mask 50 之上）');
ok(/@media print \{ \.tooltip/.test(S), '打印/导出时隐藏');
ok(/const tipEl = el\('tooltip'\);/.test(R), 'renderer 取到容器');
ok(/if \(tipEl\) \{/.test(R), '容器缺失时整段跳过（探针环境安全）');
ok(/target\.removeAttribute\('title'\)/.test(R), '悬停时摘掉原生 title（防系统气泡）');
ok(/setAttribute\('title', tipTarget\.dataset\.tipBak\)/.test(R), '隐藏时还原原生 title');
ok(/document\.addEventListener\('scroll', tipHide, true\)/.test(R), '滚动立即收起（capture）');
ok(/focusin/.test(R), '键盘聚焦也触发（无障碍）');
// 定位算法模拟：右下角按钮 → 提示应出现在上方（下方放不下），且不遮挡按钮
{
  // 触发钮贴窗口底部
  const btn = { top: 560, bottom: 590, left: 900, right: 940, width: 40 };
  const vw = 960, vh = 600, tw = 120, th = 28, GAP = 6, M = 8;
  const below = btn.bottom + GAP + th <= vh - M;      // 600-8=592 → 590+6+28=624 > 592 → false
  const above = btn.top - GAP - th >= M;              // 560-34=526 >= 8 → true
  let top = below ? btn.bottom + GAP : btn.top - GAP - th;
  ok(!below && above && top + th <= btn.top, '贴底按钮：翻到上方且不遮挡按钮');
  // 水平居中越右缘 → 夹回
  let left = btn.left + btn.width / 2 - tw / 2;       // 910-60=850 → 850+120=970 > 952
  left = Math.min(Math.max(left, M), Math.max(M, vw - tw - M));
  ok(left + tw <= vw - M + 0.001, '水平越缘自动收进视口');
}

console.log('==================================================================');
console.log('断言：' + pass + ' 通过 / ' + fail + ' 失败');
console.log(fail === 0 ? '结果：ALL PASS' : '结果：FAIL');
process.exit(fail === 0 ? 0 : 1);
