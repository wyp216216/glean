// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v215_provider.js —— v2.15 M1「Ollama 一键连接 + provider 预设」专项门禁
 *
 * 覆盖：
 *   A main.js `ipcMain.handle(` 计数仍 === 38（ai:providers 必须挂 ai/index.js 内 register）
 *   B provider 预设表 5 项齐全（openai/deepseek/moonshot/ollama/custom），ollama keyRequired===false
 *   C ai/index.js 静态：key 校验处走 `keyRequiredOf(c.provider)` 分支（ai:test / ai:chat / ai:session:title 三处）
 *   D ai:config:set 白名单收 provider；publicCfg 增加 provider / keyRequired 两字段
 *   E preload.js 暴露 aiProviders → ai:providers
 *   F **真值单测**（起 createAi + 假 ipcMain + 假 fetch）：ollama（无 key）→ 发请求且不带 Authorization；
 *     deepseek（无 key）→ 1001「请先填写 ApiKey」（绝不发请求）
 *   G「有牙」自证 ≥ 5 处（原样 PASS / 变异 FAIL）
 *
 * 纪律（沿用 _check_v214_*.js）：纯 Node 可跑、不启 GUI、不联网（fetch 用桩替换）；关键否定断言配有牙自证；
 *   收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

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

const MAIN = readSrc('main.js');
const AI = readSrc('ai/index.js');
const PRE = readSrc('preload.js');

// ============================================================
section('A. main.js ipcMain.handle 计数仍 === 38');
// ============================================================
const handleCount = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
ok(handleCount === 38, 'A1 ★ main.js `ipcMain.handle(` 计数 === 38', 'count=' + handleCount);
hasTeeth('A handle 计数', (src) => (src.match(/ipcMain\.handle\(/g) || []).length === 38,
  MAIN, MAIN + "\nipcMain.handle('evil:new', () => {});\n");
ok(AI.indexOf("ipcMain.handle('ai:providers'") >= 0, "A2 ai/index.js 注册 ai:providers 通道（未污染 main.js）");
ok(MAIN.indexOf("ipcMain.handle('ai:providers'") < 0, "A3 反向：main.js 内无 ai:providers（通道全在 ai 模块内）");

// ============================================================
section('B. provider 预设表 5 项齐全（纯函数真跑）');
// ============================================================
let MOD = null;
try { MOD = require(path.join(__dirname, '..', 'ai/index')); } catch (_) { MOD = null; }
ok(!!MOD && Array.isArray(MOD.PROVIDERS), 'B0 成功 require ai/index.js 且导出 PROVIDERS 数组');
const P = (MOD && MOD.PROVIDERS) || [];
const byId = {}; P.forEach((p) => { byId[p.id] = p; });
const WANT_IDS = ['openai', 'deepseek', 'moonshot', 'ollama', 'custom'];
ok(WANT_IDS.every((id) => !!byId[id]), 'B1 ★ 5 项预设齐全：' + WANT_IDS.join(' / '), '实际=' + P.map((x) => x.id).join(','));
ok(P.length === 5, 'B2 恰好 5 项（无多余项）', 'len=' + P.length);
ok(byId.openai && byId.openai.baseUrl === 'https://api.openai.com' && byId.openai.keyRequired === true,
  'B3 openai：baseUrl=https://api.openai.com，keyRequired=true');
ok(byId.deepseek && byId.deepseek.baseUrl === 'https://api.deepseek.com' && byId.deepseek.keyRequired === true,
  'B4 deepseek：baseUrl=https://api.deepseek.com，keyRequired=true');
ok(byId.moonshot && byId.moonshot.baseUrl === 'https://api.moonshot.cn' && byId.moonshot.keyRequired === true,
  'B5 moonshot：baseUrl=https://api.moonshot.cn，keyRequired=true');
ok(byId.ollama && byId.ollama.baseUrl === 'http://localhost:11434/v1' && byId.ollama.keyRequired === false,
  'B6 ★ ollama：baseUrl=http://localhost:11434/v1，keyRequired=false（免 key 核心缺陷）');
ok(byId.custom && byId.custom.baseUrl === '' && byId.custom.keyRequired === true,
  'B7 custom：baseUrl=""（用户自填），keyRequired=true');
ok(P.every((x) => typeof x.modelHint === 'string' && x.modelHint.length > 0), 'B8 每项均有 modelHint（渲染层 placeholder）');
ok(MOD && typeof MOD.keyRequiredOf === 'function', 'B9 导出 keyRequiredOf 纯函数');
if (MOD && typeof MOD.keyRequiredOf === 'function') {
  ok(MOD.keyRequiredOf('ollama') === false && MOD.keyRequiredOf('openai') === true
    && MOD.keyRequiredOf('deepseek') === true && MOD.keyRequiredOf('moonshot') === true
    && MOD.keyRequiredOf('custom') === true, 'B10 ★ keyRequiredOf：ollama=false，其余=true');
  ok(MOD.keyRequiredOf('bogus') === true && MOD.keyRequiredOf(undefined) === true && MOD.keyRequiredOf(null) === true,
    'B11 未知/空 provider → keyRequired 兜底 true（脏配置不发放免 key 通行证）');
  ok(MOD.normalizeProvider('bogus') === 'custom' && MOD.normalizeProvider('ollama') === 'ollama'
    && MOD.normalizeProvider(undefined) === 'custom', 'B12 normalizeProvider 未知 → 默认 custom');
}
hasTeeth('B ollama keyRequired=false（改 true 即翻红）', (src) =>
  /id: 'ollama'[^}]*keyRequired: false/.test(src),
  AI, AI.replace("keyRequired: false, modelHint: 'qwen2.5:7b'", "keyRequired: true, modelHint: 'qwen2.5:7b'"));

