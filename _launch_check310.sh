#!/usr/bin/env bash
# 独立启动验证（Glean 便携版 3.1.0）—— 两段式，必须分两次调用：
#     bash _launch_check310.sh run       # 解压 zip 副本 + 隔离 profile + 真启动 GUI
#     bash _launch_check310.sh verify    # 另起一个进程读 diag.log 并断言
#
# 为什么必须分两次：本机 bash 工具对 GUI 新写入的文件存在**文件视图竞态** ——
# 同一条命令里「起 app → 立刻 grep diag.log」读到的仍是旧快照（实测 2026-10-10：
# app 明明跑完了整条链路、落盘 35 行，脚本却报 0 行新增）。分进程读就正常。
#
# 与 _launch_check290.sh 的三处**安全化/加固**改造（都必要）：
#   ① 不再 taskkill /F /IM "Glean.exe"（会误杀若云老师正在用的 Glean，违背 M6 已立 SOP）。
#      改为 --user-data-dir 指向 build-tmp/launch-profile：Electron 的单实例锁落在该目录，
#      与真实例互不干扰 → 既不用杀进程，也不会去抢真实例的锁。
#   ② 全程不碰 %APPDATA%\Glean。run 前后各取一次真实目录「路径+大小+mtime」指纹，verify 断言零变化。
#   ③ 启动命令必须 env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS：本机 bash 环境里
#      ELECTRON_RUN_AS_NODE=1（供 glean-mcp.cmd 用），继承下去会让 Glean.exe 退化成纯 Node，
#      直接报 `bad option: --user-data-dir=...` 且 app 根本不加载（实测踩过）。
set -u
cd "$(dirname "$0")"

VER="3.1.0"
PHASE="${1:-}"
Z="node_modules/7zip-bin/win/x64/7za.exe"
ZIP="dist/Glean-便携版-$VER.zip"
VERIFY="build-tmp/launch-verify"
PROFILE="build-tmp/launch-profile"
REAL="$APPDATA/Glean"
STATE="$VERIFY/state.env"
if [ -n "$LOCALAPPDATA" ]; then
  DIAG="$(cygpath -u "$LOCALAPPDATA")/Temp/excerpt-reader-diag.log"
else
  DIAG="$TEMP/excerpt-reader-diag.log"
fi

fingerprint() { [ -d "$1" ] && find "$1" -type f -printf '%p %s %T@\n' 2>/dev/null | sort | md5sum | cut -d' ' -f1 || echo "N/A"; }

