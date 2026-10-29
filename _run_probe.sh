#!/bin/bash
# ============================================================================
#  v2.19 通用真机探针启动器
#  用法：  bash _run_probe.sh <探针文件> [端口]
#          APP_ROOT=<工作树绝对路径> bash _run_probe.sh <探针文件> [端口]
#  示例：  bash _run_probe.sh _probe_v216_rail.js 9336
#          bash _run_probe.sh _probe_v219_b8.js 9336
#          APP_ROOT=D:/project/_wt-v219lit bash _run_probe.sh _probe_v219_b3.js 9339
#
#  取代旧版五份近似副本（_run_probe_v219_b1.sh / b8 / b8b / b8c / b8d）。
#  设计约束（照 team-lead 裁决 & v2.19 踩坑备案）：
#    · ★ APP_ROOT 决定从**哪棵工作树**起 app（默认主仓 /d/project/excerpt-reader）。
#      **多分支并行时必须传 APP_ROOT=<该 worktree>，否则会静默测主仓代码**——探针读的是 app
#      运行时，起错树即「绿了但不是你改的那棵树」（v2.19 lit-sweep 实证）。同理，探针文件也需
#      存在于该 APP_ROOT 根（本脚本 cd 后再校验）。
#    · 隔离 profile 由**探针名**派生：D:/tmp/v219prof-<tag>（起前 rm -rf、收尾 rm -rf）
#    · 端口可配：electron 用 --remote-debugging-port=$PORT；探针若支持 --port 则同传
#    · ★ 回收只杀本批启动的进程树：APP_PID=$! + taskkill //F //T //PID
#      **绝不** taskkill /F /IM electron.exe（会误杀用户正在用的 app）
#    · 探针 stdout 落 build-tmp/_probe.out 并 tail；脚本 rc 透传探针退出码
#    · NODE_PATH 指向 ws 依赖所在（CDP 探针需要）
#
#  说明：headless vm 探针（如 _probe_v29_view.js，纯 node:vm 不开 app）不要用本脚本，
#        直接 `node _probe_v29_view.js` 即可（本脚本会起 app，对 vm 探针是浪费）。
#
#  端口约定（避免撞车）：9336 通用默认 / 9337 A批B 真实环境 / 9338-9339 B7 独立 worktree / 9340 B线走查
# ============================================================================
set -u
# ★ APP_ROOT：从哪棵工作树起 app（默认主仓）。多分支并行时必须传，否则静默测主仓代码。
APP_ROOT="${APP_ROOT:-/d/project/excerpt-reader}"
cd "$APP_ROOT" || { echo "APP_ROOT 不可用：$APP_ROOT" >&2; exit 1; }

# ★ APP_EXE（2026-10-29 加）：验**打包产物**时用。
#   默认起 node_modules/electron/dist/electron.exe + `.`（跑源码树）——那只证明源码能跑，
#   证明不了 asar 里装对了东西（白名单漏文件 / 懒加载资源缺 / 版本串没滚，全在打包后才暴露）。
#   传 APP_EXE=<便携版目录>/Glean.exe → 直接起打包后的 exe，脱开源码树，与用户手上的包同构。
#   此时**不传 `.`**（exe 会自己吃同目录 resources/app.asar）。
APP_EXE="${APP_EXE:-}"
if [ -n "$APP_EXE" ]; then
  [ -f "$APP_EXE" ] || { echo "APP_EXE 不存在：$APP_EXE" >&2; exit 1; }
fi

PROBE="${1:-}"
PORT="${2:-9336}"

if [ -z "$PROBE" ] || [ ! -f "$PROBE" ]; then
  echo "usage: APP_ROOT=<worktree> bash _run_probe.sh <探针文件> [端口]" >&2
  echo "       （探针文件需存在于 APP_ROOT 根，例如 _probe_v216_rail.js）" >&2
  exit 2
fi

