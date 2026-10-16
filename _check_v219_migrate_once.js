'use strict';
// _check_v219_migrate_once.js —— ④ 迁移 once-guard 幂等门禁（实证 + 有牙自证）
//   手段：从 renderer.js 抽真实源码（纯区 + aiChatLogMigrateOnce 函数体），注入 stub 闭包**实跑**。
//   纪律：一条实证放在 runall 之外就会腐烂 —— 故收编进 _runall_wt.sh（_check_*.js 通配自动收录）。
const fs = require('fs');
const src = fs.readFileSync('renderer.js', 'utf-8');

const b = src.indexOf('/* v2.17_CHATLOG_BEGIN */');
const e = src.indexOf('/* v2.17_CHATLOG_END */');
if (b < 0 || e < 0) throw new Error('未找到纯区标记');
const region = src.slice(b, e);
const L = new Function(region + '\nreturn { aiChatLogLoad, AI_CHAT_LOG_KEY };')();

const mm = src.match(/function aiChatLogMigrateOnce\(\) \{[\s\S]*?\n\}/);
if (!mm) throw new Error('未找到 aiChatLogMigrateOnce');
let fnSrc = mm[0];
if (!/aiChatLogMigrated/.test(fnSrc)) throw new Error('抽取到的函数体不含 flag 守卫，抽取有误');

const legacy = [{ id: 'legacy1', t0: 1, t1: 2, doc: '旧文档.md', msgs: [{ role: 'user', content: '旧消息' }, { role: 'assistant', content: '旧回复' }] }];

function harness(bodySrc) {
  let calls = 0;
  const run = new Function(
    'window', 'localStorage', 'aiChatLogLoad', 'AI_CHAT_LOG_KEY',
    'let aiChatLogMigrated = false;\n' + bodySrc + '\nreturn function () { return aiChatLogMigrateOnce(); };'
  )(
    { api: { aiSessionMigrate: (l) => { calls++; return Promise.resolve({ migrated: (l || []).length }); } } },
    { getItem: () => JSON.stringify(legacy) },
    L.aiChatLogLoad,
    L.AI_CHAT_LOG_KEY
  );
  return { run: run, calls: () => calls };
}

// 变异体：删掉 once-guard（两行），应导致每次都真调
const mutated = fnSrc
  .replace('  if (aiChatLogMigrated) return Promise.resolve();\n', '')
  .replace('  aiChatLogMigrated = true;\n', '');

let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  \u2713 ' + l + (x ? '  ' + x : '')); } else { fail++; console.log('  \u2717 ' + l + (x ? '  ' + x : '')); } };

(async () => {
  // 纯净版：连续 3 次 → 只迁 1 次
  const h1 = harness(fnSrc);
  await h1.run(); await h1.run(); await h1.run();
  ok(h1.calls() === 1, '连续调 3 次 aiChatLogMigrateOnce → aiSessionMigrate 只调用 1 次（once-guard 生效）', 'calls=' + h1.calls());

  // 变异版（去 guard）：连续 3 次 → 应调 3 次（证明上面的断言有牙，能测出 guard 缺失）
  const h2 = harness(mutated);
  await h2.run(); await h2.run(); await h2.run();
  const pristine = h1.calls() === 1;
  const m2 = h2.calls();
  ok(pristine === true && m2 === 3, '有牙自证：去 guard 变异体连调 3 次 → 真调 3 次（pristine=true mutated=false）', 'pristine=' + pristine + ' mutated=' + (m2 !== 3));

  // 反向：无 legacy 数据时不调
  let emptyCalls = 0;
  const h3 = new Function('window', 'localStorage', 'aiChatLogLoad', 'AI_CHAT_LOG_KEY',
    'let aiChatLogMigrated = false;\n' + fnSrc + '\nreturn function () { return aiChatLogMigrateOnce(); };'
  )(
    { api: { aiSessionMigrate: () => { emptyCalls++; return Promise.resolve({}); } } },
    { getItem: () => '[]' },
    L.aiChatLogLoad, L.AI_CHAT_LOG_KEY
  );
  await h3(); await h3();
  ok(emptyCalls === 0, '无 legacy 数据（localStorage 空）→ 不触发 aiSessionMigrate', 'calls=' + emptyCalls);

  console.log('\n===== ' + pass + ' pass / ' + fail + ' fail =====');
  process.exit(fail ? 1 : 0);
})().catch((err) => { console.error('HARNESS FAIL: ' + (err && err.message || err)); process.exit(1); });
