#!/usr/bin/env bash
# ============================================================================
# _launch_portable300.sh —— 3.0.0 正式版**便携版产物**真机走查启动器
#
# 与 _run_probe.sh / _run_probe_portable2191.sh 同范式，区别：
#   · 起的是 dist/Glean-便携版-3.0.0/.../Glean.exe（**打包后的真产物**，不是开发树 electron）
#   · 每轮用**新** RUN tag，**绝不 rm 既有目录**（本机 safe-delete 会拦大目录 rmtree，
#     且 `| tail` 会把 exit code 变 0 看着像成功 —— 所以干脆不删）
#
# 设计约束（照批 6a~9c 配方，一条不改）：
#   · env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS（继承 ELECTRON_RUN_AS_NODE 会让 exe 退化成纯 Node）
#   · --user-data-dir 隔离到 D 盘；库 fixture 也在 D 盘
#   · ★ 回收只杀本批进程树：taskkill //F //T //PID $APP_PID
#     **绝不** taskkill /F /IM electron.exe 或 /IM Glean.exe（会误杀用户正在用的 app）
#   · ★ 本脚本不跑任何 _check_*.js —— 门禁与探针绝不串同一条 bash
#   · 反后台节流三开关：页面 visibilityState=hidden 时 Chromium 会暂停 rAF
#
# 用法：
#   RUN=1 PORT=9481 bash _launch_portable300.sh _probe_b9c_walkthrough.js  b9c
#   RUN=1 PORT=9482 bash _launch_portable300.sh _probe_office3000a7.js    plain
# ============================================================================
set -u
ROOT=/d/project/excerpt-reader
PROBE="${1:?_probe_xxx.js}"
MODE="${2:-plain}"          # b9c = 分镜/设定卡 fixture；plain = 通用小库
RUN="${RUN:-1}"
PORT="${PORT:-9481}"

