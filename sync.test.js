/* sync.test.js —— v2.0.0 图床与文档同步测试（设计文档 §6.1/§6.2）
   分层：
     [A] merge-plan 纯函数：§5.4 冲突矩阵 10 情形 + 边界（无 IO，主战场）
     [B] config：schema 校验 / version 只读 / 明文 token 防呆 / patch 白名单
     [C] vault：safeStorage 四路径（设置/使用/失效/清除），明文不落盘
     [D] github-rest：fakeFetch 全失败路径（401/403×3/404/429/超时/5xx/限流头）
     [E] 通道层：electron stub 劫持 main.js，14 通道注册 + 契约 + 磁盘 grep 无明文
     [F] git IO 层 E2E：EXCERPT_GIT_E2E=1 + 测试 token 才跑，否则 SKIP（不算 FAIL）
   运行：node sync.test.js
*/
const Module = require('module');
const path = require('path');
const fs = require('fs');
const os = require('os');

let pass = 0, fail = 0, skip = 0;
const failures = [];
function ok(cond, msg) {
  if (cond) pass++;
  else { fail++; failures.push(msg); }
}
function section(name) { console.log('--- ' + name + ' ---'); }
function eqCode(r, code, msg) {
  ok(r && r.code === code, msg + '（期望 code=' + code + '，实际 ' + JSON.stringify(r && r.code) + ' message=' + JSON.stringify(r && r.message) + '）');
}

