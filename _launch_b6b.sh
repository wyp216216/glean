#!/usr/bin/env bash
# ============================================================================
# _launch_b6b.sh —— 批 6b CDP 走查启动器（T-18 关系图 / T-21 零语法入口）
#
# 设计约束（照批 6a 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根（app 的 . 入口）
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F /IM electron.exe
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ 每次走查用**新 RUN tag**（RUN=2/3…）开全新的库与 profile，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：9333（批 5）/ 9341（批 6a）/ 9351（批 6a 复跑）/ 9371（批 6a 复跑二）
#     / 9381·9384（本批）/ 9386~9391（批 7c kit 迁移复验）
#   · ★ 批 7c 追加三个开关（不是可选项）：CDP 探针下页面 visibilityState = 'hidden'，
#     Chromium 会**直接暂停 rAF** → 本仓所有「rAF 合并」的 UI（syncWiki / syncSelbar /
#     syncSlash）永远不落地，步 8 双链浮层那条会稳定假红（实测：HEAD 版同样红）。
#     加 --disable-backgrounding-occluded-windows / --disable-renderer-backgrounding /
#     --disable-features=CalculateNativeWinOcclusion 后 visibilityState = 'visible'，
#     一帧 16ms 正常到达。探针里等帧仍要显式 P.frame()，禁 sleep 等。
#
# 用法：RUN=1 PORT=9381 bash _launch_b6b.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/b6b-walk-$RUN"
LIB="/d/tmp/b6b-lib-$RUN"
PORT="${PORT:-9381}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/设定/人物" "$LIB/设定/势力" "$LIB/正文" || exit 1

# ---- fixture：4 张设定卡（三层边各至少一条）+ 正文/大纲里的双链（反向钉用） ----
#   ★ 沈砚舟 = strong（关系段无说明）+ labeled（关系段带说明）+ weak（背景段随手提）三条边都在
#   ★ 天枢阁 = 正文里提到「林清越」但没加 [[]] → 宽容提示 plain-mention（只提议）
#   ★ 无名客 = 故意不写卡头 → 宽容识别为 custom + 轻提示（不报错、不拒绝）
cat > "$LIB/设定/人物/沈砚舟.md" <<'EOF'
# 沈砚舟

## 沈砚舟
> 类型：人物 ｜ 别名： ｜ 标签： ｜ 一句话：剑修

### 外貌

清瘦。

### 性格

寡言。

### 背景

出身寒门，他曾在[[青崖山]]练剑。

### 关系

- [[林清越]] 师门同袍
- [[天枢阁]]
EOF
cat > "$LIB/设定/人物/林清越.md" <<'EOF'
# 林清越

## 林清越
> 类型：人物 ｜ 别名： ｜ 标签： ｜ 一句话：师姐

### 背景

剑法极快。

### 关系

- [[沈砚舟]] 同门师弟
EOF
cat > "$LIB/设定/势力/天枢阁.md" <<'EOF'
# 天枢阁

## 天枢阁
> 类型：势力 ｜ 别名： ｜ 标签： ｜ 一句话：北方剑宗

### 背景

林清越出身此阁。

### 关系

- [[沈砚舟]]
EOF
cat > "$LIB/设定/人物/无名客.md" <<'EOF'
## 无名客

路人甲，只出现过一次。
EOF
# ★ 反向钉素材：设定外文件里的 [[沈砚舟]] 是**引用**，不许进图
cat > "$LIB/正文/第1章.md" <<'EOF'
# 第1章

沈砚舟走进天枢阁，说：「[[沈砚舟]]来了。」
EOF
cat > "$LIB/大纲.md" <<'EOF'
# 第一卷

## 入山 → [[第1卷/001-入山]]

沈砚舟第一次见到[[林清越]]。
EOF

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-b6b", "name": "创作库", "path": "LIB_PATH_PLACEHOLDER", "scene": "write" }],
  "activeLibraryId": "lib-b6b",
  "sidebarView": "tree",
  "theme": "paper",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "edit",
  "reducedMotion": true
}
EOF
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"
echo "  [setup] RUN=$RUN fixture 就绪：$(ls -1 "$LIB" | tr '\n' ' ')"

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_b6b_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_b6b_walkthrough.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB"
RC=$?
echo "===== probe rc=$RC ====="

# 只杀本批进程树（绝不按镜像名全域杀）
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