# 隔离 profile 按探针名派生：_probe_v216_rail.js -> D:/tmp/v219prof-v216_rail
#   ★ PROF_UNIQUE=1 → 追加时间戳后缀（上一轮实例没死透时握着同名 profile 的单实例锁，
#     新实例会秒退，探针 40s 连不上 CDP——2026-10-23 实测。需要隔离复现时打开）。
TAG=$(basename "$PROBE" .js)
TAG=${TAG#_probe_}
PROFILE="D:/tmp/v219prof-$TAG${PROF_UNIQUE:+-$(date +%s)}"

mkdir -p build-tmp
rm -rf "$PROFILE" 2>/dev/null
mkdir -p "$PROFILE"

export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

# 1) 起 app（隔离 profile + 端口可配）
#    可选：PROBE_INSPECT_PORT=<n> → 给**主进程**开 Node inspector。
#      ★ --inspect=<n> 必须放在 app 路径（.）之前，放后面不生效（实测）。
#      用途（v2.19 B6）：主进程侧桩掉 shell.showItemInFolder，才能在不弹资源管理器的前提下取 ok:true。
INSPECT_FLAG=""
if [ -n "${PROBE_INSPECT_PORT:-}" ]; then INSPECT_FLAG="--inspect=${PROBE_INSPECT_PORT}"; fi
if [ -n "$APP_EXE" ]; then
  # 验包路径：起打包后的 Glean.exe，工作目录设成它所在目录（便携版按 CWD 找 outputs/ 与 resources/）
  APP_BIN="$APP_EXE"
  APP_ARG=""
  APP_CWD="$(cd "$(dirname "$APP_EXE")" && pwd)"
else
  APP_BIN="$APP_ROOT/node_modules/electron/dist/electron.exe"
  APP_ARG="."
  APP_CWD="$APP_ROOT"
fi
(cd "$APP_CWD" && env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$APP_BIN" $INSPECT_FLAG $APP_ARG \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  > "$APP_ROOT/build-tmp/_probe_app.out" 2>&1) &
APP_PID=$!
sleep 9

# 2) 跑探针：stdout 落 build-tmp/_probe.out；--port/--userdata 供支持的探针读取
#    · rail/typedock 读 --port（亦认 PROBE_CDP_PORT 环境）
#    · b8 系列端口硬编码、输出认 B8_PROBE_OUT → 同指 build-tmp/_probe.out，保证产物集中
PROBE_OUT=build-tmp/_probe.out
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" B8_PROBE_OUT="$PROBE_OUT" \
  node "$PROBE" --port "$PORT" --userdata "$PROFILE" > "$PROBE_OUT" 2>&1
RC=$?
echo "===== $PROBE rc=$RC ====="
tail -60 "$PROBE_OUT" 2>/dev/null

# 3) 回收 —— 先礼后兵。
#   先礼：走 CDP 的 Browser.close，让 app 自己干净退出（连带渲染/GPU 子进程）。
#     ★ 为什么不能只靠 taskkill：`$APP_PID` 取的是 `env ... exe &` 的 PID，和 electron 真实主进程
#       未必一致 —— 实测多次静默失手，留下的 app 仍占着 --remote-debugging-port 与 --user-data-dir，
#       下一次探针就**连到上一次的实例**，读到旧 settings（2026-10-29 v351 探针连栽两次：
#       一次报「profile 未隔离 n=1」、一次报「库数不为 0」）。
#   后兵：taskkill //F //T //PID 兜底（只杀本批进程树，绝不 taskkill /F /IM electron.exe）。
node -e "
const http = require('http');
http.get('http://127.0.0.1:' + process.argv[1] + '/json/version', (r) => {
  let d = '';
  r.on('data', (c) => (d += c));
  r.on('end', () => {
    let v = null; try { v = JSON.parse(d); } catch (_) { process.exit(0); }
    if (!v || !v.webSocketDebuggerUrl) process.exit(0);
    const ws = new WebSocket(v.webSocketDebuggerUrl);
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
      setTimeout(() => process.exit(0), 900);
    });
    ws.addEventListener('error', () => process.exit(0));
    setTimeout(() => process.exit(0), 4000);
  });
}).on('error', () => process.exit(0));
" "$PORT" 2>/dev/null
sleep 1
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
# 3b) 删 profile：删不掉 = 还有进程占着 → 重试并如实告警（不再静默吞掉，否则下一次探针会连到僵尸实例）
for _i in 1 2 3 4 5; do
  rm -rf "$PROFILE" 2>/dev/null
  [ -d "$PROFILE" ] || break
  sleep 0.6
done
if [ -d "$PROFILE" ]; then
  echo "[warn] profile 未删干净（疑似仍有残留进程）：$PROFILE" >&2
fi

exit $RC
