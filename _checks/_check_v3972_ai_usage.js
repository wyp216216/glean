#!/usr/bin/env node
/**
 * v3.97.2 专项门禁：需求池 #16 AI 用量统计 · 方案 1 尾缀起步
 * 真缺口：SSE 帧循环只取 choices[0]，provider 顶层 usage 被丢弃（源头未接 + 展示未做）。
 * 修法：streamOnce 采集顶层 usage → runAgentLoop 多轮累加（accUsage）→ ai:chat 返回体透传
 *       → 渲染层主聊天成功路径气泡尾缀 .ai-usage；provider 无 usage 不显示不写 0，精确值不加近似标记。
 * 牙：每条谓词做变异自证（pristine=true / mutated=false）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const AI = read('ai/index.js');
const REN = read('renderer.js');
const CSS = read('styles.css');
const MIR_REN = read('tauri-poc/frontend/renderer.js');
const MIR_CSS = read('tauri-poc/frontend/styles.css');
const PKG = read('package.json');
const CONF = read('tauri-poc/src-tauri/tauri.conf.json');

let pass = 0, fail = 0; const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; fails.push(label + (extra ? '（' + extra + '）' : '')); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}
function hasTeeth(name, pred, pristine, mutated) {
  const a = pred(pristine), b = pred(mutated);
  ok(a === true && b === false, '牙 ' + name + '（pristine=true / mutated=false）',
    !a ? '原样即红' : (b ? '变异仍绿（牙死）' : ''));
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

// ---------- A 主进程：streamOnce 采集 ----------
section('A streamOnce 顶层 usage 采集');
const A1LINE = "let usage = null;   // v3.97.2 #16：SSE 顶层 usage（多数 provider 在最后一个 chunk 携带；无则保持 null，不写 0）";
ok(AI.includes(A1LINE), 'A1 ★ usage 声明（null 起步，不预写 0）');
hasTeeth('A1 声明', (s) => s.includes(A1LINE), AI, AI.replace('let usage = null;', 'let usage = 0;'));

const A2LINE = "if (j && j.usage && typeof j.usage === 'object') usage = j.usage;";
ok(AI.includes(A2LINE), 'A2 ★ 帧循环采集顶层 usage（只认对象形态）');
hasTeeth('A2 采集', (s) => s.includes(A2LINE), AI, AI.replace(A2LINE, A2LINE.replace('usage = j.usage', 'usage = null')));

// streamOnce 返回体（条件展开：无 usage 时键集与旧版逐字节一致；作用域：streamOnce 函数体内）
const A3PRED = (s) => /toolCalls: finalizeToolCalls\(toolAcc\), finishReason, degraded, \.\.\.\(usage \? \{ usage \} : \{\}\) \};/.test(s);
ok(A3PRED(AI), 'A3 ★ streamOnce 返回体条件展开 usage（无则键集不变，不写 0）');
hasTeeth('A3 返回体', A3PRED, AI, AI.replace('degraded, ...(usage ? { usage } : {}) };', 'degraded };'));

// accUsage：只累加数值字段
const ACC_HEAD = "function accUsage(acc, u) {";
const accIdx = AI.indexOf(ACC_HEAD);
const ACC_SEG = accIdx >= 0 ? AI.slice(accIdx, accIdx + 600) : '';
ok(accIdx >= 0 && /Number\.isFinite\(v\)/.test(ACC_SEG) && /'prompt_tokens', 'completion_tokens', 'total_tokens'/.test(ACC_SEG),
  'A4 ★ accUsage 只累加三字段且 Number.isFinite 守卫（非数值丢弃）');
hasTeeth('A4 isFinite 守卫', (s) => { const i = s.indexOf(ACC_HEAD); return i >= 0 && /Number\.isFinite\(v\)/.test(s.slice(i, i + 600)); },
  AI, AI.replace('if (Number.isFinite(v))', 'if (v != null)'));

// ---------- B agent loop 累加 + 透传 ----------
section('B runAgentLoop 累加与返回体');
ok(AI.includes('let usageAcc = null;   // v3.97.2 #16：多轮用量累加（无 usage 的 provider 保持 null）'),
  'B1 ★ usageAcc 声明（null 起步）');
const B2LINE = 'if (r.usage) usageAcc = accUsage(usageAcc, r.usage);';
ok(AI.includes(B2LINE), 'B2 ★ 每轮成功后累加（失败轮不污染）');
hasTeeth('B2 累加调用', (s) => s.includes(B2LINE), AI, AI.replace(B2LINE, '// dropped'));

const nAcc = (AI.match(/\.\.\.\(usageAcc \? \{ usage: usageAcc \} : \{\}\)/g) || []).length;
ok(nAcc === 3, 'B3 ★ agent loop 三个 return 点（无工具 / 中止 / 收尾）条件展开 usage', 'n=' + nAcc);
hasTeeth('B3 返回点计数', (s) => (s.match(/\.\.\.\(usageAcc \? \{ usage: usageAcc \} : \{\}\)/g) || []).length === 3,
  AI, AI.replace('...(usageAcc ? { usage: usageAcc } : {})', 'turns: turnsUsed'));

const B4LINE = 'return r.usage ? { ok: true, text: r.text, usage: r.usage } : { ok: true, text: r.text };';
ok(AI.includes(B4LINE), 'B4 ★ ai:chat 零工具单轮路径条件展开 usage');
hasTeeth('B4 单轮透传', (s) => s.includes(B4LINE), AI, AI.replace(B4LINE, 'return { ok: true, text: r.text };'));

// ---------- C 渲染层尾缀（行为真跑） ----------
section('C 渲染层气泡尾缀');
const C1PRED = (s) => /res\.usage && Number\(res\.usage\.total_tokens\) > 0/.test(s);
ok(C1PRED(REN), 'C1 ★ total_tokens > 0 守卫（无 usage / 0 不显示不写 0）');
hasTeeth('C1 零守卫拒绝', C1PRED, REN, REN.replace('res.usage && Number(res.usage.total_tokens) > 0', 'res.usage != null'));

const nUsage = (REN.match(/className = 'ai-usage'/g) || []).length;
ok(nUsage === 1, 'C2 ★ .ai-usage 全库只注入一处（方案 1 只做主聊天，其余消费方不扩散）', 'n=' + nUsage);
ok(/u\.textContent = Number\(res\.usage\.total_tokens\)\.toLocaleString\(\) \+ ' tokens';/.test(REN),
  'C3 ★ 尾缀文本 = 精确值 toLocaleString + tokens（不加近似标记）');

// 行为真跑：抽 accUsage 纯函数进 new Function（花括号配平截取，防 for 循环内部 } 提前截断）
function extractFn(src, head) {
  const i = src.indexOf(head);
  if (i < 0) return '';
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(i, j + 1); }
  }
  return '';
}
try {
  const accSrc = extractFn(AI, ACC_HEAD);
  const accFn = new Function(accSrc + '\nreturn accUsage;');
  const accUsage = accFn();
  const r1 = accUsage(null, { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 });
  const r2 = accUsage(r1, { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 });
  const r3 = accUsage(r2, { prompt_tokens: 'bad', completion_tokens: null });
  const r4 = accUsage(null, {});
  ok(r1.total_tokens === 15 && r2.total_tokens === 18 && r2.prompt_tokens === 11 && r2.completion_tokens === 7,
    'C4 行为真跑：两轮累加 15→18 / 11 / 7');
  ok(r3.prompt_tokens === 11 && r3.completion_tokens === 7 && r3.total_tokens === 18,
    'C5 行为真跑：非数值轮不污染累计值');
  ok(Object.keys(r4).length === 0, 'C6 行为真跑：空 usage 不产出任何键（不写 0）');
  hasTeeth('C6 空对象行为', (s) => { try { return Object.keys((new Function(extractFn(s, ACC_HEAD) + '\nreturn accUsage;'))()(null, {})).length === 0; } catch (e) { return false; } },
    AI, AI.replace('const out = acc ? Object.assign({}, acc) : {};', "const out = acc ? Object.assign({}, acc) : { total_tokens: 0 };"));
} catch (e) {
  ok(false, 'C4-C6 行为真跑异常：' + e.message);
}

// ---------- D CSS ----------
section('D 样式（零新色值）');
const D1PRED = (s) => /\.ai-usage \{ font-size: 10px; color: var\(--text-dim\); text-align: right; margin-top: 4px; white-space: nowrap; \}/.test(s);
ok(D1PRED(CSS), 'D1 ★ .ai-usage 走既有 --text-dim（零新色值）');
hasTeeth('D1 变量色', D1PRED, CSS,
  CSS.replace('.ai-usage { font-size: 10px; color: var(--text-dim); text-align: right; margin-top: 4px; white-space: nowrap; }',
    '.ai-usage { font-size: 10px; color: #888888; text-align: right; margin-top: 4px; white-space: nowrap; }'));
// v3.97.3 收窄：原「全串 ai-usage 计数 = 2」会被新选择器 .ai-usage-line 撞红（子串计数污染），
// 改为只数**精确规则选择器** `.ai-usage {`（本条只对自己的规则负责，ai-usage-line 归 v3973 专项）
ok((CSS.match(/\.ai-usage \{/g) || []).length === 1, 'D2 ★ CSS 内 .ai-usage 规则恰 1 条（精确选择器计数）',
  'n=' + (CSS.match(/\.ai-usage \{/g) || []).length);

// ---------- E 镜像与版本钉 ----------
section('E 镜像同步与版本钉');
ok(md5(REN) === md5(MIR_REN), 'E1 ★ renderer.js 镜像 md5 SAME');
ok(md5(CSS) === md5(MIR_CSS), 'E2 ★ styles.css 镜像 md5 SAME');
ok(PKG.includes('"version": "3.99.3"') && CONF.includes('"version": "3.99.3"'),
  'E3 ★ 版本双真源 = 3.99.3');
hasTeeth('E3 版本钉', (s) => s.includes('"version": "3.99.3"'), PKG, PKG.replace('"version": "3.99.3"', '"version": "0.0.0"'));

console.log('\n========== 汇总 ==========');
console.log('pass=' + pass + ' fail=' + fail + (fail ? '\nFAIL:\n' + fails.map((f) => '  - ' + f).join('\n') : '  ALL GREEN'));
process.exit(fail ? 1 : 0);
