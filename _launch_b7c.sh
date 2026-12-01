#!/usr/bin/env bash
# ============================================================================
# _launch_b7c.sh —— 批 7c CDP 走查启动器（T-26 rail 扩池 8→11 / 报告骨架 / 工作族三面板）
#
# 设计约束（照批 6a~7b 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F /IM electron.exe
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ 每次走查用**新 RUN tag**（RUN=2/3…）开全新的库与 profile，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：9333（批 5）/ 9341·9351·9371（6a）/ 9381·9384（6b）/ 9393（6c）
#     / 9401（7a）/ 9411（7b）/ **9421（本批，主理人指定）**
#   · ★ 末尾三个开关**不是可选项**（批 7c 定因）：CDP 探针下页面 visibilityState = 'hidden'，
#     Chromium 直接暂停 rAF → 本仓「rAF 合并」的 UI（syncWiki / syncSelbar / syncSlash）永不落地。
#     加上后 visibilityState = 'visible'，一帧 16ms 正常到。探针里等帧用 kit 的 P.frame()，禁 sleep。
#
# fixture 设计要点（为什么是这几份）：
#   · 库 scene = **office**（通用办公）。这是唯一一个把 project / task / meetings **三标签全挂**
#     的工作场景（SCENE_DEFS.office.railOrder 三项都在），一处就能验完三面板。
#   · 计划文件里「## 任务」段 2 条 checkbox + 「## 风险」段 1 条 —— 后者必须**不**进任务视图
#     （scope 三层分离：plan_task > meeting_todo_section > body）。
#   · 会议文档「## 待办」1 条 → scope = meeting_todo_section，进会议工作台、不进任务视图。
#   · 正文里 1 条 checkbox → scope = body，两个视图都不进。
#   · mtime 分三档（今天 / 20 天前 / 60 天前）—— 报告骨架的「本周 / 本月」区间才验得出差别：
#     今天进两档；20 天前进本月不进本周；60 天前两档都不进。
#   · 正文 新稿.md 全程取 md5：走查只允许生成报告时落**一份**报告文件，正文一个字节都不许动。
#
# 用法：RUN=1 PORT=9421 bash _launch_b7c.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/b7c-walk-$RUN"
LIB="/d/tmp/b7c-lib-$RUN"
PORT="${PORT:-9421}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/计划" "$LIB/会议" "$LIB/正文" || exit 1

# ---- fixture ①：计划文件（## 任务 段 2 条 + ## 风险 段 1 条对照）----
cat > "$LIB/计划/迭代计划-Q4.md" <<'EOF'
# 迭代 Q4 计划

> 一句话目标：第二个可发布断点立住。

## 任务

- [ ] 把出包体积压到 120MB 以内
- [x] 门禁全量跑绿

## 风险

- [ ] 这条不是任务（不在任务段，scope 应为 body）
EOF

# ---- fixture ②：会议文档（## 待办 → scope meeting_todo_section）----
cat > "$LIB/会议/2026-10-16-会议记录.md" <<'EOF'
# 会议记录 2026-10-16

## 待办

- [ ] 把走查产物入库
EOF

# ---- fixture ③：正文（body scope 的 checkbox，两个视图都不该收）----
cat > "$LIB/正文/新稿.md" <<'EOF'
# 新稿

雨下了三天，镇口的青石路被泡得发亮。

- [ ] 正文里的随手勾（不是任务，不该进任务视图）
EOF

cat > "$LIB/正文/中稿.md" <<'EOF'
# 中稿

二十天前改过的稿子（应进本月、不进本周）。
EOF

cat > "$LIB/正文/旧稿.md" <<'EOF'
# 旧稿

六十天前的旧稿（两档都不该进）。
EOF

# ---- mtime 三档：今天 / 20 天前 / 60 天前 ----
node -e '
const fs = require("fs");
const now = Date.now();                       // 以「此刻」为基准，不写死日期（否则跨天跑就错）
const set = (rel, days) => {
  const t = new Date(now - days * 86400000);
  fs.utimesSync(process.argv[1] + "/" + rel, t, t);
};
set("正文/中稿.md", 20);
set("正文/旧稿.md", 60);
' "$LIB"
echo "  [setup] mtime：$(cd "$LIB" && ls -l --time-style=+%Y-%m-%d 正文 | awk '{print $6, $7}' | tr '\n' ' ')"

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-b7c", "name": "走查库", "path": "LIB_PATH_PLACEHOLDER", "scene": "office" }],
  "activeLibraryId": "lib-b7c",
  "lastFile": { "libraryId": "lib-b7c", "rel": "正文/新稿.md" },
  "sidebarView": "tree",
  "theme": "zhi",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "edit",
  "reducedMotion": true
}
EOF
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"
echo "  [setup] RUN=$RUN fixture 就绪：$(cd "$LIB" && find . -name '*.md' | sort | tr '\n' ' ')"

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_b7c_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_b7c_walkthrough.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB"
RC=$?
echo "===== probe rc=$RC ====="

# 只杀本批进程树（绝不按镜像名全域杀）
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
