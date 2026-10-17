#!/bin/bash
# ============================================================================
#  便携版真机探针启动器（v2.19.1）
#  与 _run_probe.sh 同范式，区别：**起的是打出来的便携版 exe**（真产物），
#  而 _run_probe.sh 起的是开发树 electron —— Step 6 要求在便携版上复核，故单列。
#
#  用法：  bash _run_probe_portable2191.sh <探针文件> [端口]
#  示例：  bash _run_probe_portable2191.sh _probe_v219_b1246.js 9341
#
#  设计约束（照 _run_probe.sh & v2.19 踩坑备案）：
#    · 隔离 profile 按探针名派生：D:/tmp/v219prof-portable-<tag>
#    · 端口默认 9341（★ 避让 frontend-developer 的 9339、B 线走查的 9340）
#    · ★ 回收只杀本批启动的进程树：APP_PID=$! + taskkill //F //T //PID
#      **绝不** taskkill /F /IM electron.exe 或 /IM Glean.exe（会误杀用户正在用的 app）
#    · 起 app 必 env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS（本机踩过：继承后 exe 退化成纯 Node）
#    · NODE_PATH 指向 ws 依赖所在（CDP 探针需要）
#    · 产物目录与本仓 B 线基线隔开（B1246_OUT_DIR 可覆盖），不覆盖 theme-table-v219-b1246.json
# ============================================================================
set -u
cd /d/project/excerpt-reader || exit 1

PROBE="${1:-_probe_v219_b1246.js}"
PORT="${2:-9341}"
VER="2.19.1"
APP="/d/project/excerpt-reader/dist/Glean-便携版-$VER/Glean-便携版-$VER"
EXE="$APP/Glean.exe"

if [ ! -f "$EXE" ]; then
  echo "缺便携版 exe：$EXE（先跑 scripts/build/_pkg2191.py）" >&2
  exit 2
fi
if [ ! -f "$PROBE" ]; then
  echo "探针文件不存在：$PROBE" >&2
  exit 2
fi

TAG=$(basename "$PROBE" .js); TAG=${TAG#_probe_}
PROFILE="D:/tmp/v219prof-portable-$TAG"
OUTDIR="${B1246_OUT_DIR:-C:/Users/71941/WorkBuddy/文本摘抄/outputs/v2.19需求/portable2191}"

mkdir -p build-tmp
rm -rf "$PROFILE" 2>/dev/null
mkdir -p "$PROFILE"

export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

# 1) 起便携版（隔离 profile + CDP 端口）
echo "===== 便携版：$EXE"
echo "===== 端口 $PORT / profile $PROFILE"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$EXE" --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  > build-tmp/_probe_portable_app.out 2>&1 &
APP_PID=$!
sleep 10

# 2) 跑探针
PROBE_OUT=build-tmp/_probe_portable.out
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" B1246_OUT_DIR="$OUTDIR" \
  node "$PROBE" --port "$PORT" --userdata "$PROFILE" > "$PROBE_OUT" 2>&1
RC=$?
echo "===== $PROBE rc=$RC（便携版）====="
tail -70 "$PROBE_OUT"

# 3) 回收：只杀本批进程树
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
rm -rf "$PROFILE" 2>/dev/null

exit $RC
