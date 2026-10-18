#!/usr/bin/env bash
# ============================================================================
# _launch_b6c.sh —— 批 6c CDP 走查启动器（T-20 写作台 / T-22 投稿目标）
#
# 设计约束（照批 6a/6b 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根（app 的 . 入口）
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F /IM electron.exe
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ 每次走查用**新 RUN tag**（RUN=2/3…）开全新的库与 profile，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：9333（批 5）/ 9341·9351·9371（批 6a）/ 9381·9384（批 6b）/ 9393（本批）
#
# 用法：RUN=1 PORT=9393 bash _launch_b6c.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/b6c-walk-$RUN"
LIB="/d/tmp/b6c-lib-$RUN"
PORT="${PORT:-9393}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/设定/人物" "$LIB/设定/地点" "$LIB/正文/第1卷" || exit 1

# ---- fixture：两张真卡（人物 / 地点）+ 一章正文（三个双链，其中一个故意不建卡）----
#   ★ 张三 = 有正文首行的卡（用来验 SKILL.md description 会不会退化成「人物：张三」）
#   ★ 李四 = 正文提到但**没建卡** → 侧栏必须列成「未建卡」，点了直接建卡并预填卡名
#   ★ 云栖镇 = 地点卡（验侧栏分组与类型标签）
#   ★ 正文用 `[[ ]]` 双链（侧栏扫的是**当前文档正文双链**，不是全库卡片清单）
cat > "$LIB/设定/人物/张三.md" <<'EOF'
---
name: 张三
type: 人物
aliases: 三哥
---

## 外貌
瘦高，左眉有道旧疤，总穿一件洗褪色的灰布衫。

## 性格
话少，答应的事一定做到，不答应的事一句解释都没有。
EOF
cat > "$LIB/设定/地点/云栖镇.md" <<'EOF'
---
name: 云栖镇
type: 地点
---

## 概况
山坳里的小镇，常年有雾，一条青石主街走到头就是渡口。
EOF
cat > "$LIB/正文/第1卷/001-楔子.md" <<'EOF'
# 第一章 楔子

[[张三]]在[[云栖镇]]的雨里站了很久，[[李四]]还没来。

他把伞收起来，任由雨落在肩上。
EOF

# mode=preview：写作台读正文用 currentRaw（编辑态走编辑器，与本批要验的事无关，少一个变量）
cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-b6c", "name": "走查库", "path": "LIB_PATH_PLACEHOLDER", "scene": "write" }],
  "activeLibraryId": "lib-b6c",
  "lastFile": { "libraryId": "lib-b6c", "rel": "正文/第1卷/001-楔子.md" },
  "sidebarView": "tree",
  "theme": "paper",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "preview",
  "reducedMotion": true
}
EOF
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"
echo "  [setup] RUN=$RUN fixture 就绪：$(cd "$LIB" && find . -name '*.md' | sort | tr '\n' ' ')"

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  > build-tmp/_b6c_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_b6c_walkthrough.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB"
RC=$?
echo "===== probe rc=$RC ====="

# 只杀本批进程树（绝不按镜像名全域杀）
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