# ============================ run ============================
if [ "$PHASE" = "run" ]; then
  echo "===== [$VER] 阶段 1/2：真启动（隔离 profile，不碰真实用户数据）====="
  REAL_BEFORE=$(fingerprint "$REAL")
  echo "  真实用户数据目录: $REAL"
  echo "  [诊断] 运行前指纹: $REAL_BEFORE"

  rm -rf "$VERIFY"; mkdir -p "$VERIFY"
  "$Z" x "$ZIP" "-o$VERIFY" -y >/dev/null 2>&1 || { echo "  ✗ 解压失败"; exit 1; }
  EXE="$VERIFY/Glean-便携版-$VER/Glean.exe"
  [ -f "$EXE" ] || { echo "  ✗ exe 不存在"; exit 1; }
  echo "  ✓ 解压完成（exe $(stat -c%s "$EXE") 字节）"
  echo "  [诊断] 本次核验 exe: $EXE"

  rm -rf "$PROFILE"; mkdir -p "$PROFILE"
  echo "  [诊断] 隔离 userData: $PROFILE"

  BASE=$(grep -c "bootstrap 进入" "$DIAG" 2>/dev/null || echo 0)
  BASE_LINES=$(wc -l < "$DIAG" 2>/dev/null || echo 0)
  echo "  [诊断] DIAG=$DIAG"
  echo "  [诊断] 启动前 bootstrap=$BASE 行数=$BASE_LINES"

  PROFILE_WIN=$(cygpath -w "$PWD/$PROFILE")
  echo "  [诊断] 环境 ELECTRON_RUN_AS_NODE=${ELECTRON_RUN_AS_NODE:-<未设>}（启动前清掉）"
  # ★★ 改为**单次启动**，不再做「探测没起来就重试」—— 本轮实测两条判据都不可靠，且重试有破坏性：
  #   ① 文件读数（profile 目录 / diag 行数）：命中原机 bash 的「文件视图竞态」→ 恒读到启动前的旧快照
  #      （实测两次都报「profile 0 个 / bootstrap 未增长」，而 diag 里该次启动的完整链路 30 行早已落盘）；
  #   ② 进程探测（CIM 过滤命令行）：`timeout 13` 是**同步等待**的 —— 命令返回时 app 已被 SIGTERM 收割
  #      （独立复现：rc=124，stderr 见 `GPU process exited unexpectedly: exit_code=143`）→ 探测永远得 0。
  #   旧版据此做「rm -rf profile + 再起一次」的重试：既白起一个实例，还会删掉上一次已写好的数据，
  #   并把本已成功的启动记成失败。经 diag 实证：本机每次启动都成功（bootstrap → ready → createWindow
  #   → 窗口显示 → did-finish-load → DOM nodes:40/reading:1162 → 9 个模块全挂载），
  #   所谓「杀软首扫静默不启动」在本轮 6 次启动里一次都没出现。
  #   → 单次启动；判定权全交 verify（新进程，视图新鲜；找不到段会直接提示「请重跑 run」）。
  EXCERPT_DEBUG=1 env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
    timeout 13 "$EXE" "--user-data-dir=$PROFILE_WIN" \
    >"$VERIFY/launch-stdout.log" 2>"$VERIFY/launch-stderr.log"
  RC=$?
  echo "  [诊断] 启动完毕：rc=$RC（124 = timeout 正常收割，不是失败）"
  echo "  [诊断] stderr 首行：$(head -1 "$VERIFY/launch-stderr.log" 2>/dev/null || echo '<空>')"
  for i in $(seq 1 6); do sleep 1; done
  echo "  [诊断] 已等待落盘"

  {
    echo "BASE_LINES=$BASE_LINES"
    echo "BASE=$BASE"
    echo "EXE=$EXE"
    echo "REAL_BEFORE=$REAL_BEFORE"
    echo "DIAG=$DIAG"
    echo "RC=$RC"
  } > "$STATE"
  echo "  ✓ 状态已写入 $STATE，请另起一条命令跑：bash _launch_check310.sh verify"
  exit 0
fi

# ============================ verify ============================
if [ "$PHASE" != "verify" ]; then
  echo "用法：bash _launch_check310.sh run | verify"; exit 2
fi
[ -f "$STATE" ] || { echo "先跑 run 阶段"; exit 2; }
. "$STATE"

echo "===== [$VER] 阶段 2/2：读 diag.log 断言（新进程读，避开文件视图竞态）====="
SEG="$VERIFY/diag-seg.log"

# ★★ 分隔符归一化（本轮实测真 bug，必修）：diag 里 Windows 路径写成**反斜杠**
#    （`…\build-tmp\launch-verify\Glean-便携版-3.1.0\Glean.exe`），而下面的锚定/归属 pattern
#    按 POSIX 惯例写的是**正斜杠** → 直接 grep 恒 0 命中，报「找不到本次 exe 的路径行」，
#    把 20 条断言全判红（实测：app 其实跑完了整条链路）。这正是 skill 点名的
#    「glob/路径分隔符不归一化 → 多级 pattern 静默零命中」坑，与 staging 脚本踩过的是同一个。
#    处置：**只读副本**归一成 `\` → `/`，之后所有 grep 一律打在归一版上（原文件一字不动）。
DIAGN="$VERIFY/diag-norm.log"
sed 's|\\|/|g' "$DIAG" > "$DIAGN" 2>/dev/null || : > "$DIAGN"
echo "  diag 归一化副本：$DIAGN（$(wc -l < "$DIAGN") 行）"

