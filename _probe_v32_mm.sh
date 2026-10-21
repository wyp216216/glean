#!/usr/bin/env bash
# ============================================================================
# _probe_v32_mm.sh —— V3.2 REQ #12「脑图编辑（退出时合并写回）」真机行为探针
#
# 与 _probe_v33_b1.sh / _probe_v32_query.sh / _probe_v33_a1.sh 同一套配方
# （第 7 次复用 → `e2e-probe-electron` 块的候选一直在册，本次仍是单阶段版本：
#  本需求的持久化证明不靠「关进程重开」，而靠**直接读磁盘文件**——写回是整篇写，节点读写一次可见）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --remote-debugging-port 用本批专属端口 9448（9447 是 B1-4 的，别抢）
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID（绝不 /IM electron.exe）
#   · ★ 本脚本只跑探针，不跑任何 _check_*.js（门禁与探针不串同一条 bash：抢端口会挂死）
#   · 隔离 profile /d/tmp/v32-mm-profile + 隔离库 /d/tmp/v32-mm-lib，绝不碰真实用户库
#
# 四条硬判据（规格 §4.2）：写回只动目标行 / MTIME_CHANGED 不写 / 切文档不串写 / 定位不到行拒写
#
# 用法：
#   bash _probe_v32_mm.sh
#   PORT=9458 bash _probe_v32_mm.sh      # 端口被占时换一个
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
ELECTRON="$ROOT/node_modules/electron/dist/electron.exe"
PORT="${PORT:-9448}"
PROFILE="/d/tmp/v32-mm-profile"
LIBDIR="/d/tmp/v32-mm-lib"
LOG="$ROOT/build-tmp/probe_v32_mm_app.log"
APP_PID=""

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp "$PROFILE" "$LIBDIR"
[ -f "$ELECTRON" ] || { echo "electron.exe 不存在：$ELECTRON"; exit 1; }

port_busy() { netstat -ano 2>/dev/null | grep -q ":$PORT .*LISTENING"; }

kill_app() {
  # ★ 不靠 $! 回收：`env ... electron &` 拿到的可能是 env.exe 的 pid（它转手后就没进程了），
  #   taskkill 打空 → electron 还活着、端口还听着，下次启动直接失败（B1-4 实测踩到）。
  #   改为「谁在 LISTEN 这个端口就杀谁的进程树」——端口本批专属，不会误伤别的 app。
  local p
  for p in $(netstat -ano 2>/dev/null | grep ":$PORT .*LISTENING" | awk '{print $NF}' | sort -u); do
    echo "回收监听 $PORT 的进程树 pid=$p"
    taskkill //F //T //PID "$p" > /dev/null 2>&1 || true
  done
  if [ -n "${APP_PID:-}" ]; then
    taskkill //F //T //PID "$APP_PID" > /dev/null 2>&1 || true
    APP_PID=""
  fi
  for _ in $(seq 1 80); do
    port_busy || { sleep 0.5; return 0; }
    sleep 0.25
  done
  echo "✗ 端口 $PORT 20s 内未释放"
  return 1
}
trap kill_app EXIT INT TERM

launch() {
  if port_busy; then
    echo "✗ 端口 $PORT 已被占用（上一轮残留？）。先回收，或 PORT=9458 bash $0 换端口。"
    return 5
  fi
  local args=(. "--remote-debugging-port=$PORT"
    "--user-data-dir=$(cygpath -w "$PROFILE" 2>/dev/null || echo "$PROFILE")")
  echo "启动 app：port=$PORT  profile=isolated（$PROFILE）  临时库=$LIBDIR"
  env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS "$ELECTRON" "${args[@]}" >> "$LOG" 2>&1 &
  APP_PID=$!
  local i
  for i in $(seq 1 80); do
    if curl -s --max-time 2 "http://127.0.0.1:$PORT/json/list" | grep -q '"type": "page"'; then
      echo "CDP 就绪（第 ${i} 次探测）"
      return 0
    fi
    sleep 0.5
    if [ "$i" = "80" ]; then
      echo "CDP 40s 内未就绪，见 $LOG"
      tail -20 "$LOG" 2>/dev/null
      return 3
    fi
  done
}

# 夹具每次重写（探针自己会在 node 侧写，这里只清掉上一轮残留，避免读到脏内容）
rm -f "$LIBDIR"/A-*.md "$LIBDIR"/B-*.md 2>/dev/null || true

launch || exit 3
env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE node _probe_v32_mm.js \
  --port "$PORT" --bootstrap-lib --lib-path "$LIBDIR"
RC=$?
echo "[探针] 退出码 = $RC"
kill_app || true

if [ "$RC" -ne 0 ]; then
  echo "探针失败：退出码 $RC"
  exit "$RC"
fi
echo "探针全绿：四条硬判据（写回 / 冲突 / 切文档 / 拒写）均通过"
exit 0
