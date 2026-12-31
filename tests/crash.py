"""Kills the test copy while it writes and while it draws, starts it again, and expects both videos to be finished.
Run alone, after tests/stack.sh up: python3 tests/crash.py"""
import os, signal, subprocess, time
from api import ROOT, U, ended, login, project, ready, row, writer
def crash(u, job, busy):
    j = {}
    for _ in range(100):
        j = u("GET", f"/jobs/{job}").j
        if busy(j): break
        time.sleep(.1)
    assert busy(j), j
    print("before:", j["type"], j["status"], j["stage"], j["progress"])
    os.kill(int(open(f"{ROOT}/.stack/app.pid").read()), signal.SIGKILL); subprocess.run([f"{ROOT}/stack.sh", "app"], check=True)
    j = ended(u, job); print("after:", j["status"], j["error"]); assert j["status"] == "done"
o, r = login("owner@test.local", "password-1"); assert r.code == 200, "sign up owner@test.local first on a new test copy"
old = [c["id"] for c in o("GET", "/connections").j if c["kind"] == "brain"]
for c in old: o("DELETE", f"/connections/{c}")
c = o("POST", "/connections", {"kind": "brain", "provider": "claude_cli"}).j["id"] # the stand-in from tests/fixtures/bin
job = o("POST", f"/projects/{project(o, 'SLOW_AI cats')}/make").j["jobId"]; time.sleep(1.5); left = row("select id from jobs where type='ai'"); assert left
crash(o, job, lambda j: j["type"] == "make" and j["status"] == "running")
assert not row("select 1 from jobs where id=?", *left), "nobody waits for the old question, so it is dropped"
u = U(); writer(u)
crash(u, u("POST", f"/projects/{ready(u, scenes=4)}/render", {}).j["jobId"], lambda j: j["status"] == "running" and j["progress"] > 0)
j2 = row("select id from jobs where user_id=? order by created_at desc", u.id)[0]; t = u("GET", f"/jobs/{j2}/timing").j; assert all(x["t1"] for x in t["steps"]) and sum(x["kind"] == "queue" for x in t["steps"]) == 2, t["steps"]; print("timing: every step closed, the stop is not counted:", round(t["elapsed"] / 1000), "s")
