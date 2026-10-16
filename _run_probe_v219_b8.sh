#!/bin/bash
# v2.19 B8 真机探针启动（隔离 profile，端口 9336，绝不 taskkill 通杀）
cd /d/project/excerpt-reader || exit 1
PROFILE="D:/tmp/v219prof"
rm -rf "$PROFILE" 2>/dev/null
mkdir -p "$PROFILE"
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  D:/project/excerpt-reader/node_modules/electron/dist/electron.exe . \
  --remote-debugging-port=9336 --no-sandbox --user-data-dir="$PROFILE" > build-tmp/_b8_app.out 2>&1 &
APP_PID=$!
sleep 9
B8_PROBE_OUT=build-tmp/_b8_probe.out \
  env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _probe_v219_b8.js
RC=$?
echo "===== probe rc=$RC ====="
tail -60 build-tmp/_b8_probe.out 2>/dev/null
for p in $(wmic process where "CommandLine like '%v219prof%'" get ProcessId 2>/dev/null | grep -o '[0-9]\+'); do
  taskkill //F //PID "$p" >/dev/null 2>&1
done
rm -rf "$PROFILE" 2>/dev/null
exit $RC