# ★ 段切片用「锚定本次 exe 的那一行」而不是「BASE_LINES 之后的全部」：
#   diag.log 是本机共享文件，门禁脚本（v2.9 自检等）也用托管 node 往同一文件写，
#   按行号切会把别人的日志混进来（连带把 seg 归属判成非本次 exe）。锚定法对并发写入免疫。
EXELINE_NO=$(grep -n "路径: exe=.*launch-verify/Glean-便携版-$VER" "$DIAGN" 2>/dev/null | tail -1 | cut -d: -f1)
if [ -n "$EXELINE_NO" ]; then
  START=$(head -n "$EXELINE_NO" "$DIAGN" | grep -n "bootstrap 进入" | tail -1 | cut -d: -f1)
  [ -n "$START" ] || START=$EXELINE_NO
  KILLREL=$(tail -n +"$START" "$DIAGN" | grep -n -m1 -E "render-process-gone|child-process-gone" | cut -d: -f1)
  if [ -n "$KILLREL" ]; then END=$((START + KILLREL - 1)); else END=$(wc -l < "$DIAGN"); fi
  echo "  diag 段锚定：末次 bootstrap 在第 $START 行（路径行 $EXELINE_NO），截到第 $END 行"
  sed -n "${START},${END}p" "$DIAGN" > "$SEG"
else
  echo "  ⚠ 归一化后的 diag 里找不到本次 exe 的路径行（app 未启动）。"
  echo "     → 请重跑 run 阶段（实测「刚解压的 180MB exe 首次执行」偶发被杀软挡下）。"
  tail -n +"$((BASE_LINES + 1))" "$DIAGN" > "$SEG" 2>/dev/null || : > "$SEG"
fi
echo "  断言用段行数：$(wc -l < "$SEG")"

PASS=0; FAIL=0
chk() { if grep -qE "$2" "$SEG"; then echo "  ✓ $1"; PASS=$((PASS+1)); else echo "  ✗ $1"; FAIL=$((FAIL+1)); fi; }
neg() {
  N=$(grep -cE "$2" "$SEG" 2>/dev/null); N=${N:-0}; N=$(echo "$N" | head -1 | tr -d '[:space:]')
  if [ "$N" = "0" ]; then echo "  ✓ $1"; PASS=$((PASS+1)); else echo "  ✗ $1（$N 处）"; FAIL=$((FAIL+1)); fi
}

echo "  --- 段归属 ---"
EXELINE=$(grep -m1 "路径: exe=" "$SEG")
echo "    $EXELINE"
if echo "$EXELINE" | grep -q "launch-verify/Glean-便携版-$VER"; then
  echo "  ✓ 段归属正确（是本次解压副本的 exe）"; PASS=$((PASS+1))
else
  echo "  ✗ 段归属不对，以下结论不可用"; FAIL=$((FAIL+1))
fi

echo "  --- 启动链路 ---"
chk "bootstrap 进入 + 拿到单实例锁" "bootstrap 进入, gotLock=true"
chk "运行时环境已记录"              "运行时: electron 33"
chk "app ready"                     "app ready"
chk "createWindow 进入"             "createWindow 进入"
chk "BrowserWindow 已构造"          "BrowserWindow 已构造"
chk "窗口创建成功（数量=1）"        "createWindow 调用返回, 当前窗口数=1"
chk "ready-to-show 触发"            "ready-to-show 触发"
chk "窗口已显示（visible=true）"    "窗口已显示, visible=true"
chk "页面加载完成"                  "页面加载完成 did-finish-load"

