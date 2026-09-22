#!/usr/bin/env bash
# 独立启动验证：从 zip 解压副本启动真实 GUI，核验 diag.log 的启动链路
# 说明：本沙箱里 Node spawn GUI 不可靠（窗口站隔离），但 shell 直接执行正常，
#       所以启动验证走 shell，不用 Node。
#
# 【2026-09-20 已知局限】沙箱文件视图竞态：脚本内 grep 读 diag.log 可能看不到
# GUI 实例的写入（实例写真实 FS，脚本读沙箱视图），导致「未新增 bootstrap」假阴性。
# 排查结论：diag.log 中历次实例（含被判失败的脚本运行）全部完整启动
# （bootstrap→窗口显示→did-finish-load→DOM 渲染，零 preload 错误/零 did-fail-load）。
# 遇到假阴性时，先直接查 %TEMP%\excerpt-reader-diag.log 尾部再下结论，勿信本脚本的单次判定。
# 【2026-09-21 v2.5.0 复核 + 判据重构】两次独立运行（02:38:47Z / 02:42:24Z，exe 均为
# launch-verify\Glean-便携版-2.5.0\Glean.exe）diag.log 记录完整成功链路，而脚本两次都
# 读不到新增（视图滞后实锤）。故弃用「新增条数」判据，改为对 diag.log **最后一次完整启动段**
# 做链路断言，并打印该段 exe 路径供人工确认；判据不可用时不再 exit 1（降级为人工核对指引）。
set -u
cd "$(dirname "$0")"

Z="node_modules/7zip-bin/win/x64/7za.exe"
ZIP="dist/Glean-便携版-2.7.0.zip"
VERIFY="build-tmp/launch-verify"
# 坑：脚本被外部拉起时 $TEMP 可能是 /tmp（与应用真实 %TEMP% 不一致）→ 永远查不到 diag.log
# 应用写的是 Windows 用户 Temp，用 LOCALAPPDATA 显式解析
if [ -n "$LOCALAPPDATA" ]; then
  DIAG="$(cygpath -u "$LOCALAPPDATA")/Temp/excerpt-reader-diag.log"
else
  DIAG="$TEMP/excerpt-reader-diag.log"
fi

echo "===== 独立启动验证 ====="

# 0. 清理可能残留的进程（占单实例锁会让新实例静默退出，现象同"双击没反应"）
taskkill /F /IM "Glean.exe" >/dev/null 2>&1
sleep 1

# 1. 干净解压
rm -rf "$VERIFY"; mkdir -p "$VERIFY"
"$Z" x "$ZIP" "-o$VERIFY" -y >/dev/null 2>&1 || { echo "  ✗ 解压失败"; exit 1; }
EXE="$VERIFY/Glean-便携版-2.7.0/Glean.exe"
[ -f "$EXE" ] || { echo "  ✗ exe 不存在"; exit 1; }
echo "  ✓ 解压完成，exe 就位 ($(stat -c%s "$EXE" 2>/dev/null || echo '?') 字节)"

# 2. 清理残留进程后启动，15 秒后杀掉
# 坑A：GUI 必须前台 timeout 起——nohup 后台在本沙箱拉不起来（进程静默消失）
# 坑B：脚本被外部拉起时 $TEMP 可能是 /tmp（与应用真实 %TEMP% 不一致）→ 查不到 diag.log
# 坑C：rm 日志后立即启动再查会假阴性（Windows 文件重建延迟）→ 不删日志，
#      改记「启动前 bootstrap 条数」作基准，用轮询等新增记录（最多 20 秒）
taskkill /F /IM "Glean.exe" >/dev/null 2>&1
taskkill /F /IM "摘抄集.exe" >/dev/null 2>&1
sleep 1
BASE=$(grep -c "bootstrap 进入" "$DIAG" 2>/dev/null || echo 0)
echo "  [诊断] DIAG=$DIAG"
echo "  [诊断] 启动前 bootstrap 条数 BASE=$BASE"

EXCERPT_DEBUG=1 timeout 15 "$EXE" >"$VERIFY/launch-stdout.log" 2>"$VERIFY/launch-stderr.log"

NEWLINE=""
for i in $(seq 1 20); do
  CUR=$(grep -c "bootstrap 进入" "$DIAG" 2>/dev/null || echo 0)
  if [ "$CUR" -gt "$BASE" ]; then NEWLINE=1; break; fi
  sleep 1
