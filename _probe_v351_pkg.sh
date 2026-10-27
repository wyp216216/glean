#!/usr/bin/env bash
# ============================================================================
# _probe_v351_pkg.sh —— V3.5.1 打包产物真机双验（一键）
#
# 与 _probe_v350_pkg.sh 同一套配方，唯一差别是启动目标换成 3.5.1 的打包产物。
# 编辑器往返（表格保真 / Notion 式内联表格）已由门禁 _check_v3_table.js 覆盖，
# 本探针负责「壳 + asar 真能起来 + 顶层 UI 结构齐全」的产物级闭环。
#
# 用法：
#   bash _probe_v351_pkg.sh                          # 隔离 profile：A+B 全跑
#   USE_REAL_PROFILE=1 bash _probe_v351_pkg.sh        # 真实 profile（需先关掉 Glean）
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
PKGDIR="$ROOT/dist/Glean-便携版-3.5.1/Glean-便携版-3.5.1"
EXE="$PKGDIR/Glean.exe"
PORT="${PORT:-9451}"
# ★ 隔离 profile 每跑一次换一个目录（探针会留下持久状态，固定目录第二次跑是脏起点）
PROFILE="/d/tmp/v351-pkg-profile-$(date +%Y%m%d%H%M%S)"
LOG="$ROOT/build-tmp/probe_v351_pkg_app.log"

[ -f "$EXE" ] || { echo "打包产物不存在：$EXE（先跑 _pkg351.py）"; exit 1; }
cd "$PKGDIR" || { echo "产物目录不可用"; exit 1; }
mkdir -p "$ROOT/build-tmp"

ARGS=("--remote-debugging-port=$PORT")
PROBE_ARGS=(--port "$PORT")
if [ "${USE_REAL_PROFILE:-0}" = "1" ]; then
  echo "真实 profile 模式：检查是否已有 Glean 在运行…"
  TASKLIST_OUT=$(tasklist //FI "IMAGENAME eq Glean.exe" 2>/dev/null || true)
  if echo "$TASKLIST_OUT" | grep -q "Glean.exe"; then
    echo "✗ 检测到 Glean.exe 正在运行 —— 同 userData 的单实例锁会让本进程唤醒旧实例后退出。"
    echo "  请先手动关闭 Glean 再跑本探针（隔离 profile 可直接跑，不需要关）。"
    exit 4
  fi
  PROBE_ARGS+=(--real-profile)
else
  mkdir -p "$PROFILE"
  LIB="/d/tmp/v351-pkg-lib"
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
