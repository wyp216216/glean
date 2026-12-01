#!/bin/bash
# 自定位：切到本脚本所在目录（哪个 worktree 都适用），避免硬编码某个 worktree 路径。
cd "$(cd "$(dirname "$0")" && pwd)" || exit 1
pass=0; fail=0; fails=""
for f in _check_*.js; do
  out=$(env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node "$f" 2>&1)
  rc=$?
  if [ $rc -eq 0 ]; then
    pass=$((pass+1))
  else
    fail=$((fail+1))
    fails="$fails $f(rc=$rc)"
    echo "===== FAIL $f rc=$rc ====="
    echo "$out" | tail -12
  fi
done
echo ""
echo "TOTAL pass=$pass fail=$fail"
[ -n "$fails" ] && echo "FAILED:$fails"
exit 0
