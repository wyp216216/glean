#!/usr/bin/env bash
# ============================================================================
# _launch_plusmenu.sh —— v3.1 批次五 REQ #13「agents/skills/内置工具/MCP 调用菜单」
#                        真机走查启动器
#
# 设计约束（照 _launch_cards3d.sh / _launch_askbox.sh 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F //IM electron.exe
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ 每次走查用新 RUN tag，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：9471（#7 WYS）/ 9481（#12 工作台）/ 9491（#16）/ 9501（#17）/ **9505（本批）**
#
# fixture 设计要点（每一处都为一条断言服务）：
#   · glean-ai/agents/ 造 2 个专家、glean-ai/skills/ 造 2 个技能
#     → 探针第 2/3 段才有东西可点；否则只能验「空态文案」，等于没验到菜单转真源的链路。
#     frontmatter 只认 name/description/displayName/skills/maxTurns（ai/agents.js 的契约），
#     多写字段会撞契约，故只写这几个。
#   · aiPaneState=expanded + aiPaneSide=right：＋ 按钮是 expanded 才渲染的那份输入行按钮。
#   · theme=zhi（浅色，用户明确不喜欢暗色）；reducedMotion=false（本批不验动效闸，别混变量）。
#
# 用法：RUN=1 PORT=9505 bash _launch_plusmenu.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/pm-$RUN"
LIB="/d/tmp/pm-lib-$RUN"
PORT="${PORT:-9505}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH="C:/Users/admin/.workbuddy/binaries/node/workspace/node_modules"

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/正文" "$LIB/glean-ai/agents" "$LIB/glean-ai/skills/续写助手" "$LIB/glean-ai/skills/校对助手" || exit 1

cat > "$LIB/正文/长文.md" <<'EOF'
# 长文 · 调用菜单走查用

沈砚从青锋崖上下来的时候，天刚擦黑。崖下的溪水声比往常更响一些。
EOF

# 专家 1
cat > "$LIB/glean-ai/agents/shixiong.md" <<'EOF'
---
name: shixiong
displayName: 师兄
description: 毒舌但靠谱的老编辑，专挑逻辑漏洞
---
你是一位毒舌但靠谱的老编辑。开口先说问题，别绕弯。
EOF

# 专家 2
cat > "$LIB/glean-ai/agents/tongxue.md" <<'EOF'
---
name: tongxue
displayName: 同窗
description: 温和的共读伙伴，善于提问
---
你是一位温和的共读伙伴，多用提问帮作者想清楚。
EOF

# 技能 1
cat > "$LIB/glean-ai/skills/续写助手/SKILL.md" <<'EOF'
---
name: 续写助手
description: 按前文语调续写下一段
---
# 续写助手
按前文语调续写一段，不改人称、不改时态。
EOF

# 技能 2
cat > "$LIB/glean-ai/skills/校对助手/SKILL.md" <<'EOF'
---
name: 校对助手
description: 查错别字与标点
---
# 校对助手
逐句查错别字与标点，只列问题不改写。
EOF

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-pm", "name": "调用菜单库", "path": "LIB_PATH_PLACEHOLDER", "scene": "write", "sceneDeclared": true }],
  "activeLibraryId": "lib-pm",
  "lastFile": { "libraryId": "lib-pm", "rel": "正文/长文.md" },
  "sidebarView": "studio",
  "sideTab": "docs",
  "theme": "zhi",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "edit",
  "aiPaneState": "expanded",
  "aiPaneSide": "right",
  "aiPaneW": 380,
  "reducedMotion": false,
  "aiAgent": ""
}
EOF
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"

echo "  [setup] RUN=$RUN fixture 就绪（专家 2 / 技能 2）"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_pm_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_v31_plusmenu.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB" 2>&1 | tee build-tmp/_pm_probe.log
RC=$?
echo "===== probe rc=$RC ====="

taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
