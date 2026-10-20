#!/usr/bin/env bash
set -u
ROOT=/d/project/excerpt-reader
PROFILE=/d/tmp/b6-7
LIB=/d/tmp/b6-lib-7
cd "$ROOT" || exit 1
mkdir -p "$PROFILE" "$LIB/正文"
printf '# 长文\n正文。\n' > "$LIB/正文/长文.md"
cat > "$PROFILE/settings.json" <<EOF
{"libraries":[{"id":"lib-b6","name":"批次六库","path":"$LIB","scene":"write","sceneDeclared":true}],"activeLibraryId":"lib-b6","lastFile":{"libraryId":"lib-b6","rel":"正文/长文.md"},"sidebarView":"tree","sideTab":"docs","theme":"zhi","fontSize":16,"lineHeight":2,"mode":"edit","aiPaneState":"expanded","aiPaneSide":"right","aiPaneW":380,"reducedMotion":false,"aiAgent":""}
EOF
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port=9506 --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_b6_app.out 2>&1 &
APP_PID=$!
sleep 9
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  NODE_PATH="C:/Users/admin/.workbuddy/binaries/node/workspace/node_modules" \
  node /d/tmp/_probe_batch6_quick.js --port 9506 2>&1 | tee build-tmp/_b6_probe.log
RC=$?
taskkill //F //T //PID $APP_PID >/dev/null 2>&1
exit $RC
