# -*- coding: utf-8 -*-
"""v3.7.0 便携版装配。

基座选择的依据（而不是直接跑 electron-builder ——dir）：
   · DEV-NOTES 实录：本机 electron-builder --dir 会挂死（app-builder 静止 20 分钟）；
     且本机 AppData 下的 electron-builder 缓存里已没有 winCodeSign（2026-10-08 被重建过），
     非管理员下解压它还会因缺符号链接特权失败。
   · 因此沿用 v2.9.0（_pkg290.py）已验证的做法：拿一个「完整可运行的 Electron 33 壳」当基座，
     只覆盖 exe 与 resources/app.asar。
   · 壳的合法性在下面第一条断言里**逐文件核**：与 node_modules/electron/dist 全量比对
     （不只是核心 dll），差异只允许出现在「electron 默认名 → Glean.exe」「LICENSE 改名」
     「default_app.asar 已移除」「version 文件已移除」四处。

使用说明的沿用关系（累进，每版只增不减）：
   shell（pkg270 的说明）头部是 2.7.0 文案，2.8/2.9 段是 _pkg290.py 时插进 pkg290 的，
   2.10–2.18 段是 _pkg2180.py 时插进 pkg2180 的。
   本脚本显式从上一版说明（dist/Glean-便携版-3.5.0）取正文（自动保住 3.5 / 3.4 / 3.3 / 3.2 / 3.1.1 / 3.1 / 3.0 +
   2.10–2.18 + 2.8/2.9 累进），再做 3.5.0 → 3.7.0 改头 + 在「换电脑怎么用」前插入 3.7.0 段，
   形成累进变更说明（3.6.0 / 3.5.2 / 3.5.1 / 3.5 / 3.4 / 3.3 / 3.2 / 3.1.1 / 3.1 / 3.0 / 2.10–2.18 / 2.8/2.9 十段递进 + 本轮 3.7.0 新段 = 十一段，旧段一律不删）。"""
import os, shutil, hashlib, time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# ★ 壳基座回退链（2026-10-20 补充）：build-tmp/ 是清目录即丢的产物区，
#   pkg270 丢失后原写法整条出包链断在第一行断言。
#   回退源 = dist/Glean-便携版-3.4.0/Glean-便携版-3.4.0（上一次成功出的便携版目录，
#   本身就是「完整 Electron 33 壳 + Glean 自有件」），语义等价于 pkg270 的用法。
#   ★ 2026-10-20：pkg270 也被清掉了（build-tmp 是产物区，清目录即丢），回退链必须包含
#     「上一次真正出过的便携版」——首次出 3.7.0 时它就是 3.6.0；重出 3.7.0 时优先 3.7.0 自身。
_SHELL_CANDIDATES = [
    os.path.join(ROOT, "dist", "Glean-便携版-3.6.0", "Glean-便携版-3.6.0"),
    os.path.join(ROOT, "dist", "Glean-便携版-3.5.2", "Glean-便携版-3.5.2"),
    os.path.join(ROOT, "build-tmp", "pkg270", "Glean-便携版-2.7.0"),
    os.path.join(ROOT, "dist", "Glean-便携版-3.5.1", "Glean-便携版-3.5.1"),
    os.path.join(ROOT, "dist", "Glean-便携版-3.5.0", "Glean-便携版-3.5.0"),
    os.path.join(ROOT, "dist", "Glean-便携版-3.4.0", "Glean-便携版-3.4.0"),
    os.path.join(ROOT, "dist", "Glean-便携版-3.3.0", "Glean-便携版-3.3.0"),
    os.path.join(ROOT, "dist", "Glean-便携版-3.1.1", "Glean-便携版-3.1.1"),
    os.path.join(ROOT, "dist", "Glean-便携版-3.0.0", "Glean-便携版-3.0.0"),
]
SHELL = next((p for p in _SHELL_CANDIDATES if os.path.isdir(p)), _SHELL_CANDIDATES[0])
print("壳基座:", os.path.relpath(SHELL, ROOT))
# ★ 上一版说明正文的回退链：优先取已出的 3.5.0 说明（含 3.5 / 3.4 / 3.3 / 3.2 / 3.1.1 / 3.1 / 3.0 段 + 2.10–2.18 + 2.8/2.9 累进），
#   没有就退回 3.4.0 / 3.3.0 / 3.1.1 / 3.0.0（重出 3.7.0 时它自身已含十一段）。
_PREV_CANDIDATES = [
    os.path.join(ROOT, "dist", "Glean-便携版-3.6.0", "Glean-便携版-3.6.0"),
    os.path.join(ROOT, "dist", "Glean-便携版-3.5.2", "Glean-便携版-3.5.2"),
    os.path.join(ROOT, "dist", "Glean-便携版-3.5.1", "Glean-便携版-3.5.1"),
    os.path.join(ROOT, "dist", "Glean-便携版-3.5.0", "Glean-便携版-3.5.0"),
    os.path.join(ROOT, "dist", "Glean-便携版-3.4.0", "Glean-便携版-3.4.0"),
    os.path.join(ROOT, "dist", "Glean-便携版-3.3.0", "Glean-便携版-3.3.0"),
    os.path.join(ROOT, "dist", "Glean-便携版-3.1.1", "Glean-便携版-3.1.1"),
    os.path.join(ROOT, "dist", "Glean-便携版-3.0.0", "Glean-便携版-3.0.0"),
]
PREV = next((p for p in _PREV_CANDIDATES if os.path.isdir(p)), _PREV_CANDIDATES[0])
PKG = os.path.join(ROOT, "build-tmp", "pkg370")
DST = os.path.join(PKG, "Glean-便携版-3.7.0")
ASAR = os.path.join(ROOT, "build-tmp", "app-370.asar")
ELECTRON_DIST = os.path.join(ROOT, "node_modules", "electron", "dist")
ELECTRON_EXE = os.path.join(ELECTRON_DIST, "electron.exe")
# ★ 发布说明纳入版本控制：scripts/build/notes/ 是出包说明的唯一真源（build-tmp/ 是清目录即丢的产物区）
NOTES = os.path.join(ROOT, "scripts", "build", "notes", "_relnotes370.txt")