// ============================================================
section('C. ai/index.js 静态：key 校验走 keyRequiredOf 分支');
// ============================================================
const needKeyCount = (src) => (src.match(/const needKey = keyRequiredOf\(c\.provider\)/g) || []).length;
ok(needKeyCount(AI) === 3, 'C1 ★ key 校验三处均 `const needKey = keyRequiredOf(c.provider)`（ai:test / ai:chat / ai:session:title）', 'count=' + needKeyCount(AI));
ok(/if \(needKey && !key\) return \{ ok: false, code: 1001, error: '请先填写 ApiKey' \}/.test(AI),
  "C2 ★ ai:test 分支：仅 needKey 时才报「请先填写 ApiKey」");
ok(/if \(needKey && !key\) return \{ ok: false, code: 1001, error: '请先在 AI 设置里填写 ApiKey' \}/.test(AI),
  "C3 ★ ai:chat 分支：仅 needKey 时才报「请先在 AI 设置里填写 ApiKey」");
ok(!/^\s*if \(!key\) return \{ ok: false, code: 1001, error: '请先填写 ApiKey' \}/m.test(AI),
  'C4 ★ 反向：已无「无条件 !key 拦截」（旧缺陷已抹除）');
ok(/if \(key\) headers\.Authorization = 'Bearer ' \+ key;/.test(AI)
  && !/headers: \{ 'Content-Type': 'application\/json', Authorization: 'Bearer ' \+ key \}/.test(AI),
  'C5 ★ Authorization 仅在 key 非空时附加（免 key provider 不带该头）');
hasTeeth('C keyRequired 门控（摘掉一处即翻红）', (src) =>
  (src.match(/const needKey = keyRequiredOf\(c\.provider\)/g) || []).length === 3
  && /if \(needKey && !key\)/.test(src),
  AI, AI.replace(/const needKey = keyRequiredOf\(c\.provider\);/, 'const needKey = true;'));

// ============================================================
section('D. ai:config:set 白名单 + publicCfg 新字段');
// ============================================================
ok(/if \(typeof p\.provider === 'string' && PROVIDER_IDS\.indexOf\(p\.provider\) >= 0\) \{ prof\.provider = p\.provider; c\.provider = p\.provider; \}/.test(AI),
  'D1 ★ ai:config:set 白名单收 provider（非法值忽略；v3.84.0 起写入当前档并镜像顶层）');
{
  const i = AI.indexOf('function publicCfg()');
  const body = AI.slice(i, i + 500);
  const ret = body.slice(body.indexOf('return {'), body.indexOf('};'));
  ok(/provider: pid/.test(ret) && /keyRequired: keyRequiredOf\(pid\)/.test(ret),
    'D2 ★ publicCfg 增加 provider + keyRequired 两字段');
  ok(/hasKey: !!c\.keyEncrypted/.test(ret) && /keyTail: c\.keyTail/.test(ret),
    'D3 publicCfg 原有 hasKey/keyTail 保留（旧字段不丢）');
  hasTeeth('D publicCfg 含 keyRequired', (src) => {
    const k = src.indexOf('function publicCfg()');
    const b = src.slice(k, k + 500);
    return /keyRequired: keyRequiredOf\(pid\)/.test(b);
  }, AI, AI.replace('keyRequired: keyRequiredOf(pid),', ''));
}

// ============================================================
section('E. preload.js 暴露 aiProviders');
// ============================================================
ok(/aiProviders:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('ai:providers'\)/.test(PRE),
  "E1 ★ preload.aiProviders → ai:providers");
