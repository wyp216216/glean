#!/bin/bash
cd /d/project/excerpt-reader || exit 1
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
