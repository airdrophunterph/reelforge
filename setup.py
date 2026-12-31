"""Install the local worker into the extracted ReelForge folder."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
KIT = ROOT / "vendor/claude-animation-skills/kit"
VENV = KIT / ".venv"
PYTHON = VENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
MODELS = {
    "kokoro-v1.0.onnx": "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5",
    "voices-v1.0.bin": "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d",
}


def digest(file):
    with file.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def install():
    if not (3, 11) <= sys.version_info[:2] <= (3, 13):
        sys.exit("Please use Python 3.11, 3.12 or 3.13.")
    for cmd in ("node", "npm", "ffmpeg", "ffprobe", "curl"):
        if not shutil.which(cmd):
            sys.exit(f"Missing {cmd}. See README.md for installation instructions.")
    if int(subprocess.check_output(["node", "-p", "process.versions.node.split('.')[0]"])) < 24:
        sys.exit("Please install Node.js 24 or newer.")
    print("Installing the voice and rendering tools...", flush=True)
    subprocess.run([sys.executable, "-m", "venv", str(VENV)], check=True)
    subprocess.run([PYTHON, "-m", "pip", "install", "-r", ROOT / "worker/requirements.txt"], check=True)
    subprocess.run([shutil.which("npm"), "ci", "--ignore-scripts", "--no-audit", "--no-fund"], cwd=KIT, check=True)
    subprocess.run(["node", "node_modules/playwright/cli.js", "install", "chromium", "--only-shell"], cwd=KIT, check=True)
    (KIT / "models").mkdir(exist_ok=True)
    for name, expected in MODELS.items():
        file = KIT / "models" / name
        if file.is_file() and digest(file) == expected:
            continue
        url = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/" + name
        part = file.with_suffix(".part")
        subprocess.run(["curl", "-fL", "--retry", "3", "-o", part, url], check=True)
        if digest(part) != expected:
            part.unlink()
            sys.exit(f"Checksum failed for {name}. Please retry setup.")
        part.replace(file)
    subprocess.run([PYTHON, "-c", "import requests, numpy, soundfile, PIL, kokoro_onnx, espeakng_loader"], check=True)
    print("ReelForge is ready.")


if __name__ == "__main__":
    install()
