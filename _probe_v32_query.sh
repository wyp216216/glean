#!/usr/bin/env bash
# ============================================================================
# _probe_v32_query.sh —— v3.2 REQ-D01（#16 查询升级）一键行为探针
#
# 与 _probe_v32_c07.sh 同一套配方（第三次复用 → 建议沉淀为块 e2e-probe-electron）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --remote-debugging-port 用本批专属端口 9442（9333/9341~9441 已被既有批占用）
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID（绝不 /IM electron.exe）
#   · ★ 本脚本只跑探针，不跑任何 _check_*.js（门禁与探针不串同一条 bash：抢端口会挂死）
#   · 默认 --user-data-dir 隔离到 /d/tmp/v32-query-profile（不污染真实用户库）；
#     隔离 profile 无文档 → B/C 数据组自动 SKIP（A 组与 IPC 非法输入组仍全跑）；
#     ★ D 组（替换真写盘）不能只靠 SKIP 就算通过 → 隔离态由 --bootstrap-lib 自建临时库
#       （/d/tmp/v32-query-lib，探针结束删临时子目录），照跑真写盘验证，绝不碰真实用户库。
#     要验完整数据组设 USE_REAL_PROFILE=1（D 组直接用真实活动库 + 临时子目录，结束即删）。
#
# 用法：
#   bash _probe_v32_query.sh
#   USE_REAL_PROFILE=1 bash _probe_v32_query.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
ELECTRON="$ROOT/node_modules/electron/dist/electron.exe"
PORT="${PORT:-9442}"
PROFILE="/d/tmp/v32-query-profile"
LIBDIR="/d/tmp/v32-query-lib"           # 隔离 profile 用的临时库（D 组写盘验证的落地目录）
LOG="$ROOT/build-tmp/probe_v32_query_app.log"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
[ -f "$ELECTRON" ] || { echo "electron.exe 不存在：$ELECTRON"; exit 1; }

ARGS=(. "--remote-debugging-port=$PORT")
PROBE_ARGS=(--port "$PORT")
if [ "${USE_REAL_PROFILE:-0}" != "1" ]; then
  mkdir -p "$PROFILE"
  ARGS+=("--user-data-dir=$(cygpath -w "$PROFILE" 2>/dev/null || echo "$PROFILE")")
  # 隔离 profile 没有文档库 → D 组（替换真写盘）需要临时库：自建在 /d/tmp，绝不碰真实用户库
  PROBE_ARGS+=(--bootstrap-lib --lib-path "$LIBDIR")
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

env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE node _probe_v32_query.js "${PROBE_ARGS[@]}"
RC=$?
echo "探针退出码 = $RC"
exit $RC
