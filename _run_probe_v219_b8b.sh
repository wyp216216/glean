#!/bin/bash
cd /d/project/excerpt-reader || exit 1
PROFILE="D:/tmp/v219prof_b"
rm -rf "$PROFILE" 2>/dev/null; mkdir -p "$PROFILE"
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  D:/project/excerpt-reader/node_modules/electron/dist/electron.exe . \
  --remote-debugging-port=9337 --no-sandbox --user-data-dir="$PROFILE" > build-tmp/_b8b_app.out 2>&1 &
sleep 9
B8_PROBE_OUT=build-tmp/_b8b_probe.out env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _probe_v219_b8b.js
RC=$?
echo "===== probe-b rc=$RC ====="
tail -40 build-tmp/_b8b_probe.out 2>/dev/null
for p in $(wmic process where "CommandLine like '%v219prof_b%'" get ProcessId 2>/dev/null | grep -o '[0-9]\+'); do taskkill //F //PID "$p" >/dev/null 2>&1; done
rm -rf "$PROFILE" 2>/dev/null
exit $RC
