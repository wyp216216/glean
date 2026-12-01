#!/usr/bin/env bash
# 拾穗 Android 闪退抓日志（v3.13.2）
#
# 用途：APK 装到手机后点开闪退/白屏，用它抓一份能定位的日志。
# 前提：手机开启「开发者选项 → USB 调试」，用数据线连电脑，弹窗点「允许」。
#
# 用法：bash tauri-poc/_logcat_android.sh
# 产出：_logcat.txt（完整日志）+ 终端打印关键行
set -uo pipefail

ADB="D:/Android/sdk/platform-tools/adb.exe"
PKG="com.ruoyun.glean.poc"
OUT="_logcat.txt"

echo "== 1/4 设备检查 =="
DEV=$("$ADB" devices | grep -w "device" | head -1)
if [ -z "$DEV" ]; then
  echo "[错误] 没有检测到设备。检查：数据线是否支持传输、手机是否已开 USB 调试、是否在弹窗点了「允许」。" >&2
  "$ADB" devices
  exit 1
fi
echo "$DEV"

echo "== 2/4 清日志 + 冷启动应用 =="
"$ADB" logcat -c 2>/dev/null
"$ADB" shell am force-stop "$PKG"
"$ADB" shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
sleep 8

echo "== 3/4 抓取日志 =="
"$ADB" logcat -d -v time > "$OUT" 2>/dev/null
echo "已写入 $OUT（$(wc -l < "$OUT") 行）"

echo "== 4/4 关键行 =="
grep -nE "AndroidRuntime|FATAL EXCEPTION|UnsatisfiedLink|dlopen|libglean|$PKG|Unable to start|inflate|ClassNotFound" "$OUT" | tail -50

echo
echo "---- 进程是否还活着 ----"
"$ADB" shell pidof "$PKG" || echo "进程已退出（确实崩溃）"
