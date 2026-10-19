#!/usr/bin/env bash
# ============================================================================
# _launch_b8d.sh —— 批 8d CDP 走查启动器（C5：降级清单弹窗的「取消」必须真的取消）
#
# 设计约束（照批 6a~8c 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F /IM electron.exe
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ 每次走查用**新 RUN tag**（RUN=2/3…）开全新的库与 profile，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：9333 / 9341·9351·9371 / 9381·9384 / 9393 / 9401 / 9411 / 9421
#     / 9431（8b）/ 9441（8c）/ **9451（本批 8d）**
#   · ★ 末尾三个开关不是可选项：CDP 下 visibilityState='hidden' → Chromium 暂停 rAF
#
# fixture 设计要点（每一处都为一条断言服务）：
#   · `笔记/季度.md`：`#` 一级标题（封面）+ 两个 `##`（两页）+ **每类降级各来一份**
#     （表格 / 代码块 / 图片 / `####` 深层标题 / 行内 marks）——
#     这样 dryRun 回来的清单必然非空，C5a 才有东西可断；
#     且表格在**第2页**、代码/图片/深层标题/行内 marks 在**第3页** ——
#     弹窗里能直接看到「（第3页 …）」，等于顺手在真机上复核了 where 页码那条修复。
#   · `officeExportHintShown` **不写**（缺席）：docx 那份的一次性弹窗才会出现，C6 才验得到。
#   · scene=office / mode=edit / reducedMotion=true：不跟动画赛跑，弹层即时到位。
#
# 用法：RUN=1 PORT=9451 bash _launch_b8d.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/b8d-walk-$RUN"
LIB="/d/tmp/b8d-lib-$RUN"
PORT="${PORT:-9451}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/笔记" || exit 1

# ---- fixture：一份覆盖全部降级类的 md ----
cat > "$LIB/笔记/季度.md" <<'EOF'
# 季度复盘

封面正文一段。

## 目标达成

| 项目 | 结果 |
| --- | --- |
| 目标 A | 100% |

## 问题与改进

```js
const a = 1;
```

![架构图](./a.png)

#### 深层标题一

这里有 **加粗** 和 `行内代码`。
EOF

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-b8d", "name": "走查库", "path": "LIB_PATH_PLACEHOLDER", "scene": "office" }],
  "activeLibraryId": "lib-b8d",
  "lastFile": { "libraryId": "lib-b8d", "rel": "笔记/季度.md" },
  "sidebarView": "tree",
  "sideTab": "project",
  "theme": "zhi",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "edit",
  "reducedMotion": true
}
EOF
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"

echo "  [setup] RUN=$RUN fixture 就绪（$LIB/笔记/季度.md）"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_b8d_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_b8d_walkthrough.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB"
RC=$?
echo "===== probe rc=$RC ====="

# 只杀本批进程树（绝不按镜像名全域杀）
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
