#!/usr/bin/env bash
# ============================================================================
# _launch_dev.sh —— 本地开发直启（给用户看效果用），不隔离 user-data-dir
#   · 直接用你平时的配置目录（%APPDATA%/Glean 或 electron 默认），所以上次的库/主题/窗口都在
#   · 一键一脚本：Bash 工具结束会回收进程树 → 必须用 `start` 脱离父进程接管
#   · 不占用固定调试端口（9505/9506 留给探针），避免撞车
#   · ★ 收尾：这一脚本不杀进程（用户要看着用），退出点右上角 ×
# 用法：bash _launch_dev.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
cd "$ROOT" || { echo "仓库根不可用"; exit 1; }

# 已有实例在跑就先提示（不自动杀，避免误伤用户正在用的窗口）
RUNNING=$(tasklist //FI "IMAGENAME eq electron.exe" 2>/dev/null | grep -c "electron.exe" || true)
if [ "${RUNNING:-0}" -gt 0 ]; then
  echo "  [warn] 检测到 $RUNNING 个 electron 进程在跑（可能是旧实例）。"
  echo "         若画面没更新，先关掉旧窗口再重跑本脚本。"
fi

echo "  [launch] 启动 Glean 拾穗（开发目录直启，保留你的现有配置）…"
echo "  [hint]  关闭窗口即退出；要重载界面按 Ctrl+R，开发者工具 Ctrl+Shift+I"

# ★ 用 cmd start 脱离父进程：Bash 工具回收进程树时不会连坐
MSYS_NO_PATHCONV=1 cmd //c start "" /D "D://project//excerpt-reader" \
  "D://project//excerpt-reader//node_modules//electron//dist//electron.exe" .
echo "  [launch] 已发出启动指令（等待窗口出现）"
