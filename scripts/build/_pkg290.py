# -*- coding: utf-8 -*-
"""v2.9.0 便携版装配：pkg270 完整壳 + 当前 electron.exe + 手工 asar + outputs + 说明。
   说明：electron-builder --dir 在本环境挂死（app-builder 静止 20 分钟，2026-09-23 实测），
   而 pkg270 是 2.7.0 完整可运行壳；已核对核心 dll（ffmpeg/d3dcompiler/libEGL/libGLESv2/
   vk_swiftshader）md5 与当前 node_modules/electron/dist 完全一致 = 同版 electron 33 运行时。
   故壳复用 pkg270，仅 Glean.exe 用当前 electron.exe 覆盖 + rcedit 补 2.9.0 元信息（本脚本后手工跑），
   resources/app.asar 换成按 build.files 白名单 stage 的 2.9.0 那份。"""
import os, shutil, hashlib

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, "build-tmp", "pkg270", "Glean-便携版-2.7.0")
PKG = os.path.join(ROOT, "build-tmp", "pkg290")
DST = os.path.join(PKG, "Glean-便携版-2.9.0")
ASAR = os.path.join(ROOT, "build-tmp", "app-2.9.0.asar")
ELECTRON_EXE = os.path.join(ROOT, "node_modules", "electron", "dist", "electron.exe")
NOTES = os.path.join(ROOT, "build-tmp", "_relnotes290.txt")

assert os.path.isdir(SRC), "缺壳基座 pkg270"
assert os.path.isfile(ASAR), "先打 asar"
assert os.path.isfile(ELECTRON_EXE), "缺 node_modules/electron/dist/electron.exe"

if os.path.exists(PKG):
    shutil.rmtree(PKG)
shutil.copytree(SRC, DST)

# 1) Glean.exe：用当前 electron 发行 exe 覆盖（rcedit 稍后补名称/版本/图标）
shutil.copy2(ELECTRON_EXE, os.path.join(DST, "Glean.exe"))

# 2) 换成按白名单 stage 的 asar
shutil.copy2(ASAR, os.path.join(DST, "resources", "app.asar"))

# 3) 样例库 outputs（首次启动自动登记为第一个库）——基座里已带，校验在即可
assert os.path.isdir(os.path.join(DST, "outputs")), "outputs 缺失"

# 4) CLI shim（基座已带，校验在即可）
for f in ("glean.cmd", "glean-mcp.cmd"):
    assert os.path.isfile(os.path.join(DST, f)), f + " 缺失"

# 5) 使用说明：改版本头 + 插入 2.8/2.9 段
txt = open(os.path.join(DST, "使用说明.txt"), encoding="utf-8").read()
old_head = "Glean（拾穗）2.7.0 —— Markdown 文档管理编辑器（便携版）"
new_head = "Glean（拾穗）2.9.0 —— Markdown 文档管理编辑器（便携版）"
assert old_head in txt, "说明文件头未匹配（期望 2.7.0 头）"
txt = txt.replace(old_head, new_head, 1)
txt = txt.replace("「Glean-便携版-2.7.0」文件夹", "「Glean-便携版-2.9.0」文件夹")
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
print("Glean.exe = 当前 electron:", md5(os.path.join(DST, "Glean.exe")) == md5(ELECTRON_EXE))
n = 0
for r, d, fs in os.walk(DST):
    n += len(fs)
print("文件数:", n)
print("顶层条目:", sorted(os.listdir(DST)))
print("说明行数:", len(txt.splitlines()))
