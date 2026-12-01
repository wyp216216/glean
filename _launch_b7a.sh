#!/usr/bin/env bash
# ============================================================================
# _launch_b7a.sh —— 批 7a CDP 走查启动器（T-23 投稿出包落盘 / T-24 清单勾选持久化）
#
# 设计约束（照批 6a/6b/6c 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根（app 的 . 入口）
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F /IM electron.exe
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ 每次走查用**新 RUN tag**（RUN=2/3…）开全新的库与 profile，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：9333（批 5）/ 9341·9351·9371（批 6a）/ 9381·9384（批 6b）/ 9393（批 6c）
#     / 9401（本批）
#
# 用法：RUN=1 PORT=9401 bash _launch_b7a.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/b7a-walk-$RUN"
LIB="/d/tmp/b7a-lib-$RUN"
PORT="${PORT:-9401}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE/submissions" "$LIB/正文/第1卷" || exit 1

# ---- fixture ①：一章正文（出包源；走查全程要它的 md5 保持不变）----
cat > "$LIB/正文/第1卷/001-楔子.md" <<'EOF'
# 第一章 楔子

雨下了三天，镇口的青石路被泡得发亮。

他站在渡口的木棚下，看着对岸的灯一盏一盏亮起来。船工说今天不会开船了，风太大。
他没有走，只是把伞收起来，让雨落在肩上。

后来他常想起那个下午——如果当时上了船，故事大概会是另一个样子。
EOF

# ---- fixture ②：一张投稿目标卡（用户级，跨库共享）----
#   ★ 文件命名用**三槽**模板 {book}-{chapter}-{author} 且作者留空 →
#     出包文件名必须是收过边的「走查库-001-楔子.txt」（批 6c CHG-16 的收边在产物侧也要成立）
cat > "$PROFILE/submissions/走查刊.md" <<'EOF'
---
name: 走查刊
type: 投稿目标
kind: journal
genres: [散文]
wordMin: 10
wordMax: 99999
status: 在用
---

## 投稿细则

- 稿酬：千字 100

## 导出规则

- 首行缩进：2全角
- 引号：「」
- 省略号：……
- 文件格式：txt
- 文件命名：{book}-{chapter}-{author}
- 字数：不含标点

## 投稿信模板

编辑老师您好：

我是{author}，随信附上《{book}》中的《{chapter}》，共约{words}字。

{author}
EOF

# ---- fixture ③：一张**要求 pdf** 的卡（CHG-17：出包按钮必须置灰，不静默降级）----
#   内嵌 10 家卡全是 txt，夹具不造这张就永远碰不到「卡说 pdf、产物是 txt」那个入口
cat > "$PROFILE/submissions/无楷刊.md" <<'CARD'
---
name: 无楷刊
type: 投稿目标
kind: platform
genres: [散文]
wordMin: 10
wordMax: 99999
status: 在用
---

## 投稿细则

- 稿酬：千字 60

## 导出规则

- 首行缩进：2全角
- 文件格式：pdf
- 文件命名：{book}-{chapter}
CARD

# mode=preview：写作台读正文用 currentRaw（与批 6c 同口径，少一个变量）
cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-b7a", "name": "走查库", "path": "LIB_PATH_PLACEHOLDER", "scene": "write" }],
  "activeLibraryId": "lib-b7a",
  "lastFile": { "libraryId": "lib-b7a", "rel": "正文/第1卷/001-楔子.md" },
  "sidebarView": "tree",
  "theme": "paper",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "preview",
  "reducedMotion": true
}
EOF
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"
echo "  [setup] RUN=$RUN fixture 就绪：$(cd "$LIB" && find . -name '*.md' | sort | tr '\n' ' ') + 投稿卡 2 张（txt / pdf 各一）"

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  > build-tmp/_b7a_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_b7a_walkthrough.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB"
RC=$?
echo "===== probe rc=$RC ====="

# 只杀本批进程树（绝不按镜像名全域杀）
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
