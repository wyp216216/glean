#!/usr/bin/env bash
# ============================================================================
# _probe_v36_brand.sh —— V3.6 批3 整改（小沈 §3 修3）brand 字号真机验证
#
# 问题：.brand 字号 13px，设计风格方案 §2.3 声明 var(--fs-title)（15px）。
# 验法：真机把 .brand 临时注入 var(--fs-title)，量五个硬指标——
#   ① 顶栏横向溢出（scrollWidth vs clientWidth）
#   ② brand 垂直容内（不裁切）
#   ③ brand 不压左侧红绿灯三钮
#   ④ brand 不压右侧文档数徽标
#   ⑤ 顶栏高度增量（行高变化引起的布局位移幅度）
# 全过 → styles.css 改 font-size: var(--fs-title)；任一红 → 设计方案补落地偏差记录。
#
# 用法：bash _probe_v36_brand.sh [端口]   （默认 9457）
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
cd "$ROOT" || exit 1
PORT="${1:-9457}"
PROFILE="D:/tmp/v219prof-v36_brand-$(date +%s)"
LOG="$ROOT/build-tmp/_probe_v36_brand_app.out"

mkdir -p build-tmp
rm -rf "$PROFILE" 2>/dev/null; mkdir -p "$PROFILE"

if netstat -ano | grep -q ":$PORT .*LISTENING"; then
  echo "✗ 端口 $PORT 已被占用（残留实例未死透）。先 taskkill //F //T //PID <pid>"
  netstat -ano | grep ":$PORT" | head -3
  exit 4
fi
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  > "$LOG" 2>&1 &
APP_PID=$!
cleanup() {
  # MSYS $! 不是 Windows PID → 以 CDP 端口属主定位真实进程树（同 _probe_v36_visual.sh 口径）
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

PROBE_OUT="$ROOT/build-tmp/_probe_v36_brand.out"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node "$ROOT/_probe_v36_brand.js" --port "$PORT" > "$PROBE_OUT" 2>&1
RC=$?
echo "===== _probe_v36_brand.js rc=$RC ====="
cat "$PROBE_OUT"
exit $RC
