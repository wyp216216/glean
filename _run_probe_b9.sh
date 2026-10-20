#!/usr/bin/env bash
set -u
ROOT=/d/project/excerpt-reader
PROFILE=/d/tmp/b9-p
LIB=/d/tmp/b9-lib
cd "$ROOT" || exit 1
mkdir -p "$PROFILE" "$LIB/设定"
printf '# 长文\n正文。\n' > "$LIB/正文长文.md"
printf '## 卡：主角\n人物卡。\n' > "$LIB/设定/主角.md"
cat > "$PROFILE/settings.json" <<EOF
{"libraries":[{"id":"lib-b9","name":"批次九库","path":"$LIB","scene":"write","sceneDeclared":true}],"activeLibraryId":"lib-b9","lastFile":{"libraryId":"lib-b9","rel":"正文长文.md"},"sidebarView":"tree","sideTab":"studio","theme":"zhi","fontSize":16,"lineHeight":2,"mode":"preview","aiPaneState":"expanded","aiPaneSide":"right","aiPaneW":380,"reducedMotion":false,"aiAgent":""}
EOF
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port=9507 --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_b9_app.out 2>&1 &
APP_PID=$!
sleep 9
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  NODE_PATH="C:/Users/admin/.workbuddy/binaries/node/workspace/node_modules" \
  node "$ROOT/_probe_b9_deform.js" --port 9507 2>&1 | tee build-tmp/_b9_probe.log
RC=$?
taskkill //F //T //PID $APP_PID >/dev/null 2>&1
exit $RC
