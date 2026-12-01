#!/usr/bin/env bash
# 拾穗 Glean —— macOS 出包一条龙（推码 → 触发 GitHub Actions → 下载 dmg）
#
# 为什么需要它：Tauri 不能在 Windows 交叉编译 macOS 包，.app/.dmg 只能在 macOS 环境出。
# 本脚本用 GitHub Actions 的 macOS runner 出 universal（Apple Silicon + Intel）dmg。
#
# 前置（一次性）：
#   1) 在 GitHub 建一个**空私有仓**（不要勾 README / .gitignore / license）
#   2) PAT 权限：Contents = Read and write、Workflows = Read and write、Actions = Read
#
# 用法：
#   GH_TOKEN=github_pat_xxx bash _mac_build_gh.sh <owner/repo> [分支]
#   例：GH_TOKEN=github_pat_xxx bash _mac_build_gh.sh wyp216216/glean tauri-poc
#
# 产物落点：D:/BaiduSyncdisk/打包后的包文件/mac-<版本>/
#   · Glean-macOS.dmg      安装镜像（universal）
#   · Glean-macOS-app.zip  免安装版
#   · SHA256SUMS.txt       校验和
#
# 安全：token 只经环境变量传入，**不写 .git/config、不落盘、不进日志**。

set -euo pipefail

REPO="${1:-}"
BRANCH="${2:-tauri-poc}"
API="https://api.github.com"
OUT_ROOT="D:/BaiduSyncdisk/打包后的包文件"

if [ -z "$REPO" ]; then
  echo "用法：GH_TOKEN=xxx bash _mac_build_gh.sh <owner/repo> [分支]" >&2
  exit 2
fi
if [ -z "${GH_TOKEN:-}" ]; then
  echo "缺少 GH_TOKEN 环境变量" >&2
  exit 2
fi

cd "$(dirname "$0")"
VER="$(node -p "require('./package.json').version")"
echo "== 拾穗 macOS 出包 v$VER → $REPO (branch: $BRANCH) =="

api() { # api <METHOD> <PATH> [BODY]
  local m="$1" p="$2" b="${3:-}"
  if [ -n "$b" ]; then
    curl -sS -X "$m" -H "Authorization: Bearer $GH_TOKEN" -H "Accept: application/vnd.github+json" \
      -d "$b" "$API$p"
  else
    curl -sS -X "$m" -H "Authorization: Bearer $GH_TOKEN" -H "Accept: application/vnd.github+json" "$API$p"
  fi
}

echo "-- 1/5 校验仓库可访问"
code="$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $GH_TOKEN" "$API/repos/$REPO")"
if [ "$code" != "200" ]; then
  echo "仓库 $REPO 不可访问（HTTP $code）。请先在 GitHub 创建空私有仓，并确认 PAT 有 Contents 写权限。" >&2
  exit 1
fi

echo "-- 2/5 推送代码（token 走一次性 URL，不入 remote 配置）"
# 工作区里未提交的改动不推：先去确认 git status
if [ -n "$(git status --porcelain | grep -v '^?? ' || true)" ]; then
  echo "⚠ 有未提交的已跟踪改动，先提交再出包（脚本不替你提交）" >&2
  git status --short >&2
  exit 1
fi
git push "https://x-access-token:${GH_TOKEN}@github.com/${REPO}.git" "HEAD:refs/heads/${BRANCH}" --force
echo "   已推送 $(git rev-parse --short HEAD) → $BRANCH"

echo "-- 3/5 触发 macOS 云构建（workflow_dispatch）"
api POST "/repos/$REPO/actions/workflows/macos-build.yml/dispatches" \
  "{\"ref\":\"${BRANCH}\"}" >/dev/null
echo "   已触发，等待 run 出现…"

RUN_ID=""
for i in $(seq 1 30); do
  sleep 4
  RUN_ID="$(api GET "/repos/$REPO/actions/runs?branch=${BRANCH}&per_page=1" \
    | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const j=JSON.parse(s);console.log((j.workflow_runs&&j.workflow_runs[0]&&j.workflow_runs[0].id)||'')}catch(e){console.log('')}})")"
  [ -n "$RUN_ID" ] && break
done
if [ -z "$RUN_ID" ]; then
  echo "没拿到 run id，去仓库 Actions 页看一眼（可能是 workflow 权限不足）" >&2
  exit 1
fi
echo "   run: https://github.com/$REPO/actions/runs/$RUN_ID"

echo "-- 4/5 等待构建（mac runner 首次约 15~25 分钟，含 Rust 全量编译）"
STATUS=""; CONCLUSION=""
for i in $(seq 1 180); do
  sleep 20
  read -r STATUS CONCLUSION <<<"$(api GET "/repos/$REPO/actions/runs/$RUN_ID" \
    | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log((j.status||'')+' '+(j.conclusion||''))})")"
  printf '   [%3d] %s %s\n' "$i" "$STATUS" "$CONCLUSION"
  [ "$STATUS" = "completed" ] && break
done
if [ "$CONCLUSION" != "success" ]; then
  echo "构建未成功（conclusion=$CONCLUSION），先看日志：https://github.com/$REPO/actions/runs/$RUN_ID" >&2
  exit 1
fi

echo "-- 5/5 下载产物"
ART_ID="$(api GET "/repos/$REPO/actions/runs/$RUN_ID/artifacts" \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);const a=(j.artifacts||[])[0];console.log(a?a.id:'')})")"
[ -n "$ART_ID" ] || { echo "没有 artifact（保留期过期？）" >&2; exit 1; }

DEST="$OUT_ROOT/mac-$VER"
mkdir -p "$DEST"
TMP="$(mktemp -d)"
curl -sSL -H "Authorization: Bearer $GH_TOKEN" -H "Accept: application/vnd.github+json" \
  "$API/repos/$REPO/actions/artifacts/$ART_ID/zip" -o "$TMP/art.zip"
unzip -o -q "$TMP/art.zip" -d "$DEST"
rm -rf "$TMP"

echo
echo "== 完成 =="
ls -lh "$DEST"
echo
echo "macOS 安装说明："
echo "  1) 双击 Glean-macOS.dmg → 把 Glean 拖进 Applications"
echo "  2) 首次打开若提示「无法验证开发者」：右键 Glean.app → 打开，或终端执行"
echo "     xattr -cr /Applications/Glean.app"
echo "  （包是 ad-hoc 签名，能过 arm64 校验，但没有 Apple 公证证书）"
