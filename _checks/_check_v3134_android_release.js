'use strict';
/* ============================================================================
 * _check_v3134_android_release.js —— v3.13.4 Android 自签 release 正式包专项门禁
 *
 * 背景：v3.13.0–v3.13.2 只出了 debug 包（190MB、debug key 签名、versionName 停在 3.13.0），
 *   既不能作为可分发的正式包，也和源码版本对不上。本批三件事：
 *     ① release 自签签名（keystore.properties + signingConfigs，密钥不入库）
 *     ② 版本号单一真源：脚本从仓库根 package.json 同步 tauri.properties（绕过 CLI 后它不自更新）
 *     ③ 脏包防护：gradle 打包前先 rm 旧 APK（增量包含会吞旧包内容）
 *
 * 覆盖（关键断言带「牙」——变异必须翻红）：
 *   A 版本同步：脚本从 package.json 取 version，写 versionName + versionCode（含换算）
 *   B 签名守卫：release 模式缺 keystore.properties 直接 exit 1（不许静默出未签名包）
 *   C 脏包防护：rm 旧产物必须发生在 ./gradlew 之前（顺序真的钉住）
 *   D 签名自校验：release 分支必跑 apksigner verify --print-certs
 *   E Gradle 接线（本机存在 gen 时才查）：读 keystore.properties、仅在有 storeFile 时创建
 *     release 签名、release buildType 挂上该签名 —— 干净 clone 无 gen 时不误红
 *   F 密钥不入库：gen 目录被 .gitignore 覆盖 / keystore.properties 确被 git 忽略 /
 *     git 跟踪清单里没有 .jks 与 keystore.properties
 *
 * 纪律：fs 直读（不走 readSrc 计数口径，不动 _check_eol 的 E2 基线 108）；变异只改内存字符串。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };

const SCRIPT = read('tauri-poc/_build_android.sh');
const GRADLE = read('tauri-poc/src-tauri/gen/android/app/build.gradle.kts');
const GEN_IGNORE = read('tauri-poc/src-tauri/.gitignore');
const HAS_GEN = GRADLE.length > 0;

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function teeth(pred, src, from, to, label) {
  const mutated = src.split(from).join(to);
  const changed = mutated !== src;
  const p1 = pred(src);
  const p2 = changed ? pred(mutated) : p1;
  ok(changed, label + '：变异锚点命中（源文本确实改变）');
  ok(p1 === true && p2 === false, label + '：pristine=true / mutated=false', 'p1=' + p1 + ' p2=' + p2);
}

console.log('v3.13.4 Android 自签 release 门禁');

// ---------- A 版本号单一真源 ----------
section('A 版本号单一真源（package.json → tauri.properties）');
ok(SCRIPT.length > 0, 'A0 _build_android.sh 可读');
ok(/require\('\.\/package\.json'\)\.version/.test(SCRIPT), 'A1 版本取自仓库根 package.json（不是手写常量）');
ok(/tauri\.android\.versionName=%s/.test(SCRIPT), 'A2 写回 tauri.android.versionName');
ok(/tauri\.android\.versionCode=%s/.test(SCRIPT), 'A3 写回 tauri.android.versionCode');
ok(/V_MAJOR\s*\*\s*1000000/.test(SCRIPT) && /V_MINOR\s*\*\s*1000/.test(SCRIPT),
   'A4 versionCode = 主*1e6 + 次*1e3 + 修（与历史 3013000 口径一致）');
ok(SCRIPT.indexOf('tauri.properties') > 0 &&
   SCRIPT.indexOf('tauri.properties') < SCRIPT.indexOf('gradlew'),
   'A5 版本同步发生在 gradle 之前（否则出包仍是旧版本号）');

// ---------- B 签名守卫 ----------
section('B release 签名守卫（不许静默出未签名包）');
ok(/\[ ! -f "\$GEN\/app\/keystore\.properties" \]/.test(SCRIPT), 'B1 release 模式检查 $GEN/app/keystore.properties 存在');
ok(/MODE" = "release" \] && \[ ! -f/.test(SCRIPT), 'B2 该检查只在 release 分支触发（debug 不被签名卡住）');
ok(/exit 1/.test(SCRIPT.slice(SCRIPT.indexOf('keystore.properties'))), 'B3 缺签名配置时 exit 1 明确失败');

// ---------- C 脏包防护 ----------
section('C 脏包防护（打包前清旧产物）');
const iRm = SCRIPT.indexOf('rm -f "$OUT_DIR/app-arm64-$MODE.apk"');
const iGradle = SCRIPT.indexOf('./gradlew "$GRADLE_TASK"');
ok(iRm > 0, 'C1 存在 rm 旧 APK 动作');
ok(iRm > 0 && iGradle > 0 && iRm < iGradle, 'C2 ★ rm 在 ./gradlew 之前（顺序正确）', 'rm@' + iRm + ' gradle@' + iGradle);

// ---------- D 签名自校验 ----------
section('D 出包后签名自校验');
ok(/apksigner/.test(SCRIPT), 'D1 脚本调用 apksigner');
ok(/verify --print-certs/.test(SCRIPT), 'D2 ★ 走 verify --print-certs（出包即验签，不靠肉眼）');
ok(/APK : \$APK/.test(SCRIPT) && /md5sum "\$APK"/.test(SCRIPT), 'D3 打印产物路径与 md5（交付口径对齐）');

// ---------- E Gradle 接线（仅本机有 gen 时） ----------
section('E Gradle 签名接线' + (HAS_GEN ? '' : '（本机无 gen，跳过——干净 clone 属正常）'));
if (HAS_GEN) {
  ok(/keystore\.properties/.test(GRADLE), 'E1 build.gradle.kts 读 keystore.properties');
  ok(/signingConfigs\s*\{[\s\S]*create\("release"\)/.test(GRADLE), 'E2 声明 release 签名配置');
  ok(/getProperty\("storeFile"\) != null/.test(GRADLE), 'E3 ★ 仅在 storeFile 存在时创建（干净 clone 不会构建失败）');
  ok(/storeFile\s*=/.test(GRADLE) && /storePassword\s*=/.test(GRADLE) && /keyAlias\s*=/.test(GRADLE) && /keyPassword\s*=/.test(GRADLE),
     'E4 四项签名要素齐备');
  ok(/signingConfig\s*=\s*signingConfigs\.getByName\("release"\)/.test(GRADLE), 'E5 release buildType 挂上该签名');
  ok(/enableV1Signing\s*=\s*true/.test(GRADLE) && /enableV2Signing\s*=\s*true/.test(GRADLE),
     'E6 开启 V1/V2 签名（minSdk24 老设备可装）');
} else {
  console.log('  - 跳过 E 组（gen/android 未生成）');
}

// ---------- F 密钥不入库 ----------
section('F 密钥不入库（安全）');
ok(/^\/gen/m.test(GEN_IGNORE), 'F1 tauri-poc/src-tauri/.gitignore 整目录忽略 /gen');
let tracked = '';
try {
  tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
} catch (_) { tracked = ''; }
ok(tracked.length > 0, 'F2 取到 git 跟踪清单');
ok(!/\.jks\s*$/m.test(tracked), 'F3 ★ git 跟踪清单里没有 .jks 密钥库');
ok(!/keystore\.properties/m.test(tracked), 'F4 ★ git 跟踪清单里没有 keystore.properties（口令不入库）');
let ignored = null;
try {
  execFileSync('git', ['check-ignore', '-q', 'tauri-poc/src-tauri/gen/android/app/keystore.properties'],
    { cwd: ROOT, stdio: ['ignore', 'ignore', 'ignore'] });
  ignored = true;
} catch (_) { ignored = false; }
ok(ignored === true, 'F5 ★ git check-ignore 确认 keystore.properties 被忽略');

// ---------- G 变异牙口 ----------
section('G 变异自证（hasTeeth）');
teeth((s) => /tauri\.android\.versionName=%s/.test(s), SCRIPT,
  'printf \'tauri.android.versionName=%s\\n\' "$VERSION"\n', '', 'A2 版本号写回');
teeth((s) => s.indexOf('rm -f "$OUT_DIR/app-arm64-$MODE.apk"') > 0, SCRIPT,
  'rm -f "$OUT_DIR/app-arm64-$MODE.apk"\n', '', 'C1 脏包清理');
teeth((s) => /MODE" = "release" \] && \[ ! -f/.test(s), SCRIPT,
  '[ "$MODE" = "release" ] && [ ! -f', '[ "$MODE" = "debug" ] && [ ! -f', 'B2 签名守卫分支');
if (HAS_GEN) {
  teeth((s) => /create\("release"\)/.test(s), GRADLE, 'create("release")', 'create("releaseX")', 'E2 release 签名声明');
  teeth((s) => /getProperty\("storeFile"\) != null/.test(s), GRADLE,
    'if (keystoreProps.getProperty("storeFile") != null) {', 'if (true) {', 'E3 空配置守卫');
}

// ---------- 汇总 ----------
console.log('\n============================================');
if (fail) {
  console.log('v3.13.4 Android release 门禁：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log('失败清单：\n  - ' + fails.join('\n  - '));
  process.exit(1);
}
console.log('v3.13.4 Android release 门禁：' + pass + ' 通过 / 0 失败 — ALL GREEN');
