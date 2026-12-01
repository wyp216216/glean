/**
 * 单元测试：只测纯函数与安全关键点（密码哈希 / 令牌 / 路径越界 / 入参校验 / 限流）。
 * 跑法：pnpm build 之后 pnpm test（node --test test/），import 的是编译产物 dist/。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { hashPassword, verifyPassword } from '../dist/modules/auth/password.js';
import { signAccessToken, verifyAccessToken, newOpaqueToken, sha256, isDeviceToken } from '../dist/modules/auth/tokens.js';
import { kindOf, safeResolve, titleOf } from '../dist/modules/documents/storage.js';
import { zRelPath, zPassword } from '../dist/validate.js';

const cfg = {
  env: 'test',
  port: 0,
  databaseUrl: 'file::memory:',
  jwtSecret: 'u'.repeat(48),
  accessTokenTtlSec: 900,
  refreshTokenTtlDays: 30,
  corsOrigins: [],
  storageDir: '/tmp/x',
  maxUploadBytes: 1024,
  allowRegister: true,
  registerInvite: null,
  trustProxy: false,
  cookieSecure: false,
  publicDir: '/tmp/web',
};

// ---------------- 密码 ----------------
test('密码：哈希后可校验通过', () => {
  const h = hashPassword('Passw0rd-测试');
  assert.ok(h.startsWith('scrypt$'));
  assert.ok(verifyPassword('Passw0rd-测试', h));
});

test('密码：错误口令不通过', () => {
  const h = hashPassword('Passw0rd-测试');
  assert.equal(verifyPassword('Passw0rd-测试x', h), false);
  assert.equal(verifyPassword('', h), false);
});

test('密码：同一口令两次哈希不同（每次随机盐）', () => {
  const a = hashPassword('Passw0rd123');
  const b = hashPassword('Passw0rd123');
  assert.notEqual(a, b);
  assert.ok(verifyPassword('Passw0rd123', a) && verifyPassword('Passw0rd123', b));
});

test('密码：UNICODE 归一（组合字符与预组合字符视为同一口令）', () => {
  const composed = 'Caf\u00e9Passw0rd';     // é 单码位
  const decomposed = 'Cafe\u0301Passw0rd';  // e + 组合重音
  const h = hashPassword(composed);
  assert.ok(verifyPassword(decomposed, h), '归一后应判为同一口令');
});

test('密码：被篡改的哈希串一律拒绝（不抛异常）', () => {
  const h = hashPassword('Passw0rd123');
  // 算法标识在**首个** token（scrypt$...），不是 $scrypt$ —— 正则要锚在行首
  assert.equal(verifyPassword('Passw0rd123', h.replace(/^scrypt\$/, 'bcrypt$')), false);
  assert.equal(verifyPassword('Passw0rd123', 'scrypt$16384$8$1$$'), false);
  assert.equal(verifyPassword('Passw0rd123', 'garbage'), false);
  assert.equal(verifyPassword('Passw0rd123', 'scrypt$99999999$8$1$AAAA$AAAA'), false, '参数越界要拒绝（防 DoS）');
});

// ---------------- 令牌 ----------------
test('access token：签发→校验往返一致，且带设备归属', () => {
  const t = signAccessToken({ id: 'user_1', role: 'admin' }, cfg, 'dev_1');
  const c = verifyAccessToken(t, cfg);
  assert.equal(c.sub, 'user_1');
  assert.equal(c.role, 'admin');
  assert.equal(c.did, 'dev_1');
  assert.equal(c.typ, 'access');
});

test('access token：篡改签名 → 拒绝', () => {
  const t = signAccessToken({ id: 'user_1', role: 'admin' }, cfg, 'dev_1');
  const bad = t.slice(0, -3) + 'abc';
  assert.throws(() => verifyAccessToken(bad, cfg), /令牌无效/);
});

test('access token：换密钥 → 拒绝（不能拿别的部署的令牌横跳）', () => {
  const t = signAccessToken({ id: 'user_1', role: 'admin' }, cfg, 'dev_1');
  assert.throws(() => verifyAccessToken(t, { ...cfg, jwtSecret: 'z'.repeat(48) }), /令牌无效/);
});

test('access token：过期 → TOKEN_EXPIRED', () => {
  const t = signAccessToken({ id: 'user_1', role: 'member' }, { ...cfg, accessTokenTtlSec: 1 }, 'dev_1');
  const at = Date.now() + 1500;
  while (Date.now() < at) { /* 等它过期（1s 的 TTL） */ }
  assert.throws(() => verifyAccessToken(t, cfg), /登录已过期/);
});

test('不透明令牌：前缀与 hash 稳定，明文不进库', () => {
  const rt = newOpaqueToken('rt_');
  assert.ok(rt.plain.startsWith('rt_'));
  assert.equal(rt.hash, sha256(rt.plain));
  assert.notEqual(rt.hash, rt.plain);

  const dt = newOpaqueToken('dt_');
  assert.ok(isDeviceToken(dt.plain));
  assert.equal(isDeviceToken(rt.plain), false);
});

// ---------------- 存储路径 ----------------
test('路径：白名单后缀判定', () => {
  assert.equal(kindOf('a/b.md'), 'md');
  assert.equal(kindOf('a/B.MARKDOWN'), 'md');
  assert.equal(kindOf('x.txt'), 'txt');
  assert.equal(kindOf('x.json'), 'json');
  assert.equal(kindOf('img/a.PNG'), 'binary');
  assert.equal(kindOf('a.exe'), null);
  assert.equal(kindOf('a'), null);
});

test('路径：标题取基名去后缀', () => {
  assert.equal(titleOf('甲/乙/丙.md'), '丙');
  assert.equal(titleOf('a.b.json'), 'a.b');
  assert.equal(titleOf('无后缀'), '无后缀');
});

test('路径：正常相对路径可解析到库根之内', () => {
  const abs = safeResolve('/data/storage', 'lib123456', '甲/乙.md');
  assert.equal(abs, path.resolve('/data/storage/lib123456/甲/乙.md'));
});

test('路径：穿越与绝对路径一律拒绝', () => {
  assert.throws(() => safeResolve('/data/storage', 'lib123456', '../escape.md'), /越界/);
  assert.throws(() => safeResolve('/data/storage', 'lib123456', 'a/../../escape.md'), /越界/);
  assert.throws(() => safeResolve('/data/storage', 'lib123456', '/etc/passwd'), /越界|不合法/);
  assert.throws(() => safeResolve('/data/storage', 'bad id', 'a.md'), /库标识/);
});

// ---------------- 入参校验 ----------------
test('校验：文档相对路径规则', () => {
  assert.equal(zRelPath.safeParse('甲/乙.md').success, true);
  for (const bad of ['../a.md', 'a/../b.md', '/abs.md', 'a\\b.md', 'a/', './a.md', '']) {
    assert.equal(zRelPath.safeParse(bad).success, false, '应拒绝：' + JSON.stringify(bad));
  }
});

test('校验：密码强度（长度 + 字母数字）', () => {
  assert.equal(zPassword.safeParse('Passw0rd123').success, true);
  assert.equal(zPassword.safeParse('short1').success, false, '过短');
  assert.equal(zPassword.safeParse('onlyletters').success, false, '缺数字');
  assert.equal(zPassword.safeParse('1234567890').success, false, '缺字母');
});
