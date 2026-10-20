#!/usr/bin/env bash
# ============================================================================
# _launch_wys_pkg.sh —— WYSIWYG 真机走查（**便携版打包产物**，不是开发树）
#
# 为什么还要单独跑一遍：
#   _launch_wys.sh 起的是开发树 electron（读源码目录）。打包后 asar 内的文件清单
#   由 build.files 白名单决定 —— turndown.js / wysiwyg.js 少一条，源码测试全绿而
#   产物里 turndown 缺失 → toMarkdown 返回 null → 保存时 toast 报错、改动不入库。
#   只有拿 asar 里的那套跑一遍，才能证「打出来的包真的能 WYSIWYG 编辑」。
#
# 与 _launch_wys.sh 的唯一差别：exe 换成 dist 便携版产物，探针与 fixture 完全相同。
#   ★ 同一套断言 = 可直接对比两份输出，任何差异都是打包引入的。
#
# 用法：RUN=p1 PORT=9479 bash _launch_wys_pkg.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-p1}"
PROFILE="/d/tmp/wyspkg-$RUN"
LIB="/d/tmp/wyspkg-lib-$RUN"
PORT="${PORT:-9479}"
EXE="$ROOT/dist/Glean-便携版-3.0.0/Glean-便携版-3.0.0/Glean.exe"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH="C:/Users/admin/.workbuddy/binaries/node/workspace/node_modules"

[ -x "$EXE" ] || { echo "  [abort] 便携版 exe 不在位：$EXE" >&2; exit 3; }
if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 换一个 RUN tag" >&2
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
  "libraries": [{ "id": "lib-wys", "name": "WYS产物库", "path": "LIB_PATH_PLACEHOLDER", "scene": "write", "sceneDeclared": true }],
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

echo "  [setup] RUN=$RUN 便携版产物 fixture 就绪（$LIB）"
echo "  [exe] $EXE"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$EXE" \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_wyspkg_app.out 2>&1 &
APP_PID=$!
sleep 10

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_v31_wysiwyg.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB"
RC=$?
echo "===== probe rc=$RC ====="

taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
