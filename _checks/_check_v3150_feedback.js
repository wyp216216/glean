/* ============================================================================
 * _check_v3150_feedback.js —— v3.15.0 若云老师 2026-11-11 十条反馈专项门禁
 *
 * A 组（桥诚实化）：tauri-poc/bridge.js 未迁移通道不再伪造 {} / []：
 *   此前 getSyncConfig 调用失败被 catch 吞掉回落 fallback 的 []，渲染层读 .message
 *   变 undefined →「配置载入失败：undefined」；aiProviders 回 null →「主进程未返回
 *   服务商列表」；aiAgentsScaffold 回 [] →「创建失败：未知错误」。三条同根。
 *   ① invoke 失败：真实错误上浮 { ok:false, error:'调用失败：…' }，不再吞进 fallback；
 *   ② 对象型通道兜底：{} → { ok:false, error:'该功能模块尚未迁移到 Tauri 版…', pending:true }。
 * B 组（服务商预设内置）：bridge.js BUILTIN_PROVIDERS 与真源 ai/index.js PROVIDERS
 *   逐字段同步（五家：openai/deepseek/moonshot/ollama/custom），get 陷阱 aiProviders
 *   分支在位。Tauri 版 ai 模块整体未迁移，但预设表是纯常量随桥内置 → 下拉有内容可填。
 * C 组（其余反馈条目，随本批各条追加）
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '');
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);

let pass = 0, fail = 0; const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n--- ' + t + ' ---'); }
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const BR = read('tauri-poc/bridge.js');
const AI = read('ai/index.js');

/* ======================= A 组：桥诚实化 ======================= */
section('A 桥诚实化：未迁移通道不再伪造 {} / []');
{
  // v3.15.3：对象型分支必须排在列表型之前 —— getSyncConfig 以 get 开头，反序会先命中
  //   「列表型前缀」拿到 []，渲染层只能显示兜底文案而丢 PENDING_ERR 人话（真机探针 S3 实测）。
  const objIdx = BR.indexOf('/Config|Settings|Status|');
  const listIdx = BR.indexOf('/^(list|get|tree|');
  ok(objIdx >= 0 && listIdx >= 0 && objIdx < listIdx,
    'A0 对象型分支先于列表型分支（getSyncConfig 这类 get 前缀 + Config 后缀的名字不掉进 []）');
  ok(/return Promise\.resolve\(\{ ok: false, code: 'TAURI_PENDING', error: PENDING_ERR, message: PENDING_ERR, pending: true \}\)/.test(BR),
    'A1 对象型兜底信封齐四个字段 { ok:false, code, error, message, pending }（消费方读哪个都有人话）');
  // v3.15.3：信封补齐 message + code —— syncErrText 只读 res.message、部分页面读 res.code 查表，
  //   只给 error 字段的话渲染层照样拼出「undefined」（真机截图复现过一次，本断言为防止再犯）
  ok(/var PENDING_ERR = '该功能模块尚未迁移到 Tauri 版（桌面完整版可用）'/.test(BR),
    'A2 PENDING_ERR 是人话（不是 undefined / 未知错误）');
  ok(/var msg = '调用失败：' \+ \(\(e && \(e\.message \|\| String\(e\)\)\) \|\| '未知异常'\);\s*\n\s*return \{ ok: false, code: 'TAURI_INVOKE_FAIL', error: msg, message: msg, pending: true \};/.test(BR),
    'A4 invoke 失败真实错误上浮且 message 与 error 同文（不再吞进 fallback）');
  ok(/const msg = res\.message \|\| res\.error \|\| '同步出现问题';/.test(read('renderer.js')),
    'A4b syncErrText 兜底链 message→error→固定文案（渲染层最后一道防线）');
  ok(!/console\.warn\('\[bridge\] command failed:', cmd, e\);\s*\n\s*return fallback\(name\)/.test(BR),
    'A5 catch 不再回落 fallback（吞错链路已断）');
  // 有牙：A2 退回伪造 {} → 红
  hasTeeth('A2 对象型兜底诚实失败',
    (src) => /return Promise\.resolve\(\{ ok: false, code: 'TAURI_PENDING', error: PENDING_ERR, message: PENDING_ERR, pending: true \}\)/.test(src),
    BR, repAll(BR, 'return Promise.resolve({ ok: false, code: \'TAURI_PENDING\', error: PENDING_ERR, message: PENDING_ERR, pending: true });',
      'return Promise.resolve({});'));
  // 有牙：A4 退回吞错 → 红
  hasTeeth('A4 真实错误上浮',
    (src) => /code: 'TAURI_INVOKE_FAIL', error: msg, message: msg, pending: true/.test(src),
    BR, repAll(BR, "return { ok: false, code: 'TAURI_INVOKE_FAIL', error: msg, message: msg, pending: true };",
      'return fallback(name);'));
}

