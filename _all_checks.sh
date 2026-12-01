#!/usr/bin/env bash
# _all_checks.sh —— v3.6 R4：统一门禁入口（竞品分析 G8 工程收口项）
#
# 背景：v2.7 时代靠 _all_checks_270.sh 手敲（13 道防线，该脚本已于 v3.96 移除），此后每批全量跑门禁靠手敲 for 循环。
#   本脚本遍历 _checks/ 下全量 _check_*.js 逐个执行并汇总，作为 v3.6 起的交付前置步骤。
#   （2026-12-01 v3.96.1：门禁本体从仓库根移入 _checks/，脚本内 ROOT 均已改指仓库根）
#
# 用法：bash _all_checks.sh            # 全量静态门禁
#       bash _all_checks.sh v36        # 只跑文件名含 v36 的门禁（过滤子串）
#
# 口径：静态门禁（_check_*.js）全量；真机探针（_probe_*.js，需起 Electron + CDP）与
#   smoke/theme 等 .test.js 不在本脚本范围（出包前按 DEV-NOTES 惯例单独跑）。
#   退出码：任一 FAIL → 1（可作提交前置钩子）；全绿 → 0。
set -u
cd "$(dirname "$0")"

FILTER="${1:-}"
pass=0; failed=0
failed_list=""
start_ts=$(date +%s)

for f in _checks/_check_*.js; do
  base=$(basename "$f")
  if [ -n "$FILTER" ] && [[ "$base" != *"$FILTER"* ]]; then continue; fi
  if node "$f" > /tmp/_all_checks_last.out 2>&1; then
    pass=$((pass+1))
    tail_line=$(grep -E "通过|ALL GREEN|PASS" /tmp/_all_checks_last.out | tail -1)
    printf '  \033[32mPASS\033[0m %-40s %s\n' "$base" "$tail_line"
  else
    failed=$((failed+1))
    failed_list="$failed_list $base"
    printf '  \033[31mFAIL\033[0m %s\n' "$f"
    grep -E "✗|FAILED|失败清单" -A 5 /tmp/_all_checks_last.out | head -12 | sed 's/^/      /'
  fi
done

end_ts=$(date +%s)
echo "============================================"
echo "全量静态门禁：$pass 通过 / $failed 失败（耗时 $((end_ts-start_ts))s）"
if [ $failed -gt 0 ]; then
  echo "失败清单：$failed_list"
  exit 1
fi
echo "ALL GREEN"
exit 0