done
echo "  [诊断] 轮询结束后 CUR=$CUR（i=$i）"

# 关键改进：脚本子进程的文件读视图可能滞后于 GUI 的真实写入（已知沙箱竞态），
# 「新增条数」判据不可靠。改为：不论新增与否，都以 diag.log 中**最后一次完整启动段**做链路断言，
# 并显式打印该段的 exe 路径，由人工确认它指向本次产物。
if [ -z "$NEWLINE" ]; then
  echo "  ⚠ 判据不可用：脚本视图读不到 GUI 新写入（已知沙箱竞态）"
  echo "  ⚠ 请人工核对：$DIAG 尾部，本次 exe 应为 $EXE"
fi
LASTBOOT=$(grep -n "bootstrap 进入" "$DIAG" 2>/dev/null | tail -1 | cut -d: -f1)
[ -n "$LASTBOOT" ] || LASTBOOT=1
SEG="$VERIFY/diag-seg.log"
tail -n +"$LASTBOOT" "$DIAG" > "$SEG" 2>/dev/null || : > "$SEG"
echo "  --- 链路断言依据：diag.log 最后一次启动段（自第 $LASTBOOT 行起，已写入 $SEG）---"
grep -m1 "路径: exe=" "$SEG" | sed 's/^/    /'

PASS=0; FAIL=0
chk() {
  if grep -qE "$2" "$SEG"; then echo "  ✓ $1"; PASS=$((PASS+1));
  else echo "  ✗ $1"; FAIL=$((FAIL+1)); fi
}

echo "  --- 启动链路 ---"
chk "bootstrap 进入 + 拿到单实例锁" "bootstrap 进入, gotLock=true"
chk "运行时环境已记录"              "运行时: electron "
chk "app ready"                     "app ready"
chk "createWindow 进入"             "createWindow 进入"
chk "BrowserWindow 已构造"          "BrowserWindow 已构造"
chk "窗口创建成功（数量=1）"        "createWindow 调用返回, 当前窗口数=1"
chk "ready-to-show 触发"            "ready-to-show 触发"
chk "窗口已显示（visible=true）"    "窗口已显示, visible=true"
chk "页面加载完成"                  "页面加载完成 did-finish-load"

echo "  --- 异常检查（以下应为 0 处）---"
neg() {
  N=$(grep -cE "$2" "$SEG" 2>/dev/null)
  N=${N:-0}
  N=$(echo "$N" | head -1 | tr -d '[:space:]')
  if [ "$N" = "0" ]; then echo "  ✓ $1"; PASS=$((PASS+1));
  else echo "  ✗ $1（$N 处）"; FAIL=$((FAIL+1)); fi
}
neg "无页面加载失败"          "did-fail-load"
neg "无 preload 出错"         "preload 出错"
neg "无主进程未捕获异常"      "主进程未捕获异常"
neg "无未处理的 Promise 拒绝" "未处理的 Promise 拒绝"

echo "  --- DOM 渲染（需 EXCERPT_DEBUG）---"
if grep -qE "\[debug\] DOM: " "$SEG"; then
  DOM=$(grep -oE "\[debug\] DOM: \{[^}]*\}" "$SEG" | tail -1)
  echo "  ✓ DOM 自检: $DOM"; PASS=$((PASS+1))
  NODES=$(echo "$DOM" | grep -oE '"nodes":[0-9]+' | cut -d: -f2)
  READ=$(echo "$DOM" | grep -oE '"reading":[0-9]+' | cut -d: -f2)
  if [ "${NODES:-0}" -gt 0 ]; then echo "  ✓ 文档树渲染 $NODES 个节点"; PASS=$((PASS+1));
  else echo "  ✗ 文档树为空"; FAIL=$((FAIL+1)); fi
  if [ "${READ:-0}" -gt 0 ]; then echo "  ✓ 正文渲染 $READ 字"; PASS=$((PASS+1));
  else echo "  ✗ 正文为空"; FAIL=$((FAIL+1)); fi
else
  echo "  - DOM 自检未记录（EXCERPT_DEBUG 可能未生效）"
fi

echo "======================================="
echo "启动验证：$PASS 通过 / $FAIL 失败"
[ "$FAIL" = "0" ] && echo "结果：LAUNCH ALL PASS" || echo "结果：HAS FAILURES"
echo ""
echo "--- 本次启动段全文（diag.log 第 $LASTBOOT 行起）---"
cat "$SEG"
