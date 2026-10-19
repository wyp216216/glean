# -*- coding: utf-8 -*-
"""v3.0.0-alpha.7 从 dist zip 反提取 app.asar，四方 md5 对表
   （zip 内 / 打包产物 build-tmp / pkg3000a7 便携版目录 / dist 副本）。
   r4 教训：不能只验构建目录，必须验最终分发包 —— 用户实际拿到的是 zip。

   同时核一条**签名链**：zip 内的 Glean.exe 必须与便携版目录里的 Glean.exe 逐字节一致。
   （历史上「换了 asar 忘了换 exe」或反之都出现过，只对 asar 一方不够。）"""
import zipfile, os, hashlib

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.chdir(ROOT)

VER = "3.0.0-alpha.7"
TOKEN = "3000a7"   # 构建区目录 token（VER 含 --/字母，不能直接进目录名）
ZIP = os.path.join("dist", "Glean-便携版-%s.zip" % VER)
ARCN = "Glean-便携版-%s/resources/app.asar" % VER
EXEN = "Glean-便携版-%s/Glean.exe" % VER
DST = os.path.join("build-tmp", "verify%s" % TOKEN, "app.asar")

os.makedirs(os.path.dirname(DST), exist_ok=True)
with zipfile.ZipFile(ZIP) as z:
    names = z.namelist()
    assert ARCN in names, "zip 内缺少 app.asar：" + ARCN
    assert EXEN in names, "zip 内缺少 exe：" + EXEN
    data = z.read(ARCN)
    exe_data = z.read(EXEN)
with open(DST, "wb") as f:
    f.write(data)


def md5f(p):
    return hashlib.md5(open(p, "rb").read()).hexdigest()


h_zip = hashlib.md5(data).hexdigest()
h_src = md5f(os.path.join("build-tmp", "app-%s.asar" % TOKEN))
h_pkg = md5f(os.path.join("build-tmp", "pkg%s" % TOKEN,
                          "Glean-便携版-%s" % VER, "resources", "app.asar"))
h_dst = md5f(os.path.join("dist", "Glean-便携版-%s" % VER, "Glean-便携版-%s" % VER,
                          "resources", "app.asar"))

print("zip 内 app.asar 大小 :", len(data))
print("md5 zip(解出)   :", h_zip)
print("md5 打包产物    :", h_src)
print("md5 便携版目录  :", h_pkg)
print("md5 dist 副本   :", h_dst)
four = len({h_zip, h_src, h_pkg, h_dst}) == 1
print("四方一致        :", four)

h_exe_zip = hashlib.md5(exe_data).hexdigest()
h_exe_pkg = md5f(os.path.join("build-tmp", "pkg%s" % TOKEN, "Glean-便携版-%s" % VER, "Glean.exe"))
h_exe_dst = md5f(os.path.join("dist", "Glean-便携版-%s" % VER, "Glean-便携版-%s" % VER, "Glean.exe"))
print("md5 exe zip     :", h_exe_zip, " 大小", len(exe_data))
print("md5 exe 便携版  :", h_exe_pkg)
print("md5 exe dist    :", h_exe_dst)
three = len({h_exe_zip, h_exe_pkg, h_exe_dst}) == 1
print("exe 三处一致    :", three)

# zip 内文件数 / 条目完整性
with zipfile.ZipFile(ZIP) as z:
    nfiles = len([i for i in z.infolist() if not i.is_dir()])
print("zip 内文件数    :", nfiles)

ok = four and three
print("RESULT:", "EXTRACT OK" if ok else "EXTRACT FAIL")
assert ok, "四方/三处 md5 不一致"
