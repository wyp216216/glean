#!/usr/bin/env bash
# ============================================================================
# _launch_b7b.sh —— 批 7b CDP 走查启动器（A1 信息卡 13 类 / A2 计划层置顶 / A3 干系人关系网）
#
# 设计约束（照批 6a/6b/6c/7a 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F /IM electron.exe
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ 每次走查用**新 RUN tag**（RUN=2/3…）开全新的库与 profile，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：9333（批 5）/ 9341·9351·9371（批 6a）/ 9381·9384（批 6b）/ 9393（批 6c）
#     / 9401（批 7a）/ 9411（本批）
#
# fixture 设计要点（为什么是这几份）：
#   · 库 scene = **project**（工作场景）。A2 的「同场景模板置顶」只有在库真声明了场景时才接管
#     （sceneTakesOver 判据 = 主进程下发的 sceneDeclared，不是 lib.scene 合法与否）。
#   · 两张**干系人卡**（client 客户 / colleague 同事）互链 + 一句对未建卡供应商的提及 ——
#     A3 要证的是「干系人卡走同一条转换链」，就必须有真 md 卡（用户自己写 md 就是这个形态）。
#   · 正文 001-楔子.md 全程取 md5：走查只允许新增卡片，正文一个字节都不许动。
#
# 用法：RUN=1 PORT=9411 bash _launch_b7b.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/b7b-walk-$RUN"
LIB="/d/tmp/b7b-lib-$RUN"
PORT="${PORT:-9411}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/正文/第1卷" "$LIB/设定/客户" "$LIB/设定/同事" || exit 1

# ---- fixture ①：一章正文（全程 md5 基线；走查不许动它）----
cat > "$LIB/正文/第1卷/001-楔子.md" <<'EOF'
# 第一章 楔子

雨下了三天，镇口的青石路被泡得发亮。

他站在渡口的木棚下，看着对岸的灯一盏一盏亮起来。
EOF

# ---- fixture ②：客户卡（L2 独立卡 = frontmatter 形态）----
#   关系段里 `- [[李工]] 项目对接人` → labeled 边；正文另见 [[王供]] → weak 边（未建卡时是占位节点）
cat > "$LIB/设定/客户/张总.md" <<'EOF'
---
name: 张总
type: client
aliases: 张总、老张
tags: 甲方、决策人
summary: 甲方项目负责人，只关心里程碑和风险
---

## 张总

### 关系

- [[李工]] 项目对接人

另见[[王供]]（供应商，待建卡）。
EOF

# ---- fixture ③：同事卡（反向双链，weak 边）----
cat > "$LIB/设定/同事/李工.md" <<'EOF'
---
name: 李工
type: colleague
aliases: 小李、工程师小李
tags: 实施、我方
summary: 我方实施负责人，交付物都从他手里出
---

## 李工

负责实施，日常对[[张总]]汇报进度。
EOF

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-b7b", "name": "走查库", "path": "LIB_PATH_PLACEHOLDER", "scene": "project" }],
  "activeLibraryId": "lib-b7b",
  "lastFile": { "libraryId": "lib-b7b", "rel": "正文/第1卷/001-楔子.md" },
  "sidebarView": "tree",
  "theme": "zhi",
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
  > build-tmp/_b7b_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_b7b_walkthrough.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB"
RC=$?
echo "===== probe rc=$RC ====="

# 只杀本批进程树（绝不按镜像名全域杀）
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
