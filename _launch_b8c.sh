#!/usr/bin/env bash
# ============================================================================
# _launch_b8c.sh —— 批 8c CDP 走查启动器（B1 报告骨架自然周空态 / B2 会议行动项入口）
#
# 设计约束（照批 6a~8b 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F /IM electron.exe
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ 每次走查用**新 RUN tag**（RUN=2/3…）开全新的库与 profile，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：9333（批 5）/ 9341·9351·9371（6a）/ 9381·9384（6b）/ 9393（6c）
#     / 9401（7a）/ 9411（7b）/ 9421（7c）/ 9431（8b）/ **9441（本批）**
#   · ★ 末尾三个开关不是可选项：CDP 下 visibilityState='hidden' → Chromium 暂停 rAF
#
# fixture 设计要点：
#   · **全部 md 的 mtime 都推到「上一个自然周」**（本周一 − 5 天 = 上周三 12:00，按自然周算死）——
#     这样「本周」区间天然 0 条，B1 的空态分支才是真触发，不是造出来的假空。
#   · 会议纪要 `会议/2026-11-03-周会.md`：带参与人表格 + 议题 + 结论与决议 + 待办事项
#     （一条既有行动项）—— B2 的通路与「只追加不覆盖」都在它上面验。
#   · 日记 `日记/2026-11-02.md`：只有 ## 待办 段、**没有**会议签名 —— B7 用它验「非会议纪要
#     当场拒绝、零 ai:chat」。（这条刻意设计成「有待办但不算会议纪要」，防走查夹具自己放水）
#   · scene=office：rail 上 project / task / meetings / todo 都在，两个面板都进得去。
#   · sideTab=project：启动即停在项目面板（B1 走查不用先点侧栏，减少无关动作）。
#
# 用法：RUN=1 PORT=9441 bash _launch_b8c.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/b8c-walk-$RUN"
LIB="/d/tmp/b8c-lib-$RUN"
PORT="${PORT:-9441}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/会议" "$LIB/日记" || exit 1

# ---- fixture ①：会议纪要（B2 通路）----
cat > "$LIB/会议/2026-11-03-周会.md" <<'EOF'
# 2026-11-03 产品周会

**标签：** 会议周报
| 项目 | 内容 |
| --- | --- |
| 时间 | 2026-11-03 10:00 |
| 地点 | 三楼小会议室 |
| 参与人 | 张三、李四 |
| 记录人 | 李四 |

## 议题

1. 版本节奏
2. 冻结范围

## 讨论要点

- 每周三发版，冻结前一天不再合入需求
- 灰度先放 10%

## 结论与决议

- 下周三前冻结需求范围
- 补一份发版检查单

## 待办事项

- [ ] 整理冻结清单 @张三 截止 2026-11-09

## 附：参考资料

- `规范/发版流程.md`
EOF

# ---- fixture ②：日记（B7 反例：有待办段但不是会议纪要）----
cat > "$LIB/日记/2026-11-02.md" <<'EOF'
# 2026-11-02 周一

## 今日

- 上午对稿，下午改稿

## 待办

- [ ] 买咖啡豆
EOF

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-b8c", "name": "走查库", "path": "LIB_PATH_PLACEHOLDER", "scene": "office" }],
  "activeLibraryId": "lib-b8c",
  "lastFile": { "libraryId": "lib-b8c", "rel": "会议/2026-11-03-周会.md" },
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

# ---- 把两份 fixture 的 mtime 推到「上一个自然周」（按自然周算死，不是 now − N 天）----
#   ★ 不能用「now − 10 天」：今天是周一的话它落到**上上周**（踩过）。这里按自然周算死：
#     本周一 00:00 − 5 天 = 上周三 12:00，恒落在 (上周一 00:00, 本周一 00:00) 内。
node -e '
const fs = require("fs"), path = require("path");
const lib = process.argv[1];
const now = new Date();
const off = (now.getDay() + 6) % 7;
const thisMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - off, 0, 0, 0, 0);
const t = new Date(thisMonday.getTime() - 5 * 24 * 3600 * 1000 + 12 * 3600 * 1000); // 上周三 12:00
const rels = ["会议/2026-11-03-周会.md", "日记/2026-11-02.md"];
for (const r of rels) {
  const abs = path.join(lib, r);
  fs.utimesSync(abs, t, t);
  console.log("  [setup] mtime → " + t.toString().slice(0, 24) + "  " + r);
}
console.log("  [setup] 本周一 00:00 = " + thisMonday.toString().slice(0, 24));
' "$LIB"

echo "  [setup] RUN=$RUN fixture 就绪"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_b8c_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_b8c_walkthrough.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB"
RC=$?
echo "===== probe rc=$RC ====="

# 只杀本批进程树（绝不按镜像名全域杀）
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
