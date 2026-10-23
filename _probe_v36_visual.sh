#!/usr/bin/env bash
# ============================================================================
# _probe_v36_visual.sh —— V3.6 视觉改版真机探针一键启动（开发态 electron）
#
# 配方来源：_run_probe.sh（开发态启动 + 隔离 profile + 进程树回收）
#         + _probe_v350_newfeat.sh（settings.json 预置库，renderer 首启有库可挂）。
#   不直接用 _run_probe.sh 的原因：R3 满幅 / R4 往返都需要「库里有一篇 md 且点开」，
#   通用启动器不预置库 → readerClean 判据（!!currentRel）永远 false。
#
# 覆盖（判据来源 = 设计风格方案 §3/§4/§5 + 批 2/批 3 实现锚）：
#   A  R5 静态：两处 .win-controls 各 3 钮 + aria-label + preload 显式暴露
#   B  R5 行为：最小化/最大化还原真触发（CDP Browser.getWindowBounds 判 windowState）、
#      双击顶栏最大化、body.win-maximized 图标态联动、tl-max title 切换
#   C  R3 满幅：点开文档自动 body.reader-clean；悬停热区 zen-bar+红绿灯浮现；
#      Esc 退出；同会话再开文档不再自动满幅；设置关掉后永久不挂（真设置壳操作）
#   D  R4 Ctrl+E：preview→edit→preview 二值往返；三段钮直达 markdown；
#      markdown→preview→markdown（modeLastWritable 记忆生效）
#   E  R5 关闭 guardDirty：脏文档点红钮 → 确认弹层拦截、窗口不关；取消后存活
#      （真关窗会让 CDP 断链，故只验拦截路径——主进程 win:close 直关由门禁钉）
#
# 用法：bash _probe_v36_visual.sh [端口]   （默认 9452）
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
cd "$ROOT" || exit 1
PORT="${1:-9452}"
PROFILE="D:/tmp/v219prof-v36_visual-$(date +%s)"
LOG="$ROOT/build-tmp/_probe_v36_app.out"

mkdir -p build-tmp "$PROFILE"
rm -rf "$PROFILE" 2>/dev/null; mkdir -p "$PROFILE"

# 预置库（隔离 profile 的 settings.json 只写 libraries / activeLibraryId / 视图默认）
LIB="D:/tmp/v36-visual-lib-$(date +%s)"
LIBWIN=$(echo "$LIB" | sed 's|^D:/|D:\\\\|; s|/|\\\\|g')
mkdir -p "$LIB"
printf '# 满幅探针文档\n\n正文第一段。\n\n正文第二段。\n' > "$LIB/满幅探针.md"
printf -- '---\ntype: note\n---\n\n# 笔记探针文档\n\n笔记正文。\n' > "$LIB/笔记探针.md"
node -e "const fs=require('fs');fs.writeFileSync(process.argv[1],JSON.stringify({libraries:[{id:'lib-p',name:'V36探针库',path:process.argv[2]}],activeLibraryId:'lib-p',sidebarView:'list',previewCleanAuto:true},null,2))" \
  "$PROFILE/settings.json" "$LIB"

echo "启动开发态 electron（隔离 profile：$PROFILE）"
# ★ 端口占用闸：若该端口已有监听者（上一轮实例没死透），本轮 electron 绑不上调试端口，
#   探针会连到**旧实例**（旧内存态 → 断言全乱，2026-10-23 实测：僵尸实例让 D 段全假红）。
if netstat -ano | grep -q ":$PORT .*LISTENING"; then
  echo "✗ 端口 $PORT 已被占用（残留实例未死透）。先杀：netstat -ano | grep $PORT 找 PID 后 taskkill //F //T //PID <pid>"
  netstat -ano | grep ":$PORT" | head -3
  exit 4
fi
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  > "$LOG" 2>&1 &
APP_PID=$!
cleanup() {
  # ★ MSYS 的 $! 不是 Windows PID（env 包一层后更不等）→ taskkill //PID $APP_PID 杀不中（本脚本
  #   首轮实测连杀 3 轮全空）。真实 PID 以「本实例独占的 CDP 端口属主」定位（netstat 最后一列），
  #   //T 连子进程（gpu/renderer/network）一起收；$APP_PID 兜底再补一刀。
  local WPID
  WPID=$(netstat -ano | grep ":$PORT" | grep LISTENING | awk '{print $NF}' | head -1)
  if [ -n "${WPID:-}" ]; then taskkill //F //T //PID "$WPID" > /dev/null 2>&1 || true; fi
  taskkill //F //T //PID "$APP_PID" > /dev/null 2>&1 || true
  rm -rf "$PROFILE" 2>/dev/null
}
trap cleanup EXIT INT TERM

for i in $(seq 1 160); do
  if curl -s --max-time 2 "http://127.0.0.1:$PORT/json/list" | grep -q '"type": "page"'; then
    echo "CDP 就绪（第 ${i} 次探测）"
    break
  fi
  sleep 0.5
  if [ "$i" = "160" ]; then echo "CDP 80s 内未就绪，见 $LOG"; tail -20 "$LOG" 2>/dev/null; exit 3; fi
done

PROBE_OUT="$ROOT/build-tmp/_probe_v36.out"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node "$ROOT/_probe_v36_visual.js" --port "$PORT" > "$PROBE_OUT" 2>&1
RC=$?
echo "===== _probe_v36_visual.js rc=$RC ====="
cat "$PROBE_OUT"
exit $RC
