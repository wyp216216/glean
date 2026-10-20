#!/usr/bin/env bash
# ============================================================================
# _launch_s1_align.sh —— S-1 返工专项：目录树两行文字左对齐像素实测
#
# 设计约束（照 _launch_b8d.sh 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F /IM electron.exe
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ 每次走查用**新 RUN tag**（RUN=2/3…）开全新的库与 profile，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：9333/9341·9351/9371/9381·9384/9393/9401/9411/9421/9431/9441/9451
#     → **9461（本批 S10）**
#   · ★ 末尾三个开关不是可选项：CDP 下 visibilityState='hidden' → Chromium 暂停 rAF
#
# fixture 设计要点（每一处都为一条断言服务）：
#   · scene=daily + sceneDeclared=true：走的是「已声明」路径 → rail 按场景接管，
#     daily 渲染 11 项、write/collect 各 5 项，切场景前后计数差异看得见；
#   · theme=zhi：故意**不等于** daily 的 SCENE_DEFS.theme（paper），
#     这样「切场景会不会把主题改成 paper/mo」一测就露 —— REQ-S09 的真机判据；
#   · 三份 md 分别落在 diary/note/docs 三类：切场景时 rail 换标签，文档一篇不动；
#   · reducedMotion=true：不跟动画赛跑，toast 即时可见。
#
# 用法：RUN=1 PORT=9491 bash _launch_s1_align.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/s1align-walk-$RUN"
LIB="/d/tmp/s1align-lib-$RUN"
PORT="${PORT:-9491}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/日记" "$LIB/摘抄" "$LIB/正文" "$LIB/日记/子目录" || exit 1

# ---- fixture：三类各一份，切场景时 rail 换标签但这些文件一篇不动 ----
# ★ S-1 返工补充：$LIB/日记/子目录/ 是**专门为「同层级对齐」判据造**的 ——
#   目录树里 depth 1 必须同时出现 dir 与 file 才能比 nameLeft：
#     日记/子目录        → dir,  depth 1  (paddingLeft 20)
#     日记/2026-10-20.md → file, depth 1  (paddingLeft 20)
#   两者同 paddingLeft，nameLeft 必须相等；只比顶层 dir 与内层 file 是错判据（差 14 缩进）。
cat > "$LIB/日记/2026-10-20.md" <<'EOF'
# 2026-10-20

今天在验切场景的可见性。
EOF

cat > "$LIB/日记/子目录/同层对齐.md" <<'EOF'
# 同层对齐

用来和同层的文件比 nameLeft。
EOF

cat > "$LIB/摘抄/一句话.md" <<'EOF'
> 工具该跟着场景变，主题该稳稳不动。
EOF

cat > "$LIB/正文/新稿.md" <<'EOF'
# 新稿第一章

从这里开始写长篇。
EOF

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-s1align", "name": "S1对齐库", "path": "LIB_PATH_PLACEHOLDER", "scene": "daily", "sceneDeclared": true }],
  "activeLibraryId": "lib-s1align",
  "lastFile": { "libraryId": "lib-s1align", "rel": "日记/2026-10-20.md" },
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

echo "  [setup] RUN=$RUN fixture 就绪（$LIB，3 份 md；theme=zhi 故意 ≠ daily 的 paper）"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_s1align_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_s1_align.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB"
RC=$?
echo "===== probe rc=$RC ====="

# 只杀本批进程树（绝不按镜像名全域杀）
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
