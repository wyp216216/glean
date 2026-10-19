#!/usr/bin/env bash
# ============================================================================
# _launch_b8b.sh —— 批 8b CDP 走查启动器（B4 版本对比 / B6 md 表格 ↔ 网格）
#
# 设计约束（照批 6a~7c 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F /IM electron.exe
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ 每次走查用**新 RUN tag**（RUN=2/3…）开全新的库与 profile，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：9333（批 5）/ 9341·9351·9371（6a）/ 9381·9384（6b）/ 9393（6c）
#     / 9401（7a）/ 9411（7b）/ 9421（7c）/ **9431（本批，主理人指定）**
#   · ★ 末尾三个开关**不是可选项**（批 7c 定因）：CDP 探针下页面 visibilityState = 'hidden'，
#     Chromium 直接暂停 rAF。本批两个面板都不靠 rAF，但手感一致性优先 —— 开关照带。
#
# fixture 设计要点（为什么是这两份）：
#   · 正文/**对比稿.md**（磁盘内容 = V2）：配一份**预置快照 V1**，两版之间刻意只差
#     ① 表格里一个数字（10 → 11）② 一句话里**一个字**（一 → 两）③ 末尾**多两行**。
#     这样走查能一次验到：改动行行内字符级（del 恰好是「一」和「0」、add 恰好是「两」和「1」）
#     + 纯新增行整行单色。**若哪天退化成「整行替换」，del 片段就不会是单字 → 直红。**
#     快照直接按存储布局预置（<userData>/snapshots/<libraryId>/<encodeURIComponent(rel)>/<id>.md），
#     不用「先保存一次再对比」那套（省一次写盘，也避免快照 id 依赖执行时刻）。
#   · 正文/**表格稿.md**：一张 3 列 2 数据行的表，供网格面板改值 / 增删行列 / 写回比对。
#     与对比稿分开，避免「表格编辑改盘」干扰对比断言。
#   · scene = office（通用办公）：office 能力开着，语义上就是「会处理 Office 文档」的场景。
#
# 用法：RUN=1 PORT=9431 bash _launch_b8b.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/b8b-walk-$RUN"
LIB="/d/tmp/b8b-lib-$RUN"
PORT="${PORT:-9431}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/正文" || exit 1

# ---- fixture ①：对比稿（磁盘 = V2；V1 进快照）----
cat > "$LIB/正文/对比稿.md" <<'EOF'
# 对比稿

| 名称 | 数量 |
| --- | --- |
| 甲 | 11 |

结论：这本手册还需要再压两遍。

新增：验收补一条。
EOF

# ---- fixture ②：表格稿（网格编辑用）----
cat > "$LIB/正文/表格稿.md" <<'EOF'
# 表格稿

| 名称 | 数量 | 单价 |
| --- | --- | --- |
| 甲 | 10 | 1.5 |
| 乙 | 20 | 2 |

表外段落：这一行**不许**被表格编辑动到。
EOF

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-b8b", "name": "走查库", "path": "LIB_PATH_PLACEHOLDER", "scene": "office" }],
  "activeLibraryId": "lib-b8b",
  "lastFile": { "libraryId": "lib-b8b", "rel": "正文/对比稿.md" },
  "sidebarView": "tree",
  "theme": "zhi",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "edit",
  "reducedMotion": true
}
EOF
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"

# ---- 预置两份快照（V1 / V1'）：按 history/index.js 的存储布局落盘 ----
#   布局：<userData>/snapshots/<libraryId>/<encodeURIComponent(rel)>/<id>.md
#   id 必须匹配 /^[0-9]{8}-[0-9]{6}-[0-9]{3}(-[0-9]+)?$/（history 的 isValidSnapId）
node -e '
const fs = require("fs");
const path = require("path");
const profile = process.argv[1], rel = "正文/对比稿.md";
const dir = path.join(profile, "snapshots", "lib-b8b", encodeURIComponent(rel));
fs.mkdirSync(dir, { recursive: true });
const V1 = [
  "# 对比稿",
  "",
  "| 名称 | 数量 |",
  "| --- | --- |",
  "| 甲 | 10 |",
  "",
  "结论：这本手册还需要再压一遍。",
  ""
].join("\n");
const V0 = [
  "# 对比稿",
  "",
  "| 名称 | 数量 |",
  "| --- | --- |",
  "| 甲 | 9 |",
  "",
  "结论：这本手册还需要再压一遍。",
  ""
].join("\n");
fs.writeFileSync(path.join(dir, "20261018-091500-000.md"), V0, "utf8"); // 最旧
fs.writeFileSync(path.join(dir, "20261018-101500-000.md"), V1, "utf8"); // 最新
console.log("  [setup] 预置快照 2 份 → " + dir);
' "$PROFILE"

echo "  [setup] RUN=$RUN fixture 就绪：$(cd "$LIB" && find . -name '*.md' | sort | tr '\n' ' ')"

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_b8b_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_b8b_walkthrough.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB"
RC=$?
echo "===== probe rc=$RC ====="

# 只杀本批进程树（绝不按镜像名全域杀）
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
