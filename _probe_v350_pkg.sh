#!/usr/bin/env bash
# ============================================================================
# _probe_v350_pkg.sh —— V3.5.0 打包产物真机双验（一键）
#
# 与 _probe_v32_query.sh / _probe_v32_c07.sh 同一套配方（第 4 次复用 → 沉淀块 e2e-probe-electron
# 的候选已登记两次，本次确认「打包产物形态」也是同一套：唯一差别是启动目标换成 dist 里的 Glean.exe）。
#
# 与开发态探针的关键差别（这就是「双验」的第二验）：
#   · 启动目标 = dist/Glean-便携版-3.5.0/Glean-便携版-3.5.0/Glean.exe（**打包产物**），
#     不是 node_modules/electron/dist/electron.exe —— 验的是「壳 + asar 真能起来」。
#   · 工作目录必须是产物目录（便携版靠相对路径找 resources/app.asar）。
#   · 隔离 profile 用 --user-data-dir 指到 /d/tmp/v350-pkg-profile：
#     单实例锁是 per-userData 的，所以与用户正开着的实例互不干扰。
#   · 真实 profile（USE_REAL_PROFILE=1）与用户实例**同 userData** → 若用户此刻开着 Glean，
#     新进程会被单实例锁唤醒旧实例后自杀 → 脚本先检测并明确报错（不是静默失败）。
#
# 期望值来源（断言不是拍脑袋）：
#   title 'Glean · 拾穗'        → index.html:12
#   Electron/33                  → package.json devDependencies electron ^33.2.0
#   rail 缺省集 8 项             → REQ #19 railDefaultTabs()（v3.5 #3 起 + excerpt，精确集合比对）
#   #doc-toolbar 高 > 0          → REQ #9 迁移后工具条 padding 4px 14px + 32px 段高 ≈ 40px
#   三档钮 3/3                   → index.html:303-305
#
# 用法：
#   bash _probe_v350_pkg.sh                          # 隔离 profile：A+B 全跑，C 组 SKIP
#   USE_REAL_PROFILE=1 bash _probe_v350_pkg.sh        # 真实 profile：A+B+C 全跑（需先关掉 Glean）
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
PKGDIR="$ROOT/dist/Glean-便携版-3.5.0/Glean-便携版-3.5.0"
EXE="$PKGDIR/Glean.exe"
PORT="${PORT:-9445}"
# ★ v3.5：隔离 profile **每跑一次换一个目录**。原因：探针自己会留下持久状态
#   （D8/D9 切视图会写 sidebarView、C3 会写 lastFile），固定目录第二次跑就是脏起点 →
#   同一脚本「第一次全绿、第二次三红」。rm -rf 旧目录会撞 safe-delete 批量删除拦截
#   （进程级直接终止），所以改用「换名字」而不是「删旧的」。
PROFILE="/d/tmp/v350-pkg-profile-$(date +%Y%m%d%H%M%S)"
LOG="$ROOT/build-tmp/probe_v350_pkg_app.log"

[ -f "$EXE" ] || { echo "打包产物不存在：$EXE（先跑 _pkg350.py）"; exit 1; }
cd "$PKGDIR" || { echo "产物目录不可用"; exit 1; }
mkdir -p "$ROOT/build-tmp"

ARGS=("--remote-debugging-port=$PORT")
PROBE_ARGS=(--port "$PORT")
if [ "${USE_REAL_PROFILE:-0}" = "1" ]; then
  # 真实 profile：与用户实例同 userData，单实例锁会打架 → 先查有没有在跑的 Glean
  echo "真实 profile 模式：检查是否已有 Glean 在运行…"
  TASKLIST_OUT=$(tasklist //FI "IMAGENAME eq Glean.exe" 2>/dev/null || true)
  if echo "$TASKLIST_OUT" | grep -q "Glean.exe"; then
    echo "✗ 检测到 Glean.exe 正在运行 —— 同 userData 的单实例锁会让本进程唤醒旧实例后退出。"
    echo "  请先手动关闭 Glean 再跑本探针（隔离 profile 可直接跑，不需要关）。"
    exit 4
  fi
  # 真实 profile 需要把 userData 指到用户实际目录（%APPDATA%/Glean 口径）——不传 --user-data-dir 即为默认
  PROBE_ARGS+=(--real-profile)
else
  mkdir -p "$PROFILE"
  # v3.4 REQ#3 需要「库里真的同时有文档和图片」才能判列表过滤 —— 隔离模式预置一个小库。
  #   settings.json 只写 libraries / activeLibraryId：
  #     · 不写 sidebarView → 首启仍走默认「列表」（B1 判据不受影响）
  #     · 不写 scene/sceneDeclared → rail 仍走 daily 缺省集 7 项（B8 判据不受影响）
  LIB="/d/tmp/v350-pkg-lib"
  rm -rf "$LIB" 2>/dev/null || true
  mkdir -p "$LIB"
  printf '# 甲文档\n\n这是一篇用于产物探针的正文。\n' > "$LIB/甲文档.md"
  printf 'PNG' > "$LIB/乙图片.png"
  node -e "const fs=require('fs');fs.writeFileSync(process.argv[1],JSON.stringify({libraries:[{id:'lib-p',name:'产物库',path:process.argv[2]}],activeLibraryId:'lib-p'},null,2))" \
    "$PROFILE/settings.json" "$(cygpath -m "$LIB" 2>/dev/null || echo "$LIB")"
  echo "  预置库：$LIB（甲文档.md + 乙图片.png）"
  ARGS+=("--user-data-dir=$(cygpath -w "$PROFILE" 2>/dev/null || echo "$PROFILE")")
fi

echo "启动打包产物：$EXE"
echo "  端口 $PORT  日志 $LOG"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS "$EXE" "${ARGS[@]}" > "$LOG" 2>&1 &
APP_PID=$!
cleanup() {
  echo "回收进程树 pid=$APP_PID"
  taskkill //F //T //PID "$APP_PID" > /dev/null 2>&1 || true
  # 打包产物会再拉出 Glean.exe 的 renderer 子进程，按 PID 树已覆盖；再兜一次残留（只杀本次端口没意义，PNG）
}
trap cleanup EXIT INT TERM

for i in $(seq 1 160); do
  if curl -s --max-time 2 "http://127.0.0.1:$PORT/json/list" | grep -q '"type": "page"'; then
    echo "CDP 就绪（第 ${i} 次探测）"
    break
  fi
  sleep 0.5
  if [ "$i" = "160" ]; then echo "CDP 80s 内未就绪，见 $LOG"; tail -20 "$LOG" 2>/dev/null; exit 3; fi
done

env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE node "$ROOT/_probe_v350_pkg.js" "${PROBE_ARGS[@]}"
RC=$?
echo "探针退出码 = $RC"
exit $RC
