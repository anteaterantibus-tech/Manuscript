import sys, shutil, zipfile

base, dex, out = sys.argv[1], sys.argv[2], sys.argv[3]
shutil.copyfile(base, out)
with zipfile.ZipFile(out, 'a', zipfile.ZIP_DEFLATED) as z:
    zi = zipfile.ZipInfo('classes.dex')
    zi.compress_type = zipfile.ZIP_STORED
    zi.external_attr = 0o644 << 16
    with open(dex, 'rb') as f:
        z.writestr(zi, f.read())
print('added classes.dex ->', out)
