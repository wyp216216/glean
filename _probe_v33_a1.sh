#!/usr/bin/env bash
# ============================================================================
# _probe_v33_a1.sh —— v3.3 REQ #1（编辑态编辑区默认占满主界面）真机行为探针
#
# 与 _probe_v32_query.sh / _probe_v320_pkg.sh 同一套配方（第 5 次复用 → 沉淀块
# e2e-probe-electron 的候选已登记三次，本次仍是同一套：绝对路径 electron + 隔离
# user-data-dir + 专属端口 + 只杀本进程树）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --remote-debugging-port 用本批专属端口 9446（9333 / 9341~9442 / 9445 已被既有批占用）
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID（绝不 /IM electron.exe）
#   · ★ 本脚本只跑探针，不跑任何 _check_*.js（门禁与探针不串同一条 bash：抢端口会挂死）
#   · 默认 --user-data-dir 隔离到 /d/tmp/v33-a1-profile（不污染真实用户库）；
#     隔离 profile 无文档库 → 探针用 --bootstrap-lib 在 /d/tmp/v33-a1-lib 自建临时库 +
#     一篇单行 seed.md（min-height 塌陷问题必须在「内容只有一行」时验），绝不碰真实用户库。
#
# 用法：
#   bash _probe_v33_a1.sh
#   PORT=9456 bash _probe_v33_a1.sh      # 端口被占时换一个
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
ELECTRON="$ROOT/node_modules/electron/dist/electron.exe"
PORT="${PORT:-9446}"
PROFILE="/d/tmp/v33-a1-profile"
LIBDIR="/d/tmp/v33-a1-lib"              # 隔离 profile 用的临时库（seed.md 落这里，结束即删库内子目录）
LOG="$ROOT/build-tmp/probe_v33_a1_app.log"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
[ -f "$ELECTRON" ] || { echo "electron.exe 不存在：$ELECTRON"; exit 1; }

# 端口占用前置检查：被占也不静默飘到别的端口（否则 CDP 连的是上一个残留实例，断言验错对象）
if netstat -ano 2>/dev/null | grep -q ":$PORT .*LISTENING"; then
  echo "✗ 端口 $PORT 已被占用（可能是上一轮残留实例）。请先回收，或 PORT=9456 bash $0 换端口。"
  exit 5
fi

ARGS=(. "--remote-debugging-port=$PORT")
PROBE_ARGS=(--port "$PORT")

mkdir -p "$PROFILE"
ARGS+=("--user-data-dir=$(cygpath -w "$PROFILE" 2>/dev/null || echo "$PROFILE")")
PROBE_ARGS+=(--bootstrap-lib --lib-path "$LIBDIR")

echo "启动 app：port=$PORT  profile=isolated（$PROFILE）  临时库=$LIBDIR"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS "$ELECTRON" "${ARGS[@]}" > "$LOG" 2>&1 &
APP_PID=$!
cleanup() {
  echo "回收进程树 pid=$APP_PID"
  taskkill //F //T //PID "$APP_PID" > /dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

# 等 CDP 就绪（最多 40s）
for i in $(seq 1 80); do
  if curl -s --max-time 2 "http://127.0.0.1:$PORT/json/list" | grep -q '"type": "page"'; then
    echo "CDP 就绪（第 ${i} 次探测）"
    break
  fi
  sleep 0.5
  if [ "$i" = "80" ]; then echo "CDP 40s 内未就绪，见 $LOG"; tail -20 "$LOG" 2>/dev/null; exit 3; fi
done

env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE node _probe_v33_a1.js "${PROBE_ARGS[@]}"
RC=$?
echo "探针退出码 = $RC"
exit $RC