/* ======================= B 组：服务商预设内置 ======================= */
section('B 服务商预设内置（镜像 ai/index.js PROVIDERS）');
{
  ok(/var BUILTIN_PROVIDERS = \[/.test(BR), 'B1 BUILTIN_PROVIDERS 表在位');
  ok(/if \(name === 'aiProviders'\) \{/.test(BR) && /BUILTIN_PROVIDERS\.map\(function \(p\) \{/.test(BR),
    'B2 get 陷阱 aiProviders 分支在位（返回五字段 map）');
  // 与真源逐条同步：从两个文件各抽出 { id, label, baseUrl, keyRequired, modelHint } 行，
  // 按 id 对齐后逐字段比对（真源 PROVIDERS 行可能断行，此处逐家正则锚定）。
  const FIELDS = ['openai', 'deepseek', 'moonshot', 'ollama', 'custom'];
  const grabMirror = (src, id) => {
    const m = src.match(new RegExp("\\{ id: '" + id + "', label: '([^']*)', baseUrl: '([^']*)', keyRequired: (true|false), modelHint: '([^']*)' \\}"));
    return m && { label: m[1], baseUrl: m[2], keyRequired: m[3], modelHint: m[4] };
  };
  const grabTruth = (src, id) => {
    const m = src.match(new RegExp("id: '" + id + "', label: '([^']*)', baseUrl: '([^']*)', keyRequired: (true|false), modelHint: '([^']*)'"));
    return m && { label: m[1], baseUrl: m[2], keyRequired: m[3], modelHint: m[4] };
  };
  for (const id of FIELDS) {
    const t = grabTruth(AI, id), b = grabMirror(BR, id);
    ok(!!t && !!b && t.label === b.label && t.baseUrl === b.baseUrl
      && t.keyRequired === b.keyRequired && t.modelHint === b.modelHint,
      'B3-' + id + ' 预设与真源逐字段一致',
      t && b ? '' : '(抽取失败 t=' + !!t + ' b=' + !!b + ')');
  }
  // 有牙：镜像 baseUrl 改一个字符 → 红
  hasTeeth('B3-deepseek 镜像同步',
    (src) => { const b = grabMirror(src, 'deepseek'); return !!b && b.baseUrl === 'https://api.deepseek.com'; },
    BR, repAll(BR, "baseUrl: 'https://api.deepseek.com'", "baseUrl: 'https://api.deepseek.com/v2'"));
}

/* ======================= C 组：AI 面板左侧位布局 ======================= */
const CS = read('styles.css');
const R = read('renderer.js');
const H = read('index.html');
const PRE = read('preload.js');
section('C AI 面板换到左侧位后的布局（v3.15.1）');
{
  const leftPaneRule = (CS.match(/body\[data-ai-side='left'\] #shell-row > #ai-pane \{\s*border-left: none;[\s\S]{0,200}?\}/) || [''])[0];
  ok(/border-right:\s*1px solid var\(--line\)/.test(leftPaneRule),
    'C1 左侧位 AI 面板右缘补缝（原先两条边界零描边 → AI 与正文糊成一整块）', leftPaneRule ? '' : '(规则未取到)');
  ok(/border-left:\s*none/.test(leftPaneRule),
    'C2 左侧位左缘去掉重复边线（树侧已有 #sidebar border-right 承担，防双线）');
  ok(/body\[data-ai-side='left'\] #ai-pane \.ai-model \{ display: none; \}/.test(CS),
    'C3 左侧位隐去头部模型名（窄宽下挤出半个字），右侧位零影响');
  ok(/body\[data-ai-side='left'\] #ai-pane \.ai-head \{ padding: 0 10px; gap: 6px; \}/.test(CS),
    'C4 左侧位头部收紧内边距与间距（44px 高度不动，_check_v211 仍绿）');
  ok(/\.ai-head \{[\s\S]{0,300}?height: 44px;/.test(CS), 'C5 .ai-head 基础高度 44px 未被改动（_check_v211 判据位）');
  // 折叠钮朝向随位置
  const sideFn = (R.match(/function paintAiPaneSide\(\)[\s\S]{0,1400}?\n\}/) || [''])[0];
  // v3.85.0 显式重基线（若云老师 2026-11-28：AI 展开钮点了就消失）：按钮升级「AI 开/收切换」，
  //   图标恒为 spark（data-icon 真源），v3.15.1 的 »/« 字形朝向退役 → 方向语义迁入 title 文字。
  //   C6 由「钉 label 行」改为「钉 innerHTML 不再被覆盖（负向）+ 方向 title 在场（正向）」。
  ok(!/col\.textContent = label;/.test(sideFn) && !/const label = left \? '«' : '»';/.test(sideFn),
    'C6 v3.85.0：paintAiPaneSide 不再覆盖 #ai-collapse 字形（spark SVG 常驻，»/« 朝向退役）');
  ok(/col\.title = \(side === 'left'\) \? '收起 AI 栏（收向左）' : '收起 AI 栏（收向右）';/.test(sideFn),
    'C7 折叠钮 title 方向语义仍在（v3.85.0 文案：收起 AI 栏·收向左/右）');
  ok(/function aiPaneWOf\(side\)[\s\S]{0,400}?AI_W_DEFAULT_LEFT/.test(R),
    'C8 左位缺省宽独立（AI_W_DEFAULT_LEFT = 340，比右位 380 窄一档）');
  ok(/const AI_W_DEFAULT_LEFT = 340;/.test(R), 'C9 AI_W_DEFAULT_LEFT 常量在位');
  hasTeeth('C1 左侧位右缘补缝',
    (src) => /body\[data-ai-side='left'\] #shell-row > #ai-pane \{\s*border-left: none;[\s\S]{0,200}?border-right:\s*1px solid var\(--line\)/.test(src),
    CS, repAll(CS, '  border-right: 1px solid var(--line);\n}', '}'));
  // v3.85.0 显式重基线：旧牙咬 label 行（已退役）→ 改咬「方向 title 行」，变异 = title 改成单向恒右
  hasTeeth('C6 方向 title（v3.85.0 文案）',
    (src) => /col\.title = \(side === 'left'\) \? '收起 AI 栏（收向左）' : '收起 AI 栏（收向右）';/.test(src),
    R, repAll(R, "col.title = (side === 'left') ? '收起 AI 栏（收向左）' : '收起 AI 栏（收向右）';", "col.title = '收起 AI 栏（收向右）';"));
}

/* ======================= D 组：悬停后文字仍可读 ======================= */
section('D 悬停可读：实心强调按钮的 hover 不再被中性底顶掉');
{
  ok(/button:hover:where\(:not\(\.primary\)\):where\(:not\(\.active\)\):where\(:not\(:disabled\)\) \{\s*background-image:\s*linear-gradient\(var\(--fill-hover\), var\(--fill-hover\)\);\s*\}/.test(CS),
    'D1 全局 hover 改「叠层」而非「替换背景」（保住实心按钮的 accent 底）');
  ok(!/button:hover:where\(:not\(\.primary\)\):where\(:not\(\.active\)\):where\(:not\(:disabled\)\) \{ background: var\(--fill-hover\); \}/.test(CS),
    'D2 旧的「替换背景」写法已退役（白字压浅底不可见的根因）');
  const ewb = (CS.match(/\.ewb-add \{[\s\S]{0,200}?\}/) || [''])[0];
  ok(/color:\s*var\(--on-accent\)/.test(ewb) && /background:\s*var\(--accent\)/.test(ewb),
    'D3 「＋ 新建摘抄」实心强调按钮底色/字色成对（hover 前即已达标）');
  ok(!/\.ewb-add:hover \{[^}]*background:/.test(CS),
    'D4 .ewb-add 自身 hover 不改背景（只调亮度），叠层规则即可保住可读性');
  hasTeeth('D1 hover 叠层',
    (src) => /background-image:\s*linear-gradient\(var\(--fill-hover\), var\(--fill-hover\)\)/.test(src),
    CS, repAll(CS, 'background-image: linear-gradient(var(--fill-hover), var(--fill-hover));', 'background: var(--fill-hover);'));

  // D5 ★ 字色这一半：真机测出 button:hover 的 color:var(--accent) 会把实心按钮白字刷成底色同色
  //   （对比度 1:1，字消失）。兜法是一份「单类实心按钮」例外名单，此处**双向对齐**：
  //   扫描 styles.css 里所有「accent 底 + on-accent 字」的单类选择器，名单少一个 / 多一个都翻红。
  const blocks = CS.match(/([^{}]+)\{([^{}]*)\}/g) || [];
  const filled = [];
  for (const b of blocks) {
    const i = b.indexOf('{');
    const sel = b.slice(0, i).replace(/\/\*[\s\S]*?\*\//g, '').trim();
    const body = b.slice(i + 1);
    if (!/background:\s*var\(--accent\)/.test(body) || !/color:\s*var\(--on-accent\)/.test(body)) continue;
    // 单类选择器（0,1,0）才压不过 button:hover(0,1,1)：带 id / 后代 / 双类的自身特异度已够
    if (/^\.[A-Za-z][\w-]*$/.test(sel)) filled.push(sel);
  }
  // 只对真 <button> 提要求：button:hover 不命中 <span>/<div> 徽标（如 .hist-item-badge 是「最新」角标）
  const isButtonish = (cls) => {
    const name = cls.slice(1);
    if (new RegExp('<button[^>]*class="[^"]*\\b' + name + '\\b').test(H)) return true;
    const idx = R.search(new RegExp("className\\s*=\\s*'[^']*\\b" + name + '\\b'));
    if (idx < 0) return true; // 找不到创建点 → 保守按按钮算（宁可多要求一条）
    // 取**最近一次** createElement 判定元素类型（整段窗口里可能还有前一个 div 的创建）
    const back = R.slice(Math.max(0, idx - 400), idx);
    const ms = back.match(/createElement\(\s*'([a-z]+)'/g) || [];
    const last = ms.length ? ms[ms.length - 1] : '';
    return !/'(span|div)'/.test(last);
  };
  const filledBtn = filled.filter(isButtonish);
  const excRule = (CS.match(/\.cloud-sync:hover[^{]*\{[^}]*color:\s*var\(--on-accent\);[^}]*\}/) || [''])[0];
  const excSet = (excRule.match(/\.[A-Za-z][\w-]*:hover/g) || []).map((x) => x.replace(':hover', ''));
  const missing = filledBtn.filter((x) => excSet.indexOf(x) < 0);
  const stale = excSet.filter((x) => filledBtn.indexOf(x) < 0);
  ok(filledBtn.length >= 8, 'D5a 扫到实心强调按钮清单（accent 底 + on-accent 字的单类 <button>）',
    'n=' + filledBtn.length + '（另有非按钮元素 ' + (filled.length - filledBtn.length) + ' 项不计）→ ' + filledBtn.join(','));
  ok(missing.length === 0, 'D5b 每个单类实心按钮都在 hover 字色例外名单里（漏一个 = 悬停字消失）', 'missing=' + JSON.stringify(missing));
  ok(stale.length === 0, 'D5c 例外名单无过期项（写了但已不实心的 → 名单与实现脱钩）', 'stale=' + JSON.stringify(stale));
  hasTeeth('D5b 例外名单完整性',
    (src) => {
      const bl = src.match(/([^{}]+)\{([^{}]*)\}/g) || [];
      const f = [];
      for (const b of bl) {
        const i = b.indexOf('{');
        const sel = b.slice(0, i).replace(/\/\*[\s\S]*?\*\//g, '').trim();
        const body = b.slice(i + 1);
        if (!/background:\s*var\(--accent\)/.test(body) || !/color:\s*var\(--on-accent\)/.test(body)) continue;
        if (/^\.[A-Za-z][\w-]*$/.test(sel)) f.push(sel);
      }
      const r = (src.match(/\.cloud-sync:hover[^{]*\{[^}]*color:\s*var\(--on-accent\);[^}]*\}/) || [''])[0];
      const e = (r.match(/\.[A-Za-z][\w-]*:hover/g) || []).map((x) => x.replace(':hover', ''));
      // 与 D5b 同口径：只对真 <button> 要求（<span>/<div> 徽标不在 button:hover 射程内）
      const btn = f.filter((cls) => {
        const nm = cls.slice(1);
        const ix = R.search(new RegExp("className\\s*=\\s*'[^']*\\b" + nm + '\\b'));
        if (ix < 0) return true;
        const back = R.slice(Math.max(0, ix - 400), ix);
        const ms = back.match(/createElement\(\s*'([a-z]+)'/g) || [];
        const last = ms.length ? ms[ms.length - 1] : '';
        return !/'(span|div)'/.test(last);
      });
      return btn.length > 0 && btn.every((x) => e.indexOf(x) >= 0);
    },
    CS, repAll(CS, ', .login-phone-submit:hover', ''));
}

/* ======================= E 组：其余反馈条目 ======================= */
section('E 其余反馈（新建显著化 / 关于页 / 页签中文 / 绑定弹窗退役 / 手机号登录）');
{
  // E1 侧栏一级「新建文档」
  ok(/<button type="button" id="btn-side-new" title="新建文档 · 选模板（Ctrl\+N）">＋ 新建文档<\/button>/.test(H),
    'E1 侧栏首行有高对比「＋ 新建文档」一级入口');
  ok(/el\('btn-side-new'\)\.addEventListener\('click', \(\) => \{ const x = el\('btn-new-file'\); if \(x\) x\.click\(\); \}\)/.test(R),
    'E2 新入口复用 #btn-new-file 同一模板选择链路（零新逻辑）');
  ok(/#btn-side-new \{[\s\S]{0,300}?background:\s*var\(--accent\)/.test(CS),
    'E3 新入口是 accent 实底（比原来的小「＋」显著）');

  // E4 设置 → 关于
  ok(/\{ key: 'about', label: '关于', alias: '关于 版本 about version 更新 升级 软件信息' \}/.test(R),
    'E4 设置导航有「关于」项');
  ok(/function buildAboutSettingsBody\(content\) \{/.test(R) && /buildAboutSettingsBody\(content\); \/\/ v3\.15\.0：关于/.test(R),
    'E5 关于页渲染函数与分派在位');
  ok(/function gleanMetaOf\(\)[\s\S]{0,400}?window\.GLEAN_META/.test(R), 'E6 版本号来自 window.GLEAN_META');
  ok(/version: '__GLEAN_VERSION__', line: 'tauri'/.test(BR) && /replaceAll\('__GLEAN_VERSION__', ver\)/.test(read('tauri-poc/copy-frontend.js')),
    'E7 Tauri 侧版本占位由 copy-frontend 生成期注入（与根 package.json 单真源）');
  ok(/contextBridge\.exposeInMainWorld\('GLEAN_META', GLEAN_META\);/.test(PRE),
    'E8 Electron 侧经 contextBridge 暴露 GLEAN_META');
  const PRE_CODE = PRE.replace(/^\s*\/\/.*$/gm, ''); // 去行注释，避免注释里举例的 app.getVersion() 误判
  ok(!/contextBridge, ipcRenderer, webUtils, app \}/.test(PRE_CODE) && !/app\.getVersion\(\)/.test(PRE_CODE),
    'E9 preload 不再取 electron.app（app 是主进程模块，取它会抛错并让 window.api 全挂）');
  ok(/fs\.readFileSync\(path\.join\(__dirname, 'package\.json'\)/.test(PRE),
    'E10 版本改为读包内 package.json（dev / asar 同一路径语义）');

  // E11 资源面板页签中文化
  ok(/>专家<\/button>/.test(H) && />技能<\/button>/.test(H) && />连接器|>MCP<\/button>/.test(H),
    'E11 资源面板页签中文化（专家 / 技能 / MCP）');
  ok(!/>Agent<\/button>|>Skill<\/button>/.test(H), 'E12 英文字面页签已退役');

  // E13 绑定引导弹窗退役
  const guide = (R.match(/function maybeFnLibFirstGuide\(fn\)[\s\S]{0,900}?\n\}/) || [''])[0];
  ok(guide && !/openModal\(/.test(guide),
    'E13 未绑专用目录不再首进弹窗（改轻提示，不打断）', guide ? '' : '(函数未取到)');
  hasTeeth('E13 绑定弹窗退役',
    (src) => { const g = (src.match(/function maybeFnLibFirstGuide\(fn\)[\s\S]{0,900}?\n\}/) || [''])[0]; return !!g && !/openModal\(/.test(g); },
    R, repAll(R, 'function maybeFnLibFirstGuide(fn) {', 'function maybeFnLibFirstGuide(fn) { openModal({});'));

  // E14 手机号登录
  ok(/login-phone-input/.test(R) && /id = 'login-code-input'/.test(R),
    'E14 登录弹窗有手机号与验证码输入框');
  ok(/\^1\[3-9\]\\d\{9\}\$/.test(R), 'E15 手机号按大陆号段校验');
  ok(/typeof api\.smsSend !== 'function'/.test(R) && /typeof api\.smsVerify !== 'function'/.test(R),
    'E16 短信通道未接入时如实提示（不假装发码、不伪造登录态）');
  ok(/persist\(\{ account: \{ loggedIn: true, provider: 'phone'/.test(R),
    'E17 登录成功写 provider:phone（仅在校验通过分支）');
  ok(!/二维码占位/.test(R), 'E18 微信扫码占位已退役');
  ok(/\.login-phone-submit \{/.test(CS) && /\.login-qr \{/.test(CS),
    'E19 新面板样式在位，且 .login-qr 保留（_check_v31210_fix E5 仍钉）');
  const loginFn = (R.match(/function openLoginModal\(\)[\s\S]*?\n\}/) || [''])[0];
  ok(/code\.autocomplete = 'one-time-code'/.test(loginFn) && !/addEventListener\('paste'/.test(loginFn),
    'E20 验证码支持系统自动填充，未拦截粘贴（WCAG 3.3.8 认证禁拦粘贴）', loginFn ? '' : '(登录函数未取到)');
}

/* ======================= 汇总 ======================= */
console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail + ' (teeth=' + teeth + ')');
console.log('============================================');
if (fail > 0) { fails.forEach((f) => console.error('FAIL: ' + f)); process.exit(1); }
