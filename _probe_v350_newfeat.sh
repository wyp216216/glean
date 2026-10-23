#!/usr/bin/env bash
# ============================================================================
# _probe_v350_newfeat.sh —— V3.5.0 出包后「六个新批次」产物级闭环探针（一键）
#
# 背景：_probe_v350_pkg 是 10-23 上午基线（只覆盖第一批），六个功能批是之后进的包。
#   本探针补上「新东西在产物里真能跑」的最小闭环：
#   ①excerpt-store 新模块 require + 迁移 0005（exstore/collections 通道真写真读）
#   ②迁移 0006（milestones 表 + tasks.milestone_id 列）+ tasks:batch + tasks:brief
#   ③preload 12 条新通道逐条显式在产物里
# 启动机制照抄 _probe_v350_pkg.sh（隔离 profile 每次换目录，防脏起点）。
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
PKGDIR="$ROOT/dist/Glean-便携版-3.5.0/Glean-便携版-3.5.0"
EXE="$PKGDIR/Glean.exe"
PORT="${PORT:-9446}"
PROFILE="/d/tmp/v350-newfeat-profile-$(date +%Y%m%d%H%M%S)"
LOG="$ROOT/build-tmp/probe_v350_newfeat_app.log"

[ -f "$EXE" ] || { echo "打包产物不存在：$EXE（先跑 _pkg350.py）"; exit 1; }
cd "$PKGDIR" || { echo "产物目录不可用"; exit 1; }
mkdir -p "$ROOT/build-tmp" "$PROFILE"

# 预置一个库（与 pkg 探针同口径），renderer 首启有库可挂
LIB="/d/tmp/v350-newfeat-lib-$(date +%Y%m%d%H%M%S)"
mkdir -p "$LIB"
printf '# 新功能闭环\n\n正文。\n' > "$LIB/闭环文档.md"
node -e "const fs=require('fs');fs.writeFileSync(process.argv[1],JSON.stringify({libraries:[{id:'lib-p',name:'新功能库',path:process.argv[2]}],activeLibraryId:'lib-p'},null,2))" \
  "$PROFILE/settings.json" "$(cygpath -m "$LIB" 2>/dev/null || echo "$LIB")"

echo "启动打包产物：$EXE"
echo "  端口 $PORT  日志 $LOG"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS "$EXE" --remote-debugging-port="$PORT" \
  --user-data-dir="$(cygpath -w "$PROFILE" 2>/dev/null || echo "$PROFILE")" > "$LOG" 2>&1 &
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

env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE node "$ROOT/_probe_v350_newfeat.js" --port "$PORT"
RC=$?
echo "探针退出码 = $RC"
exit $RC
