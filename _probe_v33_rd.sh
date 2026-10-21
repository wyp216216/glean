#!/usr/bin/env bash
# ============================================================================
# _probe_v33_rd.sh —— V3.3 REQ #2「多类型阅读」真机行为探针
#
# 与 _probe_v32_mm.sh 同一套配方（第 8 次复用）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --remote-debugging-port 用本批专属端口 9449（9448 是 #12 脑图的，别抢）
#   · ★ 回收只杀本批进程树：谁 LISTEN 本端口就 taskkill //F //T 谁的 pid（绝不 /IM electron.exe）
#   · ★ 本脚本只跑探针，不跑任何 _check_*.js（门禁与探针不串同一条 bash：抢端口会挂死）
#   · 隔离 profile /d/tmp/v33-rd-profile + 隔离库 /d/tmp/v33-rd-lib（场景 office），绝不碰真实用户库
#
# 六条判据（规格 §4.2）：四类挂载带徽标 / 图片真解码 / docx 转换零落盘+degrade 显形 /
#   PDF 走 officeOpenExternal 未进 file:read / 老格式「另存为」明确提示 / md 回归不受影响
#
# 用法：
#   bash _probe_v33_rd.sh
#   PORT=9459 bash _probe_v33_rd.sh      # 端口被占时换一个
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
ELECTRON="$ROOT/node_modules/electron/dist/electron.exe"
PORT="${PORT:-9449}"
PROFILE="/d/tmp/v33-rd-profile"
LIBDIR="/d/tmp/v33-rd-lib"
LOG="$ROOT/build-tmp/probe_v33_rd_app.log"
APP_PID=""

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp "$PROFILE" "$LIBDIR"
[ -f "$ELECTRON" ] || { echo "electron.exe 不存在：$ELECTRON"; exit 1; }

port_busy() { netstat -ano 2>/dev/null | grep -q ":$PORT .*LISTENING"; }

kill_app() {
  # ★ 不靠 $! 回收：`env ... electron &` 拿到的可能是 env.exe 的 pid（它转手后就没进程了）。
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
    echo "✗ 端口 $PORT 已被占用（上一轮残留？）。先回收，或 PORT=9459 bash $0 换端口。"
    return 5
  fi
  local args=(. "--remote-debugging-port=$PORT"
    "--user-data-dir=$(cygpath -w "$PROFILE" 2>/dev/null || echo "$PROFILE")")
  echo "启动 app：port=$PORT  profile=isolated（$PROFILE）  临时库=$LIBDIR（场景 office）"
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

# 夹具每次由探针 node 侧重写；这里只清掉上一轮残留，避免读到脏内容
rm -f "$LIBDIR"/a.png "$LIBDIR"/b.docx "$LIBDIR"/c.pdf "$LIBDIR"/d.doc "$LIBDIR"/e.md 2>/dev/null || true

launch || exit 3
env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE node _probe_v33_rd.js \
  --port "$PORT" --bootstrap-lib --lib-path "$LIBDIR"
RC=$?
echo "[探针] 退出码 = $RC"
kill_app || true

if [ "$RC" -ne 0 ]; then
  echo "探针失败：退出码 $RC"
  exit "$RC"
fi
echo "探针全绿：六条判据（挂载 / 图片解码 / 零落盘+degrade / PDF 外开 / 老格式提示 / md 回归）均通过"
exit 0
