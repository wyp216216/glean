#!/usr/bin/env bash
# ============================================================================
# _launch_office3000a7.sh —— 批 8 收口 §5：**打包产物** Office 全链路验收启动器
#
# 与 _launch_b8d.sh 的唯一区别（也是本脚本存在的理由）：
#   走的是 build-tmp/pkg3000a7 里**装配好的 Glean.exe**（180MB，asar 内全是白名单产物），
#   不是 node_modules/electron/dist/electron.exe 跑仓库 `.`。
#   批 8d 那次 clipboard 事故（office 模块从批 5 起真机从未挂载）在 dev 模式下同样暴露，
#   但只有打包产物能证明「白名单 / asar / preload / diag 串」这一整串在最终分发形态下成立。
#
# 设计约束（照批 6a~8d 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 exe 被当 node 跑）
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘；**不碰 %APPDATA%\Glean**
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不**按镜像名全域杀
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ PORT 不撞既用：9333 / 9341·9351·9371 / 9381·9384 / 9393 / 9401 / 9411
#     / 9421 / 9431（8b）/ 9441（8c）/ 9451（8d）/ **9461（本批）**
#   · ★ 末尾三个开关不是可选项：CDP 下 visibilityState='hidden' → Chromium 暂停 rAF
#
# fixture 设计要点（每一处都为一条断言服务）：
#   · settings.json 里 scene=office → officeOn=true（否则五条通道全返 OFFICE_OFF）
#   · `笔记/验收.md`：`#` + 两个 `##` → 导出 pptx 必是 3 页，且能验「一页一个 `##`」
#   · 复制的 min.docx / min.xlsx / min.pptx 落在库外的 fixtures 目录，只读不改
#
# 用法：RUN=1 PORT=9461 bash _launch_office3000a7.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/o3000a7-prof-$RUN"
LIB="/d/tmp/o3000a7-lib-$RUN"
PORT="${PORT:-9461}"
EXE="$ROOT/build-tmp/pkg3000a7/Glean-便携版-3.0.0-alpha.7/Glean.exe"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

[ -f "$EXE" ] || { echo "  [abort] 打包产物不存在：$EXE（先跑 _pkg3000a7.py）" >&2; exit 2; }
if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/笔记" "$LIB/导入" || exit 1

# ---- fixture：一份 3 页的 md（导出 pptx 用） ----
cat > "$LIB/笔记/验收.md" <<'EOF'
# 打包验收

封面正文一段。

## 导入链路

- docx / xlsx / pptx 三种各导一次
- 产物必须是库内可读的 md

## 导出链路

- docx / xlsx / pptx 三种各导一次
- 产物必须真在磁盘上，且能被 parsePptx 读回
EOF

# ---- 一份最小 PDF（只为 office:openExternal 的「路径存在」判据；不真去打开它） ----
printf '%%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%%%EOF\n' > "$LIB/笔记/样张.pdf"

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-o3000a7", "name": "验收库", "path": "LIB_PATH_PLACEHOLDER", "scene": "office" }],
  "activeLibraryId": "lib-o3000a7",
  "lastFile": { "libraryId": "lib-o3000a7", "rel": "笔记/验收.md" },
  "sidebarView": "tree",
  "tab": "docs",
  "theme": "zhi",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "edit",
  "reducedMotion": true
}
EOF
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"

echo "  [setup] RUN=$RUN 打包产物 = ${EXE#$ROOT/}"
echo "  [setup] profile=$PROFILE  lib=$LIB"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$EXE" --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_o3000a7_app.out 2>&1 &
APP_PID=$!
sleep 12

env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_office3000a7.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB" --exe "$EXE" --libid lib-o3000a7
RC=$?
echo "===== probe rc=$RC ====="

# 只杀本批进程树（绝不按镜像名全域杀）
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
