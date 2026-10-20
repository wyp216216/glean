#!/usr/bin/env bash
# _run_s1_probe.sh —— 一条命令内完成 启app → 等就绪 → 跑探针 → 回收
#   为什么必须一条命令：Bash 工具在命令结束时回收该会话进程树，
#   分两次调用会让 app 在中途被杀（实测两次 ECONNREFUSED）。
#   用法：RUN=6 PORT=9491 bash _run_s1_probe.sh [探针文件绝对路径]
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-6}"
PROBE="${1:-$ROOT/_probe_s1_align2.js}"
PROFILE="/d/tmp/s1r-walk-$RUN"
LIB="/d/tmp/s1r-lib-$RUN"
PORT="${PORT:-9491}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 换 RUN tag（本脚本不删目录）" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/日记" "$LIB/摘抄" "$LIB/正文" "$LIB/日记/子目录" || exit 1

printf '# 2026-10-20\n\n验对齐。\n' > "$LIB/日记/2026-10-20.md"
printf '> 摘一句。\n'                 > "$LIB/摘抄/一句话.md"
printf '# 新稿\n\n正文。\n'           > "$LIB/正文/新稿.md"
printf '# 同层对齐\n\n和同层文件比 nameLeft。\n' > "$LIB/日记/子目录/同层对齐.md"

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-s1r", "name": "S1对齐库", "path": "LIB_PATH_PLACEHOLDER", "scene": "daily", "sceneDeclared": true }],
  "activeLibraryId": "lib-s1r",
  "lastFile": { "libraryId": "lib-s1r", "rel": "日记/2026-10-20.md" },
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
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_s1run_app.out 2>&1 &
APP_PID=$!

READY=0
for i in $(seq 1 25); do
  if curl -s --max-time 2 "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1; then READY=1; break; fi
  sleep 1
done
if [ "$READY" != "1" ]; then
  echo "  [abort] CDP :$PORT 25 秒未就绪"; tail -20 build-tmp/_s1run_app.out
  taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1; exit 4
fi
echo "  [cdp] 就绪 :$PORT（等 2s 首屏稳定）"
sleep 2

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node "$PROBE" "$PORT"
RC=$?
echo "===== probe rc=$RC ====="

taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