echo "  --- 主进程模块挂载（本轮新模块应全部在位）---"
chk "db 4 通道"        "db 模块已挂载（4 通道"
# ★ 与 main.js 的「sync 模块已挂载（N 通道）」diag 串同源 —— 改一处必改另一处。
#   （本处写死是**刻意**的：启动脚本是独立证据链，不从被测源码派生期望值；
#    同源性由门禁 _check_v219_diag.js 钉住 —— 三处漏改任一处都会翻红。）
chk "sync 16 通道"     "sync 模块已挂载（16 通道"
chk "history 4 通道"   "history 模块已挂载（4 通道"
chk "workbench 8 通道" "workbench 模块已挂载（8 通道"
# ★ v3.1 #12：cards 8 通道（创作工作台设定卡）。与 main.js 的 diag 串同源，改一处必改另一处。
chk "cards 8 通道"     "cards 模块已挂载（8 通道"
chk "prompts 3 通道"   "prompts 模块已挂载（3 通道"
chk "git 4 通道"       "git 模块已挂载（4 通道"
chk "ai-ext 2 通道"    "ai-ext 模块已挂载（2 通道"
# ★ 与 main.js 的「ai 模块已挂载（N 通道）」diag 串同源 —— 改一处必改另一处。
#   （本处写死是**刻意**的：启动脚本是独立证据链，不从被测源码派生期望值；
#    同源性由门禁 _check_v219_diag.js 钉住 —— 三处漏改任一处都会翻红。）
chk "ai 26 通道"       "ai 模块已挂载（26 通道"
chk "ai-agents 5 通道" "ai-agents 模块已挂载（5 通道"
chk "cloud 8 通道"     "cloud 模块已挂载（8 通道"

echo "  --- 异常检查（截断后的健康窗口内应为 0 处）---"
neg "无页面加载失败"          "did-fail-load"
neg "无 preload 出错"         "preload 出错"
neg "无主进程未捕获异常"      "主进程未捕获异常"
neg "无未处理的 Promise 拒绝" "未处理的 Promise 拒绝"
neg "无 DB 锁降级"            "database is locked"

echo "  --- DOM 渲染 ---"
if grep -qE "\[debug\] DOM: " "$SEG"; then
  DOM=$(grep -oE "\[debug\] DOM: \{[^}]*\}" "$SEG" | tail -1)
  echo "  ✓ DOM 自检: $DOM"; PASS=$((PASS+1))
  NODES=$(echo "$DOM" | grep -oE '"nodes":[0-9]+' | cut -d: -f2)
  READ=$(echo "$DOM" | grep -oE '"reading":[0-9]+' | cut -d: -f2)
  [ "${NODES:-0}" -gt 0 ] && { echo "  ✓ 文档树渲染 $NODES 个节点"; PASS=$((PASS+1)); } || { echo "  ✗ 文档树为空"; FAIL=$((FAIL+1)); }
  [ "${READ:-0}" -gt 0 ] && { echo "  ✓ 正文渲染 $READ 字"; PASS=$((PASS+1)); } || { echo "  ✗ 正文为空"; FAIL=$((FAIL+1)); }
else
  echo "  ✗ DOM 自检未记录"; FAIL=$((FAIL+1))
fi

echo "  --- 隔离性 ---"
REAL_AFTER=$(fingerprint "$REAL")
if [ "$REAL_BEFORE" = "$REAL_AFTER" ]; then
  echo "  ✓ 真实用户数据目录零变化（$REAL_AFTER）"; PASS=$((PASS+1))
else
  echo "  ✗ 真实用户数据目录被改动！before=$REAL_BEFORE after=$REAL_AFTER"; FAIL=$((FAIL+1))
fi
PN=$(find "$PROFILE" -type f 2>/dev/null | wc -l)
# ★ 这一项只做记录、不做断言：本机（WorkBuddy 沙箱 + bash 工具）对**项目目录内**的写入
#   有可见性差异 —— diag（写在 %TEMP%）能稳定看到，而 build-tmp/ 下的隔离 profile 常读到 0 个文件，
#   尽管 diag 里明确有 `[db] DB 已就绪 path=…\launch-profile\glean.db` 这类落盘证据（同名同路径）。
#   所以「profile 落盘数」不具备判定力；能判定的是 diag 段（下方断言全部基于它）。
echo "  隔离 profile 落盘文件数: $PN（仅参考：本机对项目目录写入的可见性不可靠，见脚本注释）"
[ -f "$PROFILE/settings.json" ] && cp "$PROFILE/settings.json" "$VERIFY/profile-settings.json" \
  && echo "  已留证: $VERIFY/profile-settings.json"

echo "======================================="
echo "启动验证：$PASS 通过 / $FAIL 失败"
[ "$FAIL" = "0" ] && echo "结果：LAUNCH ALL PASS" || echo "结果：HAS FAILURES"
echo ""
echo "--- 本次启动段全文 ---"
cat "$SEG"