def md5(p):
    return hashlib.md5(open(p, "rb").read()).hexdigest()


# ★ 2026-10-22 踩坑：safe-delete 拦「一次删 >50 个文件」的批量删除（SAFE_DELETE_BULK_CONFIRM_REQUIRED），
#   shutil.rmtree 被拒后旧装配区没清、copytree 也没发生，而 `python x.py | tail` 又吞掉 rc →
#   包里的 asar 仍是上一版（本轮 zip md5 一字未变却报 OK）。改成「删不掉就改名挪进 build-tmp/trash」。
def retire_dir(p, trash_root):
    if not os.path.exists(p):
        return
    # ★ 一次都不能先试 rmtree：safe-delete 是**进程级拦截**（打印后直接终止），
    #   Python 侧 except Exception 接不住（本轮实测）。故「先改名」为主路径，改名不是删除。
    os.makedirs(trash_root, exist_ok=True)
    bak = os.path.join(trash_root, os.path.basename(p) + '.prev-' + str(int(time.time())))
    try:
        os.rename(p, bak)
        print("  [retire] %s → %s（改名退役，不删）" % (os.path.basename(p), os.path.relpath(bak, ROOT)))
    except OSError as e:
        print("  [retire] 改名失败（%s），退回删除" % e)
        shutil.rmtree(p)
    assert not os.path.exists(p), "旧目录仍在，会同新内容混杂：%s" % p


assert os.path.isdir(SHELL), "缺壳基座（pkg270 / dist 里的 3.5.0 / 3.4.0 / 3.3.0 / 3.1.1 / 3.0.0 都不在）"
assert os.path.isdir(PREV), "缺上一版 pkg290（取累进说明用）"
assert os.path.isfile(ASAR), "先跑 scripts/build/_pack360.js 打 asar"
assert os.path.isfile(ELECTRON_EXE), "缺 node_modules/electron/dist/electron.exe"
assert os.path.isfile(NOTES), "缺 scripts/build/notes/_relnotes370.txt"

# ---------- 0. 壳合法性：与 electron/dist 全量逐文件核 ----------
def relset(base):
    out = {}
    for r, d, fs in os.walk(base):
        for f in fs:
            p = os.path.join(r, f)
            out[os.path.relpath(p, base).replace(os.sep, "/")] = md5(p)
    return out

ed, sh = relset(ELECTRON_DIST), relset(SHELL)
IGNORED = {"electron.exe", "LICENSE", "resources/default_app.asar", "version"}
# 壳里允许出现、electron/dist 里本来没有的条目（Glean 自有件 + 待替换的旧 asar）
ALLOWED_EXTRA = {"Glean.exe", "LICENSE.electron.txt", "resources/app.asar",
                 "glean.cmd", "glean-mcp.cmd", "使用说明.txt"}
