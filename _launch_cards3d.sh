#!/usr/bin/env bash
# ============================================================================
# _launch_cards3d.sh —— v3.1 批次四 REQ #17「卡片 3D」真机走查启动器
#
# 设计约束（照 _launch_askbox.sh 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS 起 app（否则 electron.exe 被当 node 跑）
#   · electron.exe 用**绝对路径**；工作目录 = 仓库根
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID；**绝不** taskkill /F //IM electron.exe
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash（抢端口 → 零输出永久挂死）
#   · ★ 每次走查用新 RUN tag，**绝不 rm 既有目录**
#   · ★ PORT 不撞既用：9471（#7 WYS）/ 9481（#12 工作台）/ 9491（#16）/ **9501（本批）**
#
# fixture 设计要点（每一处都为一条断言服务）：
#   · sidebarView=studio：v3.1 #12 创作工作台视图，.studio-card 卡片墙由它渲染（没有卡就没有 3D）。
#     ★ 视图真值已当场核过 setView() 的 studioPaneEl 分支（v !== 'studio'），不是猜的。
#   · reducedMotion=false：先验「开着的态」；探针第 4 段再用 setReducedMotion 现切，验归零。
#   · theme=zhi：浅色主题（用户明确不喜欢暗色系），且 3D 阴影在浅底上最需要验。
#
# 用法：RUN=1 PORT=9501 bash _launch_cards3d.sh
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
RUN="${RUN:-1}"
PROFILE="/d/tmp/c3d-$RUN"
LIB="/d/tmp/c3d-lib-$RUN"
PORT="${PORT:-9501}"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH="C:/Users/admin/.workbuddy/binaries/node/workspace/node_modules"

if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB/正文" || exit 1

cat > "$LIB/正文/长文.md" <<'EOF'
# 长文 · 3D 走查用

沈砚从青锋崖上下来的时候，天刚擦黑。

崖下的溪水声比往常更响一些，像是有人在石头缝里敲着什么东西。
EOF

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-c3d", "name": "3D走查库", "path": "LIB_PATH_PLACEHOLDER", "scene": "write", "sceneDeclared": true }],
  "activeLibraryId": "lib-c3d",
  "lastFile": { "libraryId": "lib-c3d", "rel": "正文/长文.md" },
  "sidebarView": "studio",
  "sideTab": "docs",
  "theme": "zhi",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "edit",
  "aiPaneState": "expanded",
  "aiPaneSide": "right",
  "aiPaneW": 380,
  "reducedMotion": false
}
EOF
node -e "const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p, fs.readFileSync(p,'utf8').replace('LIB_PATH_PLACEHOLDER', process.argv[2]));" "$PROFILE/settings.json" "$LIB"

echo "  [setup] RUN=$RUN fixture 就绪"
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$ROOT/node_modules/electron/dist/electron.exe" . \
  --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$PROFILE" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_c3d_app.out 2>&1 &
APP_PID=$!
sleep 9

# ★ 卡片墙的数据真源 = glean.db 的 cards 表 —— 库文件由 app 首启创建，
#   故写卡必须在 app 起来**之后**（放到启动前会因文件不存在而失败）。
#   写完 app 已经在跑，卡片墙下次重渲（切页/重载）即读到 —— 探针第 0 段会兜一次 reload。
# ★ 卡片墙的数据真源 = glean.db 的 cards 表（cards/index.js 走 ctx.db），不是文件。
#   空库 → .studio-card 一张都不渲染 → 本批无从验（第一次 RUN=1 就是这么 0 卡的）。
#   这里直接往**新库**写 6 张卡（RUN tag 隔离，不影响既有库），让卡片墙真有内容。
# ★ PROFILE_PATH 必须显式传给 python（上面那次 export 只作用于 node 那一行，shell 变量不会自动进子进程环境）
PROFILE_PATH="$PROFILE" python - <<'PYDB'
import sqlite3, time, os, sys
db = os.path.join(os.environ['PROFILE_PATH'], 'glean.db')
if not os.path.exists(db):
    print('  [setup][FATAL] glean.db 不存在：' + db, file=sys.stderr)
    raise SystemExit(3)
c = sqlite3.connect(db)
now = int(time.time() * 1000)
rows = [
    ('character', '沈砚', '青锋崖下的少年剑客', '沈砚，青锋崖下长大的少年剑客'),
    ('character', '陆青梧', '药堂学徒', '陆青梧，山脚药堂的学徒'),
    ('place',     '青锋崖', '断崖与溪水', '青锋崖，断崖下有一条终年不冻的溪'),
    ('place',     '山脚药堂', '半坡上的小药铺', '山脚药堂，半坡上'),
    ('item',      '断水剑', '一柄没有剑鞘的长剑', '断水剑，剑身有裂纹'),
    ('system',    '剑意',   '以意驭剑的门径', '剑意，讲的是心不动的功夫'),
]
for tk, nm, one, body in rows:
    c.execute(
        'INSERT INTO cards(library_id, rel, type_key, name, aliases, one_line, fields, body, source, created_ms, updated_ms) '
        'VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        ('lib-c3d', '', tk, nm, '', one, '{}', body, 'ui', now, now))
c.commit()
print('  [setup] 写入卡片 %d 张' % c.execute('select count(*) from cards').fetchone()[0])
c.close()
PYDB



env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node _probe_v31_cards3d.js --port "$PORT" --userdata "$PROFILE" --lib "$LIB" 2>&1 | tee build-tmp/_c3d_probe.log
RC=$?
echo "===== probe rc=$RC ====="

taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
