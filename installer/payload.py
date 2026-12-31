"""Build the desktop runtime payload. Run on the release build machine only."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "release/v020/tools"
OUT.mkdir(parents=True, exist_ok=True)
KIT = Path("vendor/claude-animation-skills/kit")
UV = {
    "aarch64-apple-darwin": "9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1",
    "x86_64-apple-darwin": "07fdb9ee2c47f75a690aa112499a47795d16f4d4c6003e1fb039d129a7f75f45",
    "x86_64-pc-windows-msvc": "4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f",
}


def get_uv(tmp, target):
    win = "windows" in target
    name = "uv-" + target + (".zip" if win else ".tar.gz")
    archive = tmp / name
    url = "https://github.com/astral-sh/uv/releases/download/0.14.0/" + name
    subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", archive, url], check=True)
    assert hashlib.sha256(archive.read_bytes()).hexdigest() == UV[target]
    result = tmp / target
    if win:
        with zipfile.ZipFile(archive) as z:
            result.write_bytes(z.read("uv.exe"))
    else:
        with tarfile.open(archive) as t:
            result.write_bytes(t.extractfile("uv-" + target + "/uv").read())
    result.chmod(0o755)
    return result


with tempfile.TemporaryDirectory() as td:
    tmp = Path(td)
    shutil.copy(ROOT / "installer/UV-LICENSE", OUT)
    if os.name == "nt":
        shutil.copy(get_uv(tmp, "x86_64-pc-windows-msvc"), OUT / "uv.exe")
    else:
        subprocess.run(["lipo", "-create", get_uv(tmp, "aarch64-apple-darwin"),
                        get_uv(tmp, "x86_64-apple-darwin"), "-output", OUT / "uv"], check=True)
        subprocess.run(["codesign", "--force", "--sign", "-", OUT / "uv"], check=True)
    for name in ("package.json", "package-lock.json"):
        shutil.copy(ROOT / KIT / name, tmp)
    subprocess.run([shutil.which("npm"), "ci", "--ignore-scripts", "--no-fund", "--no-audit"], cwd=tmp, check=True)
    paths = ["vendor", "voice/voices", "worker", "web/package.json", "web/components/editor/studio/draw.ts",
             "web/components/editor/studio/timeline.ts", "installer/bootstrap.py", "installer/tools.json",
             "installer/requirements.lock", "installer/requirements-intel.lock", "LICENSE", "NOTICE.md"]
    files = subprocess.check_output(["git", "ls-files", "-z", "--", *paths], cwd=ROOT).decode().split("\0")
    assert "installer/bootstrap.py" in files and "worker/worker.py" in files
    with zipfile.ZipFile(OUT / "runtime.zip", "w", zipfile.ZIP_DEFLATED) as z:
        for name in filter(None, files):
            z.write(ROOT / name, name)
        for p in (tmp / "node_modules").rglob("*"):
            if p.is_file() and not p.is_symlink() and ".bin" not in p.parts:
                z.write(p, KIT / p.relative_to(tmp))
