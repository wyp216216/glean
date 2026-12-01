# -*- coding: utf-8 -*-
"""从 dist zip 反提取 app.asar，证明「分发包内的 app.asar == 已核验的 v2.7.0 asar」。
   r4 教训：不能只验构建目录，必须验最终分发包。
   已迁至 scripts/build/：以项目根为基准。"""
import zipfile, os, hashlib

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.chdir(ROOT)

ZIP = r"dist\Glean-便携版-2.7.0.zip"
ARCN = "Glean-便携版-2.7.0/resources/app.asar"
DST = r"build-tmp\verify270\app.asar"

os.makedirs(os.path.dirname(DST), exist_ok=True)
with zipfile.ZipFile(ZIP) as z:
    names = z.namelist()
    assert ARCN in names, "zip 内缺少 app.asar：" + ARCN
    data = z.read(ARCN)
with open(DST, "wb") as f:
    f.write(data)

h_zip = hashlib.md5(data).hexdigest()
h_src = hashlib.md5(open(r"build-tmp\app-2.7.0.asar", "rb").read()).hexdigest()
h_pkg = hashlib.md5(open(r"build-tmp\pkg270\Glean-便携版-2.7.0\resources\app.asar", "rb").read()).hexdigest()
h_dst = hashlib.md5(open(r"dist\Glean-便携版-2.7.0\Glean-便携版-2.7.0\resources\app.asar", "rb").read()).hexdigest()

print("zip 内 app.asar 大小 :", len(data))
print("md5 zip        :", h_zip)
print("md5 打包产物   :", h_src)
print("md5 pkg270     :", h_pkg)
print("md5 dist       :", h_dst)
print("四者一致       :", len({h_zip, h_src, h_pkg, h_dst}) == 1)
print("RESULT:", "EXTRACT OK" if len({h_zip, h_src, h_pkg, h_dst}) == 1 else "EXTRACT FAIL")
