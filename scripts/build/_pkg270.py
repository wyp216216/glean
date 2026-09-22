# -*- coding: utf-8 -*-
"""v2.7.0 便携版装配：win-unpacked（electron-builder 出）+ 手工 asar + outputs + 说明。
   沿用 v2.6 口径：exe 元信息由 rcedit 单独补（signAndEditExecutable=false），
   resources/app.asar 换成按 build.files 白名单 stage 出来的那份。"""
import os, shutil, hashlib, json

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, "dist", "win-unpacked")
PKG = os.path.join(ROOT, "build-tmp", "pkg270")
DST = os.path.join(PKG, "Glean-便携版-2.7.0")
ASAR = os.path.join(ROOT, "build-tmp", "app-2.7.0.asar")
PREV = os.path.join(ROOT, "build-tmp", "pkg260", "Glean-便携版-2.6.0")
NOTES = os.path.join(ROOT, "build-tmp", "_relnotes270.txt")

assert os.path.isdir(SRC), "先跑 electron-builder --dir"
assert os.path.isfile(ASAR), "先打 asar"

if os.path.exists(PKG):
    shutil.rmtree(PKG)
shutil.copytree(SRC, DST)

# 1) 换成按白名单 stage 的 asar
shutil.copy2(ASAR, os.path.join(DST, "resources", "app.asar"))

# 2) 样例库 outputs（首次启动自动登记为第一个库）
shutil.copytree(os.path.join(PREV, "outputs"), os.path.join(DST, "outputs"))

# 3) CLI shim（运行时也会自建，预置一份保证「拷过去就有」）
for f in ("glean.cmd", "glean-mcp.cmd"):
    shutil.copy2(os.path.join(PREV, f), os.path.join(DST, f))

# 4) 使用说明：改版本头 + 插入 2.5/2.6 + 2.7 段
txt = open(os.path.join(PREV, "使用说明.txt"), encoding="utf-8").read()
old_head = "Glean（摘抄集）2.4.0 —— Markdown 文档管理编辑器（便携版）"
new_head = "Glean（拾穗）2.7.0 —— Markdown 文档管理编辑器（便携版）"
assert old_head in txt, "说明文件头未匹配"
txt = txt.replace(old_head, new_head, 1)
txt = txt.replace("「Glean-便携版-2.4.0」文件夹", "「Glean-便携版-2.7.0」文件夹")
mark = "\n换电脑怎么用\n"
assert mark in txt, "插入锚点未找到"
notes = open(NOTES, encoding="utf-8").read()
txt = txt.replace(mark, "\n" + notes + mark, 1)
open(os.path.join(DST, "使用说明.txt"), "w", encoding="utf-8", newline="\r\n").write(txt)

# ---- 核验 ----
def md5(p):
    return hashlib.md5(open(p, "rb").read()).hexdigest()

print("便携版目录:", os.path.relpath(DST, ROOT))
print("app.asar  md5:", md5(os.path.join(DST, "resources", "app.asar")))
print("打包 asar md5:", md5(ASAR))
print("asar 一致:", md5(os.path.join(DST, "resources", "app.asar")) == md5(ASAR))
n = 0
for r, d, fs in os.walk(DST):
    n += len(fs)
print("文件数:", n)
print("顶层条目:", sorted(os.listdir(DST)))
print("说明行数:", len(txt.splitlines()))
