#!/usr/bin/env bash
# ============================================================================
# _probe_v32_c07.sh —— v3.2 REQ #19(+#14) 一键行为探针（rail 渲染集 + studio 主区接管）
#
# 设计约束（照本仓既有 launch 配方）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --remote-debugging-port 用本批专属端口 9441（9333/9341~9431 已被既有批占用）
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID（绝不 /IM electron.exe）
#   · ★ 本脚本只跑探针，不跑任何 _check_*.js（门禁与探针不串同一条 bash：抢端口会挂死）
#   · 默认 --user-data-dir 隔离到 /d/tmp/v32-c07-profile（不污染真实用户库）；
#     隔离 profile 里没有文档 → 探针 D/E 两组自动 SKIP，A/B/C 仍全跑。
#     要验 D/E（已打开文档时点 studio 切主区）设 USE_REAL_PROFILE=1，用真实 profile 跑。
#
# 用法：
#   bash _probe_v32_c07.sh                 # 隔离 profile（A/B/C）
#   USE_REAL_PROFILE=1 bash _probe_v32_c07.sh   # 真实 profile（A~E 全跑）
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
ELECTRON="$ROOT/node_modules/electron/dist/electron.exe"
PORT="${PORT:-9441}"
PROFILE="/d/tmp/v32-c07-profile"
LOG="$ROOT/build-tmp/probe_v32_c07_app.log"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
[ -f "$ELECTRON" ] || { echo "electron.exe 不存在：$ELECTRON"; exit 1; }

ARGS=(. "--remote-debugging-port=$PORT")
if [ "${USE_REAL_PROFILE:-0}" != "1" ]; then
  mkdir -p "$PROFILE"
  ARGS+=("--user-data-dir=$(cygpath -w "$PROFILE" 2>/dev/null || echo "$PROFILE")")
fi

echo "启动 app：port=$PORT profile=${USE_REAL_PROFILE:+real}${USE_REAL_PROFILE:-isolated}"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS "$ELECTRON" "${ARGS[@]}" > "$LOG" 2>&1 &
APP_PID=$!
cleanup() {
  echo "回收进程树 pid=$APP_PID"
  taskkill //F //T //PID "$APP_PID" > /dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

# 等 CDP 就绪（最多 30s）
for i in $(seq 1 60); do
  if curl -s --max-time 2 "http://127.0.0.1:$PORT/json/list" | grep -q '"type": "page"'; then
    echo "CDP 就绪（第 ${i} 次探测）"
    break
  fi
  sleep 0.5
  if [ "$i" = "60" ]; then echo "CDP 30s 内未就绪，见 $LOG"; exit 3; fi
done

env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE node _probe_v32_c07.js --port "$PORT"
RC=$?
echo "探针退出码 = $RC"
exit $RC
