#!/usr/bin/env bash
# 一次性：真实库数据副本双验（不碰用户正在跑的实例与真实 DB）
set -u
ROOT=/d/project/excerpt-reader
PKGDIR="$ROOT/dist/Glean-便携版-3.5.0/Glean-便携版-3.5.0"
EXE="$PKGDIR/Glean.exe"
PORT=9446
PROFILE="D:/tmp/v350-real-copy"
LOG="$ROOT/build-tmp/probe_v350_realcopy_app.log"

[ -f "$EXE" ] || { echo "缺打包产物：$EXE"; exit 1; }
cd "$PKGDIR" || exit 1
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS "$EXE" --remote-debugging-port=$PORT --user-data-dir="$PROFILE" > "$LOG" 2>&1 &
APP_PID=$!
cleanup() { taskkill //F //T //PID "$APP_PID" > /dev/null 2>&1 || true; }
trap cleanup EXIT INT TERM

for i in $(seq 1 160); do
  if curl -s --max-time 2 "http://127.0.0.1:$PORT/json/list" | grep -q '"type": "page"'; then
    echo "CDP 就绪（第 ${i} 次）"; break
  fi
  sleep 0.5
  if [ "$i" = "160" ]; then echo "CDP 80s 未就绪"; tail -20 "$LOG"; exit 3; fi
done

env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE node "$ROOT/_probe_v350_pkg.js" --port "$PORT" --real-profile
RC=$?
echo "探针退出码 = $RC"
exit $RC
