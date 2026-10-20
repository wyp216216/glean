#!/usr/bin/env bash
# ============================================================================
# _launch_studio.sh —— v3.1 REQ #12「创作工作台」真机走查启动器
#
# 设计约束（照 _launch_wys.sh 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F /IM electron.exe
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ 每次走查用新 RUN tag（RUN=2/3…）开全新库与 profile，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：9471（#7 WYS）/ **9481（本批）**
#   · ★ CDP 下 visibilityState='hidden' → Chromium 暂停 rAF，末尾三个开关不是可选项
#
# fixture 设计要点（每一处都为一条断言服务）：
#   · 设定/人物/沈砚.md、设定/地点/青锋崖.md 各一张 md 卡（frontmatter + 二级标题两种写法都覆盖）
#     → 工作台打开时应出现「发现 2 张未入库」提示条；
#   · ★ 这两张 md 是「只读基线」：整轮走查里它们的 md5 必须一个字节不变
#     （建卡/删卡/连关系全走 SQLite，绝不反写 md）；
#   · reducedMotion=true：不跟动画赛跑，toast 即时可见；
#   · scene=write：创作场景，工作台是它的主场。
#
# 用法：RUN=1 PORT=9481 bash _launch_studio.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/studio-$RUN"
LIB="/d/tmp/studio-lib-$RUN"
PORT="${PORT:-9481}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH="C:/Users/admin/.workbuddy/binaries/node/workspace/node_modules"

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/设定/人物" "$LIB/设定/地点" "$LIB/正文" || exit 1

# ① frontmatter 写法
cat > "$LIB/设定/人物/沈砚.md" <<'MDEOF'
---
name: 沈砚
type: character
aliases: 小沈, 晏之
summary: 三代铸剑世家，手有旧疤
---

沈砚登场时三十七岁，握剑的姿势像握笔。

他不太说话，但记得住每个人说过的话。
MDEOF

# ② 二级标题（册内卡）写法
cat > "$LIB/设定/地点/青锋崖.md" <<'MDEOF'
# 山间地名录

## 青锋崖
> 类型：place｜别名：断水崖｜一句话：沈砚常去的断崖

崖高百丈，风从西边来。崖下有条不成名的溪。
MDEOF

# ③ 正文（不是设定卡，不该被导入）
cat > "$LIB/正文/第一章.md" <<'MDEOF'
# 第一章 · 起手

沈砚从青锋崖上下来的时候，天刚擦黑。
MDEOF

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-studio", "name": "工作台走查库", "path": "LIB_PATH_PLACEHOLDER", "scene": "write", "sceneDeclared": true }],
  "activeLibraryId": "lib-studio",
  "lastFile": { "libraryId": "lib-studio", "rel": "正文/第一章.md" },
  "sidebarView": "tree",
  "sideTab": "docs",
  "theme": "zhi",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "preview",
  "reducedMotion": true
}
EOF
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"

echo "  [setup] RUN=$RUN fixture 就绪（2 张 md 设定卡 + 1 篇正文）"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_studio_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_v31_workbench.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB"
RC=$?
echo "===== probe rc=$RC ====="

# 只杀本批进程树（绝不按镜像名全域杀）
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