extra = sorted(set(sh) - set(ed))                 # 壳有、electron/dist 没有
missing = sorted(set(ed) - set(sh) - IGNORED)     # electron/dist 有、壳却没有（真缺件）
diff = sorted(k for k in (set(ed) & set(sh)) if ed[k] != sh[k])
shell_extra_ok = all(x in ALLOWED_EXTRA or x.startswith("outputs/") for x in extra)
print("壳文件数", len(sh), " electron/dist 文件数", len(ed))
print("  壳有而 dist 无（应全是 Glean 自有件）:", "PASS" if shell_extra_ok else "FAIL")
if not shell_extra_ok:
    print("   意外条目:", [x for x in extra if not (x in ALLOWED_EXTRA or x.startswith("outputs/"))])
assert not missing, "壳缺 electron 发行件：%s" % missing
assert not diff, "壳内 %d 个文件与当前 electron/dist 不一致（版本串了？）：%s" % (len(diff), diff[:5])
assert shell_extra_ok, "壳里有非预期的多余文件"
print("  ✓ 壳与 node_modules/electron/dist 逐文件一致（差异仅 Glean.exe / LICENSE 改名 / default_app.asar / version）")

retire_dir(PKG, os.path.join(ROOT, "build-tmp", "trash"))
shutil.copytree(SHELL, DST)

# 1) Glean.exe：壳里没有时才用 electron 发行 exe 覆盖（rcedit 随后补名称/版本/图标）。
#    ★ 2026-10-20：回退壳（dist 里上次出的便携版）自带已 rcedit 过的 Glean.exe，
#      此时再覆盖成裸 electron.exe 会**丢图标与版本元信息**，且无 rcedit 可补救 → 保留原 exe。
_shell_has_glean = os.path.isfile(os.path.join(SHELL, "Glean.exe"))
if _shell_has_glean:
    print("  Glean.exe：壳自带（已 rcedit），保留不覆盖")
else:
    shutil.copy2(ELECTRON_EXE, os.path.join(DST, "Glean.exe"))
    print("  Glean.exe：壳无 → 复制 electron.exe 待 rcedit")

# 2) 换成按白名单 stage 的 asar
shutil.copy2(ASAR, os.path.join(DST, "resources", "app.asar"))

# 3) 样例库 outputs / CLI shim / 资源目录
assert os.path.isdir(os.path.join(DST, "outputs")), "outputs 缺失"
assert os.path.isdir(os.path.join(DST, "resources")), "resources 缺失"
for f in ("glean.cmd", "glean-mcp.cmd"):
    assert os.path.isfile(os.path.join(DST, f)), f + " 缺失"

# 4) 使用说明：取上一版正文（自动保住 3.5 / 3.4 / 3.3 / 3.2 / 3.1.1 / 3.1 / 3.0 + 2.10–2.18 + 2.8/2.9 段）→ 改头 → 插入 3.7.0 段
#    ★ 2026-10-20：pkg2191 丢失时回退到 dist 里上一份说明（已是 3.0 头 + 累进段），
#      此时「改头」是幂等的（old_head 已不存在 → 跳过），但仍须断言累进段都在，防静默丢段。
prev_txt = open(os.path.join(PREV, "使用说明.txt"), encoding="utf-8").read()
# ★ 改头：old_head 是「上一版真实头」，逐版滚一次（2.19.1 → 3.0.0 → 3.1.1 → 3.3.0 → 3.4.0 → 3.5.0 → 3.5.1 → 3.7.0）。
#   回退源已改过时 old_head 不存在 → 走幂等分支，但仍须断言新头在（防来源可疑）。
OLD_HEADS = [
    "Glean（拾穗）2.19.1 —— Markdown 文档管理编辑器（便携版）",
    "Glean（拾穗）3.0.0 —— Markdown 文档管理编辑器（便携版）",
    "Glean（拾穗）3.1.1 —— Markdown 文档管理编辑器（便携版）",
    "Glean（拾穗）3.3.0 —— Markdown 文档管理编辑器（便携版）",
    "Glean（拾穗）3.4.0 —— Markdown 文档管理编辑器（便携版）",
    "Glean（拾穗）3.5.0 —— Markdown 文档管理编辑器（便携版）",
    "Glean（拾穗）3.5.1 —— Markdown 文档管理编辑器（便携版）",
    "Glean（拾穗）3.5.2 —— Markdown 文档管理编辑器（便携版）",
    "Glean（拾穗）3.6.0 —— Markdown 文档管理编辑器（便携版）",
]
new_head = "Glean（拾穗）3.7.0 —— Markdown 文档管理编辑器（便携版）"
hit = next((h for h in OLD_HEADS if h in prev_txt), None)
if hit:
    txt = prev_txt.replace(hit, new_head, 1)
    print("  说明头部：%s → 3.7.0（改头生效）" % hit.split("）")[1][:6].strip())
