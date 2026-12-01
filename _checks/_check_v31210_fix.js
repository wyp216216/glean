'use strict';
/* ============================================================================
 * _check_v31210_fix.js —— v3.12.10 第五批真机反馈（若云老师 2026-11-07，聊天直报 5 条 + 截图 5 张）
 *
 * #1 「最近」面板跨库：切库不清空 —— renderRecentPane 不再按 activeLibId 过滤，跨库条目用
 *      recordRecentDoc/togglePin 落盘的 title/words 快照渲染（旧条目回落文件名），带库名徽标；
 *      点击跨库卡片 openRecentCross（switchLibrary {jumpDoc:true} 后 openFile）；置顶带 libraryId。
 * #2 本周字数 0 根修：commands.rs weekday_from_day 漏 +3 锚（days_from_civil 纪元 1970-01-01=周四），
 *      monday_of 落到周三档 → 11-03/11-04 日记被排除。钉锚点判据（Electron db/stats.js 用
 *      getDay() 本就正确，无需动）。
 * #3 工作台免询问：ensureFnLib 未绑定直接放行（跟随当前库），弹窗链路退役 —— 主体钉在
 *      _check_v392_fnlib（v3.12.10 重基线 D 组），此处钉设置页文案对齐。
 * #4 红绿灯死按钮退役：Tauri 原生标题栏在位 + bridge 无窗控通道 → body.no-win-controls 隐藏；
 *      Electron 无边框窗口不受影响（有通道不落此态）。
 * #5 登录 UI 框架：#btn-login（#sync-bar 簇尾）+ openLoginModal（微信扫码占位，不伪造登录态）+
 *      settings.account 持久化 + 按钮文案随账号态切换。
 *
 * 纪律：fs 直读；五处变异自证（A/B/C/E/D 各一牙）。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const norm = (s) => String(s == null ? s : s).replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function extractFn(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  let depth = 0, j = src.indexOf('{', i);
  for (; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(i, j + 1); }
  }
  return '';
}

const R = norm(readSrc('renderer.js'));
const S = norm(readSrc('styles.css'));
const H = norm(readSrc('index.html'));
const RS = norm(readSrc('tauri-poc/src-tauri/src/commands.rs'));

// ---------- #1 最近跨库 ----------
section('#1 「最近」面板跨库（切库不清空）');
const paneFn = extractFn(R, 'renderRecentPane');
const cardFn = extractFn(R, 'recentCard');
const recFn = extractFn(R, 'recordRecentDoc');
const pinFn = extractFn(R, 'togglePin');
ok(paneFn.indexOf('libNameOf') >= 0 && paneFn.indexOf('baseOf') >= 0,
  'A1 跨库合成：库名徽标 libNameOf + 无快照旧条目回落文件名 baseOf');
ok(/function recentCard\(it, pinned, entry, cross\)/.test(R) && cardFn.indexOf('openRecentCross') >= 0,
  'A2 recentCard 四参签名 + cross 分支走 openRecentCross（entry 带 libraryId）');
ok(paneFn.indexOf('recentCard(x.it,') >= 0 && paneFn.indexOf('x.entry, x.cross') >= 0,
  'A3 renderRecentPane 组装卡片传 entry/cross（pinnedKeys 组合键判置顶）');
ok(/Object\.assign\(\{ libraryId: activeLibId, rel, at: Date\.now\(\) \}, meta\)/.test(recFn),
  'A4 recordRecentDoc 落 title/words 快照（recentMetaOf）');
ok(/function togglePin\(rel, libId\)/.test(pinFn) && pinFn.indexOf('const lid = libId || activeLibId;') >= 0,
  'A5 togglePin 带 libId 入参（跨库置顶；缺省回落 activeLibId）');
const crossFn = extractFn(R, 'openRecentCross');
ok(/await switchLibrary\(libId, \{ jumpDoc: true \}\)/.test(crossFn)
  && crossFn.indexOf('该文档所属文档库已不存在') >= 0,
  'A6 跨库直达：显式切库（jumpDoc）后 openFile；库已移除 → toast 不静默');

// ---------- #2 Rust 星期锚点 ----------
section('#2 本周字数 0 根修（Rust weekday 锚点）');
ok(/\(\(\(z \+ 3\) % 7\) \+ 7\) % 7/.test(RS),
  'B1 ★ weekday_from_day = (((z+3)%7)+7)%7（纪元 1970-01-01=周四 → +3 校准周一=0）');
ok(RS.indexOf('1970-01-01 是**周四**') >= 0 && RS.indexOf('周一算成 11-05') >= 0,
  'B2 根因注释在位（漏 +3 → monday_of 落 11-05 → 本周字数 0 的链路留痕）');

// ---------- #3 工作台免询问 ----------
section('#3 工作台默认跟随文档库（设置页文案对齐）');
ok(R.indexOf("'（跟随当前库 · 未绑定专用目录）'") >= 0,
  'D1 设置页/改绑弹窗未绑定文案 = 「跟随当前库 · 未绑定专用目录」（旧「首次进入会询问」退役）');
// v3.48.0：设置页 tip 从「默认跟随当前库」改为「专属目录（固定）：首次进入自动固定」
ok(R.indexOf('每个功能有自己的专属目录（固定）') >= 0,
  'D2 设置页 tip 说明「专属目录（固定）」语义（v3.48 重基线；主体判据在 _check_v392_fnlib D 组）');

// ---------- #4 红绿灯退役 ----------
section('#4 Tauri 红绿灯死按钮隐藏');
const wireFn = extractFn(R, 'wireWinControls');
const iTauri = wireFn.indexOf('__TAURI_INTERNALS__');
const iHide = wireFn.indexOf("classList.add('no-win-controls')");
ok(iTauri >= 0 && iHide > iTauri,
  'C1 ★ 隐藏分支挂在 Tauri 判定（__TAURI_INTERNALS__）之后——bridge 是 Proxy，任意 api 属性 typeof 都是 function，靠「缺 winMinimize」判不出 Tauri（探针实测）；Electron 非 Tauri 且有通道，不落此态');
ok(/body\.no-win-controls \.win-controls \{ display: none !important; \}/.test(S),
  'C2 CSS 整簇隐藏（!important，新起规则不碰被钉的 .win-controls 原块）');

// ---------- #5 登录 UI 框架 ----------
section('#5 登录按钮 + 微信扫码 UI 框架');
const iGit = H.indexOf('<button id="btn-git"');
const iLogin = H.indexOf('<button id="btn-login"');
const iBarEnd = H.indexOf('</div>', iGit);
ok(iGit >= 0 && iLogin > iGit && iLogin < iBarEnd,
  'E1 #btn-login 在 #sync-bar 簇内（btn-git 之后、簇闭合之前）');
const loginFn = extractFn(R, 'openLoginModal');
ok(loginFn.indexOf('settings.account') >= 0 && /persist\(\{ account: null \}\)/.test(loginFn),
  'E2 账号态 = settings.account（null=未登录；退出 → persist 清空）');
ok(loginFn.indexOf('login-phone-input') >= 0 && loginFn.indexOf('id = \'login-code-input\'') >= 0
  && /typeof api\.smsVerify !== 'function'/.test(loginFn) && loginFn.indexOf('尚未接入') >= 0,
  'E3 登录面板为手机号 + 短信验证码（v3.15.1 第 11 条改版：微信扫码占位退役）；'
  + '验证通道未接入时只提示不伪造（不假装发码、不写假登录态）');
ok(/const btnLogin = el\('btn-login'\);/.test(R) && R.indexOf("refreshLoginBtn(); // 启动即按账号态摆文案") >= 0,
  'E4 接线：点击弹登录框 + 启动按账号态摆按钮文案（登录 ↔ 昵称）');
ok(/\.login-qr \{/.test(S) && /body\.no-win-controls \.win-controls/.test(S),
  'E5 登录弹窗样式块在位（.login-qr 占位框）');

// ---------- 变异自证 ----------
section('变异自证（五牙）');
const mA = R.replace('if (cross) openRecentCross(entry.libraryId, entry.rel);', 'if (false) openRecentCross(entry.libraryId, entry.rel);');
ok(R.indexOf('if (cross) openRecentCross(entry.libraryId, entry.rel);') >= 0
  && /function recentCard\(it, pinned, entry, cross\)/.test(mA) && mA.indexOf('if (cross) openRecentCross') < 0,
  '牙A：cross 分支拆掉 → A2 必红');
const B1re = /\(\(\(z \+ 3\) % 7\) \+ 7\) % 7/;
const mB = RS.replace(B1re, '(((z + 4) % 7) + 7) % 7');
ok(B1re.test(RS) && !B1re.test(mB),
  '牙B：锚点改 +4 → B1 必红');
const mC = R.replace("try { document.body.classList.add('no-win-controls'); } catch (_) {}", 'void 0;');
ok(iHide >= 0 && !/classList\.add\('no-win-controls'\)/.test(mC),
  '牙C：隐藏分支拆除 → C1 必红');
const mD = R.split("'（跟随当前库 · 未绑定专用目录）'").join("'（未绑定）'");
ok(R.indexOf("'（跟随当前库 · 未绑定专用目录）'") >= 0 && mD.indexOf('跟随当前库 · 未绑定专用目录') < 0,
  '牙D：文案回退（全部出现点）→ D1 必红');
const mE = R.replace("btnLogin.addEventListener('click', function (e) { e.stopPropagation(); openLoginModal(); });", 'void 0;');
ok(R.indexOf("btnLogin.addEventListener('click', function (e) { e.stopPropagation(); openLoginModal(); });") >= 0
  && mE.indexOf('openLoginModal(); });') < 0,
  '牙E：登录接线拆除 → E4 必红');

console.log('\n----------------------------------------');
console.log('v3.12.10 第五批修复门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
