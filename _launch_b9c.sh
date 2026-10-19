#!/usr/bin/env bash
# ============================================================================
# _launch_b9c.sh —— 批 9c CDP 真机走查启动器（设定卡真读 + danger 徽标覆盖）
#
# 设计约束（照批 6a~9b-2 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash
#   · ★ 每次走查用**新 RUN tag**，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：… 9451（8d）/ 9461（9b-2）/ **9471（本批 9c）**
#
# fixture 两处改动（每一处都为一条断言服务）：
#   · `设定/人物册.md`（本轮新增）：`## 玉玄枢` + `>` 卡头（类型 / 一句话）——
#     修 A 的真机证据就是「提示词里出现『（人物｜白衣银发…）』而不是只有角色名」。
#   · `设定/分镜册.md`：保持 9b-2 的两张卡（S01 允许 / S02 拒绝），卡头写 `角色：[[玉玄枢]]`。
#
# 用法：RUN=1 PORT=9471 bash _launch_b9c.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/b9c-walk-$RUN"
LIB="/d/tmp/b9c-lib-$RUN"
PORT="${PORT:-9471}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/设定/人物" || exit 1

# ---- fixture ①：设定册（人物卡 + 分镜卡，卡名互相引用）----
cat > "$LIB/设定/人物册.md" <<'EOF'
# 人物册

## 玉玄枢

> 类型：人物 ｜ 别名：小玉 ｜ 标签：主角 ｜ 一句话：白衣银发，眉心一点朱砂

### 外貌

身量清瘦，常年一身素白广袖。
EOF

cat > "$LIB/设定/人物/沈砚.md" <<'EOF'
---
name: 沈砚
type: character
summary: 青衫书生，指节泛白，随身一柄折扇
---

### 外貌

瘦，袖口总沾着墨。
EOF

# ---- fixture ②：分镜册（两张分镜卡，各带 `### 产出`）----
cat > "$LIB/设定/分镜册.md" <<'EOF'
# 分镜册

## S01-山巅月下

> 类型：分镜 ｜ 场景域：仙侠 ｜ 角色：[[玉玄枢]] ｜ 平台：H3

### 镜头

大仰拍远景 · 背影，缓慢推进

### 动态

长发狂舞，衣袂飘动

### 声音

山风呼啸，空灵吟唱渐起

### 结尾

月光下全景定格

### 产出

- [ ] H3 → `素材/S01-山巅月下/h3.mp4`

## S02-雪后空镜

> 类型：分镜 ｜ 场景域：仙侠

### 镜头

雪后空镜，缓慢横移

### 产出

- [ ] 可灵 → `素材/S02-雪后空镜/kling.mp4`
EOF

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-b9c", "name": "走查库", "path": "LIB_PATH_PLACEHOLDER" }],
  "activeLibraryId": "lib-b9c",
  "lastFile": { "libraryId": "lib-b9c", "rel": "设定/分镜册.md" },
  "sidebarView": "tree",
  "sideTab": "project",
  "theme": "zhi",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "preview",
  "reducedMotion": true
}
EOF
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"

echo "  [setup] RUN=$RUN fixture 就绪（人物册含玉玄枢 / 分镜册两张卡 / 独立卡沈砚）"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_b9c_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_b9c_walkthrough.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB"
RC=$?
echo "===== probe rc=$RC ====="

taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
