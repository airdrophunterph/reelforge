"""Makes a full 10-minute video on the test copy with the fake AI, and checks the file. Takes several minutes, so run it alone:
tests/stack.sh up && python3 tests/long.py [seconds] [1080p]"""
import json, subprocess, sys, time
from api import ROOT, U, eq, project, writer
secs, res = (sys.argv[1:] + ["600", "720p"][len(sys.argv) - 1:])[:2]
u = U(); writer(u); p = project(u, config={"resolution": res, "duration": secs}, subtitles={"style": "classic"}); job = u("POST", f"/projects/{p}/make").j["jobId"]; print(u.email, job, flush=True); said = ""
while True:
    j = u("GET", f"/jobs/{job}").j
    if j["status"] not in ("queued", "running"): break
    if j["stage"][:12] != said[:12]: said = j["stage"]; print(time.strftime("%X"), said, round(j["progress"], 2), flush=True)
    time.sleep(1)
eq(j["status"], "done", j["error"]); f = f"{ROOT}/.stack/local/{j['result']['video']}"
i = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", f], capture_output=True, text=True).stdout); v, a = i["streams"]
print("picture", v["duration"], "sound", a["duration"], "MB", int(i["format"]["size"]) // 10**6); assert abs(float(v["duration"]) - float(a["duration"])) < .1, "picture and sound have the same length"
last = [l for l in open(f"{ROOT}/.stack/local/{j['result']['srt']}").read().split("\n") if "-->" in l][-1]; print("last subtitle", last)
t = u("GET", f"/jobs/{job}/timing").j; print("made in", round(t["elapsed"] / 1000), "s;", {k: round(x / 1000) for k, x in sorted(t["parts"].items(), key=lambda x: -x[1])}, t["written"], "scenes")
