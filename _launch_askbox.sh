#!/usr/bin/env bash
# ============================================================================
# _launch_askbox.sh —— v3.1 批次三 REQ #14② / #16 真机走查启动器
#
# 设计约束（照 _launch_studio.sh 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F //IM electron.exe
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ 每次走查用新 RUN tag，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：9471（#7 WYS）/ 9481（#12 工作台）/ **9491（本批）**
#   · ★ CDP 下 visibilityState='hidden' → Chromium 暂停 rAF，末尾三个开关不是可选项
#
# fixture 设计要点（每一处都为一条断言服务）：
#   · 正文/长文.md 必须**足够长**（> 60 行）—— #16 第 2 段要「滚到底选最后一段」造
#     「下方放不下 → 翻上方」的场景，太短的文档滚不动，翻边分支永远走不到（假绿）；
#   · mode=edit：askbox 与 #selbar 都只在编辑态出现；
#   · aiPaneState=expanded + aiPaneSide=right：第 0 段基线与第 4 段换位都需要展开态；
#   · aiPaneW=380：阈值 = 半宽 190，拖 220 必过阈值（稳，不卡在边界上）；
#   · reducedMotion=true：不跟动画赛跑。
#
# 用法：RUN=1 PORT=9491 bash _launch_askbox.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/askbox-$RUN"
LIB="/d/tmp/askbox-lib-$RUN"
PORT="${PORT:-9491}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH="C:/Users/admin/.workbuddy/binaries/node/workspace/node_modules"

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/正文" || exit 1

# 长文：60+ 行，保证「滚到底」成立（翻边分支的必要条件）
{
  echo "# 长文 · 走查用"
  echo ""
  for i in $(seq 1 70); do
    echo "第 $i 行：沈砚从青锋崖上下来的时候，天刚擦黑，崖下的溪水声比往常更响一些。"
    echo ""
  done
  echo "沈砚最后停在山脚，回头看了一眼那道断崖。"
} > "$LIB/正文/长文.md"

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-ask", "name": "问AI走查库", "path": "LIB_PATH_PLACEHOLDER", "scene": "write", "sceneDeclared": true }],
  "activeLibraryId": "lib-ask",
  "lastFile": { "libraryId": "lib-ask", "rel": "正文/长文.md" },
  "sidebarView": "tree",
  "sideTab": "docs",
  "theme": "zhi",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "edit",
  "aiPaneState": "expanded",
  "aiPaneSide": "right",
  "aiPaneW": 380,
  "reducedMotion": true
}
EOF
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"

echo "  [setup] RUN=$RUN fixture 就绪（1 篇 70+ 行长文）"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_askbox_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_v31_askbox.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB" 2>&1 | tee build-tmp/_askbox_probe.log
RC=$?
echo "===== probe rc=$RC ====="

# 只杀本批进程树（绝不按镜像名全域杀）
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