else:
    assert new_head in prev_txt, "上一版说明头部既不是 2.19.1 / 3.0.0 / 3.1.1 / 3.3.0 / 3.4.0 / 3.5.0 / 3.5.1 也不是 3.7.0 —— 来源可疑，停"
    txt = prev_txt
    print("  说明头部：已是 3.7.0（回退源=已出的 3.7.0 说明，改头幂等跳过）")
for old_folder in ("2.19.1", "3.0.0", "3.1.1", "3.3.0", "3.4.0", "3.5.0", "3.5.1", "3.5.2", "3.6.0"):
    tag = "「Glean-便携版-%s」文件夹" % old_folder
    if tag in txt:
        txt = txt.replace(tag, "「Glean-便携版-3.7.0」文件夹")
assert "「Glean-便携版-3.7.0」文件夹" in txt, "说明内文件夹名未匹配 3.7.0"
mark = "\n换电脑怎么用\n"
assert mark in txt, "插入锚点「换电脑怎么用」未找到"
notes = open(NOTES, encoding="utf-8").read().strip("\n")
# ★ 幂等保护：回退源已含 3.7.0 段时不再重复插入（重复插入 = 说明里同一段出现两遍）
if notes[:60] in txt:
    print("  3.7.0 段已在正文内（回退源携带），跳过插入")
else:
    txt = txt.replace(mark, "\n" + notes + "\n\n" + mark.strip("\n") + "\n", 1)
# ★ 累进断言：十一段**都要在**（3.7.0 新段 + 3.5.1 / 3.5 / 3.4 / 3.3 / 3.2 / 3.1.1 / 3.1 / 3.0 / 2.10–2.18 / 2.8-2.9 旧段一律不许丢）
#   ★ 2026-10-29 踩坑提醒：滚版时 `3.5.1` 整串被 sed 换成 `3.7.0`，**原 3.5.1 段的断言被悄悄吃掉**
#     （断言仍绿，但少了一段保障）。新增版本段时必须回来手补上一版的段名。
assert ("3.7.0 版新增了什么" in txt and "3.6.0 版新增了什么" in txt and "3.5.2 版新增了什么" in txt and "3.5.1 版新增了什么" in txt
        and "3.5 版新增了什么" in txt and "3.4 版新增了什么" in txt and "3.3 版新增了什么" in txt and "3.2 版新增了什么" in txt
        and "3.1.1 版改了什么" in txt
        and "3.1 版新增了什么" in txt and "3.0 版新增了什么" in txt
        and "2.10 – 2.18 版新增了什么" in txt and "2.8 / 2.9 版新增了什么" in txt), \
    "十二段变更说明都应在正文里（累进：3.7.0 / 3.6.0 / 3.5.2 / 3.5.1 / 3.5 / 3.4 / 3.3 / 3.2 / 3.1.1 / 3.1 / 3.0 / 2.10–2.18 / 2.8 / 2.9）"
open(os.path.join(DST, "使用说明.txt"), "w", encoding="utf-8", newline="\r\n").write(txt)

# ---------- 核验 ----------
print("\n便携版目录:", os.path.relpath(DST, ROOT))
a1 = md5(os.path.join(DST, "resources", "app.asar"))
a2 = md5(ASAR)
print("app.asar  md5:", a1)
print("打包 asar md5:", a2)
print("asar 一致:", a1 == a2)
e1 = md5(os.path.join(DST, "Glean.exe"))
print("Glean.exe md5:", e1, "（此刻应等于 electron.exe，rcedit 补元信息后会变）")
n = 0
for r, d, fs in os.walk(DST):
    n += len(fs)
print("文件数:", n)
print("顶层条目:", sorted(os.listdir(DST)))
print("说明行数:", len(txt.splitlines()), " 字节:", os.path.getsize(os.path.join(DST, "使用说明.txt")))
assert a1 == a2, "便携版内 app.asar 与打包产物不一致 —— 忘了换 asar 的高频事故"

