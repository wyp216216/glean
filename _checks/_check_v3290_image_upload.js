'use strict';
/* ============================================================================
 * _check_v3290_image_upload.js —— v3.29.0「图床 3 通道迁 Tauri」专项门禁
 *
 * 背景（迁移第六批·上）：
 *   sync_engine.rs 增图床段（rest-core/rest-github/rest-gitee 平移）3 命令：
 *     imageupload_file  → image:upload     库内 rel 上传（safe_join 限库内，绝不收目标路径）
 *     imageupload_data  → image:uploadData 剪贴板 dataUrl（白名单 9 subtype 逐字平移）
 *     imagelist         → image:list       图床目录列表（404 → 空列表，分页 perPage=50）
 *
 * ★ 红线（本批钉死）：
 *   · 写方法（PUT/POST）绝不自动重试（Electron §4.4「写方法不自动重试」逐字）
 *   · MAX_IMAGE_BYTES=20MB（Contents API 上限 100MB 保守值，与 rest-core 同值）
 *   · IMAGE_EXT 8 种与 Electron 逐字相等；dataUrl 9 subtype 与 Electron 正则逐字相等
 *   · encode_uri_component 保留集 = JS encodeURIComponent（A-Z a-z 0-9 - _ . ! ~ * ' ( )）
 *   · relPath 明文 / apiPath 分段编码（空格 %20 / 中文 UTF-8 百分号）/ displayName 消毒
 *   · Gitee：有 sha → PUT 更新 / 无 sha → POST 新建；GitHub：恒 PUT；access_token 恒拼 query
 *   · listImageRepo 迁 REAL 后不再走列表型 [] 静默降级（诚实化缺口收口）
 *
 * 覆盖：
 *   A 静态：桥 REAL 3 映射 / PENDING_PREFIX 恰等 {aiMcp, scene} / lib.rs 3 注册 /
 *     ★跨源通道集合逐字相等（image:* 3）★跨源 dataUrl subtype 集合逐字相等 /
 *     写侧不重试 / 20MB / 白名单 8 / 外链优先级 / Gitee 双方法 / rel 校验四道 /
 *     信封同形（四字段）
 *   B vm 真跑桥：3 通道路由 + PENDING 边界（aiMcp/scene 仍 PENDING）
 *   C 带牙（8 组）：摘桥映射 / PENDING 塞回 uploadImage / 摘 20MB / 摘 x-icon /
 *     摘 avif / 摘 ~ 保留 / GitHub PUT 变 POST / 摘 Gitee POST 新建分支
 *
 * 口径：fs 直读 bridge.js 与 Rust 源 + Electron 真源（sync/index.js + rest-core.js +
 * rest-github.js + rest-gitee.js）；不读 renderer.js（E2 基线不动）。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };

const SE = read('tauri-poc/src-tauri/src/sync_engine.rs');
const LB = read('tauri-poc/src-tauri/src/lib.rs');
const BR = read('tauri-poc/bridge.js');
const IDX = read('sync/index.js');          // Electron 真源（通道注册）
const RCORE = read('sync/rest-core.js');    // Electron prepareUpload / sanitize / encode
const RGITHUB = read('sync/rest-github.js');
const RGITEE = read('sync/rest-gitee.js');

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
function fnBody(src, sig) {
  const i = src.indexOf(sig);
  if (i < 0) return '';
  const j = src.indexOf('\n}', i);
  return j > i ? src.slice(i, j) : src.slice(i);
}

const FILE_CMD = fnBody(SE, 'pub async fn imageupload_file');
const DATA_CMD = fnBody(SE, 'pub async fn imageupload_data');
const LIST_CMD = fnBody(SE, 'pub async fn imagelist');
const PREP = fnBody(SE, 'fn prepare_upload(');
const ENC = fnBody(SE, 'fn encode_uri_component');
const BURL = fnBody(SE, 'fn build_image_url');
const GWRITE = fnBody(SE, 'async fn gh_write(');
const UPLOAD = fnBody(SE, 'async fn upload_image(');
const LISTIMGS = fnBody(SE, 'async fn list_images(');

// ==================================================================
section('A 静态：桥映射 + 跨源集合 + 红线');

// A1：桥 REAL 3 映射
ok(/uploadImage: 'imageupload_file'/.test(BR) && /uploadImageFromDataUrl: 'imageupload_data'/.test(BR)
  && /listImageRepo: 'imagelist'/.test(BR),
  'A1 桥 REAL 3 映射（uploadImage 2 + listImageRepo 1）');

// A2：PENDING_PREFIX 集合恰等 []（迁移收官）；图床 3 名与引擎 5 名绝不在册
//   v3.30.0 加强（不删）：scene 2 通道已迁 → 摘 'scene'
//   v3.31.0 加强（不删）：aiMcp 5 通道已迁 → 摘 'aiMcp'，清单收官清零
(function a2() {
  const pm = /var PENDING_PREFIX = \[([\s\S]*?)\];/.exec(BR);
  const names = pm ? (pm[1].match(/'[^']+'/g) || []).map((s) => s.slice(1, -1)) : [];
  ok(pm && names.length === 0
    && !names.includes('uploadImage') && !names.includes('uploadImageFromDataUrl')
    && !names.includes('listImageRepo') && !names.includes('getSync') && !names.includes('sync')
    && !names.includes('cloud') && !names.includes('scene') && !names.includes('aiMcp'),
    'A2（v3.31.0 加强）PENDING_PREFIX 恰等 []（图床 3 名 + scene 2 名 + aiMcp 5 名全摘）',
    names.join(','));
})();

// A3：lib.rs 3 注册
ok(LB.includes('sync_engine::imageupload_file,') && LB.includes('sync_engine::imageupload_data,')
  && LB.includes('sync_engine::imagelist,') && LB.includes('mod sync_engine;'),
  'A3 lib.rs mod sync_engine + 图床 3 命令注册');

// A4：★跨源通道集合逐字相等——Electron sync/index.js ipcMain.handle('image:*') 3 通道
//   ↔ 桥 REAL 3 名 ↔ Rust 3 命令
(function a4() {
  const electron = new Set((IDX.match(/ipcMain\.handle\('(image:[^']+)'/g) || [])
    .map((s) => s.replace("ipcMain.handle('", '').replace(/'$/, '')));
  const bridgeMap = {
    uploadImage: 'image:upload', uploadImageFromDataUrl: 'image:uploadData', listImageRepo: 'image:list',
  };
  const rust = new Set(Object.values(bridgeMap));
  const miss = [...electron].filter((c) => !rust.has(c));
  const extra = [...rust].filter((c) => !electron.has(c));
  ok(electron.size === 3 && rust.size === 3 && miss.length === 0 && extra.length === 0,
    'A4 图床 3 通道跨源集合逐字相等（Electron image:* ↔ 桥 REAL ↔ Rust imageupload_*/imagelist）',
    miss.length ? '缺 ' + miss.join(',') : (extra.length ? '多 ' + extra.join(',') : ''));
})();

