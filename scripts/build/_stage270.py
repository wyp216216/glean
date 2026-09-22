# -*- coding: utf-8 -*-
"""v2.7.0 staging：按 package.json build.files globs 从源码复制到 build-tmp/stage270。
   复用 v2.6 流程；附 stage260 差异对表（应只有本会话改动的 5 个文件 + package.json）。"""
import os, re, shutil, json, hashlib, collections

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DST = os.path.join(ROOT, "build-tmp", "stage270")
CMP = os.path.join(ROOT, "build-tmp", "stage260")

# electron-builder 默认忽略清单（app-builder-lib 内置 excludedFiles）：staging 要与真实打包产物
# 等价，否则「stage 出来的 asar」≠「electron-builder 打出来的 asar」，核验结论会失真。
# 命中即跳过：node_modules 内的 README/CHANGELOG 等 *.md、*.d.ts 类型声明、*.map 源映射、
# test/tests/__tests__/example(s)/shams 目录。
# 注：LICENSE 文件**保留**（2.6.0 的 staging 曾一并删掉 44 个 LICENSE，属过度裁剪——
#     MIT 包再分发宜附许可原文，故本版不再删，约 +180KB）。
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
    # 2026-09-21 修正：Windows 下 os.path.relpath 返回 `\` 分隔，而 build.files 用 `/` 书写，
    # 直接 startswith 会让 `lib/markmap/**`、`node_modules/**` 这类多级 pattern 全部漏拷
    # （stage270 实测只落到 25 个文件）。统一归一化为 `/` 再比对。
    rel = rel.replace("\\", "/")
    pat = pat.rstrip("/")
    if pat.endswith("/**"):
        base = pat[:-3]
        return rel.startswith(base + "/") or rel == base
    if "*" in pat:
        pp = pat.replace("**/", "*/")
        rx = re.escape(pp).replace(r"\*\*/", r"(.+/)?").replace(r"\*", r"[^/]*").replace(r"\*/", r".*/")
        # 简化：** -> 任意层级，* -> 单段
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
for pat in patterns:
    base = pat.split("**")[0].split("*")[0]
    base_dir = os.path.dirname(os.path.join(ROOT, base)) if not os.path.isfile(os.path.join(ROOT, pat)) else ROOT
    # 逐文件遍历匹配（规模小，够用）
    for root, dirs, files in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d not in (".git", "build-tmp", "node_modules", "docs", "dist", "release", "scripts", "tests") or pat.startswith("node_modules")]
        for f in files:
            full = os.path.join(root, f)
            rel = os.path.relpath(full, ROOT)
            if glob_match(rel, pat):
                if eb_ignored(rel):
                    continue
                dst = os.path.join(DST, rel)
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                shutil.copy2(full, dst)
                copied.append(rel)
                n += 1

# package.json 必须在（asar 缺它静默不建窗口的教训）
assert os.path.isfile(os.path.join(DST, "package.json")), "package.json 缺失！"
# 去重计数
print("staged files:", len(set(copied)))

# 与 stage260 差异对表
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
for root, dirs, files in os.walk(CMP):
    for f in files:
        s = os.path.join(root, f)
        rel = os.path.relpath(s, CMP)
        if not os.path.exists(os.path.join(DST, rel)):
            diff.append(("GONE", rel))
print("diff vs stage260（按类目归并，便于对表核验）:")
groups = collections.defaultdict(list)
for k, r in sorted(diff):
    if k == "NEW" and r.startswith("ai" + os.sep):
        groups["NEW · 本版新增模块"].append(r)
    elif not r.startswith("node_modules"):
        groups["%s · 顶层源码" % k].append(r)
    else:
        groups["%s · node_modules" % k].append(r)
for g in sorted(groups):
    items = groups[g]
    print("  [%s] %d 项" % (g, len(items)))
    for r in items[:12]:
        print("      ", r)
    if len(items) > 12:
        print("       ... 另 %d 项" % (len(items) - 12))
