#!/usr/bin/env bash
# ============================================================================
# _probe_v34_remind.sh —— v3.4 REQ#6「任务到期提醒」打包产物真机验证（一键）
#
# 为什么单开一条：提醒是**时间驱动**的，v340 的 A/B/D 组都在「点完立刻断言」的节奏里，
#   等不了 timer。这条脚本只干一件事：在 dist 的打包产物里建一个 6 秒后到点的任务，
#   然后盯着 #toast 看它弹不弹、弹成什么样式。
#
# 判据期望值来源：
#   · tasks:save 的 planAtMs 是 epoch ms（tasks/index.js:12 通道契约，normPlanAt 只认 number）
#   · 到点 → ctx.notify → main.js 发 app:notice { text, kind:'info' }
#     → renderer.js onAppNotice → toast(text, false) → .toast-item（**不带 .error**）
#   · 隔离库 id 由 settings.json 定（lib-p）；探针不传 libraryId，走 activeLib 兜底
#
# 用法：bash _probe_v34_remind.sh            （隔离 profile，不碰用户库）
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
PKGDIR="$ROOT/dist/Glean-便携版-3.4.0/Glean-便携版-3.4.0"
EXE="$PKGDIR/Glean.exe"
PORT="${PORT:-9450}"
PROFILE="/d/tmp/v34r-profile"
LIB="/d/tmp/v34r-lib"
LOG="$ROOT/build-tmp/probe_v34_remind_app.log"

[ -f "$EXE" ] || { echo "打包产物不存在：$EXE"; exit 1; }
cd "$PKGDIR" || { echo "产物目录不可用"; exit 1; }

rm -rf "$PROFILE" "$LIB" 2>/dev/null || true
mkdir -p "$PROFILE" "$LIB"
printf '# 提醒探针库\n\n占位正文。\n' > "$LIB/占位.md"
node -e "const fs=require('fs');fs.writeFileSync(process.argv[1],JSON.stringify({libraries:[{id:'lib-p',name:'提醒探针库',path:process.argv[2]}],activeLibraryId:'lib-p'},null,2))" \
  "$PROFILE/settings.json" "$(cygpath -m "$LIB" 2>/dev/null || echo "$LIB")"

echo "启动打包产物：$EXE"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS "$EXE" \
  --remote-debugging-port="$PORT" --no-sandbox \
  --user-data-dir="$(cygpath -w "$PROFILE" 2>/dev/null || echo "$PROFILE")" \
  > "$LOG" 2>&1 &
APP_PID=$!
cleanup() { echo "回收进程树 pid=$APP_PID"; taskkill //F //T //PID "$APP_PID" > /dev/null 2>&1 || true; }
trap cleanup EXIT INT TERM

for i in $(seq 1 80); do
  if curl -s --max-time 2 "http://127.0.0.1:$PORT/json/list" | grep -q '"type": "page"'; then
    echo "CDP 就绪（第 ${i} 次探测）"; break
  fi
  sleep 0.5
  if [ "$i" = "80" ]; then echo "CDP 40s 内未就绪，见 $LOG"; tail -20 "$LOG" 2>/dev/null; exit 3; fi
done

env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE node "$ROOT/_probe_v34_remind.js" --port "$PORT"
RC=$?
echo "探针退出码 = $RC"
exit $RC
