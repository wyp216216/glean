#!/usr/bin/env bash
# ============================================================================
# _launch_b6a.sh —— 批 6a CDP 走查启动器（两阶段：phase1 走查九步之 1-6/8/9，phase2 验重启恢复）
#
# 设计约束（照 team-lead 裁决，逐条落地）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根（app 的 . 入口）
#   · --user-data-dir 隔离到 D 盘（/d/tmp/b6a-walk）；库 fixture 也在 D 盘（/d/tmp/b6a-lib）
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F /IM electron.exe
#   · NODE_PATH 指向 ws 依赖所在（CDP 探针需要）
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#
# 用法：bash _launch_b6a.sh 1     # 建 fixture + 起 app + 跑探针 phase1
#       bash _launch_b6a.sh 2     # 复用同一 profile 再起一次 + 跑探针 phase2（重启恢复）
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
# ★ 每次走查用**新 tag**（RUN=2/3…）开全新的库与 profile，**绝不 rm 既有目录**
#   （首次实现里脚本带 rm -rf，被环境策略拒了；且删除他人/上次的产物本来就不该是脚本的权力）
RUN="${RUN:-1}"
PROFILE="/d/tmp/b6a-walk-$RUN"
LIB="/d/tmp/b6a-lib-$RUN"
PORT="${PORT:-9341}"
PHASE="${1:-1}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

if [ "$PHASE" = "1" ]; then
  if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
    echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=3），本脚本不删目录" >&2
    exit 2
  fi
  mkdir -p "$PROFILE" "$LIB/第1卷-少年游" || exit 1

  # ---- fixture：四章覆盖 planned / built（老+新两种标记）/ missing，另加一个「文件在、大纲没提」的章 ----
  #   楔子 = **老格式标记**（`[[001-楔子]]`，无卷目录）+ 文件在  → built（走 hasDir 兼容分支）
  #   入山 = 无标记 + 无文件  → planned（落成后写回的是**新格式**带卷路径标记）
  #   出山 = **新格式标记** + 文件不在 → missing ⚠
  #   拜师 = **新格式标记** + 文件在   → built（走全路径分支）★ 与楔子配对，证明新老格式都能判 built
  #   009-外传 = 文件在、大纲没提 → unlisted
  #   ★ 老/新两种标记各放一个 built，是为了在同一轮真机走查里同时验两条分支的**同一结论**
  cat > "$LIB/大纲.md" <<'EOF'
# 第一卷 少年游

## 楔子 → [[001-楔子]]

雪夜，他在山门跪了一夜。

## 入山

他成了最末等的杂役。

## 出山 → [[第1卷-少年游/003-出山]]

第一次下山。

## 拜师 → [[第1卷-少年游/004-拜师]]

他拜了个师父。
EOF
  printf '# 楔子\n\n用户自己写的楔子，不许动。\n' > "$LIB/第1卷-少年游/001-楔子.md"
  printf '# 拜师\n\n新格式标记 + 文件在。\n' > "$LIB/第1卷-少年游/004-拜师.md"
  printf '# 外传\n\n外部新建的章。\n' > "$LIB/第1卷-少年游/009-外传.md"
  printf '# 作品\n\n' > "$LIB/作品.md"
  # 不建「设定」目录：卡片墙要走「设定册为空 → 回落全库文档」这条口径（步 6 才能数量对齐）

  cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-b6a", "name": "创作库", "path": "LIB_PATH_PLACEHOLDER", "scene": "write" }],
  "activeLibraryId": "lib-b6a",
  "sidebarView": "tree",
  "theme": "paper",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "edit",
  "reducedMotion": true
}
EOF
  # 库路径按 RUN 注入（避免写死路径 → 两个 tag 撞同一个库）
  node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"
  echo "  [setup] RUN=$RUN fixture 就绪：$(ls -1 "$LIB" | tr '\n' ' ')"
fi

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  > build-tmp/_b6a_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_b6a_walkthrough.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB" --phase "$PHASE"
RC=$?
echo "===== probe phase$PHASE rc=$RC ====="

# 只杀本批进程树（绝不按镜像名全域杀）
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
