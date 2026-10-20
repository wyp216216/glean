#!/usr/bin/env bash
# ============================================================================
# _launch_wys.sh —— v3.1 REQ #7「预览即编辑」真机走查启动器
#
# 设计约束（照 _launch_s10.sh 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F /IM electron.exe
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ 每次走查用新 RUN tag（RUN=2/3…）开全新库与 profile，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：…9451（S10）/ 9461（S10 第二轮）/ **9471（本批）**
#   · ★ 末尾三个开关不是可选项：CDP 下 visibilityState='hidden' → Chromium 暂停 rAF
#
# fixture 设计要点（每一处都为一条断言服务）：
#   · mode=markdown：起点是 CM 双栏，进编辑档才看得出"角色互换"；
#   · 正文/往返.md 同时含：一级标题（DOM 里有 h1）、段落（打字落点）、
#     行内公式 + 块公式（验 KaTeX 原始载荷往返）、mermaid 围栏（验 data-mmd-src）、
#     ```js 代码块（验语言标记 + 缩进不被洗）；
#   · reducedMotion=true：不跟动画赛跑，toast 即时可见。
#
# 用法：RUN=1 PORT=9471 bash _launch_wys.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/wys-$RUN"
LIB="/d/tmp/wys-lib-$RUN"
PORT="${PORT:-9471}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
# ★ node 22+ 内置全局 WebSocket，探针工具箱不需要 ws 包（NODE_PATH 只为兜底）
export NODE_PATH="C:/Users/admin/.workbuddy/binaries/node/workspace/node_modules"

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/正文" || exit 1

cat > "$LIB/正文/往返.md" <<'MDEOF'
# 往返测试稿

这一段是用来验证所见即所得回写的。原始句子到此为止。

行内公式 $E = mc^2$ 夹在段落里，块公式在下面：

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$

图源如下：

```mermaid
graph TD
  A[进入编辑档] --> B[改字]
  B --> C[保存]
```

代码块：

```js
function add(a, b) {
  return a + b;
}
```

最后一段收尾。
MDEOF

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-wys", "name": "WYS走查库", "path": "LIB_PATH_PLACEHOLDER", "scene": "write", "sceneDeclared": true }],
  "activeLibraryId": "lib-wys",
  "lastFile": { "libraryId": "lib-wys", "rel": "正文/往返.md" },
  "sidebarView": "tree",
  "sideTab": "docs",
  "theme": "zhi",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "markdown",
  "reducedMotion": true
}
EOF
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"

echo "  [setup] RUN=$RUN fixture 就绪（$LIB/正文/往返.md；mode=markdown 起点）"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_wys_app.out 2>&1 &
APP_PID=$!
sleep 9

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_v31_wysiwyg.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB"
RC=$?
echo "===== probe rc=$RC ====="

# 只杀本批进程树（绝不按镜像名全域杀）
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
