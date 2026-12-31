"""Run against an extracted release, with a fixture writer and real local speech."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import urllib.request

import api

folder = Path(sys.argv[1]).resolve()
win = os.name == "nt"
exe = folder / ("ReelForge.exe" if win else "bin/reelforge")
if not win and (folder / "Contents/MacOS/reelforge-server").is_file():
    exe = folder / "Contents/MacOS/reelforge-server"
assert exe.is_file()
with tempfile.TemporaryDirectory() as temp:
    api.ROOT = temp
    root = Path(temp) / ".stack"
    root.mkdir()
    env = dict(os.environ, PORT="13100", OLLAMA_URL="http://127.0.0.1:11500",
               DATA_DIR=str(root / "local"), REELFORGE_CACHE=str(root / "cache"),
               REELFORGE_NO_BROWSER="1", REELFORGE_GL="swiftshader")
    brain = subprocess.Popen([sys.executable, Path(__file__).parent / "fixtures/fake_brain.py", "11500"])
    try:
        app = subprocess.Popen([exe], cwd=folder, env=env)
        try:
            for _ in range(100):
                assert app.poll() is None and brain.poll() is None
                try:
                    with urllib.request.urlopen(api.L + "/api/health", timeout=2) as r:
                        if json.load(r)["ok"]:
                            break
                except OSError:
                    time.sleep(.25)
            with urllib.request.urlopen(api.L) as r:
                assert b"Reelforge" in r.read()
            user = api.U()
            for _ in range(60):
                computer = user("GET", "/computer").j
                if computer["connected"] and computer["caps"]["kokoro"]:
                    break
                time.sleep(.5)
            else:
                raise RuntimeError("Worker or voice did not start")
            assert len(user("GET", "/skills").j) >= 14
            api.Video().idea_to_finished_file()
            print("Topic to narrated MP4, subtitles, and file download passed", flush=True)
            api.Studio().the_finished_video_follows_the_timeline()
            print("Studio timeline export passed", flush=True)
        finally:
            if win:
                subprocess.run(["taskkill.exe", "/T", "/F", "/PID", str(app.pid)])
            else:
                app.terminate()
            app.wait(timeout=30)
    finally:
        brain.terminate()
        brain.wait()
