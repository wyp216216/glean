#!/usr/bin/env bash
# _run_probe_fe_pill.sh —— REQ-S07 真机探针：一条命令内完成 启app → 等 CDP → 跑 _probe_final300_scene.js → 回收
#   为什么必须一条命令：Bash 工具在命令结束时回收该会话进程树，分两次调用会让 app 在中途被杀。
#   用法：bash _run_probe_fe_pill.sh
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PORT="${PORT:-9497}"
PROFILE="/d/tmp/f3s7-prof-$RUN"
LIB="/d/tmp/f3s7-lib-$RUN"
PROBE="$ROOT/_probe_final300_scene.js"

cd "$ROOT" || { echo "[abort] 仓库根不可用"; exit 1; }
mkdir -p build-tmp || exit 1

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "[abort] $LIB 或 $PROFILE 已存在 —— 换 RUN tag（本脚本不删目录）" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/日记" "$LIB/摘抄" "$LIB/正文" || exit 1
printf '# 2026-10-20\n\n场景探针用样例。\n' > "$LIB/日记/2026-10-20.md"
printf '> 摘一句。\n'                          > "$LIB/摘抄/一句话.md"
printf '# 新稿\n\n正文。\n'                    > "$LIB/正文/新稿.md"

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-f300", "name": "F300场景库", "path": "LIB_PATH_PLACEHOLDER", "scene": "daily", "sceneDeclared": true }],
  "activeLibraryId": "lib-f300",
  "lastFile": { "libraryId": "lib-f300", "rel": "日记/2026-10-20.md" },
  "sidebarView": "tree",
  "sideTab": "diary",
  "theme": "zhi",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "read",
  "reducedMotion": true
}
EOF
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "/d/project/excerpt-reader/node_modules/electron/dist/electron.exe" "$ROOT" \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_f3s7_app.out 2>&1 &
APP_PID=$!

READY=0
for i in $(seq 1 30); do
  if curl -s --max-time 2 "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1; then READY=1; break; fi
  sleep 1
done
if [ "$READY" != "1" ]; then
  echo "[abort] CDP :$PORT 30 秒未就绪"; tail -30 build-tmp/_f3s7_app.out
  taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1; exit 4
fi
echo "[cdp] 就绪 :$PORT（等 3s 首屏稳定）"
sleep 3

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node "$PROBE" --port "$PORT" --userdata "$PROFILE" --libid lib-f300
RC=$?
echo "===== probe rc=$RC ====="

taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
