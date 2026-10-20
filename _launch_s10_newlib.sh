#!/usr/bin/env bash
# ============================================================================
# _launch_s10_newlib.sh —— REQ-S10 / Q2 真机走查：零参建库的选场景引导
#
# 与 _launch_s10.sh 同配方，仅三处差异：
#   · PORT 9471（不撞 9461/9462/9463 等既用）
#   · fixture 只放一个「已登记但**未声明**场景」的老库 —— 这是本批要补的缺口起点
#   · 探针是 _probe_s10_newlib.js
#
# 用法：RUN=1 PORT=9471 bash _launch_s10_newlib.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/s10nl-walk-$RUN"
LIB="/d/tmp/s10nl-lib-$RUN"
PORT="${PORT:-9471}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/笔记" || exit 1

cat > "$LIB/笔记/起手.md" <<'EOF'
# 起手

用来验建库引导的库。
EOF

# ★ 关键：libraries 里**没有 scene / 没有 sceneDeclared** —— 模拟零参建库后的状态
cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-old", "name": "老库无场景", "path": "LIB_PATH_PLACEHOLDER" }],
  "activeLibraryId": "lib-old",
  "lastFile": { "libraryId": "lib-old", "rel": "笔记/起手.md" },
  "sidebarView": "tree",
  "sideTab": "docs",
  "theme": "zhi",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "read",
  "reducedMotion": true
}
EOF
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"

echo "  [setup] RUN=$RUN fixture 就绪（$LIB；老库无 scene/sceneDeclared = 本批要补的缺口起点）"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_s10nl_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_s10_newlib.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB"
RC=$?
echo "===== probe rc=$RC ====="

taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
