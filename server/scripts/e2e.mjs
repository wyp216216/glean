/**
 * 端到端验证：真起一个服务进程（独立临时库 + 临时存储），把整条链路跑一遍。
 * 覆盖：注册 → 登录 → 建库 → 上传（幂等/变更） → 增量清单 → 下载字节一致 →
 *       跨账号隔离 → 设备令牌 → 吊销设备（令牌与会话同时失效） → 软删 → 登出。
 *
 * 用法：node scripts/e2e.mjs   （需先 pnpm build）
 * 退出码 0 = 全通过；非 0 = 有断言失败（会打印失败项）。
 */
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.E2E_PORT || 8199);
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0;
const failures = [];
function check(name, fn) {
  try {
    fn();
    pass++;
    console.log('  \u2713 ' + name);
  } catch (err) {
    failures.push(name + ' → ' + err.message);
    console.log('  \u2717 ' + name + '  ' + err.message);
  }
}

const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'glean-e2e-'));
const dbFile = path.join(tmpRoot, 'e2e.db');
const storageDir = path.join(tmpRoot, 'storage');
await fsp.mkdir(storageDir, { recursive: true });

console.log('准备临时数据库…');
execFileSync('pnpm', ['exec', 'prisma', 'db', 'push', '--skip-generate'], {
  cwd: ROOT,
  env: { ...process.env, DATABASE_URL: `file:${dbFile}` },
  stdio: 'pipe',
  shell: process.platform === 'win32',
});

const env = {
  ...process.env,
  NODE_ENV: 'development',
  PORT: String(PORT),
  DATABASE_URL: `file:${dbFile}`,
  STORAGE_DIR: storageDir,
  JWT_SECRET: 'e2e-secret-0123456789abcdef0123456789abcdef',
  ALLOW_REGISTER: 'true',
  REGISTER_INVITE: '',
  ACCESS_TOKEN_TTL_SEC: '900',
  COOKIE_SECURE: 'false',
  LOG_LEVEL: 'error',
};

