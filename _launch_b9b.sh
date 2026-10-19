#!/usr/bin/env bash
# ============================================================================
# _launch_b9b.sh —— 批 9b-2 CDP 真机走查启动器（REQ-2507：生成提示词 + 审批 + 成本明示）
#
# 设计约束（照批 6a~9b-1 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F /IM electron.exe
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ 每次走查用**新 RUN tag**（RUN=2/3…）开全新的库与 profile，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：… 9451（8d）/ **9461（本批 9b-2）**
#   · ★ 末尾三个开关不是可选项：CDP 下 visibilityState='hidden' → Chromium 暂停 rAF
#
# fixture 设计要点（每一处都为一条断言服务）：
#   · `设定/分镜册.md`：`#` 册名 + **两张** `##` 分镜卡，每张都带 `### 产出` 子段 ——
#     ① S01 用于「允许 → 真编译 → 弹层」；② S02 用于「拒绝 → 零副作用（不许建目录）」。
#   · 四个槽位子段写实词：编译产物里能直接看到「镜头：大仰拍远景…」，探针据此断言「提示词真的有内容」。
#   · mode=preview（阅读态，默认档）：阅读态的 enhanceSbGenerate 走同一条增强，
#     不依赖窗口宽度（编辑同步预览要 ≥720px 阅读区，窗口一窄就被自动关掉 → 探针会假红）。
#
# 用法：RUN=1 PORT=9461 bash _launch_b9b.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/b9b-walk-$RUN"
LIB="/d/tmp/b9b-lib-$RUN"
PORT="${PORT:-9461}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/设定" || exit 1

# ---- fixture：一份册，两张分镜卡（都被「## 」切开 = 两张卡）----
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
  "libraries": [{ "id": "lib-b9b", "name": "走查库", "path": "LIB_PATH_PLACEHOLDER" }],
  "activeLibraryId": "lib-b9b",
  "lastFile": { "libraryId": "lib-b9b", "rel": "设定/分镜册.md" },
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

echo "  [setup] RUN=$RUN fixture 就绪（$LIB/设定/分镜册.md，两张分镜卡各带 ### 产出）"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_b9b_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_b9b_walkthrough.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB"
RC=$?
echo "===== probe rc=$RC ====="

# 只杀本批进程树（绝不按镜像名全域杀）
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