// ============================================================
// Part A：merge-plan 纯函数（§5.4 矩阵）
// ============================================================
(async () => {
section('[A] merge-plan 三方冲突矩阵');
const { planThreeWay, tryDiff3Merge, summarize } = require('./sync/merge-plan');

{
  const H = { A: 'sha-A', B: 'sha-B', C: 'sha-C' };
  const txt = (s) => ({ ours: s, theirs: s, base: s });

  // 情形 1：base=A ours=A theirs=B → 远端更新
  let plan = planThreeWay({ base: { f: H.A }, ours: { f: H.A }, theirs: { f: H.B } });
  ok(plan.f.action === 'take-theirs' && !plan.f.deleted, '[A1] 远端更新 → take-theirs');

  // 情形 2：base=A ours=B theirs=A → 本地更新
  plan = planThreeWay({ base: { f: H.A }, ours: { f: H.B }, theirs: { f: H.A } });
  ok(plan.f.action === 'take-ours', '[A2] 本地更新 → take-ours');

  // 情形 3：双边改不同区域 → diff3 自动合并
  plan = planThreeWay({
    base: { f: 'sha-base' },
    ours: { f: 'sha-ours' },
    theirs: { f: 'sha-theirs' },
    contents: { f: { base: 'a\nb\nc\nd\ne\n', ours: 'X\nb\nc\nd\ne\n', theirs: 'a\nb\nc\nd\nY\n' } },
  });
  ok(plan.f.action === 'merged' && plan.f.text === 'X\nb\nc\nd\nY\n',
    '[A3] 不同区域自动合并（实际 ' + JSON.stringify(plan.f) + '）');

  // 情形 4：双边改同区域 → 真冲突
  plan = planThreeWay({
    base: { f: 'sha-base' }, ours: { f: 'sha-ours' }, theirs: { f: 'sha-theirs' },
    contents: { f: { base: 'a\nm\nz\n', ours: 'a\n本地版\nz\n', theirs: 'a\n远端版\nz\n' } },
  });
  ok(plan.f.action === 'conflict', '[A4] 同区域双改 → conflict');
  ok(plan.f.localText === 'a\n本地版\nz\n' && plan.f.preview === 'a\n远端版\nz\n',
    '[A4] conflict 携带本地全文 + 远端版预览');

  // 情形 5：本地删 远端改 → mod-del ours-deleted
  plan = planThreeWay({
    base: { f: H.A }, ours: {}, theirs: { f: H.B },
    contents: { f: { theirs: '远端改的内容' } },
  });
  ok(plan.f.action === 'mod-del' && plan.f.kind === 'ours-deleted' && plan.f.keepText === '远端改的内容',
    '[A5] 本地删远端改 → mod-del ours-deleted');

  // 情形 6：本地改 远端删 → mod-del theirs-deleted
  plan = planThreeWay({
    base: { f: H.A }, ours: { f: H.B }, theirs: {},
    contents: { f: { ours: '本地改的内容' } },
  });
  ok(plan.f.action === 'mod-del' && plan.f.kind === 'theirs-deleted' && plan.f.keepText === '本地改的内容',
    '[A6] 本地改远端删 → mod-del theirs-deleted');

  // 情形 7：无 base 本地新增 → take-ours
  plan = planThreeWay({ base: {}, ours: { f: H.B }, theirs: {} });
  ok(plan.f.action === 'take-ours', '[A7] 本地新增 → take-ours');

  // 情形 8：无 base 远端新增 → take-theirs
  plan = planThreeWay({ base: {}, ours: {}, theirs: { f: H.B } });
  ok(plan.f.action === 'take-theirs' && !plan.f.deleted, '[A8] 远端新增 → take-theirs');

  // 情形 9a：无 base 双新增同内容 → identical
  plan = planThreeWay({ base: {}, ours: { f: H.B }, theirs: { f: H.B } });
  ok(plan.f.action === 'identical', '[A9a] 双新增同内容 → identical');

  // 情形 9b：无 base 双新增异内容 → conflict（base 视为空文本，diff3 判冲突）
  plan = planThreeWay({
    base: {}, ours: { f: 'sha-o' }, theirs: { f: 'sha-t' },
    contents: { f: { ours: '本地新\n', theirs: '远端新\n' } },
  });
  ok(plan.f.action === 'conflict', '[A9b] 无基线双新增异内容 → conflict');

  // 边界：双删 → identical；远端删本地没改 → take-theirs(deleted)；本地删远端没改 → take-ours(deleted)
  plan = planThreeWay({ base: { f: H.A }, ours: {}, theirs: {} });
  ok(plan.f.action === 'identical', '[A10] 双删 → identical');
  plan = planThreeWay({ base: { f: H.A }, ours: { f: H.A }, theirs: {} });
  ok(plan.f.action === 'take-theirs' && plan.f.deleted === true, '[A10] 远端删本地没改 → take-theirs(deleted)');
  plan = planThreeWay({ base: { f: H.A }, ours: {}, theirs: { f: H.A } });
  ok(plan.f.action === 'take-ours' && plan.f.deleted === true, '[A10] 本地删远端没改 → take-ours(deleted)');

  // 边界：二进制双边改 → 不 diff3 直接 conflict
  plan = planThreeWay({
    base: { img: H.A }, ours: { img: H.B }, theirs: { img: H.C },
    contents: { img: { ours: 'x', theirs: 'y' } },
    binary: new Set(['img']),
  });
  ok(plan.img.action === 'conflict', '[A11] 二进制双边改 → conflict（不走 diff3）');

  // 边界：tryDiff3Merge 干净/冲突直测
  const clean = tryDiff3Merge('a\nb\nc\n', 'X\nb\nc\n', 'a\nb\nY\n');
  ok(clean.clean && clean.text === 'X\nb\nY\n', '[A12] tryDiff3Merge 干净合并');
  const dirty = tryDiff3Merge('a\nm\nz\n', 'a\nours\nz\n', 'a\ntheirs\nz\n');
  ok(!dirty.clean, '[A12] tryDiff3Merge 冲突返回 clean=false');

  // summarize 计数
  const s = summarize(planThreeWay({
    base: { a: H.A, b: H.A, c: H.A, d: H.A },
    ours: { a: H.A, b: H.A, c: H.B, d: H.B },
    theirs: { a: H.A, b: H.B, c: H.C, d: H.A },
  }));
  ok(s.takeTheirs === 1 && s.takeOurs === 1 && s.conflict === 1 && s.identical === 1,
    '[A13] summarize 计数 takeTheirs/takeOurs/conflict/identical');

  // [A14] 冲突项 UI 契约映射（文档 §4.2 修订 1：sync:now conflicts 项带 type/localExists）
  const gitEngine = require('./sync/git-engine');
  let cm = gitEngine.conflictMeta('content');
  ok(cm.type === 'content' && cm.localExists === true, '[A14] content 冲突 → type=content + localExists=true');
  cm = gitEngine.conflictMeta('ours-deleted');
  ok(cm.type === 'delete-modify' && cm.localExists === false, '[A14] 本地删远端改 → delete-modify + localExists=false');
  cm = gitEngine.conflictMeta('theirs-deleted');
  ok(cm.type === 'modify-delete' && cm.localExists === true, '[A14] 本地改远端删 → modify-delete + localExists=true');
}

// ============================================================
// Part B：config 校验
// ============================================================
section('[B] config schema 校验');
const configStore = require('./sync/config');
{
  const cfg = configStore.defaultConfig();
  ok(configStore.validateConfig(cfg) === true, '[B1] 默认配置合法');

  // 明文 token 防呆（§3.2：ghp_/github_pat_ 开头一律视为明文拒绝）
  try {
    configStore.validateConfig(Object.assign({}, cfg, { auth: { github: { tokenEncrypted: 'ghp_AAAABBBBCCCCDDDDeeee' } } }));
    ok(false, '[B2] 明文 token 应被拒绝');
  } catch (e) { eqCode(e, 1001, '[B2] 明文 token 防呆'); }
  try {
    configStore.validateConfig(Object.assign({}, cfg, { auth: { github: { tokenEncrypted: 'github_pat_xxxxxxxxxxxxxxxxxxxx' } } }));
    ok(false, '[B2b] github_pat_ 明文应被拒绝');
  } catch (e) { eqCode(e, 1001, '[B2b] github_pat_ 明文防呆'); }

  // version 校验（v2.1：v2 合法，v3 拒）
  try { configStore.validateConfig(Object.assign({}, cfg, { version: 3 })); ok(false, '[B3] version=3 应拒'); }
  catch (e) { eqCode(e, 1001, '[B3] version=3 拒绝'); }

  // §10.1 迁移：v1 → v2
  const v1 = {
    version: 1,
    updatedAt: '2025-01-01T00:00:00.000Z',
    auth: { username: 'monoliths', tokenEncrypted: 'QUJD', tokenAlgo: 'safeStorage', tokenTail: 'a1b2', savedAt: 'x' },
    imageRepo: { enabled: true, owner: 'monoliths', repo: 'images', branch: 'main', pathPrefix: 'img', customDomain: '', cdnPrefix: '' },
    syncBindings: { 'lib-1': { owner: 'monoliths', repo: 'notes', branch: 'main' } },
    proxy: '',
  };
  const mig = configStore.migrateToV2(v1);
  ok(mig.version === 2, '[B3m] migrateToV2 → version=2');
  ok(mig.auth.github && mig.auth.github.tokenTail === 'a1b2' && mig.auth.github.username === 'monoliths', '[B3m] v1 auth 整体搬入 auth.github');
  ok(mig.auth.gitee === null, '[B3m] auth.gitee 初始为 null');
  ok(mig.imageRepo.platform === 'github', '[B3m] imageRepo 补 platform=github');
  ok(mig.syncBindings['lib-1'].platform === 'github' && mig.syncBindings['lib-1'].authMode === 'token', '[B3m] syncBindings 补 platform/authMode');
  ok(configStore.validateConfig(mig) === true, '[B3m] 迁移结果通过 v2 校验');
  // 磁盘 v1 文件 → loadConfig 自动迁移
  const tmpUDm = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-mig-'));
  fs.writeFileSync(path.join(tmpUDm, 'sync-config.json'), JSON.stringify(v1));
  const lm = configStore.loadConfig(tmpUDm);
  ok(lm.config.version === 2 && lm.config.auth.github.tokenTail === 'a1b2' && !lm.readOnly, '[B3m] 磁盘 v1 读取自动迁移 v2');
  fs.rmSync(tmpUDm, { recursive: true, force: true });

  // §10.2 认证矩阵：password 仅 gitee；ssh 需 CLI；platform 枚举
  try {
    configStore.validateConfig(Object.assign({}, cfg, { syncBindings: { 'lib-1': { platform: 'github', owner: 'a', repo: 'b', branch: 'main', authMode: 'password' } } }));
    ok(false, '[B3a] github+password 应拒');
  } catch (e) { eqCode(e, 1001, '[B3a] password 仅 gitee（github 拒绝）'); }
  try {
    configStore.validateConfig(Object.assign({}, cfg, { syncBindings: { 'lib-1': { platform: 'gitee', owner: 'a', repo: 'b', branch: 'main', authMode: 'ssh' } } }), { hasGitCli: false });
    ok(false, '[B3a] ssh 无 CLI 应拒');
  } catch (e) { eqCode(e, 1007, '[B3a] ssh + hasGitCli=false → 1007'); }
  ok(configStore.validateConfig(Object.assign({}, cfg, { syncBindings: { 'lib-1': { platform: 'gitee', owner: 'a', repo: 'b', branch: 'main', authMode: 'password' } } })) === true,
    '[B3a] gitee+password 合法');
  ok(configStore.validateConfig(Object.assign({}, cfg, { syncBindings: { 'lib-1': { platform: 'github', owner: 'a', repo: 'b', branch: 'main', authMode: 'ssh' } } }), { hasGitCli: true }) === true,
    '[B3a] github+ssh（有 CLI）合法');
  try {
    configStore.validateConfig(Object.assign({}, cfg, { syncBindings: { 'lib-1': { platform: 'gitlab', owner: 'a', repo: 'b', branch: 'main' } } }));
    ok(false, '[B3a] 非法 platform 应拒');
  } catch (e) { eqCode(e, 1001, '[B3a] platform 枚举校验'); }
  try {
    configStore.validateConfig(Object.assign({}, cfg, { imageRepo: { enabled: true, owner: 'a', repo: 'b', branch: 'main', platform: 'gitee2' } }));
    ok(false, '[B3a] 非法 imageRepo.platform 应拒');
  } catch (e) { eqCode(e, 1001, '[B3a] imageRepo.platform 枚举校验'); }

  // branch 校验
  const badBranches = ['a b', 'a..b', 'a~b', 'a^b', 'a:b', 'a\\b', '-x', 'a.lock'];
  for (const b of badBranches) {
    try {
      configStore.validateConfig(Object.assign({}, cfg, { imageRepo: { enabled: true, owner: 'monoliths', repo: 'images', branch: b } }));
      ok(false, '[B4] 非法分支 ' + b + ' 应拒');
    } catch (e) { eqCode(e, 1001, '[B4] 非法分支 ' + b); }
  }

  // pathPrefix 清洗：合法保留、越界拒绝
  try {
    const c2 = configStore.defaultConfig();
    c2.imageRepo.pathPrefix = '../escape';
    configStore.validateConfig(c2);
    ok(false, '[B5] pathPrefix .. 应拒');
  } catch (e) { eqCode(e, 1001, '[B5] pathPrefix 越界'); }
  const c3 = configStore.defaultConfig();
  c3.imageRepo.pathPrefix = '/img/共享/';
  configStore.validateConfig(c3);
  ok(c3.imageRepo.pathPrefix === 'img/共享', '[B5] pathPrefix 清洗（剥首尾斜杠，实际 ' + c3.imageRepo.pathPrefix + '）');

  // customDomain 必须 https
  try {
    const c4 = configStore.defaultConfig();
    c4.imageRepo.customDomain = 'http://img.example.com';
    configStore.validateConfig(c4);
    ok(false, '[B6] http customDomain 应拒');
  } catch (e) { eqCode(e, 1001, '[B6] customDomain 必须 https'); }

  // proxy 格式
  try {
    const c5 = configStore.defaultConfig();
    c5.proxy = 'ftp://x';
    configStore.validateConfig(c5);
    ok(false, '[B7] 非法 proxy 应拒');
  } catch (e) { eqCode(e, 1001, '[B7] proxy 格式'); }

  // patchConfig 白名单：auth 拒、未知 libraryId 拒
  try {
    configStore.patchConfig(configStore.defaultConfig(), { auth: { username: 'x' } });
    ok(false, '[B8] patch auth 应拒');
  } catch (e) { eqCode(e, 1001, '[B8] patch 白名单拒 auth'); }
  try {
    configStore.patchConfig(configStore.defaultConfig(), { syncBindings: { 'lib-99': { owner: 'a', repo: 'b', branch: 'main' } } }, new Set(['lib-1']));
    ok(false, '[B9] 未知 libraryId 应拒');
  } catch (e) { eqCode(e, 1001, '[B9] patch 未知 libraryId'); }

  // 磁盘：version=99 → 只读保护；损坏 JSON → 默认配置
  const tmpUD = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-cfg-'));
  fs.writeFileSync(path.join(tmpUD, 'sync-config.json'), JSON.stringify({ version: 99, auth: null }));
  let loaded = configStore.loadConfig(tmpUD);
  ok(loaded.readOnly === true, '[B10] version=99 → 只读保护');
  fs.writeFileSync(path.join(tmpUD, 'sync-config.json'), '{broken json');
  loaded = configStore.loadConfig(tmpUD);
  ok(!loaded.readOnly && loaded.config.version === 2, '[B10] 损坏 JSON → 默认配置');
  // state 损坏 → 默认（§3.3：损坏不影响同步正确性）
  fs.writeFileSync(path.join(tmpUD, 'sync-state.json'), 'not json');
  ok(configStore.loadState(tmpUD).version === 1, '[B10] state 损坏 → 默认');
  // roundtrip + 原子写
  configStore.saveConfig(tmpUD, configStore.defaultConfig());
  loaded = configStore.loadConfig(tmpUD);
  ok(loaded.config.version === 2 && !fs.existsSync(path.join(tmpUD, 'sync-config.json.tmp')), '[B11] save/load roundtrip（无 .tmp 残留）');
  fs.rmSync(tmpUD, { recursive: true, force: true });
}

// ============================================================
// Part C：vault 四路径（§3.4）
// ============================================================
section('[C] vault 凭据四路径');
const { createVault } = require('./sync/vault');
{
  const TEST_PAT = 'ghp_TEST1234567890abcdefghij';
  const tmpUD = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-vault-'));
  let vaultAvail = true;
  let decryptShouldFail = false;
  const stubSS = {
    isEncryptionAvailable: () => vaultAvail,
    encryptString: (s) => Buffer.from('ENC:' + s, 'utf-8'),
    decryptString: (b) => {
      if (decryptShouldFail) throw new Error('无法解密（换机场景）');
      const s = Buffer.from(b).toString('utf-8');
      if (!s.startsWith('ENC:')) throw new Error('无法解密');
      return s.slice(4);
    },
  };
  const load = () => configStore.loadConfig(tmpUD);
  const vault = createVault({
    safeStorage: stubSS,
    getConfig: () => load().config,
    setConfig: (c) => configStore.saveConfig(tmpUD, c),
  });

  // 【设置】带首尾空格 trim；明文不回传
  const r1 = vault.setToken('  ' + TEST_PAT + '  ');
  ok(r1.hasToken === true && r1.tokenTail === 'ghij', '[C1] token:set trim + tokenTail 尾4位');
  ok(!r1.token, '[C1] 返回值不含明文 token');
  // 【不落盘】磁盘 JSON 无明文（安全验收 §6.3 核心断言）
  const raw = fs.readFileSync(path.join(tmpUD, 'sync-config.json'), 'utf-8');
  ok(!raw.includes(TEST_PAT), '[C2] 磁盘 sync-config.json 不含明文 token');
  ok(!raw.includes('ENC:' + TEST_PAT), '[C2] 磁盘无半明文形态');
  ok(raw.includes('"tokenAlgo": "safeStorage"'), '[C2] tokenAlgo 落盘');
  // 【使用】解密往返
  ok(vault.getToken() === TEST_PAT, '[C3] token 加解密往返');
  ok(vault.hasToken() === true && vault.tokenTail() === 'ghij', '[C3] hasToken/tokenTail');

  // 【设置失败】加密不可用 → 1004 绝不降级明文
  vaultAvail = false;
  try { vault.setToken(TEST_PAT); ok(false, '[C4] 加密不可用应拒存'); }
  catch (e) { eqCode(e, 1004, '[C4] isEncryptionAvailable=false → 1004'); }
  ok(!vault.hasToken() === false, '[C4] 原有凭据不受影响');
  vaultAvail = true;

  // 格式校验：短 token / 含空白
  try { vault.setToken('short'); ok(false, '[C5] 短 token 应拒'); }
  catch (e) { eqCode(e, 1001, '[C5] 短 token → 1001'); }
  try { vault.setToken('ghp_aaa bbb ccc ddd eee fff'); ok(false, '[C5] 含空白 token 应拒'); }
  catch (e) { eqCode(e, 1001, '[C5] 含空白 token → 1001'); }

  // 【失效】解密失败 → 1005 + 自动清凭据节（保留 username）
  vault.setToken(TEST_PAT);
  decryptShouldFail = true;
  try {
    vault.getToken();
    ok(false, '[C6] 解密失败应抛 1005');
  } catch (e) {
    eqCode(e, 1005, '[C6] 解密失败 → 1005');
  } finally {
    decryptShouldFail = false;
  }
  const afterFail = load().config;
  // 无 username 时整节清空（auth=null），有 username 时保留节清加密字段——两者皆合理
  const ghNode = afterFail.auth && afterFail.auth.github;
  ok(ghNode === null || ghNode.tokenEncrypted === '', '[C6] 失效后自动清凭据节（auth.github）');
  ok(!fs.readFileSync(path.join(tmpUD, 'sync-config.json'), 'utf-8').includes(TEST_PAT), '[C6] 清理后磁盘仍无明文');

  // 【v2.1 多平台】gitee 独立凭据节 + 账密
  const GITEE_PAT = 'gitee_test_token_abcdefghij123456';
  const rg = vault.setToken('gitee', GITEE_PAT);
  ok(rg.hasToken === true && rg.tokenTail === '3456' && rg.platform === 'gitee', '[C8] gitee token:set 平台参数');
  ok(vault.hasToken('github') === false, '[C8] gitee 设置不影响 github 节（C6 已清）');
  ok(vault.getToken('gitee') === GITEE_PAT, '[C8] gitee token 解密往返');
  const rp = vault.setPassword('monoliths', 'secret123');
  ok(rp.hasPassword === true && rp.passwordTail === '23', '[C8] gitee 账密设置（尾2位）');
  ok(vault.hasPassword() === true && vault.passwordTail() === '23', '[C8] hasPassword/passwordTail');
  const gp = vault.getPassword();
  ok(gp && gp.username === 'monoliths' && gp.password === 'secret123', '[C8] 账密解密往返');
  ok(!JSON.stringify(load().config).includes('secret123'), '[C8] 磁盘无明文密码');
  // 账密解密失败 → 1005 + 清账密节但保留 token
  vault.setPassword('monoliths', 'secret123');
  decryptShouldFail = true;
  try { vault.getPassword(); ok(false, '[C9] 账密解密失败应抛 1005'); }
  catch (e) { eqCode(e, 1005, '[C9] 账密解密失败 → 1005'); }
  finally { decryptShouldFail = false; }
  const afterPw = load().config;
  ok(afterPw.auth.gitee && afterPw.auth.gitee.tokenEncrypted, '[C9] 账密失效保留 gitee token');
  ok(!afterPw.auth.gitee.passwordEncrypted, '[C9] 账密节已自动清除');
  const rc = vault.clearPassword();
  ok(rc.hasPassword === false && vault.hasPassword() === false, '[C9] clearPassword');
  ok(vault.clearToken('gitee').hasToken === false, '[C9] clearToken(gitee)');

  // 【清除】
  vault.setToken(TEST_PAT);
  const r2 = vault.clearToken();
  ok(r2.hasToken === false && !vault.hasToken(), '[C7] token:clear');
  ok(!fs.readFileSync(path.join(tmpUD, 'sync-config.json'), 'utf-8').includes(TEST_PAT), '[C7] 清除后磁盘无明文');
  tmpUD2 = tmpUD;
  fs.rmSync(tmpUD2, { recursive: true, force: true });
}

// ============================================================
// Part D：github-rest 失败路径（fakeFetch）
// ============================================================
section('[D] github-rest REST 出口');
const githubRest = require('./sync/github-rest');
{
  // classify 单测（§4.3 分类规则集中一处；classify 返回 { code, message }）
  eqCode(githubRest.classify(401, ''), 3001, '[D1] 401 → 3001');
  eqCode(githubRest.classify(403, 'API rate limit exceeded'), 5001, '[D1] 403 rate limit → 5001');
  eqCode(githubRest.classify(403, 'Resource not accessible by personal access token'), 3002, '[D1] 403 not accessible → 3002');
  eqCode(githubRest.classify(403, 'SAML enforcement'), 3003, '[D1] 403 SAML → 3003');
  eqCode(githubRest.classify(404, 'Not Found'), 4001, '[D1] 404 → 4001');
  eqCode(githubRest.classify(404, 'Not Found', 4003), 4003, '[D1] 404 contents fallback → 4003');
  eqCode(githubRest.classify(429, ''), 5002, '[D1] 429 → 5002');
  eqCode(githubRest.classify(502, ''), 2002, '[D1] 5xx → 2002');

  // fakeFetch 基础设施
  let calls = [];
  let routes = [];
  const realFetch = globalThis.fetch;
  function mkRes(status, body, headers) {
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (k) => (headers && headers[k.toLowerCase()]) != null ? headers[k.toLowerCase()] : null },
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    };
  }
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, method: (opts && opts.method) || 'GET' });
    for (const r of routes) {
      if (r.match(url, opts || {})) return r.respond(url, opts || {});
    }
    return mkRes(404, {});
  };
  const route200 = (body, headers) => ({ match: () => true, respond: () => mkRes(200, body, headers) });

  // 限流头解析（§4.4）
  routes = [route200({}, { 'x-ratelimit-remaining': '4321', 'x-ratelimit-reset': '1700000000' })];
  await githubRest.testRepo({ owner: 'monoliths', repo: 'images', token: 'ghp_x' });
  ok(githubRest.getRate().remaining === 4321, '[D2] x-ratelimit-remaining 解析缓存');

  // 401 → 3001 且不重试（401 是 HTTP 响应不是网络异常；重试仅针对网络层失败）
  calls = [];
  routes = [{ match: () => true, respond: () => mkRes(401, { message: 'Bad credentials' }) }];
  try { await githubRest.testRepo({ owner: 'a', repo: 'b', token: 't' }); ok(false, '[D3] 401 应抛'); }
  catch (e) {
    eqCode(e, 3001, '[D3] 401 → 3001');
    ok(calls.length === 1, '[D3] 401 不重试（实际 ' + calls.length + ' 次调用）');
  }

  // 403 rate limit → 5001 且不重试（1 次调用即抛，§4.4）
  calls = [];
  routes = [{ match: () => true, respond: () => mkRes(403, { message: 'API rate limit exceeded' }) }];
  try { await githubRest.testRepo({ owner: 'a', repo: 'b', token: 't' }); ok(false, '[D4] 403 rate limit 应抛'); }
  catch (e) {
    eqCode(e, 5001, '[D4] 403 rate limit → 5001');
    ok(calls.length === 1, '[D4] 主限流不重试（实际 ' + calls.length + ' 次）');
  }

  // 403 not accessible → 3002；SAML → 3003
  routes = [{ match: () => true, respond: () => mkRes(403, { message: 'Resource not accessible by personal access token' }) }];
  try { await githubRest.testRepo({ owner: 'a', repo: 'b', token: 't' }); ok(false, '[D5] 应抛'); }
  catch (e) { eqCode(e, 3002, '[D5] 403 not accessible → 3002'); }
  routes = [{ match: () => true, respond: () => mkRes(403, { message: 'SAML enforcement does not allow access' }) }];
  try { await githubRest.testRepo({ owner: 'a', repo: 'b', token: 't' }); ok(false, '[D5b] 应抛'); }
  catch (e) { eqCode(e, 3003, '[D5b] 403 SAML → 3003'); }

  // 404 → 4001（仓库拼写错）
  routes = [{ match: () => true, respond: () => mkRes(404, { message: 'Not Found' }) }];
  try { await githubRest.testRepo({ owner: 'a', repo: 'b', token: 't' }); ok(false, '[D6] 404 应抛'); }
  catch (e) { eqCode(e, 4001, '[D6] 404 → 4001'); }

  // 5xx → 2002（不重试，1 次）
  calls = [];
  routes = [{ match: () => true, respond: () => mkRes(502, {}) }];
  try { await githubRest.testRepo({ owner: 'a', repo: 'b', token: 't' }); ok(false, '[D7] 502 应抛'); }
  catch (e) { eqCode(e, 2002, '[D7] 5xx → 2002'); ok(calls.length === 1, '[D7] 5xx 不重试'); }

  // 429 + Retry-After=1 → 等一次后成功（2 次调用）
  calls = [];
  let flip = false;
  routes = [{
    match: () => true,
    respond: () => {
      if (flip) return mkRes(200, { full_name: 'a/b' });
      flip = true;
      return mkRes(429, {}, { 'retry-after': '1' });
    },
  }];
  const r429 = await githubRest.testRepo({ owner: 'a', repo: 'b', token: 't' });
  ok(r429.fullName === 'a/b' && calls.length === 2, '[D8] 429 按 Retry-After 等一次后成功（' + calls.length + ' 次调用）');

  // 超时真触发（PUT 不重试 → 快速 2001）
  // 注意：AbortSignal.timeout 的 timer 不保持事件循环（unref），需要保活句柄防止进程提前退出
  const keepAlive = setTimeout(() => {}, 2000);
  routes = [{
    match: (u, o) => (o.method || 'GET') === 'PUT',
    respond: (u, o) => new Promise((resolve, reject) => {
      if (o.signal) o.signal.addEventListener('abort', () => {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
      // 永不 resolve → 模拟挂起
    }),
  }, route200({ sha: 'x' })];
  try {
    await githubRest.uploadImage({
      cfg: { owner: 'a', repo: 'b', branch: 'main', pathPrefix: '' },
      token: 't', absPath: null, origName: 'x.png',
      bytes: Buffer.from('fakepng'),
      timeoutMs: 40,
    });
    ok(false, '[D9] 超时应抛');
  } catch (e) {
    eqCode(e, 2001, '[D9] PUT 挂起超时 → 2001');
  }
  clearTimeout(keepAlive);

  // 网络异常 GET 重试后成功
  calls = [];
  let netFail = false;
  routes = [{
    match: () => true,
    respond: () => {
      if (netFail) return mkRes(200, { full_name: 'a/b' });
      netFail = true;
      throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    },
  }];
  const rNet = await githubRest.testRepo({ owner: 'a', repo: 'b', token: 't' });
  ok(rNet.fullName === 'a/b' && calls.length === 2, '[D10] GET 网络异常退避重试后成功');

  // uploadImage 两步流程：GET 404（新建）→ PUT 201；断言 URL 与 body
  calls = [];
  let putBody = null;
  routes = [
    { match: (u, o) => o.method === 'PUT', respond: (u, o) => { putBody = JSON.parse(o.body); return mkRes(201, { content: { sha: 'newsha' } }); } },
    { match: (u) => u.includes('/contents/'), respond: () => mkRes(404, { message: 'Not Found' }) },
    route200({}),
  ];
  const up = await githubRest.uploadImage({
    cfg: { owner: 'monoliths', repo: 'images', branch: 'main', pathPrefix: 'img' },
    token: 't', absPath: null, origName: '我的截图.png',
    bytes: Buffer.from('fake-image-bytes'),
    now: new Date(2026, 0, 2, 3, 4, 5),
  });
  ok(up.url.startsWith('https://raw.githubusercontent.com/monoliths/images/main/img/20260102-030405-'), '[D11] 图床 URL 格式（' + up.url + '）');
  ok(up.url.endsWith(encodeURIComponent('我的截图') + '.png') || up.url.includes('%E6%88%91'), '[D11] 中文文件名 URL 编码');
  ok(up.markdown.startsWith('![我的截图]('), '[D11] markdown 片段格式');
  ok(putBody && putBody.branch === 'main' && typeof putBody.content === 'string'
    && Buffer.from(putBody.content, 'base64').toString() === 'fake-image-bytes',
  '[D11] PUT body 含 base64 内容与 branch');
  ok(calls.some((c) => c.method === 'PUT'), '[D11] 走了 PUT');

  // uploadImage：同名覆盖带 sha（GET 200 返回旧 sha → PUT body.sha）
  routes = [
    { match: (u, o) => o.method === 'PUT', respond: (u, o) => { putBody = JSON.parse(o.body); return mkRes(200, {}); } },
    { match: (u) => u.includes('/contents/'), respond: () => mkRes(200, { sha: 'oldsha' }) },
  ];
  await githubRest.uploadImage({
    cfg: { owner: 'a', repo: 'b', branch: 'main', pathPrefix: '' },
    token: 't', absPath: null, origName: 'x.png', bytes: Buffer.from('x'),
    now: new Date(2026, 0, 2, 3, 4, 5),
  });
  ok(putBody && putBody.sha === 'oldsha', '[D12] 同名覆盖携带旧 sha');

  // uploadImage：非法扩展名 → 1001
  try {
    await githubRest.uploadImage({
      cfg: { owner: 'a', repo: 'b', branch: 'main' },
      token: 't', absPath: null, origName: 'virus.exe', bytes: Buffer.from('x'),
    });
    ok(false, '[D13] exe 应拒');
  } catch (e) { eqCode(e, 1001, '[D13] 非图片扩展名 → 1001'); }

  // listImages：404 → 空列表（图床还没传过东西 §4.3）
  routes = [{ match: () => true, respond: () => mkRes(404, { message: 'Not Found' }) }];
  const emptyList = await githubRest.listImages({ cfg: { owner: 'a', repo: 'b', branch: 'main', pathPrefix: '' }, token: 't' });
  ok(Array.isArray(emptyList.items) && emptyList.items.length === 0 && emptyList.total === 0, '[D14] listImages 404 → 空列表');

  // listImages：过滤 + URL 构造 + cdnPrefix 优先
  routes = [route200([
    { type: 'file', name: 'a.png', path: 'a.png', size: 10, download_url: 'https://x/a.png' },
    { type: 'dir', name: 'sub', path: 'sub' },
    { type: 'file', name: 'b.jpg', path: 'b.jpg', size: 20, download_url: 'https://x/b.jpg' },
  ])];
  const lst = await githubRest.listImages({ cfg: { owner: 'a', repo: 'b', branch: 'main', pathPrefix: '', cdnPrefix: 'https://cdn.example.com' }, token: 't' });
  ok(lst.total === 2 && lst.items[0].name === 'a.png', '[D15] listImages 过滤 dir');
  ok(lst.items[0].url.startsWith('https://cdn.example.com/'), '[D15] cdnPrefix 优先于 raw');

  // buildImageUrl 优先级：cdnPrefix > customDomain > raw
  ok(githubRest.buildImageUrl({ owner: 'o', repo: 'r', branch: 'm', cdnPrefix: 'https://c/', customDomain: 'https://d' }, 'x.png') === 'https://c/x.png', '[D16] URL 优先级 cdn');
  ok(githubRest.buildImageUrl({ owner: 'o', repo: 'r', branch: 'm', customDomain: 'https://d' }, 'x.png') === 'https://d/x.png', '[D16] URL 优先级 domain');

  // ---------- v2.1 Gitee 适配（§10.6） ----------
  // testRepo：鉴权走 query access_token，无 Authorization 头
  calls = [];
  let giteeHeaders = null;
  routes = [{ match: (u) => String(u).includes('gitee.com/api/v5'), respond: (u, o) => { giteeHeaders = o.headers; return mkRes(200, { full_name: 'a/b' }); } }];
  const gRepo = await githubRest.testRepo({ owner: 'a', repo: 'b', token: 'gteetoken123456', platform: 'gitee' });
  ok(gRepo.fullName === 'a/b', '[D20] Gitee testRepo 成功');
  ok(calls.length === 1 && String(calls[0].url).includes('access_token=gteetoken'), '[D20] Gitee 鉴权走 query access_token');
  ok(String(calls[0].url).startsWith('https://gitee.com/api/v5/repos/'), '[D20] Gitee baseUrl');
  ok(!(giteeHeaders && giteeHeaders.authorization), '[D20] Gitee 不带 Authorization 头');

  // 上传：GET 404（新建）→ POST（无 sha）；外链 raw 形态
  calls = [];
  let postBody = null;
  routes = [
    { match: (u, o) => o.method === 'POST', respond: (u, o) => { postBody = JSON.parse(o.body); return mkRes(201, {}); } },
    { match: (u) => u.includes('/contents/'), respond: () => mkRes(404, { message: 'Not Found' }) },
    route200({}),
  ];
  const gUp = await githubRest.uploadImage({
    cfg: { platform: 'gitee', owner: 'a', repo: 'b', branch: 'main', pathPrefix: 'img' },
    token: 'gteetoken123456', absPath: null, origName: 'x.png',
    bytes: Buffer.from('gitee-bytes'), now: new Date(2026, 0, 2, 3, 4, 5),
  });
  ok(gUp.url.startsWith('https://gitee.com/a/b/raw/main/img/'), '[D21] Gitee 图床外链 raw 形态（' + gUp.url + '）');
  ok(postBody && postBody.branch === 'main' && !postBody.sha
    && Buffer.from(postBody.content, 'base64').toString() === 'gitee-bytes', '[D21] 新建走 POST 且不带 sha');
  ok(calls.some((c) => c.method === 'POST') && !calls.some((c) => c.method === 'PUT'), '[D21] 新建只发 POST');

  // 上传：GET 200 旧 sha → PUT 带 sha
  calls = [];
  let gPutBody = null;
  routes = [
    { match: (u, o) => o.method === 'PUT', respond: (u, o) => { gPutBody = JSON.parse(o.body); return mkRes(200, {}); } },
    { match: (u) => u.includes('/contents/'), respond: () => mkRes(200, { sha: 'oldsha' }) },
  ];
  await githubRest.uploadImage({
    cfg: { platform: 'gitee', owner: 'a', repo: 'b', branch: 'main', pathPrefix: '' },
    token: 'gteetoken123456', absPath: null, origName: 'x.png', bytes: Buffer.from('x'),
    now: new Date(2026, 0, 2, 3, 4, 5),
  });
  ok(gPutBody && gPutBody.sha === 'oldsha', '[D22] Gitee 更新走 PUT 且带旧 sha');

  // Gitee 401 → 3001（语义对齐 §10.6）
  routes = [{ match: () => true, respond: () => mkRes(401, { message: 'Unauthorized' }) }];
  try { await githubRest.testRepo({ owner: 'a', repo: 'b', token: 't', platform: 'gitee' }); ok(false, '[D23] Gitee 401 应抛'); }
  catch (e) { eqCode(e, 3001, '[D23] Gitee 401 → 3001'); }

  // buildImageUrl 平台分发（二参签名兼容 + 显式三参）
  ok(githubRest.buildImageUrl({ owner: 'o', repo: 'r', branch: 'm', platform: 'gitee' }, 'x.png') === 'https://gitee.com/o/r/raw/m/x.png', '[D24] buildImageUrl gitee（cfg.platform）');
  ok(githubRest.buildImageUrl({ owner: 'o', repo: 'r', branch: 'm' }, 'x.png', 'gitee') === 'https://gitee.com/o/r/raw/m/x.png', '[D24] buildImageUrl gitee（显式三参）');

  // access_token 脱敏（redactSecrets 增补 §10.6）
  const { redactSecrets: redactFn } = require('./sync/errors');
  ok(!redactFn('https://gitee.com/api/v5/x?access_token=abcdef123456789').includes('abcdef123456789'), '[D25] access_token= query 脱敏');

  globalThis.fetch = realFetch;
  console.log('  [D] fakeFetch 用例结束，fetch 已还原');
}

// ============================================================
// Part E：通道层（electron stub 劫持 main.js）
// ============================================================
section('[E] IPC 通道层（12 通道）');
{
  const handlers = {};
  const PAT2 = 'github_pat_11AAAABB0test_token_1234567890';
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-e2e-'));
  const tmpUD = path.join(tmpRoot, 'userdata');
  const tmpLib = path.join(tmpRoot, 'outputs');
  fs.mkdirSync(tmpUD); fs.mkdirSync(tmpLib);

  const stub = {
    app: {
      getPath: (n) => {
        if (n === 'userData') return tmpUD;
        if (n === 'temp') return tmpRoot;
        if (n === 'exe') return process.execPath;
        return tmpRoot;
      },
      setName: () => {},
      disableHardwareAcceleration: () => {},
      requestSingleInstanceLock: () => true,
      commandLine: { appendSwitch: () => {} },
      whenReady: () => Promise.resolve(),
      on: () => {},
      quit: () => {},
    },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (s) => Buffer.from('ENC:' + s, 'utf-8'),
      decryptString: (b) => {
        const s = Buffer.from(b).toString('utf-8');
        if (!s.startsWith('ENC:')) throw new Error('无法解密');
        return s.slice(4);
      },
    },
    BrowserWindow: class {
      constructor() { this.webContents = { on: () => {}, send: () => {}, setWindowOpenHandler: () => {} }; }
      loadFile() { return Promise.resolve(); }
      on() {} once() {} show() {} destroy() {}
      isMinimized() { return false; } restore() {} focus() {} isVisible() { return false; } isDestroyed() { return false; }
      static getAllWindows() { return []; }
    },
    ipcMain: {
      handle: (ch, fn) => { handlers[ch] = fn; },
      on: () => {},
    },
    shell: { trashItem: async () => {}, openExternal: async () => {} },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) },
    nativeTheme: { shouldUseDarkColors: false, on: () => {} },
    Menu: { setApplicationMenu: () => {}, buildFromTemplate: () => ({}) },
  };
  const origResolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    if (request === 'electron') return 'ELECTRON_STUB_SYNC';
    return origResolve.call(this, request, ...rest);
  };
  require.cache['ELECTRON_STUB_SYNC'] = { id: 'ELECTRON_STUB_SYNC', filename: 'ELECTRON_STUB_SYNC', loaded: true, exports: stub };

  // 防 REST 意外网络：fetch 全部路由到 404（Part D 已还原真实 fetch，这里再次接管）
  const realFetch2 = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 404, headers: { get: () => null }, text: async () => '{}' });

  require('./main.js');
  await new Promise((r) => setTimeout(r, 120)); // 等 whenReady 微任务 + sync 挂载

  const call = async (ch, ...args) => {
    if (!handlers[ch]) throw new Error('未注册的通道: ' + ch);
    return handlers[ch]({}, ...args);
  };

  // 通道注册完整性（§4.2 冻结清单）
  const SYNC_CHANNELS = ['sync:config:get', 'sync:config:set', 'sync:token:set', 'sync:token:clear',
    'sync:password:set', 'sync:password:clear',
    'sync:test', 'sync:now', 'sync:status', 'sync:history', 'sync:conflict:resolve',
    'image:upload', 'image:uploadData', 'image:list'];
  for (const ch of SYNC_CHANNELS) ok(!!handlers[ch], '[E1] 通道已注册: ' + ch);
  const allCh = Object.keys(handlers);
  ok(allCh.length >= 34, '[E1] 通道总数 ≥ 34（20 旧 + 14 新），实际 ' + allCh.length);

  // 响应统一格式
  const g0 = await call('sync:config:get');
  ok(g0.ok === true && g0.code === 0 && 'message' in g0 && 'data' in g0, '[E2] 统一响应 { ok, code, message, data }');
  ok(g0.data.auth.github && g0.data.auth.github.hasToken === false && g0.data.auth.gitee && g0.data.auth.gitee.hasToken === false
    && g0.data.imageRepo.enabled === false && g0.data.imageRepo.platform === 'github', '[E2] 默认配置结构（v2 按平台分）');

  // config:set 白名单
  const s1 = await call('sync:config:set', {
    imageRepo: { enabled: true, owner: 'monoliths', repo: 'images', branch: 'main', pathPrefix: 'img' },
    proxy: '',
  });
  ok(s1.ok === true && s1.data.imageRepo.owner === 'monoliths', '[E3] config:set imageRepo');
  const sBad = await call('sync:config:set', { auth: { username: 'hacker' } });
  eqCode(sBad, 1001, '[E3] config:set 拒绝 auth 字段');
  const sBad2 = await call('sync:config:set', { syncBindings: { 'lib-ghost': { owner: 'a', repo: 'b', branch: 'main' } } });
  eqCode(sBad2, 1001, '[E3] config:set 未知 libraryId 拒绝');

  // token 四路径（通道级）
  const t1 = await call('sync:token:set', '  ' + PAT2 + '  ');
  ok(t1.ok === true && t1.data.hasToken === true && t1.data.tokenTail === '7890', '[E4] token:set（trim + tail）');
  ok(JSON.stringify(t1).indexOf(PAT2) === -1, '[E4] 返回值不含明文 PAT');
  const cfgFile = path.join(tmpUD, 'sync-config.json');
  const rawCfg = fs.readFileSync(cfgFile, 'utf-8');
  ok(!rawCfg.includes(PAT2), '[E5] 磁盘 grep：sync-config.json 无明文 PAT（安全验收 §6.3）');
  const g1 = await call('sync:config:get');
  ok(g1.data.auth.github.hasToken === true && g1.data.auth.github.tokenTail === '7890', '[E5] config:get 回读 hasToken/tail（github 节）');
  const t2 = await call('sync:token:clear');
  ok(t2.data.hasToken === false, '[E6] token:clear');
  const tShort = await call('sync:token:set', 'short');
  eqCode(tShort, 1001, '[E6] token:set 短 token → 1001');

  // v2.1 平台化 token + Gitee 账密通道（§10.4）
  const GITEE_PAT2 = 'gitee_test_token_abcdefghij123456xyzw';
  const pw0 = await call('sync:password:set', { username: 'monoliths', password: 'secret123' });
  eqCode(pw0, 1002, '[E6b] 无 gitee token 时 password:set → 1002');
  const tp = await call('sync:token:set', { platform: 'gitee', pat: GITEE_PAT2 });
  ok(tp.ok === true && tp.data.platform === 'gitee' && tp.data.tokenTail === 'xyzw', '[E6b] token:set 平台对象入参');
  ok(JSON.stringify(tp).indexOf(GITEE_PAT2) === -1, '[E6b] 返回值不含明文');
  const tb = await call('sync:token:set', { platform: 'gitlab', pat: GITEE_PAT2 });
  eqCode(tb, 1001, '[E6b] 非法 platform → 1001');
  const pw1 = await call('sync:password:set', { username: 'monoliths', password: 'secret123' });
  ok(pw1.ok === true && pw1.data.hasPassword === true && pw1.data.passwordTail === '23', '[E6b] password:set 成功');
  ok(JSON.stringify(pw1).indexOf('secret123') === -1, '[E6b] password:set 返回不含明文');
  const g1b = await call('sync:config:get');
  ok(g1b.data.auth.gitee.hasToken === true && g1b.data.auth.gitee.hasPassword === true, '[E6b] config:get gitee hasToken/hasPassword');
  const pwc = await call('sync:password:clear');
  ok(pwc.ok === true && pwc.data.hasPassword === false, '[E6b] password:clear');

  // 测试库登记（复用 settings:set）
  await call('settings:set', { libraries: [{ id: 'lib-t1', name: 't', path: tmpLib }], activeLibraryId: 'lib-t1' });

  // sync:now 未配置
  const n1 = await call('sync:now', {});
  eqCode(n1, 1002, '[E7] sync:now 未绑定仓库 → 1002');
  // 绑定后无 token
  await call('sync:config:set', { syncBindings: { 'lib-t1': { owner: 'monoliths', repo: 'notes', branch: 'main' } } });
  const n2 = await call('sync:now', {});
  eqCode(n2, 1002, '[E7] sync:now 无 token → 1002');

  // sync:test
  const te1 = await call('sync:test', 'bogus');
  eqCode(te1, 1001, '[E8] sync:test 非法 target → 1001');
  await call('sync:token:set', PAT2);
  const te2 = await call('sync:test', 'both');
  ok(te2.ok === true && te2.data.results.image.ok === false && te2.data.results.sync.ok === false,
    '[E8] sync:test both（fakeFetch 404 → 两槽均失败但不抛）');
  ok(te2.data.results.image.rateRemaining !== undefined, '[E8] 结果带 rateRemaining 字段');
  ok(te2.data.results.image.platform === 'github' && te2.data.results.sync.platform === 'github', '[E8] 结果带 platform 字段');

  // sync:status 结构
  const st1 = await call('sync:status', {});
  ok(st1.ok === true && st1.data.bound === true && st1.data.hasToken === true && st1.data.hasGit === false
    && 'dirtyCount' in st1.data && 'conflictsPending' in st1.data && 'rateRemaining' in st1.data
    && 'hasGitCli' in st1.data && 'gitCliVersion' in st1.data
    && st1.data.auth && st1.data.auth.github && st1.data.auth.gitee
    && typeof st1.data.auth.gitee.hasPassword === 'boolean',
    '[E9] sync:status 结构完整（含 v2.1 hasGitCli/gitCliVersion/auth）');

  // sync:history：无 .git → 空数组
  const h1 = await call('sync:history', {});
  ok(Array.isArray(h1.data) && h1.data.length === 0, '[E10] sync:history 无 git → []');

  // sync:conflict:resolve 参数校验
  const c1 = await call('sync:conflict:resolve', { rel: 'a.md', choice: 'bogus' });
  eqCode(c1, 1001, '[E11] conflict:resolve 非法 choice → 1001');
  const c2 = await call('sync:conflict:resolve', { rel: '不存在的.md', choice: 'local' });
  eqCode(c2, 1001, '[E11] conflict:resolve 无冲突记录 → 1001');

  // image:upload 越界
  const i1 = await call('image:upload', { rel: '../escape.png' });
  ok(i1.ok === false && (i1.code === 1006 || i1.code === 1001 || i1.code === 1003), '[E12] image:upload 越界被拒（code=' + i1.code + '）');
  const i1b = await call('image:upload', { rel: '不存在.png' });
  eqCode(i1b, 1003, '[E12] image:upload 文件不存在 → 1003');

  // image:uploadData：非法 dataUrl → 1001；合法 → 全链路（GET 404 → PUT 201）
  const d1 = await call('image:uploadData', { dataUrl: 'data:text/html;base64,PGI+' });
  eqCode(d1, 1001, '[E13] uploadData 非法 dataUrl → 1001');
  // 接管 fetch 做图床全链路
  let putSeen = null;
  globalThis.fetch = async (url, opts) => {
    const method = (opts && opts.method) || 'GET';
    if (method === 'PUT') {
      putSeen = { url: String(url), body: JSON.parse(opts.body) };
      return { ok: true, status: 201, headers: { get: () => null }, text: async () => JSON.stringify({ content: { sha: 's' } }) };
    }
    return { ok: false, status: 404, headers: { get: () => null }, text: async () => '{"message":"Not Found"}' };
  };
  const pngB64 = Buffer.from('fake-png-data').toString('base64');
  const d2 = await call('image:uploadData', { dataUrl: 'data:image/png;base64,' + pngB64 });
  ok(d2.ok === true && d2.data.url.startsWith('https://raw.githubusercontent.com/monoliths/images/main/img/')
    && d2.data.markdown.indexOf('](' + d2.data.url + ')') > 0, '[E13] uploadData 全链路（' + (d2.data && d2.data.url) + '）');
  ok(putSeen && putSeen.body.branch === 'main' && Buffer.from(putSeen.body.content, 'base64').toString() === 'fake-png-data',
    '[E13] PUT 内容与 branch 正确');

  // image:list：fakeFetch 404 → 空列表
  globalThis.fetch = async () => ({ ok: false, status: 404, headers: { get: () => null }, text: async () => '{"message":"Not Found"}' });
  const l1 = await call('image:list', {});
  ok(l1.ok === true && l1.data.items.length === 0, '[E14] image:list 404 → 空列表');
  // 未配置场景
  await call('sync:config:set', { imageRepo: { enabled: false } });
  const l2 = await call('image:list', {});
  eqCode(l2, 1002, '[E14] image:list 未配置 → 1002');

  // 未知异常兜底 → 9001 且 message 脱敏
  const bad = await call('sync:config:set', null);
  eqCode(bad, 1001, '[E15] config:set null patch → 1001');

  // 恢复
  globalThis.fetch = realFetch2;
  Module._resolveFilename = origResolve;
  delete require.cache['ELECTRON_STUB_SYNC'];
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  console.log('  [E] 通道层用例结束');
}