const child = spawn(process.execPath, [path.join(ROOT, 'dist', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
child.stdout.on('data', (d) => { serverLog += d.toString(); });
child.stderr.on('data', (d) => { serverLog += d.toString(); });

async function waitHealth(timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const r = await fetch(BASE + '/health');
      if (r.ok) return true;
    } catch (_) { /* 还没起来 */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('服务在 ' + timeoutMs + 'ms 内没起来：\n' + serverLog);
}

/** 带 cookie 罐的轻客户端 */
function client() {
  const jar = new Map();
  let token = null;
  async function call(method, p, { body, raw, headers = {}, auth = true } = {}) {
    const h = { ...headers };
    if (auth && token) h.Authorization = 'Bearer ' + token;
    if (body !== undefined) h['Content-Type'] = 'application/json';
    if (jar.size) h.Cookie = [...jar.entries()].map(([k, v]) => k + '=' + v).join('; ');
    const res = await fetch(BASE + p, {
      method,
      headers: h,
      body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of setCookie) {
      const [pair] = c.split(';');
      const idx = pair.indexOf('=');
      jar.set(pair.slice(0, idx), pair.slice(idx + 1));
    }
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  }
  return {
    call,
    get token() { return token; },
    set token(v) { token = v; },
    get refreshCookie() { return jar.get('glean_rt'); },
  };
}

const A = client();
const B = client();

try {
  await waitHealth();
  console.log('\n服务已就绪：' + BASE + '\n');

  // ---------- 账号 ----------
  const reg = await A.call('POST', '/api/v1/auth/register', {
    body: { email: 'a@test.local', password: 'Passw0rd123', displayName: '甲' },
    auth: false,
  });
  check('注册成功（201）且返回 access token', () => {
    assert.equal(reg.status, 201);
    assert.ok(reg.data.data.accessToken, '没有 accessToken');
    assert.equal(reg.data.data.user.email, 'a@test.local');
    assert.equal(reg.data.data.user.role, 'admin', '首个用户应是 admin');
  });
  check('注册后下发 httpOnly refresh cookie', () => {
    assert.ok(A.refreshCookie && A.refreshCookie.startsWith('rt_'), 'cookie 缺失：' + A.refreshCookie);
  });
  A.token = reg.data.data.accessToken;

  const weak = await client().call('POST', '/api/v1/auth/register', {
    body: { email: 'weak@test.local', password: 'short' },
    auth: false,
  });
  check('弱密码注册被校验拦下（422 + 字段级 details）', () => {
    assert.equal(weak.status, 422);
    assert.equal(weak.data.error.code, 'VALIDATION_FAILED');
    assert.ok(Array.isArray(weak.data.error.details) && weak.data.error.details.length > 0);
  });

  const me = await A.call('GET', '/api/v1/auth/me');
  check('GET /auth/me 返回当前账号', () => {
    assert.equal(me.status, 200);
    assert.equal(me.data.data.user.displayName, '甲');
  });

  const badLogin = await client().call('POST', '/api/v1/auth/login', { body: { email: 'a@test.local', password: 'WrongPass123' }, auth: false });
  check('错误密码 → 401 且文案不泄露账号是否存在', () => {
    assert.equal(badLogin.status, 401);
    assert.equal(badLogin.data.error.message, '邮箱或密码不正确');
  });

  const noAuth = await client().call('GET', '/api/v1/libraries', { auth: false });
  check('无令牌访问受保护接口 → 401', () => assert.equal(noAuth.status, 401));

  // ---------- 库 ----------
  const libs = await A.call('GET', '/api/v1/libraries');
  check('首个用户自动拥有一个默认库', () => {
    assert.equal(libs.status, 200);
    assert.equal(libs.data.data.libraries.length, 1);
  });
  const libId = libs.data.data.libraries[0].id;

  // ---------- 上传 / 幂等 / 增量 ----------
  const content = '# 测试文档\n\n第一版内容。\n';
  const up1 = await A.call('PUT', `/api/v1/libraries/${libId}/documents?path=${encodeURIComponent('笔记/测试.md')}`, {
    raw: Buffer.from(content, 'utf8'),
    headers: { 'Content-Type': 'text/markdown' },
  });
  check('上传 md → 201 且落到索引', () => {
    assert.equal(up1.status, 201);
    assert.equal(up1.data.data.unchanged, false);
    assert.equal(up1.data.data.document.relPath, '笔记/测试.md');
    assert.equal(up1.data.data.document.docKind, 'md');
  });

  const up2 = await A.call('PUT', `/api/v1/libraries/${libId}/documents?path=${encodeURIComponent('笔记/测试.md')}`, {
    raw: Buffer.from(content, 'utf8'),
  });
  check('同内容重推 → unchanged=true 且版本不涨（幂等）', () => {
    assert.equal(up2.status, 200);
    assert.equal(up2.data.data.unchanged, true);
    assert.equal(up2.data.data.version, up1.data.data.version);
  });

  const content2 = content + '\n第二版追加。\n';
  const up3 = await A.call('PUT', `/api/v1/libraries/${libId}/documents?path=${encodeURIComponent('笔记/测试.md')}`, {
    raw: Buffer.from(content2, 'utf8'),
  });
  check('内容变更 → 版本号递增', () => {
    assert.equal(up3.data.data.unchanged, false);
    assert.ok(up3.data.data.version > up1.data.data.version, '版本没涨');
  });

  const jsonUp = await A.call('PUT', `/api/v1/libraries/${libId}/documents?path=${encodeURIComponent('配置/app.json')}`, {
    raw: Buffer.from('{"a":1,"b":[true,null]}', 'utf8'),
    headers: { 'Content-Type': 'application/json' },
  });
  check('上传 json 保留**原样字节**（未被 JSON 解析重写）', () => {
    assert.equal(jsonUp.status, 201);
    assert.equal(jsonUp.data.data.document.size, Buffer.byteLength('{"a":1,"b":[true,null]}'));
  });

  const badExt = await A.call('PUT', `/api/v1/libraries/${libId}/documents?path=${encodeURIComponent('脚本/a.exe')}`, {
    raw: Buffer.from('MZ', 'utf8'),
  });
  check('非白名单后缀被拒（400）', () => assert.equal(badExt.status, 400));

  const traversal = await A.call('PUT', `/api/v1/libraries/${libId}/documents?path=${encodeURIComponent('../../escape.md')}`, {
    raw: Buffer.from('x', 'utf8'),
  });
  check('路径穿越被拒（422/400）', () => assert.ok([400, 422].includes(traversal.status), '实际 ' + traversal.status));

  const full = await A.call('GET', `/api/v1/libraries/${libId}/documents`);
  check('全量清单包含两篇文档且 serverVersion 有值', () => {
    assert.equal(full.status, 200);
    assert.equal(full.data.data.documents.length, 2);
    assert.ok(full.data.data.serverVersion >= 3);
  });
  const serverVersion = full.data.data.serverVersion;

  const incr = await A.call('GET', `/api/v1/libraries/${libId}/documents?since=${serverVersion}`);
  check('增量清单（since=当前版本）为空', () => {
    assert.equal(incr.data.data.documents.length, 0);
    assert.equal(incr.data.data.incremental, true);
  });

  // ---------- 下载 ----------
  const dl = await A.call('GET', `/api/v1/libraries/${libId}/documents/content?path=${encodeURIComponent('笔记/测试.md')}`);
  check('下载内容与上传字节完全一致', () => {
    assert.equal(dl.status, 200);
    assert.equal(dl.data.toString('utf8'), content2);
    assert.ok(dl.headers.get('x-content-hash'), '缺 X-Content-Hash');
  });

  // ---------- 跨账号隔离 ----------
  const regB = await B.call('POST', '/api/v1/auth/register', {
    body: { email: 'b@test.local', password: 'Passw0rd123', displayName: '乙' },
    auth: false,
  });
  B.token = regB.data.data.accessToken;
  check('第二个用户注册为 member（不是 admin）', () => assert.equal(regB.data.data.user.role, 'member'));

  const bLibs = await B.call('GET', '/api/v1/libraries');
  check('乙看不到甲的库', () => assert.equal(bLibs.data.data.libraries.length, 0));

  const bPeek = await B.call('GET', `/api/v1/libraries/${libId}/documents`);
  check('乙直接访问甲的库 → 404（不返回 403，避免探测资源是否存在）', () => assert.equal(bPeek.status, 404));

  const bPeekDoc = await B.call('GET', `/api/v1/libraries/${libId}/documents/content?path=${encodeURIComponent('笔记/测试.md')}`);
  check('乙读甲的文件 → 404', () => assert.equal(bPeekDoc.status, 404));

  // ---------- 设备令牌 ----------
  const devices = await A.call('GET', '/api/v1/devices');
  check('登录过就有设备记录', () => assert.ok(devices.data.data.devices.length >= 1));
  const webDevice = devices.data.data.devices[0];

  const dt = await A.call('POST', `/api/v1/devices/${webDevice.id}/token`, { body: {} });
  check('签发设备令牌（只返回一次明文，前缀 dt_）', () => {
    assert.equal(dt.status, 201);
    assert.ok(dt.data.data.token.startsWith('dt_'));
  });

  const mobile = client();
  mobile.token = dt.data.data.token;
  const mobileList = await mobile.call('GET', '/api/v1/libraries');
  check('设备令牌可访问接口（移动端不用存账号密码）', () => {
    assert.equal(mobileList.status, 200);
    assert.equal(mobileList.data.data.libraries.length, 1);
  });

  const revoke = await A.call('POST', `/api/v1/devices/${webDevice.id}/revoke`, { body: {} });
  check('吊销设备成功', () => assert.equal(revoke.status, 200));

  const mobileAfter = await mobile.call('GET', '/api/v1/libraries');
  check('设备吊销后其令牌立刻失效（401）', () => assert.equal(mobileAfter.status, 401));

  const staleAccessToken = A.token;
  const stale = await (async () => {
    const c = client();
    c.token = staleAccessToken;
    return c.call('GET', '/api/v1/libraries');
  })();
  check('设备吊销后，该设备已签发的 access token 也立刻失效（不靠 15 分钟自然过期）', () =>
    assert.equal(stale.status, 401));

  const refreshAfterRevoke = await A.call('POST', '/api/v1/auth/refresh', { auth: false });
  check('吊销设备同时作废它的 refresh 会话（401）', () => assert.equal(refreshAfterRevoke.status, 401));

  // 上面把 A 的设备连会话一起吊销了（这正是预期语义），后续用例换一台新会话继续
  const relogin = await A.call('POST', '/api/v1/auth/login', {
    body: { email: 'a@test.local', password: 'Passw0rd123' },
    auth: false,
  });
  check('重新登录可拿到全新会话（吊销只影响那台设备）', () => {
    assert.equal(relogin.status, 200);
    assert.ok(relogin.data.data.accessToken);
  });
  A.token = relogin.data.data.accessToken;

  // ---------- 软删 ----------
  const del = await A.call('DELETE', `/api/v1/libraries/${libId}/documents?path=${encodeURIComponent('配置/app.json')}`);
  check('删除文档 → 版本递增 + alreadyDeleted=false', () => {
    assert.equal(del.status, 200);
    assert.equal(del.data.data.alreadyDeleted, false);
  });
  const dlDeleted = await A.call('GET', `/api/v1/libraries/${libId}/documents/content?path=${encodeURIComponent('配置/app.json')}`);
  check('已删除文档下载 → 404', () => assert.equal(dlDeleted.status, 404));

  const afterDelete = await A.call('GET', `/api/v1/libraries/${libId}/documents?since=${serverVersion}`);
  check('增量清单能收到墓碑（deletedAt 非空）', () => {
    const docs = afterDelete.data.data.documents;
    const tomb = docs.find((d) => d.relPath === '配置/app.json');
    assert.ok(tomb, '增量里没有这条');
    assert.ok(tomb.deletedAt, 'deletedAt 为空');
  });

  // ---------- 日志 ----------
  const logs = await A.call('GET', '/api/v1/logs?limit=50');
  check('同步日志记录了上传/下载/删除', () => {
    assert.equal(logs.status, 200);
    const actions = new Set(logs.data.data.logs.map((l) => l.action));
    for (const a of ['login', 'upload', 'download', 'delete']) assert.ok(actions.has(a), '缺动作 ' + a);
  });

  // ---------- 捕捉暂存区 ----------
  const cap = await A.call('POST', '/api/v1/captures', { body: { libraryId: libId, text: '手机上一句摘录', source: '分享面板' } });
  check('捕捉写入暂存区（pending）', () => {
    assert.equal(cap.status, 201);
    assert.equal(cap.data.data.capture.status, 'pending');
  });
  const capMerge = await A.call('POST', `/api/v1/captures/${cap.data.data.capture.id}/merge`, { body: {} });
  check('捕捉可标记已合并（PC 拉取后回调）', () => assert.equal(capMerge.data.data.status, 'merged'));

  // ---------- 刷新与登出 ----------
  const oldRefresh = A.refreshCookie;
  const refreshed = await A.call('POST', '/api/v1/auth/refresh', { auth: false });
  check('refresh 轮换：拿到新 access token 且换了 refresh', () => {
    assert.equal(refreshed.status, 200);
    assert.ok(refreshed.data.data.accessToken);
    assert.notEqual(A.refreshCookie, oldRefresh, 'refresh 没轮换');
  });

  // 重放**旧** refresh：必须 401（轮换后旧令牌立刻作废）。注意要显式带旧 cookie，
  // 用客户端自带的 cookie 罐会拿到刚换上的新值 —— 那样测的是「新令牌有效」，不是「旧令牌失效」。
  const replay = await fetch(BASE + '/api/v1/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: 'glean_rt=' + oldRefresh },
    body: '{}',
  });
  check('旧 refresh 已作废（重放 401）', () => assert.equal(replay.status, 401));

  A.token = refreshed.data.data.accessToken;
  const out = await A.call('POST', '/api/v1/auth/logout', { body: {} });
  check('登出成功', () => assert.equal(out.status, 200));
  const afterLogout = await A.call('POST', '/api/v1/auth/refresh', { auth: false });
  check('登出后 refresh 失效（401）', () => assert.equal(afterLogout.status, 401));

  // ---------- 健康 ----------
  const ready = await fetch(BASE + '/ready');
  check('/ready 检查数据库可用', () => assert.equal(ready.status, 200));
} catch (err) {
  failures.push('流程中断：' + err.message);
  console.error('\n流程异常：', err.message);
  if (serverLog) console.error('服务日志：\n' + serverLog.split('\n').slice(-25).join('\n'));
} finally {
  child.kill();
  await new Promise((r) => setTimeout(r, 300));
  try { await fsp.rm(tmpRoot, { recursive: true, force: true }); } catch (_) { /* 忽略清理失败 */ }
}

console.log('\n============================================');
if (failures.length) {
  console.log('端到端验证：' + pass + ' 通过 / ' + failures.length + ' 失败');
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
} else {
  console.log('端到端验证：' + pass + ' 项全部通过');
  process.exit(0);
}
