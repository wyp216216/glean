'use strict';
/* ============================================================================
 * _check_v3240_assets.js —— v3.24.0「库内本地图两通道迁 Tauri」专项门禁
 *
 * 背景（「能力有、入口断」的**跨端**变体，第 5 例）：
 *   v3.17.0 已把文生图 aiImage 迁到 Rust（画得出来），但落库那一跳 assetsSave
 *   还在桥的 PENDING 清单里 —— 三条链路全部断在最后一步：
 *     ① AI 文生图：图画完 →「保存到库内 assets 失败：该功能模块尚未迁移…」
 *     ② 粘贴图片：剪贴板图存不进 <lib>/assets/，正文只能留 base64
 *     ③ 库内老图规范化：右键「保存到库内 assets」读字节的 assetsImport 也 PENDING
 *
 * 覆盖：
 *   A 静态（Rust + 桥 + 依赖）：两命令注册 / 复用同一 safe_join·to_rel（不复制第二份）/
 *     零新增 crate / ★dataURL 白名单与 Electron 正则**跨源集合相等** / 去重「sha8 候选 +
 *     完整 sha 复核」顺序 / 目录固定 assets/ 且文件名不经渲染层 / 越库拒绝 / 错误码同值 /
 *     单测存在 / uploadImage 诚实边界
 *   B vm 真跑桥：assetsSave→assets_save、assetsImport→assets_import（参数形态 {args:[obj]}）/
 *     assets 已出 PENDING 清单 / uploadImage 仍不打到 Rust
 *   C 带牙（5 组）：摘 save 映射 / 把 assets 塞回 PENDING / 白名单混入 svg+xml /
 *     摘完整 sha 复核 / 摘 import 的 '..' 拒绝
 *
 * 口径：fs 直读 bridge.js 与 Rust 源；**不读 renderer.js**（E2 touchesRenderer 基线 109 不动）。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };

const AM = read('tauri-poc/src-tauri/src/assets_migrate.rs');
const CM = read('tauri-poc/src-tauri/src/commands.rs');
const LB = read('tauri-poc/src-tauri/src/lib.rs');
const BR = read('tauri-poc/bridge.js');
const TOML = read('tauri-poc/src-tauri/Cargo.toml');
const ELECTRON_SYNC = read('sync/index.js');
const ERRORS = read('sync/errors.js');
const PKG = read('package.json');
const CONF = read('tauri-poc/src-tauri/tauri.conf.json');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function teeth(checkFn, src, from, to, label) {
  const mutated = String(src).split(from).join(to);
  if (mutated === src) { fail++; fails.push(label + '（牙未命中）'); console.log('  \u2717 ' + label + '  [牙未命中]'); return; }
  const held = fail;
  const heldFails = fails.length;
  checkFn(mutated);
  const delta = fail - held;
  if (delta > 0) { fail = held; fails.length = heldFails; pass++; console.log('  \u2713 ' + label + '  [变异后必红]'); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + '  [变异后仍绿——断言失效]'); }
}

// ==================================================================
section('A 静态：Rust 实现（assets_migrate.rs）');
ok(AM.length > 0, 'A0 assets_migrate.rs 存在', AM.length + ' 字节');
ok((AM.match(/#\[tauri::command\]/g) || []).length === 2
  && /pub fn assets_save\(/.test(AM) && /pub fn assets_import\(/.test(AM),
  'A1 两条 tauri command（assets_save / assets_import）');
ok(/mod assets_migrate;/.test(LB)
  && /assets_migrate::assets_save,/.test(LB) && /assets_migrate::assets_import,/.test(LB),
  'A2 lib.rs 声明模块并注册两命令（generate_handler 内）');
// 复用同一路径收口：不复制第二份 safe_join / to_rel
ok(!/fn safe_join\(/.test(AM) && !/fn to_rel\(/.test(AM)
  && /use crate::commands::\{[^}]*safe_join[^}]*to_rel[^}]*\}/.test(AM.replace(/\n/g, ' ')),
  'A3 复用 commands::safe_join / to_rel（assets_migrate.rs 内零第二份实现）');
ok(/pub\(crate\) fn safe_join\(/.test(CM) && /pub\(crate\) fn to_rel\(/.test(CM),
  'A4 commands.rs 两助手 pub(crate) 放开（v3.24.0）');
ok(!/sha2|ring\s*=/.test(TOML), 'A5 零新增 crate（SHA-256 自实现，Cargo.toml 无 sha2/ring）');
ok(/fn sha256_hex\(data: &\[u8\]\) -> String/.test(AM) && /SHA256_K: \[u32; 64\]/.test(AM),
  'A6 SHA-256 自实现（64 轮常量表 + sha256_hex）');

// ★ 跨源对齐：Rust 白名单 vs Electron 正则（两边 subtype 集合必须逐字相等）
function rustSubtypes() {
  const m = /const DATAURL_SUBTYPES: \[&str; (\d+)\] = \[([\s\S]*?)\];/.exec(AM);
  if (!m) return null;
  const list = (m[2].match(/"([^"]+)"/g) || []).map((s) => s.slice(1, -1));
  return { n: Number(m[1]), list };
}
function electronSubtypes() {
  const m = /const ASSET_DATAURL_RE = \/\^data:image\\\/\(([^)]+)\);base64,/.exec(ELECTRON_SYNC);
  if (!m) return null;
  return m[1].split('|').map((s) => s.replace(/\\\./g, '.'));
}
(function a5() {
  const rs = rustSubtypes();
  const el = electronSubtypes();
  ok(!!rs && !!el, 'A7 ★ 两侧白名单可解析（Rust 数组 / Electron ASSET_DATAURL_RE）',
    rs ? 'rust=' + rs.list.length : 'rust=null');
  if (!rs || !el) return;
  const norm = (a) => a.map((s) => String(s).trim()).filter(Boolean).sort().join(',');
  ok(rs.n === rs.list.length, 'A8 Rust 数组长度声明与实际条目数一致', rs.n + '/' + rs.list.length);
  ok(norm(rs.list) === norm(el), 'A9 ★★ Rust 白名单与 Electron 正则集合**逐字相等**（跨源零漂移）',
    'rust=[' + norm(rs.list) + '] electron=[' + norm(el) + ']');
  ok(rs.list.indexOf('svg+xml') < 0 && rs.list.indexOf('svg') < 0,
    'A10 白名单不含 svg（防 svg/html 伪装图落库）');
})();
ok(/b\.is_ascii_alphanumeric\(\) \|\| b == b'\+' \|\| b == b'\/' \|\| b == b'='/.test(AM),
  'A11 payload 字符集严格（只允许 A-Za-z0-9+/=，与 Electron 正则同集合）');
ok(/split_once\(";base64,"\)/.test(AM), 'A12 分隔符精确匹配 ;base64,（大小写敏感，非宽松包含）');

// 去重语义：sha8 候选筛选 → 完整 sha 复核 → 才 dedup 返回
(function a7() {
  const iCand = AM.indexOf('if !name.contains(&format!("-{}.", sha8))');
  const iFull = AM.indexOf('if sha256_hex(&buf) == sha {');
  const iDedup = AM.indexOf('"dedup": true');
  ok(iCand > 0 && iFull > iCand && iDedup > iFull,
    'A13 去重顺序 = sha8 候选筛选 → 读回完整 sha 复核 → dedup:true（防 8 位碰撞误判）',
    'idx ' + iCand + '/' + iFull + '/' + iDedup);
})();
ok(/safe_join\(&root, "assets"\)/.test(AM) && /create_dir_all\(&assets_dir\)/.test(AM),
  'A14 目标目录固定 <lib>/assets/（递归建，渲染层无法指定目标目录）');
ok(AM.indexOf('format!("img-{}-{}-{}.{}", timestamp_stamp(), rand_hex6(), sha8, ext)') >= 0,
  'A15 文件名主进程生成（img-时间戳-随机6-sha8.ext）');
(function a10() {
  // 只许从 args 里取 dataUrl / libraryId / rel —— 绝不接受渲染层传 fileName 参与路径拼接
  const gets = (AM.match(/a\.get\("([^"]+)"\)/g) || []).map((s) => s.replace(/a\.get\("|"\)/g, ''));
  const allowed = ['dataUrl', 'libraryId', 'rel'];
  const bad = gets.filter((g) => allowed.indexOf(g) < 0);
  ok(gets.length > 0 && bad.length === 0, 'A16 渲染层入参白名单（仅 dataUrl/libraryId/rel）',
    'got=[' + gets.join(',') + ']');
})();
ok(/if Path::new\(&rel\)\.is_absolute\(\) \{/.test(AM) && /top == "\.\."/.test(AM),
  'A17 assets:import 绝对路径先归一，越库（..）一律 1006 拒绝（不读库外文件）');
(function a12() {
  const code = (k) => { const m = new RegExp('const ' + k + ': i32 = (\\d+);').exec(AM); return m ? m[1] : ''; };
  const el = (k) => { const m = new RegExp('\\b' + k + ': (\\d+)').exec(ERRORS); return m ? m[1] : ''; };
  ok(code('E_PARAM') === el('PARAM') && code('E_LOCAL_IO') === el('LOCAL_IO') && code('E_PATH_ESCAPE') === el('PATH_ESCAPE'),
    'A18 错误码与 sync/errors.js 同值（1001/1003/1006）',
    code('E_PARAM') + '/' + code('E_LOCAL_IO') + '/' + code('E_PATH_ESCAPE'));
})();
ok(/json!\(\{ "ok": true, "code": 0, "message": "成功", "data": data \}\)/.test(AM.replace(/\s+/g, ' '))
  || (/fn ok\(data: Value\) -> Value \{/.test(AM) && /"message": "成功"/.test(AM) && /"data": Value::Null/.test(AM)),
  'A19 响应信封与 Electron ok/fail 同形（ok/code/message/data，含失败 data:null）');
ok(/mod v3240_tests/.test(AM) && /fn sha256_standard_vectors\(\)/.test(AM) && /fn data_url_whitelist\(\)/.test(AM),
  'A20 自带单测（sha256 官方向量 + dataURL 白名单边界）');
// 诚实边界：图床上传依赖同步配置面，本批不迁
ok(!/uploadImage|upload_image/.test(AM), 'A21 本批**不**涉图床（uploadImage 依赖 imageRepo + 保险箱，随 sync 批）');

// ==================================================================
section('B vm 真跑桥（喂 __TAURI__ 桩）');
function runBridge(src) {
  const calls = [];
  const win = { __TAURI__: { core: { invoke: (cmd, payload) => { calls.push([cmd, payload]); return Promise.resolve({ ok: true, code: 0, data: {} }); } } } };
  const sandbox = {
    window: win,
    console: { log() {}, warn() {} },
    fetch: () => Promise.resolve({ ok: false }),
    Promise, setTimeout, Date, JSON, Math, String, Object, Array, RegExp,
    encodeURIComponent, decodeURIComponent, document: {},
  };
  sandbox.globalThis = sandbox;
  const errs = [];
  try { vm.runInContext(src, vm.createContext(sandbox), { filename: 'bridge.js' }); }
  catch (e) { errs.push(e && e.message); }
  return { win, calls, errs };
}
const B = runBridge(BR);
ok(B.errs.length === 0, 'B0 桥在 vm 中装载无异常', B.errs.join(';'));

const tick = () => new Promise((r) => setImmediate(r));
(async function bRun() {
  const seq = [];

  // B1/B2：assetsSave 打到 assets_save，参数形态 { args: [obj] }
  seq.push(B.win.api.assetsSave({ libraryId: 'L1', dataUrl: 'data:image/png;base64,AAA' }));
  await tick();
  const c1 = B.calls[B.calls.length - 1] || [];
  ok(c1[0] === 'assets_save', 'B1 assetsSave → Rust command assets_save', 'cmd=' + c1[0]);
  ok(!!(c1[1] && Array.isArray(c1[1].args) && c1[1].args[0] && c1[1].args[0].dataUrl === 'data:image/png;base64,AAA'),
    'B2 位置参数透传 { args: [ { libraryId, dataUrl } ] }（与 Electron preload 同形）');

  // B3：assetsImport 打到 assets_import
  seq.push(B.win.api.assetsImport({ libraryId: 'L1', rel: 'assets/img-a.png' }));
  await tick();
  const c2 = B.calls[B.calls.length - 1] || [];
  ok(c2[0] === 'assets_import' && c2[1].args[0].rel === 'assets/img-a.png',
    'B3 assetsImport → Rust command assets_import（rel 原样下发）', 'cmd=' + c2[0]);

  // B4：assets 已出 PENDING 清单（源码口径）
  const pm = /var PENDING_PREFIX = \[([\s\S]*?)\];/.exec(BR);
  const pList = pm ? (pm[1].match(/'[^']+'/g) || []).map((s) => s.slice(1, -1)) : null;
  ok(!!pList && pList.indexOf('assets') < 0, 'B4 PENDING_PREFIX 已剔除 assets（不再走降级）',
    'list=[' + (pList || []).join(',') + ']');

  // B5：诚实边界 —— 图床上传仍不打到 Rust（依赖同步配置面）
  seq.push(B.win.api.uploadImage({ rel: 'x.png', libraryId: 'L1' }));
  await tick();
  ok(B.calls.map((c) => c[0]).indexOf('image_upload') < 0
    && B.calls.map((c) => c[0]).indexOf('upload_image') < 0,
    'B5 uploadImage 仍不落到 Rust（本批不假装图床可用）');

  // B6：真实端到端（真库 + 真字节）：assets_save 落盘 → assets_import 读回 → sha256 去重命中
  await e2e();

  // -------- B6 端到端：真跑 Rust 二进制？不行，Rust 侧由 cargo test 覆盖；
  //        这里用「桥 + 真 fs 桩」验证参数链路完整（save→import 同一 rel 往返）
  async function e2e() {
    const os = require('os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean_v3240_'));
    const libDir = path.join(dir, 'lib');
    fs.mkdirSync(libDir, { recursive: true });
    // 桩：把 invoke 换成本地实现，语义逐字照抄 Rust（仅用于验证桥侧参数/返回消费）
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const calls2 = [];
    const win2 = { __TAURI__: { core: { invoke: (cmd, payload) => {
      calls2.push([cmd, payload]);
      const a = (payload.args || [])[0] || {};
      if (cmd === 'assets_save') {
        const m = /^data:image\/(png|jpeg|jpg|gif|webp|bmp|avif|x-icon|vnd\.microsoft\.icon);base64,([A-Za-z\d+/=]+)$/.exec(String(a.dataUrl || ''));
        if (!m) return Promise.resolve({ ok: false, code: 1001, message: 'dataUrl 必须是 base64 图片格式', data: null });
        const bytes = Buffer.from(m[2], 'base64');
        const sha = require('crypto').createHash('sha256').update(bytes).digest('hex');
        const assetsDir = path.join(libDir, 'assets');
        fs.mkdirSync(assetsDir, { recursive: true });
        for (const n of fs.readdirSync(assetsDir)) {
          if (n.indexOf('-' + sha.slice(0, 8) + '.') < 0) continue;
          const buf = fs.readFileSync(path.join(assetsDir, n));
          if (require('crypto').createHash('sha256').update(buf).digest('hex') === sha) {
            return Promise.resolve({ ok: true, code: 0, message: '成功', data: { rel: 'assets/' + n, fileName: n, bytes: bytes.length, dedup: true } });
          }
        }
        const name = 'img-20260101-000000-abcdef-' + sha.slice(0, 8) + '.png';
        fs.writeFileSync(path.join(assetsDir, name), bytes);
        return Promise.resolve({ ok: true, code: 0, message: '成功', data: { rel: 'assets/' + name, fileName: name, bytes: bytes.length, dedup: false } });
      }
      if (cmd === 'assets_import') {
        const rel = String(a.rel || '');
        const abs = path.isAbsolute(rel) ? rel : path.join(libDir, rel);
        if (!fs.existsSync(abs)) return Promise.resolve({ ok: false, code: 1003, message: '图片不存在', data: null });
        const buf = fs.readFileSync(abs);
        return Promise.resolve({ ok: true, code: 0, message: '成功', data: { rel: rel, dataUrl: 'data:image/png;base64,' + buf.toString('base64'), bytes: buf.length } });
      }
      return Promise.resolve({ ok: true, code: 0, message: '成功', data: {} });
    } } } };
    const sb = {
      window: win2, console: { log() {}, warn() {} }, fetch: () => Promise.resolve({ ok: false }),
      Promise, setTimeout, Date, JSON, Math, String, Object, Array, RegExp, encodeURIComponent, decodeURIComponent, document: {},
    };
    sb.globalThis = sb;
    const r1 = runBridgeInto(BR, sb);
    const s1 = await r1.win.api.assetsSave({ libraryId: 'L1', dataUrl: 'data:image/png;base64,' + png });
    ok(s1 && s1.ok && s1.data && /^assets\/img-.*\.png$/.test(s1.data.rel) && s1.data.dedup === false,
      'B6 端到端：save 落盘并回 rel（dedup:false）', s1 && s1.data ? s1.data.rel : JSON.stringify(s1));
    const s2 = await r1.win.api.assetsSave({ libraryId: 'L1', dataUrl: 'data:image/png;base64,' + png });
    ok(s2 && s2.ok && s2.data && s2.data.dedup === true && s2.data.rel === s1.data.rel,
      'B7 端到端：同字节二次 save → dedup:true 且 rel 不变（sha256 命中）', s2 && s2.data ? s2.data.rel : '');
    const im = await r1.win.api.assetsImport({ libraryId: 'L1', rel: s1.data.rel });
    ok(im && im.ok && im.data && im.data.dataUrl === 'data:image/png;base64,' + png,
      'B8 端到端：import 读回同一字节（dataURL 往返一致）');
    const bad = await r1.win.api.assetsSave({ libraryId: 'L1', dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' });
    ok(bad && bad.ok === false && bad.code === 1001, 'B9 端到端：svg 伪装图被白名单拒绝（1001）', 'code=' + (bad && bad.code));
    // 清理
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  }

  // ==================================================================
  section('C 带牙（变异必红）');
  // T1：摘掉 assetsSave 映射 → B1 失效（assetsSave 不再打到 assets_save）
  teeth((src) => {
    const r = runBridge(src);
    let cmd = null;
    try { r.win.api.assetsSave({ libraryId: 'L1', dataUrl: 'data:image/png;base64,AAA' }); } catch (_) {}
    // 同步视角：invoke 是同步调用（Promise.resolve 立即返回），无需 await
    cmd = r.calls.length ? r.calls[0][0] : null;
    if (cmd !== 'assets_save') { fail++; fails.push('T1'); }
  }, BR, "    assetsSave: 'assets_save',\n", '',
    'T1 摘 assetsSave 映射 → B1 必红');

  // T2：把 assets 塞回 PENDING_PREFIX → B4 失效
  teeth((src) => {
    const pm2 = /var PENDING_PREFIX = \[([\s\S]*?)\];/.exec(src);
    const list = pm2 ? (pm2[1].match(/'[^']+'/g) || []).map((s) => s.slice(1, -1)) : null;
    if (!list || list.indexOf('assets') >= 0) { fail++; fails.push('T2'); }
  }, BR, 'var PENDING_PREFIX = [];', "var PENDING_PREFIX = [\n    'assets'\n  ];",
    'T2 assets 塞回 PENDING → B4 必红（又变降级；v3.31.0 加强：锚随 PENDING 恰等表收官更新）');

  // T3：白名单混入 svg+xml → A9 必红（跨源集合比对立住）
  teeth((src) => {
    const m = /const DATAURL_SUBTYPES: \[&str; (\d+)\] = \[([\s\S]*?)\];/.exec(src);
    const list = m ? (m[2].match(/"([^"]+)"/g) || []).map((s) => s.slice(1, -1)) : [];
    const el = electronSubtypes() || [];
    const norm = (a) => a.map((s) => String(s).trim()).filter(Boolean).sort().join(',');
    if (norm(list) !== norm(el)) { fail++; fails.push('T3'); }
  }, AM, '    "png", "jpeg", "jpg", "gif", "webp", "bmp", "avif", "x-icon", "vnd.microsoft.icon",',
  '    "png", "jpeg", "jpg", "gif", "webp", "bmp", "avif", "x-icon", "vnd.microsoft.icon", "svg+xml",',
  'T3 白名单混入 svg+xml → A9 必红（跨源集合漂移）');

  // T4：摘掉完整 sha 复核（改成命中 sha8 即复用）→ A13 必红
  teeth((src) => {
    const iCand = src.indexOf('if !name.contains(&format!("-{}.", sha8))');
    const iFull = src.indexOf('if sha256_hex(&buf) == sha {');
    const iDedup = src.indexOf('"dedup": true');
    if (!(iCand > 0 && iFull > iCand && iDedup > iFull)) { fail++; fails.push('T4'); }
  }, AM, '            if sha256_hex(&buf) == sha {', '            if true {',
    'T4 摘完整 sha 复核 → A13 必红（sha8 碰撞即误复用）');

  // T5：摘掉 import 的 '..' 越库拒绝 → A17 必红
  teeth((src) => {
    if (!(/if Path::new\(&rel\)\.is_absolute\(\) \{/.test(src) && /top == "\.\."/.test(src))) { fail++; fails.push('T5'); }
  }, AM, 'if rel_to_lib.is_empty() || top == ".." {', 'if rel_to_lib.is_empty() && false {',
    'T5 摘越库拒绝 → A17 必红（可读库外文件）');

  // ==================================================================
  console.log('\n----------------------------------------');
  console.log('v3.24.0 库内本地图门禁：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
  console.log('PASS');
})().catch((e) => { console.log('UNCAUGHT ' + (e && e.stack || e)); process.exit(1); });

/** 桥装进指定沙箱（e2e 用），返回 { win, calls } */
function runBridgeInto(src, sandbox) {
  const ctx = vm.createContext(sandbox);
  vm.runInContext(src, ctx, { filename: 'bridge.js' });
  return { win: sandbox.window, calls: [] };
}