// ============================================================
// Part F：git IO 层 E2E（可选，EXCERPT_GIT_E2E=1 + 测试 token）
// ============================================================
section('[F] git IO 层 E2E');
{
  const token = process.env.EXCERPT_TEST_TOKEN || '';
  const repoSlug = process.env.EXCERPT_TEST_REPO || ''; // 形如 owner/repo
  if (process.env.EXCERPT_GIT_E2E === '1' && token && repoSlug.includes('/')) {
    const gitEngine = require('./sync/git-engine');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-git-e2e-'));
    const [owner, repo] = repoSlug.split('/');
    // 1) 首次同步（远端空 → push）
    fs.writeFileSync(path.join(dir, '2026-01-01_测试篇.md'), '# 测试\n\nE2E 内容\n');
    const r1 = await gitEngine.runSync({ dir, owner, repo, branch: 'main', platform: 'github', token });
    ok(r1.code === 0 || r1.code === 6001, '[F1] 首次同步 push（' + JSON.stringify(r1) + '）');
    ok(await gitEngine.hasRepo(dir), '[F1] .git 已建立');
    // 2) 无变更 → 6003
    const r2 = await gitEngine.runSync({ dir, owner, repo, branch: 'main', platform: 'github', token });
    ok(r2.code === 6003, '[F2] 二次同步 → 6003 无变更');
    // 3) 修改后再同步
    fs.writeFileSync(path.join(dir, '2026-01-01_测试篇.md'), '# 测试\n\nE2E 内容 v2\n');
    const r3 = await gitEngine.runSync({ dir, owner, repo, branch: 'main', platform: 'github', token });
    ok(r3.code === 0 || r3.code === 6001, '[F3] 修改后再同步（' + JSON.stringify(r3) + '）');
    const hist = await gitEngine.listHistory({ dir, branch: 'main', limit: 10 });
    ok(hist.length >= 2 && hist[0].message.startsWith('sync:'), '[F4] 历史含自动提交');
    fs.rmSync(dir, { recursive: true, force: true });
  } else {
    skip++;
    console.log('  [F] SKIP：git IO E2E 未启用（设 EXCERPT_GIT_E2E=1 + EXCERPT_TEST_TOKEN + EXCERPT_TEST_REPO 后运行）');
  }

  // SSH 通道 E2E（可选；§10.5 git-cli 通道，需本机系统 git + ssh-agent 凭据）
  const repoSlugSsh = process.env.EXCERPT_TEST_REPO || '';
  if (process.env.EXCERPT_SSH_E2E === '1' && repoSlugSsh.includes('/')) {
    const gitEngine = require('./sync/git-engine');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-ssh-e2e-'));
    const [ownerSsh, repoSsh] = repoSlugSsh.split('/');
    fs.writeFileSync(path.join(dir, '2026-01-01_ssh.md'), '# SSH E2E\n');
    const rs = await gitEngine.runSyncCli({ dir, owner: ownerSsh, repo: repoSsh, branch: 'main', platform: 'github' });
    ok(rs.code === 0 || rs.code === 6001, '[F-SSH] CLI 通道首次同步（' + JSON.stringify(rs) + '）');
    const rs2 = await gitEngine.runSyncCli({ dir, owner: ownerSsh, repo: repoSsh, branch: 'main', platform: 'github' });
    ok(rs2.code === 6003, '[F-SSH] CLI 通道二次同步 → 6003');
    fs.rmSync(dir, { recursive: true, force: true });
  } else {
    skip++;
    console.log('  [F] SKIP：SSH E2E 未启用（设 EXCERPT_SSH_E2E=1 + EXCERPT_TEST_REPO，需本机 git + ssh-agent）');
  }
}

// ============================================================
// 汇总
// ============================================================
console.log('='.repeat(66));
console.log(`断言：${pass} 通过 / ${fail} 失败 / ${skip} 组 SKIP`);
if (fail) {
  console.log('\n失败明细：');
  for (const f of failures) console.log('  - ' + f);
}
console.log(fail ? '\n结果：FAIL' : '\n结果：ALL PASS' + (skip ? '（含 ' + skip + ' 组 E2E SKIP）' : ''));
// main.js 的 fs.watch 句柄会让事件循环保持活跃，且非 TTY 下 stdout 是异步的——
// 延迟退出保证汇总输出完整落盘后再以测试结果为退出码
const exitCode = fail ? 1 : 0;
setTimeout(() => process.exit(exitCode), 200);
})().catch((e) => {
  console.error('sync 测试异常：', e);
  process.exit(1);
});
