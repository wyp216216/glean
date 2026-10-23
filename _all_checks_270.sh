#!/usr/bin/env bash
# v2.7.0 全量防线回归（13 道）
cd "$(dirname "$0")"
run() { printf '%-34s' "$1"; shift; out=$("$@" 2>&1); line=$(echo "$out" | grep -E "断言：|探针：|静态核验：|启动验证：|asar 核验：|结果：ALL RESOLVED|checked:" | tr '\n' ' '); echo "$line"; }
run "smoke.test.js"            node smoke.test.js
run "theme.test.js"            node theme.test.js
run "sync.test.js"             node sync.test.js
run "_probe_v23.js"            node _probe_v23.js
run "_probe_sync.js"           node _probe_sync.js
run "_wcag_v23.js"             node _wcag_v23.js
run "_check_v36_r5.js"        node _check_v36_r5.js
run "_check_v24_features.js"   node _check_v24_features.js
run "_check_v24_d1d2.js"       node _check_v24_d1d2.js
run "_verify_launch.js"        node _verify_launch.js
run "_check_v27.js"            node _check_v27.js
run "_check_asar270.js"        node _check_asar270.js
run "_check_asar_requires.js"  node _check_asar_requires.js
