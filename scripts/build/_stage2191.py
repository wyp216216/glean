# -*- coding: utf-8 -*-
"""v2.19.1 staging：按 package.json build.files globs 从源码复制到 build-tmp/stage2191。
   沿用 v2.18 流程（_stage2180.py）；附 stage2180 差异对表。

   本版相对 2.18.0 是**一批 v2.19 里程碑（A 线 AI 升级 + B 线界面 8 条 + B8 治理）**一次入包：
     v2.19 新增/改动：A 线 AI 能力（上下文压缩 ai/compact.js、工具 schema 校验、
     provider 预设与请求级重试、会话持久化 ai/session.js、Trajectory 事件流 ai/trace.js、
     会话查询/统计/清空通道）、B 线界面（B1 四类视图解绑 / B2 悬浮球几何 / B3 阅读态遮挡 /
     B4 顶栏 AI 归位 / B6 右击打开文件夹 / B7 文档三模式）、B8 AI 作用域治理 + closeFloat 重入修。
     ★ build.files 是**纯白名单无兜底**：新增目录必须在 package.json build.files 显式登记；
     ai/compact.js / ai/session.js / ai/trace.js 落在既有 `ai/**` glob 下（无需新增条目）。
   对表里 NEW 只在**首次进包**的目录出现（预期）；MOD 集中在本次改动的源码文件。

   多级 pattern（base 含 '/'）是历史事故点：旧脚本只比 `base + os.sep`，
   Windows 下与 '/' 书写的 pattern 恒不相等 → 整段静默零命中而单文件 pattern 照常命中
   （_stage270.py 2026-09-21 实测「只落到 25 个文件」）。本脚本沿用已修版本，
   并新增「逐 pattern 至少命中 1 个文件」硬断言，把这类漏拷变成构建期红。"""
import os, re, shutil, json, hashlib, collections

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DST = os.path.join(ROOT, "build-tmp", "stage2191")
CMP = os.path.join(ROOT, "build-tmp", "stage2180")

# electron-builder 默认忽略清单（app-builder-lib 内置 excludedFiles）：staging 要与真实打包产物
# 等价，否则「stage 出来的 asar」≠「electron-builder 打出来的 asar」，核验结论会失真。
# 命中即跳过：node_modules 内的 README/CHANGELOG 等 *.md、*.d.ts 类型声明、*.map 源映射、
# test/tests/__tests__/example(s)/shams 目录。
# 注：LICENSE 文件**保留**（MIT 包再分发宜附许可原文，沿用 v2.7 口径）。
EB_IGNORE_BASENAME_RE = re.compile(r"(\.md|\.d\.ts|\.map)$", re.I)
EB_IGNORE_DIR_RE = re.compile(r"(^|/)(test|tests|__tests__|example|examples|shams)(/|$)")


def eb_ignored(rel):
    rel_f = rel.replace("\\", "/")
    if not rel_f.startswith("node_modules/"):
        return False
    if EB_IGNORE_BASENAME_RE.search(os.path.basename(rel_f)):
        return True
    return EB_IGNORE_DIR_RE.search(rel_f) is not None

pkg = json.load(open(os.path.join(ROOT, "package.json"), encoding="utf-8"))
patterns = pkg["build"]["files"]

def glob_match(rel, pat):
    # Windows 下 os.path.relpath 返回 `\` 分隔，而 build.files 用 `/` 书写，
    # 统一归一化为 `/` 再比对（stage270 教训）。
    rel = rel.replace("\\", "/")
    pat = pat.rstrip("/")
    if pat.endswith("/**"):
        base = pat[:-3]
        return rel.startswith(base + "/") or rel == base
    if "*" in pat:
        rx = re.escape(pat)
        rx = rx.replace(r"\*\*/", r"(?:.+/)?").replace(r"/\*\*/", r"(?:/.+)?/")
        rx = rx.replace(r"\*", r"[^/]+")
        rx = "^" + rx + "$"
        return re.match(rx, rel) is not None
    return rel == pat

if os.path.exists(DST):
    shutil.rmtree(DST)
os.makedirs(DST)

# electron-builder 自动打入 package.json（asar 缺它静默不建窗口的教训）
shutil.copy2(os.path.join(ROOT, "package.json"), os.path.join(DST, "package.json"))

n = 0
copied = []
ignored = []
hits = collections.Counter()
for pat in patterns:
    for root, dirs, files in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d not in (".git", "build-tmp", "node_modules", "docs", "dist", "release", "scripts", "tests") or pat.startswith("node_modules")]
        for f in files:
            full = os.path.join(root, f)
            rel = os.path.relpath(full, ROOT)
            if glob_match(rel, pat):
                if eb_ignored(rel):
                    ignored.append(rel)
                    hits[pat] += 1
                    continue
                dst = os.path.join(DST, rel)
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                shutil.copy2(full, dst)
                copied.append(rel)
                hits[pat] += 1
                n += 1

# package.json 必须在（asar 缺它静默不建窗口的教训）
assert os.path.isfile(os.path.join(DST, "package.json")), "package.json 缺失！"
# 图标必须在（v2.8 #1 白名单回归的直接验证点）
assert os.path.isfile(os.path.join(DST, "build", "icon.ico")), "build/icon.ico 缺失！"
# ★ 每个 pattern 至少命中 1 个文件：多级 pattern 静默零命中的唯一可构建期发现点
zero = [p for p in patterns if hits[p] == 0]
assert not zero, "以下 pattern 零命中（多级 pattern 分隔符漏拷的典型症状）：%s" % zero

print("staged files:", len(set(copied)), " (eb-ignore 过滤:", len(ignored), ")")
print("version:", pkg["version"], " patterns:", len(patterns))

# 与 stage2180 差异对表
diff = []
for root, dirs, files in os.walk(DST):
    for f in files:
        d = os.path.join(root, f)
        rel = os.path.relpath(d, DST)
        s = os.path.join(CMP, rel)
        if not os.path.exists(s):
            diff.append(("NEW", rel)); continue
        h1 = hashlib.md5(open(d, "rb").read()).hexdigest()
        h2 = hashlib.md5(open(s, "rb").read()).hexdigest()
        if h1 != h2:
            diff.append(("MOD", rel))
if os.path.isdir(CMP):
    for root, dirs, files in os.walk(CMP):
        for f in files:
            s = os.path.join(root, f)
            rel = os.path.relpath(s, CMP)
            if not os.path.exists(os.path.join(DST, rel)):
                diff.append(("GONE", rel))
print("diff vs stage2180（按类目归并，便于对表核验）:")
groups = collections.defaultdict(list)
for k, r in sorted(diff):
    rf = r.replace("\\", "/")
    if rf.startswith("node_modules/"):
        groups["%s · node_modules/%s" % (k, rf.split("/")[1])].append(r)
    elif rf.startswith("lib/"):
        groups["%s · lib/%s" % (k, rf.split("/")[1] if "/" in rf else "?")].append(r)
    elif "/" in rf:
        groups["%s · %s/" % (k, rf.split("/")[0])].append(r)
    else:
        groups["%s · 顶层源码" % k].append(r)
for g in sorted(groups):
    items = groups[g]
    print("  [%s] %d 项" % (g, len(items)))
    for r in items[:8]:
        print("      ", r)
    if len(items) > 8:
        print("       ... 另 %d 项" % (len(items) - 8))
