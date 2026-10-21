#!/usr/bin/env bash
# ============================================================================
# _probe_v33_b1.sh —— v3.3 REQ #15 B1（任务工作台）真机行为探针
#
# 与 _probe_v33_a1.sh / _probe_v32_query.sh / _probe_v320_pkg.sh 同一套配方
# （第 6 次复用 → e2e-probe-electron 块的候选早已登记，本次抽两次启动同一 profile
#  的变体：同一个隔离 user-data-dir 先后起两次 app，中间只杀进程树）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --remote-debugging-port 用本批专属端口 9447（9446 是 REQ #1 的，别抢）
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID（绝不 /IM electron.exe）
#   · ★ 本脚本只跑探针，不跑任何 _check_*.js（门禁与探针不串同一条 bash：抢端口会挂死）
#   · 隔离 profile /d/tmp/v33-b1-profile + 隔离库 /d/tmp/v33-b1-lib，绝不碰真实用户库
#
# ★ 为什么必须两阶段（B1-4 的核心判据）：持久化只有**关掉进程再开**才验得出来。
#   阶段 a：建任务（UI 新建 + 补定时计划）→ 勾选 → 四档断言 → 杀进程
#   阶段 b：同 profile 再起 → 任务仍在（SQLite 真落盘）→ 统计一致 → 删除 → 归零
#
# 用法：
#   bash _probe_v33_b1.sh
#   PORT=9457 bash _probe_v33_b1.sh      # 端口被占时换一个
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
ELECTRON="$ROOT/node_modules/electron/dist/electron.exe"
PORT="${PORT:-9447}"
PROFILE="/d/tmp/v33-b1-profile"
LIBDIR="/d/tmp/v33-b1-lib"              # 隔离 profile 用的临时库（探针自建，结束即删库内子目录）
LOG="$ROOT/build-tmp/probe_v33_b1_app.log"
APP_PID=""

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp "$PROFILE" "$LIBDIR"
[ -f "$ELECTRON" ] || { echo "electron.exe 不存在：$ELECTRON"; exit 1; }

port_busy() { netstat -ano 2>/dev/null | grep -q ":$PORT .*LISTENING"; }

kill_app() {
  # ★ 不靠 $! 回收：`env ... electron &` 拿到的可能是 env.exe 的 pid（它 exec/转手后就没进程了），
  #   taskkill 打空 → electron 还活着、端口还听着，第二次启动会直接失败（本轮实测踩到）。
  #   改为「谁在 LISTEN 这个端口就杀谁的进程树」——端口是本批专属，不会误伤别的 app。
  local p
  for p in $(netstat -ano 2>/dev/null | grep ":$PORT .*LISTENING" | awk '{print $NF}' | sort -u); do
    echo "回收监听 $PORT 的进程树 pid=$p"
    taskkill //F //T //PID "$p" > /dev/null 2>&1 || true
  done
  if [ -n "${APP_PID:-}" ]; then
    taskkill //F //T //PID "$APP_PID" > /dev/null 2>&1 || true
    APP_PID=""
  fi
  # 等端口真的释放（否则第二次启动会因端口占用静默飘号，CDP 连到上一个实例 = 假绿）
  for _ in $(seq 1 80); do
    port_busy || { sleep 0.5; return 0; }
    sleep 0.25
  done
  echo "✗ 端口 $PORT 20s 内未释放"
  return 1
}
trap kill_app EXIT INT TERM

# 起 app 并等 CDP 就绪（最多 40s）
launch() {
  local tag="$1"
  if port_busy; then
    echo "✗ 端口 $PORT 已被占用（上一轮残留？）。先回收，或 PORT=9457 bash $0 换端口。"
    return 5
  fi
  local args=(. "--remote-debugging-port=$PORT"
    "--user-data-dir=$(cygpath -w "$PROFILE" 2>/dev/null || echo "$PROFILE")")
  echo "[$tag] 启动 app：port=$PORT  profile=isolated（$PROFILE）  临时库=$LIBDIR"
  env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS "$ELECTRON" "${args[@]}" >> "$LOG" 2>&1 &
  APP_PID=$!
  for i in $(seq 1 80); do
    if curl -s --max-time 2 "http://127.0.0.1:$PORT/json/list" | grep -q '"type": "page"'; then
      echo "[$tag] CDP 就绪（第 ${i} 次探测）"
      return 0
    fi
    sleep 0.5
    if [ "$i" = "80" ]; then
      echo "[$tag] CDP 40s 内未就绪，见 $LOG"
      tail -20 "$LOG" 2>/dev/null
      return 3
    fi
  done
}

RC1=0; RC2=0
echo "===== 阶段 a：建任务 / 勾选 / 四档 ====="
launch a || exit 3
env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE node _probe_v33_b1.js \
  --port "$PORT" --phase a --bootstrap-lib --lib-path "$LIBDIR"
RC1=$?
echo "[阶段 a] 退出码 = $RC1"
kill_app || true

echo
echo "===== 阶段 b：重开验持久化 / 删除 / 统计归零 ====="
launch b || exit 3
env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE node _probe_v33_b1.js --port "$PORT" --phase b
RC2=$?
echo "[阶段 b] 退出码 = $RC2"
kill_app || true

echo
if [ "$RC1" -ne 0 ]; then
  echo "探针失败：阶段 a 退出码 $RC1"
  exit "$RC1"
fi
if [ "$RC2" -ne 0 ]; then
  echo "探针失败：阶段 b 退出码 $RC2"
  exit "$RC2"
fi
echo "探针全绿：阶段 a + b 均 0"
exit 0