hasTeeth('E preload aiProviders', (src) =>
  /aiProviders:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('ai:providers'\)/.test(src),
  PRE, PRE.replace("aiProviders: () => ipcRenderer.invoke('ai:providers')", ''));

// ============================================================
section('F. 真值单测：ollama 免 key 真发请求 / deepseek 无 key 必拦');
// ============================================================
(async () => {
  let tmp = null;
  try { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v215-prov-')); } catch (_) { tmp = null; }
  const handlers = {};
  const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
  let mod = null;
  try {
    if (MOD && typeof MOD.createAi === 'function') {
      mod = MOD.createAi({
        userDataDir: () => tmp,
        safeStorage: {
          isEncryptionAvailable: () => true,
          encryptString: (s) => Buffer.from(String(s), 'utf-8'),
          decryptString: (b) => Buffer.from(b).toString('utf-8'),
        },
        getWindow: () => null,
        diag: () => {},
        activeLib: () => null,
        safeJoin: (root, rel) => path.resolve(root, rel),
      });
      mod.register(ipcMain);
    }
  } catch (e) { mod = null; }
  ok(!!mod && !!handlers['ai:test'] && !!handlers['ai:config:set'] && !!handlers['ai:providers'],
    'F0 createAi().register 后拿到 ai:test / ai:config:set / ai:providers 三 handler');

  // 拦截 fetch：记录请求（url/headers），返回一个 200 空应答
  let calls = [];
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => {
    calls.push({ url, headers: (opts && opts.headers) || {} });
    return { ok: true, status: 200, text: async () => '{}' };
  };
  try {
    if (handlers['ai:providers']) {
      const list = handlers['ai:providers']();
      ok(Array.isArray(list) && list.length === 5 && list.find((x) => x.id === 'ollama').keyRequired === false,
        'F1 ai:providers 返回 5 项数组且 ollama.keyRequired=false');
    }

    // F2：ollama + 空 key → publicCfg.keyRequired===false；ai:test 真发请求且不带 Authorization
    await handlers['ai:config:set']({}, { provider: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5:7b', clearKey: true });
    const cfg = handlers['ai:config:get']();
    ok(cfg.provider === 'ollama' && cfg.keyRequired === false && cfg.hasKey === false,
      'F2 ★ ollama 免 key：publicCfg.keyRequired===false / hasKey===false', JSON.stringify(cfg));
    calls = [];
    const r2 = await handlers['ai:test']({}, undefined);
    const sent = calls[0];
    ok(r2 && r2.ok === true, 'F3 ★ ollama 无 key → ai:test 真发出请求并成功（不报「请先填写 ApiKey」）', JSON.stringify(r2));
    ok(!!sent && sent.url === 'http://localhost:11434/v1/chat/completions',
      'F4 ★ 请求打到 endpointOf(baseUrl) = …/v1/chat/completions', sent ? sent.url : '(无请求)');
    ok(!!sent && !sent.headers.Authorization,
      'F5 ★★ ollama 免 key：请求头**不含** Authorization（本地端点不带 Bearer）',
      sent ? 'headers=' + JSON.stringify(Object.keys(sent.headers)) : '(无请求)');

    // F6：deepseek + 空 key → 1001「请先填写 ApiKey」且**不发**任何请求
    await handlers['ai:config:set']({}, { provider: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', clearKey: true });
    const cfg2 = handlers['ai:config:get']();
    ok(cfg2.provider === 'deepseek' && cfg2.keyRequired === true, 'F6 deepseek：publicCfg.keyRequired===true', JSON.stringify(cfg2));
    calls = [];
    const r6 = await handlers['ai:test']({}, undefined);
    ok(r6 && r6.ok === false && r6.code === 1001 && /请先填写 ApiKey/.test(r6.error || ''),
      'F7 ★★ deepseek 无 key → ai:test 报 1001「请先填写 ApiKey」（旧行为不变）', JSON.stringify(r6));
    ok(calls.length === 0, 'F8 ★★ deepseek 无 key → 根本不发请求（先拦后发，省一次网络往返）', 'calls=' + calls.length);

    // F9：非法 provider 白名单忽略（仍为 deepseek）
    const r9 = await handlers['ai:config:set']({}, { provider: 'evil-provider' });
    ok(r9 && r9.ok === true && r9.config.provider === 'deepseek',
      'F9 非法 provider 被白名单忽略（保持 deepseek）', JSON.stringify(r9 && r9.config));
  } catch (e) {
    ok(false, 'F 真值单测段抛异常：' + ((e && e.message) || e));
  } finally {
    global.fetch = realFetch;
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
  }

  // ============================================================
  console.log('\n============================================');
  console.log('  v2.15 M1 provider 门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处）');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  process.exit(fail === 0 ? 0 : 1);
})();
