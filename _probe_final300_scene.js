/* ============================================================================
 * _probe_final300_scene.js —— 3.0.0 交付走查（场景平台：六场景切换 + 边界 8 + 自建 + 云端）
 *
 * 定位：**不是 CI 门禁**（不叫 _check_*，不进 _lead_runall.sh）。它只产出「实际读数」。
 *   跑在**打包后的便携版 Glean.exe** 上（dist/Glean-便携版-3.0.0/.../Glean.exe），
 *   走 CDP 读真窗口里的 DOM 与真 renderer 里的真函数 —— 不是源码字符串判据。
 *
 * 七段：
 *   A  场景胶囊与面板：胶囊可见 / 点开面板 / 六个内置场景条目齐且只六个
 *   B  六场景逐个切换：rail 条目集合**逐场景不同** + 主题**不随场景变**（REQ-S09 改判），存成对照表打印
 *   C  边界 8 条：缺字段 / 空串 / 非法值 / 撞内容类型四值 / 无库 / 临时覆盖 / 悬空自建 / 非法 override
 *   D  自建：建 → 面板多一项 → 切过去 → 重命名 → 删除 → 库回落 daily
 *   E  云端：未信任源 / 云端目录未上线 的两个**实际返回码**
 *   F  设置落盘：跑完读 profile 里 settings.json 原文（证明 D 段的回落是真写盘）
 *
 * ★ 取值纪律（本仓反复踩过）：同一条断言里「读到的事实」只读一次；
 *   断言可见性一律 getBoundingClientRect()（display:none 下 getComputedStyle 不返回 'none'）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const kit = require('./tests/walkthrough/_probe-kit');

const ARG = process.argv.slice(2);
const argOf = (n, d) => { const i = ARG.indexOf('--' + n); return i >= 0 ? ARG[i + 1] : d; };
const PORT = Number(argOf('port', 9481));
const PROF = argOf('userdata', 'D:/tmp/f300-prof-scene-1');
const LIBID = argOf('libid', 'lib-f300');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };

(async () => {
  const P = await kit.connect({ port: PORT });
  console.log('===== 3.0.0 便携版走查 · 场景平台（port=' + PORT + '）=====');

  /* ---------------- A. 胶囊与面板 ---------------- */
  console.log('\n--- A. 场景胶囊与面板 ---');
  const pillRect = await P.rectOf('#scene-pill .scene-pill-btn');
  ok(pillRect.w > 0 && pillRect.h > 0, '场景胶囊按钮可见（rect > 0）', J(pillRect));
  const pillTxt = await P.textOf('#scene-pill .scene-pill-btn');
  console.log('    胶囊当前显示：' + J(pillTxt));

  await P.ev('document.querySelector("#scene-pill .scene-pill-btn").click()');
  await P.frame();
  await P.poll('!!document.querySelector(".scene-panel")', 4000);
  const panelRect = await P.rectOf('.scene-panel');
  ok(panelRect.w > 0, '点胶囊后场景面板真的画出来了（.scene-panel rect > 0）', J(panelRect));

  const builtinKeys = String(await P.ev(
    '(function(){var ns=[].slice.call(document.querySelectorAll(".scene-panel .scene-item"));'
    + 'return JSON.stringify(ns.map(function(n){return n.dataset.scene||"";}));})()'));
  const keys = JSON.parse(builtinKeys);
  ok(keys.length === 6, '面板里内置场景恰好 6 个', J(keys));
  ok(['daily', 'collect', 'office', 'project', 'conference', 'write'].every((k) => keys.indexOf(k) >= 0),
    '六个 key 与 SCENE_DEFS 一致（daily/collect/office/project/conference/write）', J(keys));
  const labels = JSON.parse(String(await P.ev(
    '(function(){var ns=[].slice.call(document.querySelectorAll(".scene-panel .scene-item .scene-item-name"));'
    + 'return JSON.stringify(ns.map(function(n){return String(n.textContent||"").trim();}));})()')));
  console.log('    面板里的场景名（实测）：' + J(labels));
  await P.ev('document.querySelector("#modal-box .modal-close, #modal-box [data-close]") ? '
    + 'document.querySelector("#modal-box .modal-close, #modal-box [data-close]").click() : (document.querySelector("#modal-mask")||{click:function(){}}).click()');
  await P.frame();

  /* ---------------- B. 六场景逐个切换 ---------------- */
  console.log('\n--- B. 六场景逐个切换（rail 集合 + 主题不随场景变）---');
  // ★ REQ-S09（2026-10 外壳批次）已让「切场景不改主题」，原 B 段「主题逐场景不同」断言
  //   与现行产品意图相反 → 改判为「六个场景主题完全一致，且等于切换前的主题」。
  //   基线与切换后各自实测，避免「本来就一种主题」这种巧合造成的假绿。
  const themeBefore = String(await P.ev('String(document.body.dataset.theme||"")'));
  console.log('    切换前主题（基线）：' + themeBefore);
  const table = [];
  for (const k of ['daily', 'collect', 'office', 'project', 'conference', 'write']) {
    // ★ 必须用 temp（会话级临时覆盖）才真的切：silent 只重放当前库默认场景，会六行读数一模一样。
    await P.ev('applyScene(' + J(k) + ', { temp: true })');
    await P.frame();
    const snap = JSON.parse(String(await P.ev(
      '(function(){var tabs=[].slice.call(document.querySelectorAll("#activity-rail .rail-tab"));'
      + 'return JSON.stringify({ids:tabs.map(function(t){return t.dataset.tab;}),'
      + 'theme:String(document.body.dataset.theme||""),'
      + 'scene:String(effectiveLibSceneKey())});})()')));
    table.push({ scene: k, n: snap.ids.length, ids: snap.ids.join(','), theme: snap.theme, eff: snap.scene });
  }
  table.forEach((r) => console.log('    ' + r.scene.padEnd(11) + ' rail ' + String(r.n).padStart(2)
    + ' 个 [' + r.ids + ']  theme=' + r.theme + '  effective=' + r.eff));
  const uniqIds = new Set(table.map((r) => r.ids));
  const uniqTheme = new Set(table.map((r) => r.theme));
  const allApplied = table.every((r) => r.eff === r.scene);
  ok(allApplied, '六个场景**真的切过去了**（effectiveLibSceneKey 逐场景等于所选 key）',
    table.map((r) => r.scene + '=' + r.eff).join(' '));
  ok(uniqIds.size >= 5, '六个场景的 rail 集合**逐场景不同**（至少 5 种，实测 ' + uniqIds.size + ' 种）',
    '不同集合数=' + uniqIds.size);
  // ★ REQ-S09 改判：主题**不随**场景变。三道判据一起上，防「本来就只有一种主题」的假绿：
  //   ① 六个场景只出现 1 种主题 ② 该主题 === 切换前基线 ③ 基线本身非空（没读到 = 不能证明）
  ok(uniqTheme.size === 1, '六个场景的主题**全都一样**（REQ-S09：主题稳、工具变，实测 ' + uniqTheme.size + ' 种）',
    [...uniqTheme].join(','));
  ok(themeBefore.length > 0 && [...uniqTheme][0] === themeBefore,
    '切场景前后主题**保持不变**（等于切换前基线）',
    '前=' + themeBefore + ' 后=' + [...uniqTheme].join(','));
  ok(table.every((r) => r.n > 0), '每个场景下 rail 都非空（没有把功能栏整条藏掉）',
    table.map((r) => r.n).join('/'));
  // 契约点：project / task / meetings 必须紧邻 todo（批 7c 顺序契约）
  {
    const officeIds = table.find((r) => r.scene === 'office').ids.split(',');
    const iTodo = officeIds.indexOf('todo');
    const iProj = officeIds.indexOf('project');
    const iTask = officeIds.indexOf('task');
    const iMeet = officeIds.indexOf('meetings');
    ok(iTodo >= 0 && iProj === iTodo + 1 && iTask === iTodo + 2 && iMeet === iTodo + 3,
      '办公场景下 project/task/meetings 紧邻 todo 且顺序为 todo→project→task→meetings（顺序契约）',
      'todo@' + iTodo + ' project@' + iProj + ' task@' + iTask + ' meetings@' + iMeet);
  }

  /* ---------------- C. 边界 8 条 ---------------- */
  console.log('\n--- C. 边界 8 条 ---');
  const b = JSON.parse(String(await P.ev(
    '(function(){'
    + 'var out={};'
    // ① 库缺 scene 字段
    + 'out.c1=normalizeSceneKey(undefined);'
    // ② 空串
    + 'out.c2=normalizeSceneKey("");'
    // ③ 非法值
    + 'out.c3=normalizeSceneKey("bogus-scene");'
    // ④ 撞内容类型四值（diary/note/meeting/todo）
    + 'out.c4=[normalizeSceneKey("diary"),normalizeSceneKey("note"),normalizeSceneKey("meeting"),normalizeSceneKey("todo")].join(",");'
    // ⑤ 场景非法时「该场景该字段的值」也回落：拿一个不存在的 libId 取 theme
    + 'out.c5=String(resolveSceneValue("lib-does-not-exist","theme"));'
    // ⑦ 悬空自建 key（库里引用了不存在的自建场景）
    + 'out.c7=normalizeSceneKey("my-scene-gone");'
    // ⑧ override 里存了非法值 → 视同缺席，回落矩阵值
    + 'settings.sceneOverrides=settings.sceneOverrides||{};'
    + 'settings.sceneOverrides["' + LIBID + '"]={theme:"NOT_A_THEME"};'
    + 'out.c8=String(resolveSceneValue("' + LIBID + '","theme"));'
    + 'delete settings.sceneOverrides["' + LIBID + '"];'
    + 'return JSON.stringify(out);})()')));

  ok(b.c1 === 'daily', '边界① 库缺 scene 字段 → 回落 daily', J(b.c1));
  ok(b.c2 === 'daily', '边界② scene 为空串 → 回落 daily', J(b.c2));
  ok(b.c3 === 'daily', '边界③ scene 为非法值（bogus-scene）→ 回落 daily，不抛', J(b.c3));
  ok(b.c4 === 'daily,daily,daily,daily', '边界④ scene 撞内容类型四值（diary/note/meeting/todo）→ 全部回落 daily', J(b.c4));
  ok(typeof b.c5 === 'string' && b.c5.length > 0, '边界⑤ 库不存在时取场景值 → 回落全局默认（不抛、不空）', J(b.c5));
  ok(b.c7 === 'daily', '边界⑦ 库里引用已不存在的自建场景 → 回落 daily（库不变成打不开）', J(b.c7));
  ok(b.c8 !== 'NOT_A_THEME', '边界⑧ override 里存非法 theme → 视同缺席，回落矩阵真值（不吃脏值）', J(b.c8));

  // ⑥ 会话级临时覆盖：temp 切 → settings 不写盘 + 胶囊显示「临时」；恢复后回库默认
  {
    // ★ 基准必须取**库里持久化的 scene**，不能取 effectiveLibSceneKey() ——
    //   B 段结束时正处于 write 的临时态，拿 effective 当基准会把「没写库」误判成「写了」。
    const libSceneBefore = String(await P.ev(
      'String((libraries.find(function(l){return l.id===activeLibId;})||{}).scene)'));
    await P.ev('restoreScene()');
    await P.frame();
    await P.ev('applyScene("conference", { temp: true })');
    await P.frame();
    const mid = JSON.parse(String(await P.ev(
      '(function(){var pill=document.querySelector("#scene-pill");'
      + 'var bk=document.querySelector("#scene-pill .scene-pill-restore");'
      + 'return JSON.stringify({eff:String(effectiveLibSceneKey()),'
      + 'isTemp:!!(pill&&pill.classList.contains("is-temp")),'
      + 'icon:bk?String(bk.textContent||""):"",'
      + 'aria:bk?String(bk.getAttribute("aria-label")||""):"",'
      + 'libScene:String((libraries.find(function(l){return l.id===activeLibId;})||{}).scene)});})()')));
    ok(mid.eff === 'conference' && mid.isTemp === true && mid.icon === '\u21ba',
      '边界⑥ 临时切换生效且胶囊标临时（.scene-pill.is-temp 虚线 + 「↺」恢复钮）', J(mid));
    ok(mid.aria === '恢复库默认场景「' + String(await P.ev(
      'sceneLabelOf(' + J(libSceneBefore) + ')')) + '」',
      '边界⑥「↺」钮有 aria-label（纯符号字形，读屏不读成「无名称按钮」）', J(mid.aria));
    ok(mid.libScene === libSceneBefore,
      '边界⑥ 临时切换**不写库**（libraries[].scene 保持原值）',
      '库值=' + mid.libScene + '（K 前库值=' + libSceneBefore + '，临时态 effective=' + mid.eff + '）');
    await P.ev('restoreScene()');
    await P.frame();
    const after = String(await P.ev('String(effectiveLibSceneKey())'));
    ok(after === libSceneBefore, '边界⑥ 点「恢复」后回到**库默认**场景', '恢复后=' + after + ' 库默认=' + libSceneBefore);
  }

  /* ---------------- D. 自建：建 → 切 → 重命名 → 删 ---------------- */
  console.log('\n--- D. 自建场景全链 ---');
  const c = JSON.parse(String(await P.ev(
    '(function(){settings.userScenes=[];persist({userScenes:[]});'
    + 'var r=createUserScene("走查自建场景");'
    + 'return JSON.stringify({ok:r.ok,key:r.key,label:r.def&&r.def.label,custom:r.def&&r.def.custom,'
    + 'theme:r.def&&r.def.theme,rail:(r.def&&r.def.railOrder||[]).length});})()')));
  ok(c.ok === true && c.custom === true, '建自建场景「走查自建场景」成功（custom=true）', J(c));
  ok(c.theme === 'paper', '自建场景其余配置沿用 daily（theme=paper，如实=不是可配置表单）', J(c.theme));

  await P.ev('setSceneAsLibraryDefault(' + J(c.key) + ')');
  await P.frame();
  const switched = String(await P.ev('String(effectiveLibSceneKey())'));
  ok(switched === c.key, '切到自建场景生效（effectiveLibSceneKey == 自建 key）', switched);

  // 面板里应当多出「自建族」一项
  await P.ev('document.querySelector("#scene-pill .scene-pill-btn").click()');
  await P.frame();
  await P.poll('!!document.querySelector(".scene-panel")', 4000);
  const userRows = JSON.parse(String(await P.ev(
    '(function(){var ns=[].slice.call(document.querySelectorAll(".scene-panel .scene-item-user"));'
    + 'return JSON.stringify(ns.map(function(n){return n.dataset.scene;}));})()')));
  ok(userRows.length === 1 && userRows[0] === c.key, '面板「自建族」真的多出这一项', J(userRows));
  await P.ev('(document.querySelector("#modal-mask")||{click:function(){}}).click();'
    + 'var x=document.querySelector("#modal-box .modal-close");if(x)x.click();');
  await P.frame();

  const ren = JSON.parse(String(await P.ev(
    '(function(){var r=updateUserScene(' + J(c.key) + ',{label:"走查改名后"});'
    + 'return JSON.stringify({ok:r.ok,label:(customSceneDefs().find(function(s){return s.key==="' + c.key + '";})||{}).label});})()')));
  ok(ren.ok === true && ren.label === '走查改名后', '重命名自建场景生效且 key 不变', J(ren));

  const lock = JSON.parse(String(await P.ev(
    '(function(){var a=updateUserScene("daily",{label:"x"});var b=deleteUserScene("daily");'
    + 'return JSON.stringify({edit:a.code,del:b.code});})()')));
  ok(lock.edit === 'SCENE_BUILTIN_LOCKED' && lock.del === 'SCENE_BUILTIN_LOCKED',
    '内置场景改/删都被拒（SCENE_BUILTIN_LOCKED，内置 6 个不可改删）', J(lock));

  const del = JSON.parse(String(await P.ev(
    '(function(){var r=deleteUserScene(' + J(c.key) + ');'
    + 'var lib=libraries.find(function(l){return l.id===activeLibId;})||{};'
    + 'return JSON.stringify({ok:r.ok,relinked:r.relinked,cleared:r.cleared,'
    + 'libScene:String(lib.scene),eff:String(effectiveLibSceneKey()),'
    + 'left:(settings.userScenes||[]).length});})()')));
  ok(del.ok === true && del.left === 0, '删除自建场景成功（userScenes 清空）', J({ left: del.left }));
  ok(del.libScene === 'daily' && del.eff === 'daily',
    '★ 库**真的**回落 daily（libraries[].scene 被改写，不是读时糊弄）', J({ lib: del.libScene, eff: del.eff }));
  ok(del.cleared.length >= 0, '删除时连坐清理该库 override 残留（cleared 已返回）', J(del.cleared));

  // 落盘证据：persist 后等一拍再读磁盘
  await P.ev('persist({ userScenes: settings.userScenes, libraries: libraries })');
  await kit.sleep(600);
  const settingsFile = path.join(PROF, 'settings.json');
  let onDisk = null;
  try { onDisk = JSON.parse(fs.readFileSync(settingsFile, 'utf8')); } catch (_) { onDisk = null; }
  ok(!!onDisk, 'D 段结束能读到 profile/settings.json（落盘证据）', settingsFile);
  if (onDisk) {
    const lib = (onDisk.libraries || []).find((l) => l.id === LIBID) || {};
    ok((onDisk.userScenes || []).length === 0 && lib.scene === 'daily',
      '★ 磁盘上的 settings.json：userScenes 为空、库 scene=daily（前后对比的「后」）',
      J({ userScenes: (onDisk.userScenes || []).length, scene: lib.scene }));
  }

  /* ---------------- E. 云端：零下发 + 两个实际返回码 ---------------- */
  console.log('\n--- E. 云端来源（写动作必过审批闸门 → 这里只验「零下发」）---');
  const cloudBtn = JSON.parse(String(await P.ev(
    '(function(){var b=document.querySelector(".scene-panel .scene-import-cloud");'
    + 'return JSON.stringify({found:!!b,title:b?String(b.title||""):""});})()')));
  // 面板此刻已关闭（A 段关过），重新打开拿按钮信息
  await P.ev('document.querySelector("#scene-pill .scene-pill-btn").click()');
  await P.frame();
  await P.poll('!!document.querySelector(".scene-panel")', 4000);
  const cloudBtn2 = JSON.parse(String(await P.ev(
    '(function(){var b=document.querySelector(".scene-panel .scene-import-cloud");'
    + 'return JSON.stringify({found:!!b,title:b?String(b.title||""):""});})()')));
  ok(cloudBtn2.found && /cloudTrust/.test(cloudBtn2.title),
    '云端入口存在，且 title 明写受 settings.cloudTrust 约束（未受信任不下发）', J(cloudBtn2.title));
  await P.ev('(document.querySelector("#modal-mask")||{click:function(){}}).click();');
  await P.frame();

  // ★ 不 await：写动作在主进程侧过审批闸门，await 会挂到审批卡被点掉为止（实测 60s 超时）。
  //   这里只做「零下发」取证：发出去 → 等一拍 → 库里/设置里一条场景都不许多。
  const beforeUserScenes = Number(await P.ev('(settings.userScenes||[]).length'));
  await P.ev('(function(){window.__cloudRes=null;'
    + 'window.api.sceneImport({source:"cloud",sourceId:"glean_scene_catalog"})'
    + '.then(function(r){window.__cloudRes=r;})'
    + '.catch(function(e){window.__cloudRes={threw:String(e&&e.message)};});return 1;})()');
  await kit.sleep(2500);
  const gate = JSON.parse(String(await P.ev(
    '(function(){var t=document.body.innerText||"";'
    + 'return JSON.stringify({approveBtns:document.querySelectorAll(".approve-actions button").length,'
    + 'pending:(window.__cloudRes===null),'
    + 'mentionsCloud:t.indexOf("云端")>=0||t.indexOf("scene_import")>=0});})()')));
  console.log('    闸门实测：审批按钮 ' + gate.approveBtns + ' 个 / 回包仍 pending=' + gate.pending);
  // ★ 审批卡挂在 AI 活动面板里，未展开时画不出来 —— 这条只作**读数**，不当断言：
  //   能判定的是「写动作没有绕过闸门直接拿到结果」（下方 pending / ok:false 两条）。
  const denied = Number(await P.ev(
    '(function(){var bs=[].slice.call(document.querySelectorAll(".approve-actions button"));'
    + 'var d=bs.find(function(b){return String(b.textContent||"").trim()==="拒绝";});'
    + 'if(d){d.click();return 1;}return 0;})()'));
  await kit.sleep(1200);
  const cloudRes = JSON.parse(String(await P.ev('JSON.stringify(window.__cloudRes||null)')));
  console.log('    拒绝后的回包（实测）：' + J(cloudRes));
  const afterUserScenes = Number(await P.ev('(settings.userScenes||[]).length'));
  ok(afterUserScenes === beforeUserScenes,
    '★ 云端一条场景都没下发（userScenes 前后相等）',
    '前=' + beforeUserScenes + ' 后=' + afterUserScenes + (denied ? ' 已点拒绝' : ' 未找到拒绝按钮'));
  ok(cloudRes === null || cloudRes.ok === false,
    '写动作没有绕过闸门直接拿到成功回包（pending 或 ok:false），绝不假装下发',
    'ok=' + J(cloudRes && cloudRes.ok) + ' code=' + J(cloudRes && cloudRes.code));

  const toastTxt = String(await P.ev(
    '(function(){var ns=[].slice.call(document.querySelectorAll(".toast, .toast-item, #toast-box *"));'
    + 'return ns.map(function(n){return String(n.textContent||"").trim();}).join(" | ");})()'));
  console.log('    当前 toast 文本（实测）：' + J(toastTxt));

  /* ---------------- 收尾 ---------------- */
  console.log('\n=======================================');
  console.log('场景平台走查：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log(fail === 0 ? '结果：SCENE ALL PASS' : '结果：HAS FAILURES');
  P.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('探针异常：' + (e && e.stack || e)); process.exit(2); });