// A5：★跨源 dataUrl subtype 集合逐字相等（Electron image:uploadData 正则 ↔ Rust 正则）
//   9 subtype：png/jpeg/jpg/gif/webp/bmp/avif/x-icon/vnd.microsoft.icon
(function a5() {
  const jsSub = (IDX.match(/data:image\\?\/\(([^)]+)\);base64/) || [])[1] || '';
  const rustSub = (SE.match(/Regex::new\(r"\^data:image\/\(([^)]+)\);base64,/) || [])[1] || '';
  const norm = (s) => s.split('|').map((x) => x.replace(/\\[.]/g, '.').trim()).filter(Boolean).sort().join(',');
  const jsSet = norm(jsSub);
  const rustSet = norm(rustSub);
  ok(jsSub && rustSub && jsSet === rustSet && rustSet.split(',').length === 9
    && rustSet.includes('x-icon') && rustSet.includes('vnd.microsoft.icon') && rustSet.includes('png'),
    'A5 dataUrl 9 subtype 跨源集合逐字相等（Electron uploadData 正则 ↔ Rust image_dataurl_re）',
    'js=[' + jsSet + '] rust=[' + rustSet + ']');
})();

// A6：写侧绝不自动重试（§4.4）——gh_write 无 loop/attempt，仅 GET 侧 gh_json 有重试
ok(!GWRITE.includes('attempt') && !GWRITE.includes('loop {') && !GWRITE.includes('retry')
  && fnBody(SE, 'async fn gh_json(').includes('attempt'),
  'A6 写方法（PUT/POST）绝不自动重试（gh_write 无重试环；GET 重试只在 gh_json）');

// A7：20MB 上限与白名单（rest-core 冻结值逐字）
ok(/MAX_IMAGE_BYTES: usize = 20 \* 1024 \* 1024/.test(SE)
  && RCORE.includes('MAX_IMAGE_BYTES = 20 * 1024 * 1024')
  && /const IMAGE_EXT: \[&str; 8\] = \["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "ico"\]/.test(SE)
  && RCORE.includes("IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'ico'])"),
  'A7 20MB 上限 + IMAGE_EXT 8 种跨源逐字（rest-core 冻结口径）');

// A8：encode_uri_component 保留集 = JS encodeURIComponent
//   （保留逐字集：- _ . ! ~ * ' ( ) + is_ascii_alphanumeric；牙6 摘 ~ 由此钉住）
ok(ENC.includes("'-'") && ENC.includes("'_") && ENC.includes("'.'") && ENC.includes("'!'")
  && ENC.includes("'~'") && ENC.includes("'*'") && ENC.includes("'('") && ENC.includes("')'")
  && ENC.includes('is_ascii_alphanumeric') && ENC.includes('out.push_str(&format!("{:02X}", b))'),
  'A8 encode_uri_component 保留集逐字（- _ . ! ~ * \' ( ) + 字母数字 + 大写十六进制转义）');

// A9：外链优先级 cdnPrefix > customDomain > 平台默认（§3.1 冻结）
ok(BURL.indexOf('cdnPrefix') < BURL.indexOf('customDomain')
  && BURL.includes('raw.githubusercontent.com/{}/{}/{}') && BURL.includes('gitee.com/{}/{}/raw/{}')
  && RGITHUB.includes("raw.githubusercontent.com/' + cfg.owner") && RGITEE.includes("gitee.com/' + cfg.owner + '/"),
  'A9 外链优先级 cdnPrefix > customDomain > raw（双平台默认与 Electron 逐字）');

// A10：Gitee 语义——有 sha PUT / 无 sha POST；GitHub 恒 PUT
ok(UPLOAD.includes('let method = if sha.is_some() { "PUT" } else { "POST" };')
  && UPLOAD.includes('gh_write(&url, "github", token, "PUT", &body, 60)')
  && UPLOAD.includes('E_FILE_NOT_FOUND || code == E_REPO_NOT_FOUND'),
  'A10 Gitee sha→PUT|POST 双方法 + GitHub 恒 PUT + GET sha 404 视为新建');

// A11：image:upload 四道防线（rel 空拒 / 库缺拒 / safe_join 越界拒 / 非文件拒）
ok(FILE_CMD.includes('"rel 不能为空"') && FILE_CMD.includes('"文档库不存在"')
  && FILE_CMD.includes('safe_join(&lib_path, &rel)') && FILE_CMD.includes('"路径越界，已拒绝"')
  && FILE_CMD.includes('!abs.is_file()') && FILE_CMD.includes('"图片不存在"'),
  'A11 image:upload rel 空拒 + safe_join 越界拒 + is_file 校验（绝不收渲染层目标路径）');

// A12：imageRepo 槽公共前置（enabled + owner/repo → 1002 人话）
ok(SE.includes('fn image_repo_slot') && SE.includes('"图床仓库尚未配置"')
  && IDX.includes("'图床仓库尚未配置'"),
  'A12 imageRepo enabled/owner/repo 前置 → 1002「图床仓库尚未配置」（与 Electron 逐字）');

// A13：信封同形（ok 四字段 + 失败 fail 四字段；dataUrl 失败文案逐字）
ok(DATA_CMD.includes('"dataUrl 必须是 base64 图片格式"') && IDX.includes("'dataUrl 必须是 base64 图片格式'")
  && SE.includes('fn ok(data: Value) -> Value {\n    json!({ "ok": true, "code": 0, "message": "成功", "data": data })'),
  'A13 信封四字段 + dataUrl 拒绝文案与 Electron 逐字');

// A14：列表语义（404 → 空列表 / perPage 50 / 非 file 过滤 / downloadUrl 透传）
ok(LISTIMGS.includes('"items": [], "page": page.max(1), "total": 0')
  && LISTIMGS.includes('!= Some("file")') && LISTIMGS.includes('"downloadUrl"')
  && LISTIMGS.includes('let per: u64 = 50;') && LISTIMGS.includes('.take(per as usize)')
  && (IDX.includes("perPage = 50") || read('sync/rest-github.js').includes("perPage = 50")),
  'A14 image:list 404 → 空列表 + perPage=50 + type==file 过滤 + downloadUrl');

// A15：Gitee access_token 恒拼 query + 错误文案 redact 前置（凭据不进错误信息）
ok(UPLOAD.includes('?access_token={}') && FILE_CMD.includes('redact_secrets(&m)')
  && DATA_CMD.includes('redact_secrets(&m)') && LIST_CMD.includes('redact_secrets(&m)'),
  'A15 Gitee access_token 拼 query + 三通道失败文案 redact 前置（不泄凭据）');

// A16：cargo test 图床单测在册（纯逻辑真跑）
ok(/fn sanitize_file_name_rules/.test(SE) && /fn encode_uri_component_semantics/.test(SE)
  && /fn prepare_upload_reads_real_file_and_rejects_missing/.test(SE)
  && /fn dataurl_whitelist_and_ext_map/.test(SE) && /fn build_image_url_priority/.test(SE),
  'A16 cargo test 图床 5 只纯逻辑单测在册');

// A17：displayName/relPath 边界（sanitize 截 120 + stamp 前缀 + baseNoExt 空兜底）
ok(SE.includes('chars().take(120)') && SE.includes('if t.is_empty() { "image".to_string() }')
  && PREP.includes('format!("{}{}-{}.{}", prefix, fmt_stamp(), base_no_ext, ext)')
  && PREP.includes('let base_no_ext = if stripped.is_empty() { "image".to_string() } else { stripped };'),
  'A17 文件名主进程生成：sanitize 截 120 + stamp 前缀 + 空兜底 image（渲染层零命名权）');

// ==================================================================
section('B vm 真跑（bridge 喂 __TAURI__ 桩）');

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
const bGroup = (async function () {
  await B.win.api.uploadImage({ rel: 'a.png', libraryId: 'lib1' }); await tick();
  const c1 = B.calls[B.calls.length - 1] || [];
  ok(c1[0] === 'imageupload_file' && c1[1].args[0].rel === 'a.png' && c1[1].args[0].libraryId === 'lib1',
    'B1 uploadImage({rel, libraryId}) → imageupload_file 位置透传');
  await B.win.api.uploadImageFromDataUrl({ dataUrl: 'data:image/png;base64,QQ==' }); await tick();
  const c2 = B.calls[B.calls.length - 1] || [];
  ok(c2[0] === 'imageupload_data' && c2[1].args[0].dataUrl === 'data:image/png;base64,QQ==',
    'B2 uploadImageFromDataUrl({dataUrl}) → imageupload_data');
  await B.win.api.listImageRepo({ page: 3 }); await tick();
  const c3 = B.calls[B.calls.length - 1] || [];
  ok(c3[0] === 'imagelist' && c3[1].args[0].page === 3,
    'B3 listImageRepo({page}) → imagelist（不再静默 [] 降级）');
  // v3.31.0 翻转：aiMcp 5 通道已迁 REAL → 打 Rust（不再 PENDING）
  const am = await B.win.api.aiMcpServerGet();
  ok(am && am.ok === true, 'B4（v3.31.0 翻转）aiMcpServerGet 已 REAL（不再 PENDING）');
  // v3.30.0 翻转：scene 已迁 REAL → 路由到 scene_export（不再 PENDING）
  await B.win.api.sceneExport(); await tick();
  const c4 = B.calls[B.calls.length - 1] || [];
  ok(c4[0] === 'scene_export', 'B5（v3.30.0 翻转）sceneExport → scene_export（不再 PENDING）', c4[0]);
})();

// ==================================================================
section('C 带牙（8 组，变异自证）');

teeth((src) => ok(/uploadImage: 'imageupload_file'/.test(src), '牙内 A1'),
  BR, "uploadImage: 'imageupload_file',", "uploadImage: 'imageupload_file_old',",
  '牙1 摘桥 uploadImage 映射 → A1 红');

teeth((src) => {
  const pm = /var PENDING_PREFIX = \[([\s\S]*?)\];/.exec(src);
  ok(pm && !/'uploadImage'/.test(pm[1]), '牙内 A2');
}, BR, 'var PENDING_PREFIX = [];', "var PENDING_PREFIX = [\n    'uploadImage'\n  ];",
  '牙2 PENDING 塞回 uploadImage 前缀（图床 3 通道被截进降级）→ A2 红');

teeth((src) => {
  ok(/MAX_IMAGE_BYTES: usize = 20 \* 1024 \* 1024/.test(src), '牙内 A7');
}, SE, 'MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024', 'MAX_IMAGE_BYTES: usize = 200 * 1024 * 1024',
  '牙3 20MB 上限失守（放大 10 倍）→ A7 红');

teeth((src) => {
  const m = /Regex::new\(r"\^data:image\/([A-Za-z0-9.|\\]+);base64,/.exec(src);
  const s = m ? m[1].replace(/\\/g, '') : '';
  ok(s.split('|').filter(Boolean).length === 9, '牙内 A5');
}, SE, '|bmp|avif|x-icon|', '|bmp|',
  '牙4 dataUrl 白名单摘 x-icon（本该 9 subtype）→ A5 红');

teeth((src) => {
  ok(/const IMAGE_EXT: \[&str; 8\] = \["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "ico"\]/.test(src), '牙内 A7');
}, SE, '"webp", "bmp", "avif", "ico"]', '"webp", "bmp", "ico"]',
  '牙5 IMAGE_EXT 摘 avif（白名单与 Electron 漂移）→ A7 红');

teeth((src) => {
  const b = fnBody(src, 'fn encode_uri_component');
  ok(b.includes("'~'"), '牙内 A8');
}, SE, "'.' | '!' | '~' | '*'", "'.' | '!' | '*'",
  '牙6 encode 保留集摘 ~（与 JS encodeURIComponent 漂移）→ A8 红');

teeth((src) => {
  const b = fnBody(src, 'async fn upload_image(');
  ok(b.includes('gh_write(&url, "github", token, "PUT", &body, 60)'), '牙内 A10');
}, SE, 'gh_write(&url, "github", token, "PUT", &body, 60)', 'gh_write(&url, "github", token, "POST", &body, 60)',
  '牙7 GitHub 恒 PUT 失守（Contents API 无 POST 形态）→ A10 红');

teeth((src) => {
  const b = fnBody(src, 'async fn upload_image(');
  ok(b.includes('let method = if sha.is_some() { "PUT" } else { "POST" };'), '牙内 A10');
}, SE, 'let method = if sha.is_some() { "PUT" } else { "POST" };', 'let method = "PUT";',
  '牙8 摘 Gitee POST 新建分支（无 sha 更新会报错）→ A10 红');

// ==================================================================
section('结果');
bGroup.then(() => {
  console.log('\n----------------------------------------');
  console.log('v3.29.0 图床 3 通道门禁：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
  console.log('PASS');
  process.exit(0);
}).catch((e) => { console.error('B 组异常：', e); process.exit(1); });
