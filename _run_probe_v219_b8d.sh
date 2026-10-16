#!/bin/bash
cd /d/project/excerpt-reader || exit 1
PROFILE="D:/tmp/v219prof_d"
rm -rf "$PROFILE" 2>/dev/null; mkdir -p "$PROFILE"
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  D:/project/excerpt-reader/node_modules/electron/dist/electron.exe . \
  --remote-debugging-port=9339 --no-sandbox --user-data-dir="$PROFILE" > build-tmp/_b8d_app.out 2>&1 &
sleep 9
B8_PROBE_OUT=build-tmp/_b8d_probe.out env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _probe_v219_b8d.js
RC=$?
echo "===== probe-d rc=$RC ====="
tail -60 build-tmp/_b8d_probe.out 2>/dev/null
for p in $(wmic process where "CommandLine like '%v219prof_d%'" get ProcessId 2>/dev/null | grep -o '[0-9]\+'); do taskkill //F //PID "$p" >/dev/null 2>&1; done
rm -rf "$PROFILE" 2>/dev/null
exit $RC
