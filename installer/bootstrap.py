"""Private tools for one ReelForge installation. No system PATH or shell configuration changes."""
import base64
import gzip
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import zipfile

import requests

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / "bin"
KIT = ROOT / "vendor/claude-animation-skills/kit"
WIN = os.name == "nt"
EXE = ".exe" if WIN else ""
PLATFORM = "win32-x64" if WIN else "darwin-" + ("arm64" if platform.machine() == "arm64" else "x64")
TOOLS = json.loads(Path(__file__).with_name("tools.json").read_text())[PLATFORM]
MODELS = {
    "kokoro-v1.0.onnx": "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5",
    "voices-v1.0.bin": "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
}


def download(url, checksum, dest):
    sha256 = checksum.startswith("sha256:")
    expected = bytes.fromhex(checksum[7:]) if sha256 else base64.b64decode(checksum.removeprefix("sha512-"))
    part = dest.with_suffix(".part")
    for attempt in range(3):
        digest = hashlib.sha256() if sha256 else hashlib.sha512()
        try:
            with requests.get(url, stream=True, timeout=(20, 120)) as r:
                r.raise_for_status()
                with part.open("wb") as out:
                    for chunk in r.iter_content(1024 * 1024):
                        digest.update(chunk)
                        out.write(chunk)
            if digest.digest() != expected:
                raise ValueError("Checksum mismatch")
            part.replace(dest)
            return
        except (requests.RequestException, ValueError):
            part.unlink(missing_ok=True)
            if attempt == 2:
                raise RuntimeError("Could not verify the download of " + dest.name) from None
            time.sleep(2 ** attempt)


def tool(name):
    exe = BIN / (name + EXE)
    if exe.exists():
        return exe
    print("Downloading " + name, flush=True)
    url, checksum = TOOLS[name]
    with tempfile.TemporaryDirectory(dir=BIN) as td:
        tmp = Path(td)
        archive = tmp / "download"
        download(url, checksum, archive)
        file = tmp / exe.name
        if name in ("ffmpeg", "ffprobe"):
            with gzip.open(archive) as src, file.open("wb") as out:
                shutil.copyfileobj(src, out)
        elif url.endswith(".zip"):
            with zipfile.ZipFile(archive) as z:
                file.write_bytes(z.read(next(n for n in z.namelist() if n.endswith("/" + exe.name))))
        else:
            with tarfile.open(archive, "r|gz") as t:
                for m in t:
                    if not m.isfile():
                        continue
                    base = Path(m.name).name
                    if base == exe.name:
                        output = file
                    elif name == "codex" and "/bin/" in m.name and base.startswith("codex-"):
                        output = tmp / base
                    else:
                        continue
                    with t.extractfile(m) as src, output.open("wb") as out:
                        shutil.copyfileobj(src, out)
                    output.chmod(0o755)
                    if name != "codex":
                        break
        file.chmod(0o755)
        for p in tmp.glob("codex-*"):
            p.replace(BIN / p.name)
        file.replace(exe)
    return exe


def setup():
    for name in ("node", "ffmpeg", "ffprobe"):
        subprocess.run([tool(name), "-version" if name != "node" else "--version"], check=True, stdout=subprocess.DEVNULL)
    print("Installing the animation browser", flush=True)
    subprocess.run([BIN / ("node" + EXE), "node_modules/playwright/cli.js", "install", "chromium", "--only-shell"], cwd=KIT, check=True)
    print("Preparing local narration", flush=True)
    (KIT / "models").mkdir(exist_ok=True)
    for name, digest in MODELS.items():
        file = KIT / "models" / name
        if file.exists():
            with file.open("rb") as src:
                if hashlib.file_digest(src, "sha256").hexdigest() == digest:
                    continue
        download("https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/" + name, "sha256:" + digest, file)
    import kokoro_onnx, soundfile, PIL, numpy, espeakng_loader
    subprocess.run([BIN / ("node" + EXE), "-e",
                    "require('three');require('playwright').chromium.launch({chromiumSandbox:true}).then(b=>b.close())"], cwd=KIT, check=True)


if __name__ == "__main__":
    BIN.mkdir(exist_ok=True)
    if len(sys.argv) == 1:
        setup()
    elif sys.argv[1] in ("codex", "claude"):
        subprocess.run([tool(sys.argv[1]), "--version"], check=True)
    else:
        sys.exit("Unknown writer")
