# -*- coding: utf-8 -*-
"""v3.0.0-alpha.7 压 zip：从 pkg3000a7 装配目录全量打包，保留 UTF-8 文件名标志位，再拷一份到 dist。

   沿用 v2.7 流程（r4 教训：必须解包后逐条核 md5，不能只验构建目录）。
   产出两份同 md5 的 zip：build-tmp/Glean-便携版-3.0.0-alpha.7.zip（构建区留痕）
                        dist/Glean-便携版-3.0.0-alpha.7.zip（分发位）"""
import os, zipfile, hashlib, shutil

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.chdir(ROOT)

SRC = os.path.join("build-tmp", "pkg3000a7", "Glean-便携版-3.0.0-alpha.7")
OUT = os.path.join("build-tmp", "Glean-便携版-3.0.0-alpha.7.zip")
OUT_DIST = os.path.join("dist", "Glean-便携版-3.0.0-alpha.7.zip")
ARC_ROOT = "Glean-便携版-3.0.0-alpha.7"

assert os.path.isdir(SRC), "先跑 scripts/build/_pkg3000a7.py 装配便携版目录"
if os.path.exists(OUT):
    os.remove(OUT)

n = 0
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for root, dirs, files in os.walk(SRC):
        dirs.sort()
        for f in sorted(files):
            p = os.path.join(root, f)
            arc = ARC_ROOT + "/" + os.path.relpath(p, SRC).replace(os.sep, "/")
            z.write(p, arc)
            n += 1

size = os.path.getsize(OUT)
print("files:", n)
print("size : %.1f MB" % (size / 1048576))

# md5 逐项核对：zip 内文件 vs 源文件
bad = 0
with zipfile.ZipFile(OUT) as z:
    names = [i.filename for i in z.infolist() if not i.is_dir()]
    for info in z.infolist():
        if info.is_dir():
            continue
        rel = info.filename.split("/", 1)[1].replace("/", os.sep)
        src = os.path.join(SRC, rel)
        if not os.path.exists(src):
            print("MISSING-SRC:", info.filename); bad += 1; continue
        h1 = hashlib.md5(z.read(info)).hexdigest()
        h2 = hashlib.md5(open(src, "rb").read()).hexdigest()
        if h1 != h2:
            print("MD5-DIFF:", info.filename); bad += 1
print("checked:", len(names), "bad:", bad)

# 拷到分发位并核对两份一致
os.makedirs("dist", exist_ok=True)
shutil.copy2(OUT, OUT_DIST)
h_b = hashlib.md5(open(OUT, "rb").read()).hexdigest()
h_d = hashlib.md5(open(OUT_DIST, "rb").read()).hexdigest()
print("md5 build-tmp zip:", h_b)
print("md5 dist     zip:", h_d)
print("两份一致:", h_b == h_d)
print("RESULT:", "ZIP OK" if (bad == 0 and h_b == h_d) else "ZIP FAIL")
