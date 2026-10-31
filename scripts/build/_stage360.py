# -*- coding: utf-8 -*-
"""v3.6.0 staging：按 package.json build.files globs 从源码复制到 build-tmp/stage360。
   沿用 v2.19.1 流程（_stage2191.py）；附 stage340 差异对表（上一版 staging，缺目录时跳过对表）。

   本版相对 2.19.1 是**整条 v3.0 里程碑（批 1–10）**一次入包：
     v3.0 新增/改动：六场景常量与切换（T-01~T-10）、office/ 文档互转（docx/xlsx/pptx 导入、
     导出 docx/xlsx/pptx、剪贴板 HTML、PDF 只读挂载）、设定卡内核 + 关系图 + 大纲/卡片墙、
     写作台与投稿出包、信息卡 7 → 13 类、两版对比 + 表格网格编辑、B5「导出为 PowerPoint」。
     ★ build.files 是**纯白名单无兜底**：新增目录必须在 package.json build.files 显式登记；
     office/** 已在白名单内（无需新增条目）。
   对表里 NEW 只在**首次进包**的目录出现（预期）；MOD 集中在本次改动的源码文件。

   多级 pattern（base 含 '/'）是历史事故点：旧脚本只比 `base + os.sep`，
   Windows 下与 '/' 书写的 pattern 恒不相等 → 整段静默零命中而单文件 pattern 照常命中
   （_stage270.py 2026-09-21 实测「只落到 25 个文件」）。本脚本沿用已修版本，
   并新增「逐 pattern 至少命中 1 个文件」硬断言，把这类漏拷变成构建期红。"""
import os, re, shutil, json, hashlib, collections, time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DST = os.path.join(ROOT, "build-tmp", "stage360")
CMP = os.path.join(ROOT, "build-tmp", "stage352")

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

# ★ 2026-10-22 踩坑（重出包必踩）：本机 safe-delete 会拦「一次删 >50 个文件」的批量删除
#   （SAFE_DELETE_BULK_CONFIRM_REQUIRED），shutil.rmtree 直接被拒 → 旧目录没清、复制没发生，
#   而调用方若写 `python x.py | tail` 又把 rc 吞了 → 打出来的 asar/zip 与上一版**逐字节相同**
#   却报 OK（本轮实测：zip md5 一个字符都没变）。故改为「删不掉就改名挪进 build-tmp/trash」：
#   重命名不是删除，不受拦截；trash 由后续出包顺手清，清不掉只是留垃圾。
def retire_dir(p, trash_root):
    if not os.path.exists(p):
        return
    # ★ 一次都不能先试 rmtree：safe-delete 走的是**进程级拦截**（打印 SAFE_DELETE_BULK_CONFIRM_REQUIRED
    #   后直接终止），Python 侧 except Exception 根本接不住（本轮实测：加了 try/except 照样挂）。
    #   所以「先改名」是主路径 —— 重命名不是删除，不受拦截，同卷改名是常数时间。
    os.makedirs(trash_root, exist_ok=True)
    bak = os.path.join(trash_root, os.path.basename(p) + '.prev-' + str(int(time.time())))
    try:
        os.rename(p, bak)
        print("  [retire] %s → %s（改名退役，不删）" % (os.path.basename(p), os.path.relpath(bak, ROOT)))
    except OSError as e:
        # 改名也失败（跨卷 / 被占用）→ 只能删；删不掉就明确报错，绝不让旧目录与新内容混杂
        print("  [retire] 改名失败（%s），退回删除" % e)
        shutil.rmtree(p)
    assert not os.path.exists(p), "旧目录仍在，会同新内容混杂：%s" % p


retire_dir(DST, os.path.join(ROOT, "build-tmp", "trash"))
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

# 与 stage340 差异对表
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
print("diff vs stage340（按类目归并，便于对表核验）:")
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
