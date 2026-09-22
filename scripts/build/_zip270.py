# -*- coding: utf-8 -*-
"""v2.7.0 压 zip：从 pkg270 解包目录全量打包，保留 UTF-8 文件名标志位。
   沿用 v2.4.0 流程（r4 教训：必须解包后核验，不能只验构建目录）。
   已迁至 scripts/build/：以项目根为基准，避免依赖「从哪运行」。"""
import os, zipfile, hashlib

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.chdir(ROOT)

SRC = r"build-tmp\pkg270\Glean-便携版-2.7.0"
OUT = r"build-tmp\Glean-便携版-2.7.0.zip"
ARC_ROOT = "Glean-便携版-2.7.0"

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

print("files:", n)
print("size : %.1f MB" % (os.path.getsize(OUT) / 1048576))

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
print("RESULT:", "ZIP OK" if bad == 0 else "ZIP FAIL")