TAG=$(basename "$PROBE" .js); TAG=${TAG#_probe_}
PROFILE="/d/tmp/f300-prof-$TAG-$RUN"
LIB="/d/tmp/f300-lib-$TAG-$RUN"
EXE="$ROOT/dist/Glean-便携版-3.0.0/Glean-便携版-3.0.0/Glean.exe"

cd "$ROOT" || { echo "仓库根不可用"; exit 1; }
mkdir -p build-tmp
export NODE_PATH=C:/Users/71941/.workbuddy/binaries/node/workspace/node_modules

if [ ! -f "$EXE" ]; then echo "缺便携版 exe：$EXE（先跑 scripts/build/_pkg300.py 与 _zip300.py）" >&2; exit 2; fi
if [ ! -f "$PROBE" ]; then echo "探针文件不存在：$PROBE" >&2; exit 2; fi
if [ -e "$LIB" ] || [ -e "$PROFILE" ]; then
  echo "  [abort] $LIB 或 $PROFILE 已存在 —— 请换一个 RUN tag（如 RUN=2），本脚本不删目录" >&2
  exit 2
fi
mkdir -p "$PROFILE" "$LIB"

# ---------- fixture ----------
if [ "$MODE" = "b9c" ]; then
  # 批 9c 原配方：设定册（人物卡 + 分镜卡）+ 独立人物卡 + 分镜册（两张分镜卡，各带 ### 产出）
  mkdir -p "$LIB/设定/人物"
  cat > "$LIB/设定/人物册.md" <<'EOF'
# 人物册

## 玉玄枢

> 类型：人物 ｜ 别名：小玉 ｜ 标签：主角 ｜ 一句话：白衣银发，眉心一点朱砂

### 外貌

身量清瘦，常年一身素白广袖。
EOF
  cat > "$LIB/设定/人物/沈砚.md" <<'EOF'
---
name: 沈砚
type: character
summary: 青衫书生，指节泛白，随身一柄折扇
---

### 外貌

瘦，袖口总沾着墨。
EOF
  cat > "$LIB/设定/分镜册.md" <<'EOF'
# 分镜册

## S01-山巅月下

> 类型：分镜 ｜ 场景域：仙侠 ｜ 角色：[[玉玄枢]] ｜ 平台：H3

### 镜头

大仰拍远景 · 背影，缓慢推进

### 动态

长发狂舞，衣袂飘动

### 声音

山风呼啸，空灵吟唱渐起

### 结尾

月光下全景定格

### 产出

- [ ] H3 → `素材/S01-山巅月下/h3.mp4`

## S02-雪后空镜

> 类型：分镜 ｜ 场景域：仙侠

### 镜头

雪后空镜，缓慢横移

### 产出

- [ ] 可灵 → `素材/S02-雪后空镜/kling.mp4`
EOF
  NEWDOC="设定/分镜册.md"
  SIDETAB="write"
  SCENE="office"   # ★ 与批 9c 那轮实测绿的配置一致（当时 settings 里就是 office），不改动既有基线
elif [ "$MODE" = "create" ]; then
  # ★ 批 11 创作全链：库**从零开始**——连 `第一篇.md` 都不给。
  #   「建作品」这条断言的前提就是库里原来什么都没有（否则证不出档案是这一轮真建出来的）。
  #   NEWDOC 留空 → 下面会把 settings 的 lastFile 整行删掉（resolveInitialFile 有 flatFiles.length 守卫，空库安全）
  mkdir -p "$PROFILE/submissions"
  cat > "$PROFILE/submissions/走查刊.md" <<'CARD'
---
name: 走查刊
type: 投稿目标
kind: journal
genres: [散文]
wordMin: 10
wordMax: 99999
status: 在用
---

## 投稿细则

- 稿酬：千字 100

## 导出规则

- 首行缩进：2全角
- 引号：「」
- 省略号：……
- 文件格式：txt
- 文件命名：{book}-{chapter}-{author}
- 字数：不含标点

## 投稿信模板

编辑老师您好：

我是{author}，随信附上《{book}》中的《{chapter}》，共约{words}字。

{author}
CARD
  NEWDOC=""
  SIDETAB="docs"
  SCENE="write"
else
  cat > "$LIB/第一篇.md" <<'EOF'
# 第一篇

正文一段。
EOF
  cat > "$LIB/第二篇.md" <<'EOF'
# 第二篇

正文一段。
EOF
  NEWDOC="第一篇.md"
  SIDETAB="docs"
  SCENE="office"
fi

cat > "$PROFILE/settings.json" <<'EOF'
{
  "libraries": [{ "id": "lib-f300", "name": "走查库", "path": "LIB_PATH_PLACEHOLDER", "scene": "SCENE_PLACEHOLDER" }],
  "activeLibraryId": "lib-f300",
  "lastFile": { "libraryId": "lib-f300", "rel": "NEWDOC_PLACEHOLDER" },
  "sidebarView": "tree",
  "sideTab": "SIDETAB_PLACEHOLDER",
  "theme": "zhi",
  "fontSize": 16,
  "lineHeight": 2,
  "mode": "preview",
  "reducedMotion": true
}
EOF
node -e "
const fs=require('fs');const p=process.argv[1];
let s=fs.readFileSync(p,'utf8');
s=s.replace('LIB_PATH_PLACEHOLDER', process.argv[2]).replace('NEWDOC_PLACEHOLDER', process.argv[3])
   .replace('SIDETAB_PLACEHOLDER', process.argv[4]).replace('SCENE_PLACEHOLDER', process.argv[5]);
// NEWDOC 留空 = 空库开局：把 lastFile 整行删掉（留着会指向不存在的文件）
if (!process.argv[3]) s = s.replace(/^\s*\"lastFile\":[^\n]*\n/m, '');
fs.writeFileSync(p,s);" "$PROFILE/settings.json" "$LIB" "$NEWDOC" "$SIDETAB" "$SCENE"

echo "  [setup] MODE=$MODE RUN=$RUN lib=$LIB profile=$PROFILE"

# ---------- 起便携版 ----------
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  "$EXE" --remote-debugging-port="$PORT" --no-sandbox --user-data-dir="$(cygpath -w "$PROFILE")" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-features=CalculateNativeWinOcclusion \
  > build-tmp/_f300_app_$TAG.out 2>&1 &
APP_PID=$!
sleep 11

# ---------- 跑探针 ----------
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS \
  PROBE_CDP_PORT="$PORT" \
  node "$PROBE" --port "$PORT" --userdata "$PROFILE" --lib "$LIB" --libid lib-f300 \
  2>&1 | tee "build-tmp/_f300_probe_$TAG.out"
RC=${PIPESTATUS[0]}
echo "===== $PROBE rc=$RC（便携版 3.0.0）====="

# ---------- 回收：只杀本批进程树 ----------
taskkill //F //T //PID "$APP_PID" >/dev/null 2>&1
exit $RC