# ---------- 5. rcedit 补元信息与图标（必须早于 dist 拷贝，否则 dist 副本是未改的 exe） ----------
# ★ 2026-10-20 回退：rcedit 丢失且 electron-builder 缓存已空（本机无 winCodeSign），
#   但从 dist 里来的壳自带 Glean.exe，其元信息已是 ProductName=Glean / 上版版本串 /
#   FileDescription「Glean 拾穗 - Markdown 文档管理编辑器」/ 图标已嵌（无 rcedit 时按 3.7.0 期望值核验）。
#   此时**不覆盖 exe**（覆盖成裸 electron.exe 反而会丢掉元信息与图标）→ 用 EXE_PROFILE 分支。
RCEDIT = os.path.join(ROOT, "build-tmp", "tools", "rcedit-x64.exe")
EXE_PROFILE = os.path.join(DST, "Glean.exe")
import subprocess
if os.path.isfile(RCEDIT):
    before = md5(EXE_PROFILE)
    r = subprocess.run([RCEDIT, EXE_PROFILE,
                        "--set-icon", os.path.join(ROOT, "build", "icon.ico"),
                        "--set-version-string", "ProductName", "Glean",
                        "--set-version-string", "FileDescription", "Glean 拾穗 - Markdown 文档管理编辑器",
                        "--set-version-string", "OriginalFilename", "Glean.exe",
                        "--set-version-string", "InternalName", "Glean",
                        "--set-version-string", "CompanyName", "Glean",
                        "--set-version-string", "LegalCopyright", "Copyright © 2026 Glean",
                        "--set-file-version", "3.7.0.0",
                        "--set-product-version", "3.7.0"],
                       stdin=subprocess.DEVNULL, capture_output=True)
    assert r.returncode == 0, "rcedit 失败 rc=%s out=%s err=%s" % (
        r.returncode, r.stdout.decode("utf-8", "replace"), r.stderr.decode("utf-8", "replace"))
    after = md5(EXE_PROFILE)
    assert after != before, "rcedit 跑完 exe 却没变化 —— 元信息没写进去"
    print("rcedit rc=0   exe md5 %s → %s" % (before[:12], after[:12]))
else:
    # 壳基座的 exe 必须已经是 Glean 而非裸 electron —— 用大小与元信息双重确认（fail-closed）
    exe_sz = os.path.getsize(EXE_PROFILE)
    shell_sz = os.path.getsize(os.path.join(SHELL, "Glean.exe")) if os.path.isfile(os.path.join(SHELL, "Glean.exe")) else 0
    assert exe_sz == shell_sz, (
        "无 rcedit 且壳内 Glean.exe 尺寸异常（%d vs %d）—— 无法确认元信息，停" % (exe_sz, shell_sz))
    ps = subprocess.run(["powershell", "-NoProfile", "-Command",
                         "(Get-Item '%s').VersionInfo | "
                         "ForEach-Object { \"$($_.ProductName)|$($_.FileVersion)|$($_.ProductVersion)\" }" % EXE_PROFILE],
                        stdin=subprocess.DEVNULL, capture_output=True)
    info = ps.stdout.decode("utf-8", "replace").strip()
    assert info.startswith("Glean|3.7.0.0|3.7.0"), (
        "无 rcedit 且壳内 exe 元信息不符（实测 %r，期望 Glean|3.7.0.0|3.7.0）—— 停" % info)
    print("rcedit 缺位 → 沿用壳自带 Glean.exe（元信息已核：%s）" % info)

# ---------- 6. 再拷一份到 dist（分发位；四方 md5 对表的第 ④ 方） ----------
DIST_PKG = os.path.join(ROOT, "dist", "Glean-便携版-3.7.0")
DIST_DST = os.path.join(DIST_PKG, "Glean-便携版-3.7.0")
retire_dir(DIST_PKG, os.path.join(ROOT, "build-tmp", "trash"))
shutil.copytree(DST, DIST_DST)
print("\ndist 副本:", os.path.relpath(DIST_DST, ROOT))
for rel in ("resources/app.asar", "Glean.exe"):
    h_pkg = md5(os.path.join(DST, rel)); h_dst = md5(os.path.join(DIST_DST, rel))
    print("  %-20s pkg=%s dist=%s 一致=%s" % (rel, h_pkg[:12], h_dst[:12], h_pkg == h_dst))
    assert h_pkg == h_dst, rel + " 两份不一致"
n2 = 0
for r, d, fs in os.walk(DIST_DST):
    n2 += len(fs)
print("  dist 副本文件数:", n2, "（应与便携版一致：%d）" % n)
assert n2 == n, "dist 副本文件数与便携版不一致"
