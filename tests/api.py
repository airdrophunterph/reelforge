"""API tests against the isolated copy (tests/stack.sh up && tests/stack.sh hosted). Test accounts and a fake AI only.
Run all: python3 tests/api.py     One group: python3 tests/api.py Video     Groups run at the same time."""
import json, os, re, sqlite3, subprocess, sys, threading, time, traceback, urllib.error, urllib.parse, urllib.request, uuid
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.dirname(os.path.abspath(__file__)); L, W = "http://127.0.0.1:13100", "http://127.0.0.1:13200"
DB = lambda n="local": sqlite3.connect(f"{ROOT}/.stack/{n}/reelforge.db", timeout=10)
def row(q, *a, db="local"):
    c = DB(db)
    try: return c.execute(q, a).fetchone()
    finally: c.close()

class R:
    def __init__(s, code, body, h): s.code, s.raw, s.h = code, body, h; s.j = json.loads(body) if body[:1] in b"{[" and body else None
class U:
    """One signed-in browser."""
    def __init__(s, base=L, email=None, pw="password-1", new=True):
        s.base, s.cookie, s.email, s.pw = base, "", email or f"t{uuid.uuid4().hex[:12]}@test.local", pw
        if new: r = s("POST", "/auth/register", {"email": s.email, "password": pw, "name": "Test"}); assert r.code == 200, r.raw; s.id = r.j["id"]
    def __call__(s, m, p, body=None, headers=None, raw=None):
        h = {"Content-Type": "application/json", **({"Cookie": s.cookie} if s.cookie else {}), **(headers or {})}
        q = urllib.request.Request(s.base + "/api" + p, method=m, headers=h, data=raw if raw is not None else (json.dumps(body).encode() if body is not None else None))
        try: r = urllib.request.urlopen(q, timeout=60)
        except urllib.error.HTTPError as e: r = e
        out = R(r.status if hasattr(r, "status") else r.code, r.read(), r.headers); c = r.headers.get("Set-Cookie", "")
        if c.startswith("rf_session="): s.cookie = c.split(";")[0]
        return out
def login(email, pw, base=L):
    u = U(base, email, pw, new=False); return u, u("POST", "/auth/login", {"email": email, "password": pw})
def eq(a, b, note=""): assert a == b, f"{note} got {a!r}, expected {b!r}"
def writer(u): r = u("POST", "/connections", {"kind": "brain", "provider": "ollama", "model": "fixture:latest"}); eq(r.code, 200, r.raw); return r.j["id"]
def project(u, text="why cats purr", **state): r = u("POST", "/projects", {"title": "Cats", "state": {"topic": {"mode": "idea", "text": text}, "config": {"resolution": "720p"}, **state}}); eq(r.code, 200, r.raw); return r.j["id"]
def ended(u, job, limit=100, until=("done", "failed", "canceled")):
    end = time.time() + limit
    while time.time() < end:
        j = u("GET", f"/jobs/{job}").j
        if j["status"] in until and (j["type"] != "make" or j["status"] != "done"): return j
        time.sleep(.4)
    raise AssertionError(f"job did not end: {j}")
def ready(u, shot="A cat naps.", scenes=1):
    """A video with a script and scenes already in it, so a render can start at once."""
    s = [{"text": "Cats purr when happy.", "emotion": "happy", "take": 0}] * scenes
    sc = [{"id": f"s{i}", "sentences": [i], "skill": "dan-koe", "shot": f"{shot} {i} {uuid.uuid4().hex[:5]}", "words": "", "take": 0, "transition": "cut"} for i in range(scenes)]
    p = project(u); d = u("GET", f"/projects/{p}").j; d["state"].update(script={"sentences": s}, scenes=sc)
    eq(u("PATCH", f"/projects/{p}", {"state": d["state"], "rev": d["rev"]}).code, 200); return p

class Accounts:
    def sign_up_checks_input(s):
        a = U(new=False)
        for b in ({"email": "nope", "password": "password-1"}, {"email": "a@b.co", "password": "short"}, {"email": "a@b.co", "password": "x" * 73}, {"email": "A <a@b.co>", "password": "password-1"}): eq(a("POST", "/auth/register", b).code, 400, b)
        u = U(); eq(a("POST", "/auth/register", {"email": u.email.upper(), "password": "password-1"}).code, 409)
        h = row("select password_hash,is_owner from users where id=?", u.id); assert h[0].startswith("$2a$12$") and h[1] == 0, h
    def sign_in_gives_one_message_for_every_failure(s):
        u = U(); _, a = login(u.email, "wrong-pass"); _, b = login("nobody@test.local", "wrong-pass"); eq(a.code, 401); eq(a.raw, b.raw)
        v, ok = login(u.email, u.pw); eq(ok.code, 200); c = ok.h["Set-Cookie"].lower(); assert "httponly" in c and "samesite=lax" in c, c
        assert "password" not in v("GET", "/me").raw.decode()
    def everything_needs_a_session(s):
        a = U(new=False)
        for m, p in [("GET", "/me"), ("GET", "/projects"), ("POST", "/projects"), ("GET", "/connections"), ("GET", "/skills"), ("GET", "/computer"), ("GET", "/system/stats"), ("GET", "/files/users/x/y"), ("POST", "/ai/script"), ("GET", "/jobs/x"), ("DELETE", "/link"), ("GET", "/brand-kits"), ("GET", "/presets"), ("GET", "/analytics"), ("GET", "/pace"), ("GET", "/jobs/x/timing")]: eq(a(m, p).code, 401, p)
        a.cookie = "rf_session=eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0."; eq(a("GET", "/me").code, 401, "unsigned token")
    def changing_the_password_ends_other_sessions(s):
        u = U(); other, _ = login(u.email, u.pw); eq(other("GET", "/me").code, 200)
        eq(u("POST", "/me/password", {"current": "wrong-pass", "new": "password-2"}).code, 403); eq(u("POST", "/me/password", {"current": u.pw, "new": "short"}).code, 400)
        eq(u("POST", "/me/password", {"current": u.pw, "new": "password-2"}).code, 200); eq(u("GET", "/me").code, 200); eq(other("GET", "/me").code, 401); eq(login(u.email, u.pw)[1].code, 401); eq(login(u.email, "password-2")[1].code, 200)
    def reset_link_works_once(s):
        u = U(); a = U(new=False); eq(a("POST", "/auth/forgot", {"email": u.email}).raw, a("POST", "/auth/forgot", {"email": "nobody@test.local"}).raw)
        time.sleep(.3); tok = re.findall(r"reset\?token=(\w+)", open(f"{ROOT}/.stack/app.log").read())[-1]; assert tok not in str(row("select token_hash from password_resets where user_id=?", u.id))
        eq(a("POST", "/auth/reset", {"token": tok, "password": "password-3"}).code, 200); eq(u("GET", "/me").code, 401); eq(a("POST", "/auth/reset", {"token": tok, "password": "password-4"}).code, 400); eq(login(u.email, "password-3")[1].code, 200)
    def settings_are_saved(s):
        u = U(); eq(u("PATCH", "/me", {"theme": "purple"}).code, 400); eq(u("PATCH", "/me", {"prefs": {"x": "y" * 21000}}).code, 400)
        u("PATCH", "/me", {"theme": "dark", "name": " Ana ", "prefs": {"defaults": {"type": "Comedy"}}}); u("PATCH", "/me", {"prefs": {"setup": {"done": True}}}); m = u("GET", "/me").j
        eq((m["theme"], m["name"], m["prefs"]), ("dark", "Ana", {"defaults": {"type": "Comedy"}, "setup": {"done": True}}))
    def other_sites_cannot_make_changes(s):
        u = U()
        for site in ("cross-site", "same-site"): eq(u("POST", "/projects", {}, {"Sec-Fetch-Site": site}).code, 403, site)
        eq(u("POST", "/projects", {}, {"Sec-Fetch-Site": "same-origin"}).code, 200); eq(u("POST", "/projects", raw=b"{oops").code, 400)
        try: eq(u("POST", "/projects", raw=b'{"title":"' + b"x" * (21 << 20) + b'"}').code, 413)
        except (urllib.error.URLError, ConnectionError): pass # it may hang up before reading all of it

FIL = {"provider": "omnivoice-fil", "voice": "luz", "speed": 1, "pause": 0, "mode": "auto"}
def told(u, lines, scenes=None, audio=FIL, **more):
    """A Taglish video with these lines, ready to be directed and recorded."""
    p = project(u, config={"resolution": "720p", "language": "Taglish"}, audio=audio); d = u("GET", f"/projects/{p}").j
    sc = scenes or [list(range(len(lines)))]; d["state"].update(script={"sentences": [x if isinstance(x, dict) else {"text": x, "emotion": "conversational", "take": 0} for x in lines]}, scenes=[{"id": f"s{i}", "sentences": l, "skill": "dan-koe", "shot": f"Miso naps {uuid.uuid4().hex[:5]}", "words": "", "take": 0, "transition": "cut"} for i, l in enumerate(sc)], **more)
    eq(u("PATCH", f"/projects/{p}", {"state": d["state"], "rev": d["rev"]}).code, 200); return p
def change(u, p, f): d = u("GET", f"/projects/{p}").j; f(d["state"]); r = u("PATCH", f"/projects/{p}", {"state": d["state"], "rev": d["rev"]}); eq(r.code, 200, r.raw)
def sents(u, p): return u("GET", f"/projects/{p}").j["state"]["script"]["sentences"]
def record(u, p, **b): r = u("POST", f"/projects/{p}/voice", b); eq(r.code, 200, r.raw); return ended(u, r.j["jobId"])

class Voices:
    def the_director_fills_in_every_line_and_gives_characters_a_voice(s):
        u = U(); writer(u); p = told(u, ["Alam mo ba ito?", "Miso: Hindi ko alam yan.", "Eto na ang sagot."]); r = u("POST", f"/projects/{p}/direct", {}); eq(r.code, 200, r.raw); eq(r.j["lines"], 3); st = u("GET", f"/projects/{p}").j; l = st["state"]["script"]["sentences"]
        eq([x["emotion"] for x in l], ["suspenseful", "humorous", "conversational"]); eq(l[1]["speaker"], "Miso"); assert "speaker" not in l[0]; eq(l[0]["direct"]["emphasis"], ["ito"]); eq(l[0]["direct"]["by"], "ai"); eq(r.j["rev"], st["rev"])
        v = st["state"]["audio"]["cast"]["Miso"]["voice"]; assert v and v != "luz", v; assert any(x["label"] == "Before the voice was directed" for x in u("GET", f"/projects/{p}/versions").j)
        change(u, p, lambda st: st["audio"]["cast"]["Miso"].update(voice="luz")); u("POST", f"/projects/{p}/direct", {"all": True}); eq(u("GET", f"/projects/{p}").j["state"]["audio"]["cast"]["Miso"]["voice"], "luz", "a chosen voice stays")
    def taglish_in_auto_director_gives_everyone_a_filipino_voice(s):
        u = U(); writer(u); tag = "tag" + uuid.uuid4().hex[:6]; koko = {"provider": "kokoro", "voice": "af_heart", "speed": 1, "pause": 0, "mode": "auto"}
        def go(language="Taglish (Tagalog + English)", type="Storytelling", **a):
            st = {"type": type, "topic": {"mode": "idea", "text": f"DIALOGUE {tag}"}, "config": {"resolution": "720p", "language": language, "duration": "15"}, "audio": {**koko, **a}}; r = u("POST", "/projects", {"title": "Rosas", "state": st}); p = r.j["id"]
            sc = u("POST", "/ai/script", {"project": p, **{k: st[k] for k in ("type", "topic", "config", "audio")}}); eq(sc.code, 200, sc.raw); change(u, p, lambda x: x.update(script=sc.j)); r = u("POST", f"/projects/{p}/direct", {}); eq(r.code, 200, r.raw); x = u("GET", f"/projects/{p}").j["state"]; return p, x["audio"], x["script"]["sentences"]
        p, a, l = go(); eq([x.get("speaker") for x in l], [None, "Nanay", "Marco", "Lolo Ambo", None]); eq(l[1]["text"], "Anak, sino yan?", "the name is not read out"); eq(a["provider"], "omnivoice-fil"); c = {k: v["voice"] for k, v in a["cast"].items()}
        eq(c["Nanay"], "carmen", "the director's choice"); assert c["Marco"] in ("jun", "marco", "diego", "ben", "andoy") and c["Lolo Ambo"] == "andoy", c; eq(len({a["voice"], *c.values()}), 4, "everyone sounds different")
        j = record(u, p); eq(j["status"], "done", j["error"]); lines = u("GET", f"/projects/{p}/voice").j["lines"]; eq(len({x["file"] for x in lines}), 5)
        change(u, p, lambda st: st["audio"]["cast"]["Marco"].update(voice="diego")); u("POST", f"/projects/{p}/direct", {"all": True}); eq(u("GET", f"/projects/{p}").j["state"]["audio"]["cast"]["Marco"]["voice"], "diego", "an assigned voice stays")
        sc = u("POST", "/ai/storyboard", {"project": p, "type": "Storytelling", "config": {}, "script": u("GET", f"/projects/{p}").j["state"]["script"]}); eq(sc.code, 200, sc.raw); asked = json.loads(urllib.request.urlopen("http://127.0.0.1:11500/asked?" + urllib.parse.quote("1: (Nanay says) Anak")).read()); assert asked, "the scene planner knows who speaks"
        for w, k in (("picked by the person", {"picked": True}), ("may not sell", {"type": "Promotional"}), ("another language", {"language": "English"})): eq(go(**k)[1]["provider"], "kokoro", w)
        p, a, l = go(mode="manual"); eq(a["provider"], "kokoro", "manual"); assert not any(x.get("speaker") for x in l), l
    def impossible_direction_is_brought_back_to_what_sounds_natural(s):
        u = U(); writer(u); p = told(u, ["DIRECT_WILD ito ang isang linya na may ilang salita."]); u("POST", f"/projects/{p}/direct", {}); x = sents(u, p)[0]; d = x["direct"]
        eq((x["emotion"], d["intensity"], d["speed"], d["pitch"], d["pause_before_ms"], d["pause_after_ms"], d["expression"]), ("conversational", 1, 1.3, "normal", 2000, 0, "")); assert len(d["emphasis"]) <= 4 and "notinline" not in d["emphasis"], d; assert d["target_duration_seconds"] >= 2, d
    def lines_a_person_set_or_approved_stay(s):
        u = U(); writer(u); p = told(u, ["Una.", "Pangalawa.", "Pangatlo."]); u("POST", f"/projects/{p}/direct", {})
        def mine(st): a = st["script"]["sentences"]; a[0].update(emotion="angry"); a[0]["direct"].update(by="you", intensity=.9); a[1]["direct"].update(ok=True, intensity=.33)
        change(u, p, mine); r = u("POST", f"/projects/{p}/direct", {"all": True}); eq(r.j["lines"], 1); l = sents(u, p); eq((l[0]["emotion"], l[0]["direct"]["intensity"], l[1]["direct"]["intensity"]), ("angry", .9, .33))
        eq(u("POST", f"/projects/{p}/direct", {"only": [0]}).j["lines"], 1); eq(sents(u, p)[0]["direct"]["by"], "ai", "asked for by name"); eq(u("POST", f"/projects/{p}/direct", {"only": [1]}).j["lines"], 0, "approved")
    def lines_are_recorded_checked_and_kept(s):
        u = U(); p = told(u, ["Magandang araw po.", "Php1,500 lang ito, sale hanggang 50%!"]); o = u("GET", f"/projects/{p}/voice").j; eq(o["lines"], [None, None]); j = record(u, p); eq((j["status"], j["result"]["lines"], j["result"]["check"]), ("done", 2, []), j["error"])
        l = u("GET", f"/projects/{p}/voice").j["lines"]; i = l[1]["info"]; eq(i["said"], "one thousand five hundred pesos lang ito, sale hanggang fifty percent!"); eq([w[0] for w in i["words"]], "Php1,500 lang ito, sale hanggang 50%!".split()); assert all(a <= b for _, a, b in i["words"]) and i["words"][-1][2] <= i["seconds"] + .05, i["words"]; assert i["checked"] and i["score"] > .95 and i["tries"] == 1, i
        assert u("GET", f"/files/{l[0]['file']}").raw[:4] == b"RIFF"; other = U(); eq(other("GET", f"/files/{l[0]['file']}").code, 404); eq(other("GET", f"/projects/{p}/voice").code, 404); eq(other("POST", f"/projects/{p}/voice", {}).code, 404); eq(other("POST", f"/projects/{p}/direct", {}).code, 404)
        change(u, p, lambda st: st["script"]["sentences"][0].update(text="Iba na ito.")); a = u("GET", f"/projects/{p}/voice").j["lines"]; assert a[0] is None and a[1]["file"] == l[1]["file"], "only the changed line needs recording"
        j = record(u, p, line=0); eq(j["result"]["info"]["said"], "Iba na ito."); a = u("GET", f"/projects/{p}/voice").j["lines"]; assert a[0] and a[1]
    def unclear_lines_are_tried_three_times_and_then_flagged(s):
        u = U(); t = uuid.uuid4().hex[:6]; p = told(u, [f"MUMBLE {t} hindi ito malinaw.", f"MUMBLE_ONCE {t} pangalawang subok ito."]); j = record(u, p); eq(j["result"]["check"], [0]); a, b = [x["info"] for x in u("GET", f"/projects/{p}/voice").j["lines"]]; assert a["tries"] == 3 and a["notes"] and a["heard"] == "ng", a; assert b["tries"] == 2 and not b["notes"], b
    def the_voice_recovers_from_a_crash_and_from_too_little_memory(s):
        u = U(); t = uuid.uuid4().hex[:6]; p = told(u, [f"CRASH_ONCE {t} tuloy pa rin.", f"NOMEMORY_ONCE {t} hintay lang."]); j = record(u, p); eq((j["status"], j["result"].get("lines")), ("done", 2), j["error"])
    def recording_can_be_stopped(s):
        u = U(); p = told(u, [f"SLOWVOICE {uuid.uuid4().hex[:5]} linya {i}." for i in range(5)]); r = u("POST", f"/projects/{p}/voice", {}); time.sleep(3); eq(u("POST", f"/projects/{p}/voice", {}).code, 409); eq(u("POST", f"/jobs/{r.j['jobId']}/cancel").code, 200); eq(ended(u, r.j["jobId"])["status"], "canceled"); t = time.time(); q = told(u, ["Bago ito."]); eq(record(u, q)["status"], "done"); assert time.time() - t < 25
    def the_way_words_are_said_can_be_taught(s):
        u = U(); p = told(u, ["Kilala mo ba ang SkyCode?", "Wala dito."]); record(u, p); a = u("GET", f"/projects/{p}/voice").j["lines"]; eq(u("POST", "/lexicon", {"name": "SkyCode", "data": {"said": "iskay kowd"}}).code, 200); b = u("GET", f"/projects/{p}/voice").j["lines"]; assert b[0] is None and b[1] == a[1], "only lines with the word change"
        record(u, p); i = u("GET", f"/projects/{p}/voice").j["lines"][0]["info"]; eq(i["said"], "Kilala mo ba ang iskay kowd?"); eq(i["words"][-1][0], "SkyCode?")
    def a_voice_is_copied_only_with_permission(s):
        import io, math, struct, wave; u = U(); f = io.BytesIO(); w = wave.open(f, "wb"); w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(b"".join(struct.pack("<h", int(9000 * math.sin(i / 9) * abs(math.sin(i / 4000)))) for i in range(16000 * 6))); w.close(); wav = f.getvalue()
        eq(u("PUT", "/voice/recording?name=x.exe", raw=wav).code, 400); r = u("PUT", "/voice/recording?name=me.wav&language=Taglish", raw=wav); eq(r.code, 200, r.raw); j = ended(u, r.j["jobId"]); eq(j["status"], "done", j["error"]); ref = {"file": j["result"]["ref"], "text": "Magandang araw po"}; v = {"name": "Ako", "gender": "female", "language": "Taglish", "refs": {"neutral": ref}}
        for b in (v, {**v, "who": "Test Person"}, {**v, "agreed": True}, {**v, "kind": "designed"}, {**v, "who": "T", "agreed": True, "refs": {"neutral": {"file": "../../x.wav", "text": "a"}}}, {**v, "who": "T", "agreed": True, "refs": {"happy": ref}}): eq(u("POST", "/voice/own", b).code, 400, b)
        eq(U()("POST", "/voice/own", {**v, "who": "T", "agreed": True}).code, 400, "another account's recording"); r = u("POST", "/voice/own", {**v, "who": "Test Person", "agreed": True}); eq(r.code, 200, r.raw); k = u("GET", f"/voice/own/{r.j['id']}").j["consent"]; assert k["who"] == "Test Person" and "permission" in k["statement"] and k["at"], k
        p = told(u, ["Boses ko ito."], audio={**FIL, "voice": r.j["id"]}); eq(record(u, p)["status"], "done"); path = f"{ROOT}/.stack/local/users/{u.id}/voices/{ref['file']}"; assert os.path.exists(path); eq(U()("DELETE", f"/voice/own/{r.j['id']}").code, 404); eq(u("DELETE", f"/voice/own/{r.j['id']}").code, 200); assert not os.path.exists(path), "the recording goes with the voice"
    def a_voice_can_be_made_from_a_description(s):
        u = U(); eq(u("POST", "/voice/design", {"gender": "x"}).code, 400); j = ended(u, u("POST", "/voice/design", {"gender": "male", "age": "elderly", "pitch": "low"}).j["jobId"]); eq(j["status"], "done", j["error"]); r = u("POST", "/voice/own", {"name": "Lolo", "kind": "designed", "refs": {"neutral": {"file": j["result"]["ref"], "text": j["result"]["text"]}}}); eq(r.code, 200, r.raw); assert any(v["id"] == r.j["id"] and v["kind"] == "designed" for v in u("GET", "/voices?provider=omnivoice-fil").j["voices"])
    def a_video_directs_records_and_times_itself(s):
        u = U(); writer(u); p = told(u, ["Alam mo ba ito, kaibigan ko?", "Miso: Hindi ko alam yan, promise.", "Eto na ang sagot diyan."], [[0, 1], [2]]); r = u("POST", f"/projects/{p}/render", {}); eq(r.code, 200, r.raw); j = ended(u, r.j["jobId"]); eq(j["status"], "done", j["error"]); assert all(x.get("direct") for x in sents(u, p)); l = u("GET", f"/projects/{p}/voice").j["lines"]; eq(l[1]["info"]["said"], "Hindi ko alam yan, promise."); assert l[1]["info"]["words"][0][0] == "Miso:"; assert all(l), "the video's own recordings show on the voice screen"
        want = sum(x["info"]["seconds"] + x["info"]["after"] for x in l); assert want <= j["result"]["seconds"] <= want + 1, (want, j["result"]["seconds"]); vtt = u("GET", f"/files/{j['result']['vtt']}").raw.decode(); assert vtt.split("\n\n")[1].split("\n")[1].startswith("Alam mo ba ito,"), vtt
        kinds = [x["kind"] for x in u("GET", f"/jobs/{r.j['jobId']}/timing").j["steps"]]; assert "direct" in kinds and "voice" in kinds, kinds; asked = urllib.request.urlopen("http://127.0.0.1:11500/asked?" + urllib.parse.quote("Hindi ko alam yan, promise")).read().decode(); assert "S.talk(" in asked
    def older_videos_keep_the_voice_they_have(s):
        u = U(); writer(u); p = told(u, ["Cats purr when happy."]); d = u("GET", f"/projects/{p}").j; d["state"]["audio"] = {"provider": "kokoro", "voice": "af_heart", "speed": 1, "pause": 0}; u("PATCH", f"/projects/{p}", {"state": d["state"], "rev": d["rev"]}); j = ended(u, u("POST", f"/projects/{p}/render", {}).j["jobId"]); eq(j["status"], "done", j["error"]); assert "direct" not in sents(u, p)[0]; x = row("select payload from jobs where id=?", j["id"])[0]; assert "directed" not in (x.decode() if isinstance(x, bytes) else x)

class Projects:
    def create_edit_and_conflict(s):
        u = U(); p = project(u); d = u("GET", f"/projects/{p}").j; eq(d["rev"], 1); eq(d["state"]["topic"]["text"], "why cats purr")
        eq(u("PATCH", f"/projects/{p}", {"title": "New", "rev": 1}).j, {"rev": 2}); eq(row("select title,rev from projects where id=?", p), ("New", 2)); eq(u("PATCH", f"/projects/{p}", {"title": "Late", "rev": 1}).code, 409); eq(row("select title from projects where id=?", p), ("New",))
        with ThreadPoolExecutor(8) as x: codes = sorted(r.code for r in x.map(lambda i: u("PATCH", f"/projects/{p}", {"title": f"T{i}", "rev": 2}), range(8)))
        eq(codes, [200] + [409] * 7, "eight saves at once")
        eq(u("PATCH", f"/projects/{p}", {"state": [], "rev": 3}).code, 400)
    def delete_restore_and_purge(s):
        u = U(); p = project(u); eq(u("POST", "/projects/bulk", {"action": "purge", "ids": [p]}).j, {"count": 0}); eq(u("DELETE", f"/projects/{p}").code, 200); eq(u("GET", f"/projects/{p}").code, 404); eq(u("DELETE", f"/projects/{p}").code, 404)
        eq([x["id"] for x in u("GET", "/projects?deleted=1").j], [p]); eq(u("POST", "/projects/bulk", {"action": "restore", "ids": [p]}).j, {"count": 1}); eq(u("GET", f"/projects/{p}").code, 200)
        u("POST", "/projects/bulk", {"action": "delete", "ids": [p]}); eq(u("POST", "/projects/bulk", {"action": "purge", "ids": [p]}).j, {"count": 1}); eq(row("select count(*) from project_versions where project_id=?", p), (0,))
        eq(u("POST", "/projects/bulk", {"action": "explode", "ids": [p]}).code, 400); eq(u("POST", "/projects/bulk", {"action": "delete", "ids": []}).code, 400)
    def history_and_copies(s):
        u = U(); p = project(u); d = u("GET", f"/projects/{p}").j; d["state"]["topic"]["text"] = "changed"; u("PATCH", f"/projects/{p}", {"state": d["state"], "rev": 1, "snapshot": "Mine"})
        eq([v["label"] for v in u("GET", f"/projects/{p}/versions").j], ["Mine", "Created"]); eq(u("POST", f"/projects/{p}/versions/1/restore").code, 200); eq(u("GET", f"/projects/{p}").j["state"]["topic"]["text"], "why cats purr"); eq(u("POST", f"/projects/{p}/versions/99/restore").code, 404)
        q = u("POST", f"/projects/{p}/duplicate").j["id"]; eq(u("GET", f"/projects/{q}").j["title"], "Cats (copy)")
    def accounts_never_see_each_other(s):
        a, b = U(), U(); p = ready(a); k = a("POST", "/brand-kits", {"name": "K"}).j["id"]; c = writer(a)
        for m, path, body in [("GET", f"/projects/{p}", None), ("PATCH", f"/projects/{p}", {"title": "x", "rev": 2}), ("DELETE", f"/projects/{p}", None), ("POST", f"/projects/{p}/duplicate", None), ("POST", f"/projects/{p}/versions/1/restore", None), ("POST", f"/projects/{p}/render", {}), ("POST", f"/projects/{p}/make", None), ("PATCH", f"/brand-kits/{k}", {"name": "x"}), ("DELETE", f"/brand-kits/{k}", None), ("DELETE", f"/connections/{c}", None), ("POST", f"/connections/{c}/test", None), ("POST", f"/connections/{c}/default", None), ("GET", f"/connections/{c}/models", None)]:
            r = b(m, path, body); eq(r.code, 404, f"{m} {path} {r.raw}")
        eq(b("GET", f"/projects/{p}/versions").j, []); eq(b("GET", f"/projects/{p}/jobs").j, []); eq(b("POST", "/projects/bulk", {"action": "delete", "ids": [p]}).j, {"count": 0}); eq(b("GET", "/projects").j, []); eq(row("select title,deleted_at from projects where id=?", p), ("Cats", None))
    def brand_voices_and_presets(s):
        u = U()
        for t in ("/brand-kits", "/presets"):
            eq(u("POST", t, {"name": "  "}).code, 400); i = u("POST", t, {"name": "One", "data": {"tone": "warm"}}).j["id"]; eq(u("PATCH", f"{t}/{i}", {"name": "Two"}).code, 200); eq(u("GET", t).j, [{"id": i, "name": "Two", "data": {"tone": "warm"}}]); eq(u("DELETE", f"{t}/{i}").code, 200); eq(u("DELETE", f"{t}/{i}").code, 404)

class Writers:
    def keys_are_hidden_and_encrypted(s):
        u = U(); eq(u("POST", "/connections", {"kind": "brain", "provider": "openai"}).code, 400); u("POST", "/connections", {"kind": "brain", "provider": "openai", "secret": "sk-test-visible"}); r = u("GET", "/connections"); assert b"sk-test" not in r.raw and r.j[0]["hasKey"]
        assert b"sk-test" not in row("select secret from connections where user_id=?", u.id)[0]; eq(u("POST", "/connections", {"kind": "brain", "provider": "evil"}).code, 400); eq(u("POST", "/connections", {"kind": "brain", "provider": "ollama", "endpoint": "file:///etc"}).code, 400)
        writer(u); one = [c for c in r.j if c["provider"] == "openai"][0]; u("DELETE", f"/connections/{one['id']}"); eq([(c["provider"], c["isDefault"]) for c in u("GET", "/connections").j], [("ollama", True)], "the next one becomes the default")
    def guests_cannot_spend_the_owners_plan(s):
        u = U(); r = u("POST", "/connections", {"kind": "brain", "provider": "claude_cli"}); t = u("POST", f"/connections/{r.j['id']}/test"); assert b"owner" in t.raw, t.raw; eq(u("GET", "/computer").j["caps"]["claude"], False)
    def scripts(s):
        u = U(); eq(u("POST", "/ai/script", {"topic": {"mode": "idea", "text": "cats"}}).code, 409 if u("POST", "/ai/script", {"topic": {"mode": "idea", "text": "cats"}}).code == 409 else 400, "no writer yet"); writer(u)
        r = u("POST", "/ai/script", {"topic": {"mode": "idea", "text": "cats"}}); eq(len(r.j["hooks"]), 10); eq(r.j["sentences"][0]["emotion"], "suspenseful")
        eq([x["text"] for x in u("POST", "/ai/script", {"topic": {"mode": "script", "text": "Mine stays. As I wrote it!\nYes"}}).j["sentences"]], ["Mine stays.", "As I wrote it!", "Yes"])
        size = lambda w: sum(len(x["text"].split()) for x in u("POST", "/ai/script", {"topic": {"mode": "idea", "text": w}, "config": {"duration": "30"}}).j["sentences"]); eq(size("TOO_LONG"), 75, "a script that is too long is shortened once"); assert size("TOO_LONG KEEPS_LONG") > 140, "a longer answer is not taken"
        for w in ("FAIL_AI", "BAD_JSON"): r = u("POST", "/ai/script", {"topic": {"mode": "idea", "text": w}}); eq(r.code, 502, w); assert b"goroutine" not in r.raw and b"sql" not in r.raw
        for link in ("http://127.0.0.1:13100/", "http://localhost/", "http://169.254.169.254/x", "http://[::1]/", "file:///etc/passwd", "http://10.0.0.1/"): eq(u("POST", "/ai/script", {"topic": {"mode": "page", "url": link}}).code, 400, link)
        b = u("POST", "/ai/storyboard", {"script": {"sentences": [{"text": "a"}, {"text": "b"}, {"text": "c"}]}, "topic": {"text": "cats"}}).j; eq(sorted(i for x in b["scenes"] for i in x["sentences"]), [0, 1, 2]); eq(b["look"]["cast"][0]["name"], "Miso")
        eq(u("POST", "/ai/scene", {"scene": {"sentences": ["a"], "skill": "dan-koe"}}).j["skill"], "kurzgesagt")

class Video:
    def idea_to_finished_file(s):
        u = U(); writer(u); p = project(u); a = [u("POST", f"/projects/{p}/make") for _ in range(2)]; eq(sorted(x.code for x in a), [200, 409], "two clicks"); job = [x.j["jobId"] for x in a if x.code == 200][0]
        j = ended(u, job); eq(j["status"], "done", j["error"]); res = j["result"]; eq(len(res["scenes"]), 2); st = u("GET", f"/projects/{p}").j["state"]; eq(st["look"]["world"], "a rooftop at dusk"); eq(row("select count(*) from scenes where project_id=?", p), (2,))
        f = f"{ROOT}/.stack/local/{res['video']}"; i = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-of", "json", f], capture_output=True, text=True).stdout)["streams"]; eq((i[0]["width"], i[0]["height"], i[1]["codec_type"]), (720, 1280, "audio"))
        for k in ("video", "poster", "srt", "vtt"): eq(u("GET", f"/files/{res[k]}").code, 200, k)
        eq(u("GET", f"/files/{res['video']}", headers={"Range": "bytes=0-9"}).code, 206); assert "attachment" in u("GET", f"/files/{res['video']}?download=1").h["Content-Disposition"]
        other = U(); eq(other("GET", f"/files/{res['video']}").code, 404); eq(other("GET", f"/jobs/{job}").code, 404); eq(other("GET", f"/jobs/{job}/events").code, 404); eq(other("POST", f"/jobs/{job}/cancel").code, 409)
        for bad in ("users/../reelforge.db", f"users/{u.id}/../../reelforge.db", "app.key", f"users/{u.id}/%2e%2e/%2e%2e/reelforge.db"): assert u("GET", f"/files/{bad}").code == 404, bad
        t = time.time(); r = u("POST", f"/projects/{p}/render", {}); eq(ended(u, r.j["jobId"])["status"], "done"); eq(row("select count(*) from scenes where project_id=?", p), (2,), "unchanged scenes are not written again")
        u("DELETE", f"/projects/{p}"); u("POST", "/projects/bulk", {"action": "purge", "ids": [p]}); assert not os.path.exists(f), "files go with the video"
    def a_broken_scene_is_corrected(s):
        u = U(); writer(u); p = ready(u, "BROKEN_ONCE"); j = ended(u, u("POST", f"/projects/{p}/render", {}).j["jobId"]); eq(j["status"], "done", j["error"])
    def a_hopeless_scene_fails_clearly_and_can_be_fixed(s):
        u = U(); writer(u); p = ready(u, "BROKEN_ALWAYS"); job = u("POST", f"/projects/{p}/render", {}).j["jobId"]; j = ended(u, job); eq(j["status"], "failed"); assert "cene 1" in j["error"] and "/Users" not in j["error"] and "Traceback" not in j["error"], j["error"]
        eq(u("POST", f"/jobs/{job}/retry").code, 200); eq(ended(u, job)["status"], "failed"); d = u("GET", f"/projects/{p}").j; d["state"]["scenes"][0]["shot"] = "A cat naps."; u("PATCH", f"/projects/{p}", {"state": d["state"], "rev": d["rev"]}); eq(ended(u, u("POST", f"/projects/{p}/render", {}).j["jobId"])["status"], "done")
    def scene_code_cannot_reach_out(s):
        u = U(); writer(u); p = ready(u, "ESCAPE"); eq(ended(u, u("POST", f"/projects/{p}/render", {}).j["jobId"])["status"], "failed")
    def every_shape(s):
        u = U(); writer(u); p = ready(u)
        for a, size in (("16:9", "1280,720"), ("1:1", "720,720"), ("4:5", "720,900")):
            j = ended(u, u("POST", f"/projects/{p}/render", {"aspect": a}).j["jobId"]); eq(j["status"], "done", j["error"]); eq(subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0", f"{ROOT}/.stack/local/{j['result']['video']}"], capture_output=True, text=True).stdout.strip(), size, a)
    def cancel_retry_and_failure(s):
        u = U(); writer(u); p = project(u, "SLOW_AI"); job = u("POST", f"/projects/{p}/make").j["jobId"]; time.sleep(1); eq(u("POST", f"/jobs/{job}/cancel").code, 200); eq(u("POST", f"/jobs/{job}/cancel").code, 409); time.sleep(5); eq(u("GET", f"/jobs/{job}").j["status"], "canceled", "a late answer must not bring it back")
        q = project(u, "FAIL_AI"); job = u("POST", f"/projects/{q}/make").j["jobId"]; j = ended(u, job); eq(j["status"], "failed"); assert j["error"]; eq(u("POST", f"/jobs/{job}/retry").code, 200); eq(ended(u, job)["status"], "failed")
    def what_a_render_refuses(s):
        u = U(); p = project(u); eq(u("POST", f"/projects/{p}/render", {}).code, 400, "no script")
        p = ready(u); d = u("GET", f"/projects/{p}").j
        for f in (lambda t: t["scenes"][0].update(skill="../../etc"), lambda t: t["scenes"][0].update(sentences=[]), lambda t: t["scenes"][0].update(sentences=[9]), lambda t: t["script"]["sentences"][0].update(text=" "), lambda t: t["audio"].update(voice="../x")):
            t = json.loads(json.dumps(d["state"])); f(t); rev = u("GET", f"/projects/{p}").j["rev"]; u("PATCH", f"/projects/{p}", {"state": t, "rev": rev}); r = u("POST", f"/projects/{p}/render", {}); eq(r.code, 400, r.raw)
    def voices(s):
        u = U(); eq(u("POST", "/voice/preview", {"provider": "kokoro", "voice": "../x", "text": "Hi"}).code, 400); eq(u("POST", "/voice/preview", {"provider": "kokoro", "voice": "af_heart", "text": ""}).code, 400); j = ended(u, u("POST", "/voice/preview", {"provider": "kokoro", "voice": "af_heart", "text": "Hello there."}).j["jobId"]); eq(j["status"], "done", j["error"]); eq(u("GET", f"/files/{j['result']['audio']}").code, 200)
        assert u("GET", "/voices?provider=kokoro").j["voices"]
    def progress_is_streamed(s):
        u = U(); writer(u); p = ready(u); job = u("POST", f"/projects/{p}/render", {}).j["jobId"]; r = u("GET", f"/jobs/{job}/events"); ev = [json.loads(x[6:]) for x in r.raw.decode().split("\n\n") if x.startswith("data: ")]; eq(ev[-1]["status"], "done", ev[-1]["error"]); pr = [e["progress"] for e in ev]; assert len(ev) > 3 and pr == sorted(pr), pr

class Timing:
    def every_step_is_timed_and_adds_up(s):
        u = U(); writer(u); p = project(u); job = u("POST", f"/projects/{p}/make").j["jobId"]; live = None
        for _ in range(200):
            t = u("GET", f"/jobs/{job}/timing"); eq(t.code, 200, t.raw); t = t.j
            if any(x["t1"] is None and x["kind"] in ("write", "draw", "check") for x in t["steps"]): live = t
            if t["status"] in ("done", "failed"): break
            time.sleep(.15)
        eq(t["status"], "done"); assert live and live["elapsed"] > 0, "seen while it ran"; kinds = {x["kind"] for x in t["steps"]}; assert {"script", "plan", "queue", "voice", "write", "check", "draw", "join", "save"} <= kinds, kinds
        assert all(x["t1"] and x["t1"] >= x["t0"] and x["ok"] for x in t["steps"]), t["steps"]; assert abs(sum(t["parts"].values()) - t["elapsed"]) < 20, t; wall = max(x["t1"] for x in t["steps"]) - min(x["t0"] for x in t["steps"]); assert abs(wall - t["elapsed"]) < 50, (wall, t["elapsed"]); eq(t["written"], 2); assert t["tokensOut"] >= 800
        a = u("GET", "/analytics").j; eq([r["id"] for r in a["runs"]], [job]); eq(a["runs"][0]["elapsed"], t["elapsed"]); eq(a["pace"]["scenes"], 2); eq(u("GET", "/pace").j["scenes"], 2)
        again = u("POST", f"/projects/{p}/render", {}).j["jobId"]; ended(u, again); eq(u("GET", f"/jobs/{again}/timing").j["written"], 0, "reused scenes are not counted as animated")
        o = U(); eq(o("GET", f"/jobs/{job}/timing").code, 404); eq(o("GET", "/analytics").j["runs"], [])
    def stopping_ends_the_clock(s):
        u = U(); writer(u); p = project(u, "SLOW_AI"); job = u("POST", f"/projects/{p}/make").j["jobId"]; time.sleep(1); u("POST", f"/jobs/{job}/cancel"); a = u("GET", f"/jobs/{job}/timing").j; assert all(x["t1"] and not x["ok"] for x in a["steps"]), a; time.sleep(1); eq(u("GET", f"/jobs/{job}/timing").j["elapsed"], a["elapsed"])
    def one_bad_scene_does_not_stop_the_others(s):
        u = U(); writer(u); p = ready(u, scenes=4); d = u("GET", f"/projects/{p}").j; d["state"]["scenes"][1]["shot"] = "BROKEN_ALWAYS"; u("PATCH", f"/projects/{p}", {"state": d["state"], "rev": d["rev"]})
        j = ended(u, u("POST", f"/projects/{p}/render", {}).j["jobId"]); eq(j["status"], "failed"); assert j["error"].startswith("Scene 2 ") and "other 3 scenes are ready" in j["error"], j["error"]; eq(row("select count(*) from scenes where project_id=?", p), (3,))
    def a_used_up_plan_is_waited_for(s):
        o, r = login("owner@test.local", "password-1"); eq(r.code, 200)
        for c in o("GET", "/connections").j:
            if c["kind"] == "brain": o("DELETE", f"/connections/{c['id']}")
        o("POST", "/connections", {"kind": "brain", "provider": "claude_cli"}); p = ready(o, f"LIMIT_ONCE{uuid.uuid4().hex}"); job = o("POST", f"/projects/{p}/render", {}).j["jobId"]; said = set()
        while (j := o("GET", f"/jobs/{job}").j)["status"] in ("queued", "running"): said.add(j["stage"]); time.sleep(.2)
        eq(j["status"], "done", j["error"]); assert any(x.startswith("Waiting for your AI plan. Carries on at") for x in said), said; assert "limit" in o("GET", f"/jobs/{job}/timing").j["parts"]

class Long:
    def ten_minutes_of_story(s):
        u = U(); writer(u); p = project(u, config={"resolution": "720p", "duration": "600"}); d = u("GET", f"/projects/{p}").j["state"]
        sc = u("POST", "/ai/script", {"type": d["type"], "topic": d["topic"], "config": d["config"]}); eq(sc.code, 200, sc.raw); words = sum(len(x["text"].split()) for x in sc.j["sentences"]); assert 1350 < words < 1750, words; assert len(sc.j["hooks"]) == 10
        b = u("POST", "/ai/storyboard", {"script": sc.j, "config": d["config"]}); eq(b.code, 200, b.raw); order = [i for x in b.j["scenes"] for i in x["sentences"]]; eq(order, list(range(len(sc.j["sentences"])))); assert 35 < len(b.j["scenes"]) < 60, len(b.j["scenes"]); eq(b.j["look"]["world"], "a rooftop at dusk")
    def too_long_is_refused(s):
        u = U(); writer(u); r = u("POST", "/ai/script", {"topic": {"mode": "script", "text": "This line has exactly eight words in it. " * 290}}); eq(r.code, 400); assert "longest video is 10 minutes" in r.j["error"], r.j
    def a_slow_answer_keeps_the_line_open(s):
        u = U(); writer(u); r = u("POST", "/ai/script", {"topic": {"mode": "idea", "text": "SLOW_ANSWER cats"}}); eq(r.code, 200); j = json.loads(r.raw); assert r.raw[:1] == b" " and j["sentences"], r.raw[:80]
    def a_late_failure_is_still_told(s):
        u = U(); writer(u); r = u("POST", "/ai/script", {"topic": {"mode": "idea", "text": "SLOW_ANSWER FAIL_AI"}}); j = json.loads(r.raw); eq((r.code, j["failed"]), (200, 502)); assert j["error"]

class Studio:
    """The timeline editor: clips to play, imported files, AI commands, and a finished video cut from the timeline."""
    def item(s, **k): return {"id": k.pop("id", uuid.uuid4().hex[:8]), "track": "main", "kind": "scene", "at": 0, "in": 0, "speed": 1, "volume": 1, "fadeIn": 0, "fadeOut": 0, "x": .5, "y": .5, "scale": 1, "rotate": 0, "opacity": 1, **k}
    def line(s, items, media=(), known=("s0", "s1")): return {"v": 2, "tracks": [{"id": "main", "kind": "main"}, {"id": "over", "kind": "over"}, {"id": "text", "kind": "text"}, {"id": "audio", "kind": "audio"}], "items": items, "marks": [], "media": list(media), "known": list(known), "captions": {}}
    def up(s, u, name, data): return u("PUT", f"/studio/media?name={name}", raw=data, headers={"Content-Type": "application/octet-stream"})
    def put(s, u, p, tl): d = u("GET", f"/projects/{p}").j; d["state"]["studio"] = tl; r = u("PATCH", f"/projects/{p}", {"state": d["state"], "rev": d["rev"]}); eq(r.code, 200, r.raw)
    def make(s, *a): f = f"{ROOT}/.stack/{uuid.uuid4().hex}.{a[-1]}"; subprocess.run(["ffmpeg", "-v", "error", "-y", *a[:-1], f], check=True); b = open(f, "rb").read(); os.remove(f); return b
    def _seconds(s, f): return float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f], capture_output=True, text=True).stdout)
    def clips_are_made_once_and_only_changed_scenes_again(s):
        u = U(); writer(u); p = ready(u, scenes=2); o = u("GET", f"/projects/{p}/studio").j; eq(sorted(o["undrawn"]), ["s0", "s1"]); j = ended(u, u("POST", f"/projects/{p}/studio").j["jobId"]); eq((j["status"], j["error"]), ("done", ""))
        o = u("GET", f"/projects/{p}/studio").j; eq((o["stale"], o["undrawn"], len(o["scenes"])), ([], [], 2)); assert o["scenes"]["s0"]["peaks"] and o["scenes"]["s0"]["captions"] and o["scenes"]["s0"]["seconds"] > .5; eq(u("GET", "/files/" + o["scenes"]["s0"]["file"]).code, 200)
        eq(U()("GET", "/files/" + o["scenes"]["s0"]["file"]).code, 404, "someone else's clip"); eq(U()("GET", f"/projects/{p}/studio").code, 404)
        d = u("GET", f"/projects/{p}").j; d["state"]["scenes"][0]["fixes"] = ["Give the cat a hat"]; u("PATCH", f"/projects/{p}", {"state": d["state"], "rev": d["rev"]}); eq(u("GET", f"/projects/{p}/studio").j["stale"], ["s0"]); eq(ended(u, u("POST", f"/projects/{p}/studio").j["jobId"])["status"], "done"); n = u("GET", f"/projects/{p}/studio").j; assert n["scenes"]["s0"]["file"] != o["scenes"]["s0"]["file"]; eq(n["scenes"]["s1"]["file"], o["scenes"]["s1"]["file"])
    def scenes_cut_from_the_timeline_are_not_drawn(s):
        u = U(); writer(u); p = ready(u, scenes=2); s.put(u, p, s.line([s.item(src="s1", dur=1)])); eq(u("GET", f"/projects/{p}/studio").j["undrawn"], ["s1"]); eq(ended(u, u("POST", f"/projects/{p}/studio").j["jobId"])["status"], "done"); eq(row("select count(*) from scenes where project_id=?", p), (1,)); o = u("GET", f"/projects/{p}/studio").j; eq((list(o["scenes"]), o["stale"], o["undrawn"]), (["s1"], [], []))
        s.put(u, p, s.line([s.item(src="s1", dur=1), s.item(src="s0", at=1, dur=1)])); eq(u("GET", f"/projects/{p}/studio").j["undrawn"], ["s0"], "put back on the timeline")
    def files_are_checked_on_the_way_in(s):
        u = U(); eq(s.up(u, "x.exe", b"MZ").code, 400); eq(s.up(u, "x.png", b"").code, 400); j = ended(u, s.up(u, "x.mp4", b"not a video").j["jobId"]); eq(j["status"], "failed"); assert "could not be read" in j["error"]
        m = ended(u, s.up(u, "../../a%20b.png", s.make("-f", "lavfi", "-i", "color=c=red:s=64x64", "-frames:v", "1", "png")).j["jobId"]); eq(m["status"], "done", m["error"]); assert "/" not in m["result"]["media"].get("name", ""), m["result"]
        # a playlist that names other files must not be followed
        j = ended(u, s.up(u, "x.mp4", b"#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n").j["jobId"]); eq(j["status"], "failed"); j = ended(u, s.up(u, "x.mkv", b"ffconcat version 1.0\nfile /etc/hosts\n").j["jobId"]); eq(j["status"], "failed")
    def the_finished_video_follows_the_timeline(s):
        u = U(); writer(u); p = ready(u, scenes=2); eq(ended(u, u("POST", f"/projects/{p}/studio").j["jobId"])["status"], "done"); song = ended(u, s.up(u, "song.mp3", s.make("-f", "lavfi", "-i", "sine=220:d=3", "mp3")).j["jobId"])["result"]["media"]
        tl = s.line([s.item(src="s1", dur=.8), s.item(src="s0", at=.8, dur=.5, speed=2, trans={"type": "slide", "dur": .3}), s.item(kind="audio", track="audio", src=song["id"], dur=1.3, volume=.3)], [song]); s.put(u, p, tl); j = ended(u, u("POST", f"/projects/{p}/render", {"resolution": "720p", "aspect": "9:16"}).j["jobId"]); eq(j["status"], "done", j["error"]); f = f"{ROOT}/.stack/local/" + j["result"]["video"]; assert abs(s._seconds(f) - 1.3) < .08, s._seconds(f)
        st = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0", f], capture_output=True, text=True).stdout.split(); eq(st, ["h264,720,1280", "aac"])
        fin = ended(u, u("POST", f"/projects/{p}/studio/finished").j["jobId"]); eq(fin["status"], "done", fin["error"]); assert abs(fin["result"]["media"]["seconds"] - 1.3) < .1
        eq(U()("POST", f"/projects/{p}/studio/finished").code, 404)
    def a_timeline_that_names_a_strange_file_fails_safely(s):
        u = U(); writer(u); p = ready(u); s.put(u, p, s.line([s.item(kind="video", src="m", dur=1)], [{"id": "m", "kind": "video", "file": "../../../app.key", "play": "../../../app.key", "name": "x", "w": 64, "h": 64, "seconds": 1}], ["s0"])); r = u("POST", f"/projects/{p}/render", {"resolution": "720p", "aspect": "9:16"})
        if r.code == 200: j = ended(u, r.j["jobId"]); eq(j["status"], "failed"); assert "Traceback" not in j["error"], j["error"]
        else: eq(r.code, 400, r.raw)
    def the_ai_answers_with_commands_and_can_be_stopped(s):
        u = U(); ask = lambda say, i="a1": u("POST", "/ai/studio", {"ask": i, "context": {"playhead": 0, "clips": []}, "say": say}); assert ask("make it moody").code in (400, 409, 412), "no AI connected"; writer(u); r = ask("make it moody"); eq(r.code, 200, r.raw); eq(r.j["commands"][0]["op"], "setEffect"); eq(ask("  ").code, 400); eq(ask("hi", "../x").code, 400)
        got = []; t = threading.Thread(target=lambda: got.append(ask("SLOW_AI faster", "a2"))); b = time.time(); t.start(); time.sleep(.7); u("POST", "/ai/studio/a2/cancel", {}); t.join(); assert time.time() - b < 3, "it went on after being stopped"; assert (got[0].j or {}).get("error"), got[0].raw

class Mixing:
    def many_people_at_once_keep_their_own_work(s):
        us = [U() for _ in range(6)]; [writer(u) for u in us]
        def go(k): u = us[k % 6]; text = f"topic number {k} {'x' * (k % 7)}"; p = project(u, text); d = u("GET", f"/projects/{p}").j; r = u("PATCH", f"/projects/{p}", {"title": f"Title {k}", "rev": 1}); return r.code, d["state"]["topic"]["text"] == text, u("GET", f"/projects/{p}").j["title"] == f"Title {k}", row("select user_id from projects where id=?", p)[0] == u.id
        with ThreadPoolExecutor(12) as x: eq(set(x.map(go, range(60))), {(200, True, True, True)})
    def the_worker_door_is_shut(s):
        u = U()
        for m, p in [("POST", "/worker/hello"), ("POST", "/worker/claim"), ("PATCH", "/worker/jobs/x"), ("PUT", "/worker/jobs/x/files/a.mp4"), ("POST", "/worker/jobs/x/scene"), ("POST", "/worker/jobs/x/steps")]: eq(u(m, p, {}).code, 403, p); eq(u(m, p, {}, {"Authorization": "Bearer "}).code, 403, p)

class Web:
    """The web version: accounts on the server, everything else on the person's computer."""
    def the_server_keeps_nothing_but_accounts(s):
        a, b = U(W), U(W); eq(a("GET", "/projects").code, 503); eq(a("GET", "/me").j["connected"], False); eq(a("PATCH", "/me", {"theme": "dark"}).j["theme"], "dark"); eq(a("PATCH", "/me", {"prefs": {"x": 1}}).code, 503)
        code = a("POST", "/devices/pair").j["code"]; link = f"reelforge://connect?server=http%3A%2F%2F127.0.0.1%3A13200&code={code}"; run = lambda l: subprocess.run([f"{ROOT}/stack.sh", "link", l], capture_output=True, text=True)
        assert run("reelforge://connect?server=http%3A%2F%2Fevil.example&code=x").returncode, "plain http elsewhere"; eq(run(link).returncode, 0); assert run(link).returncode, "a link works once"
        end = time.time() + 15
        while not a("GET", "/me").j["connected"]: assert time.time() < end, "never connected"; time.sleep(.3)
        eq(b("GET", "/me").j["connected"], False); eq(b("GET", "/projects").code, 503, "someone else's account sees nothing")
        n = row("select count(*) from projects")[0]; p = a("POST", "/projects", {"title": "From the web"}).j["id"]; eq(row("select title from projects where id=?", p), ("From the web",)); eq(row("select count(*) from projects", db="hosted"), (0,)); eq(row("select count(*) from connections", db="hosted"), (0,)); eq(row("select count(*) from jobs", db="hosted"), (0,))
        eq(a("PATCH", "/me", {"prefs": {"webtest": 1}}).j["prefs"]["webtest"], 1); eq(row("select prefs from users where email=?", a.email, db="hosted"), ("{}",))
        for m, q in [("POST", "/worker/claim"), ("DELETE", "/link"), ("POST", "/auth/x")]: assert a(m, q, {}).code in (404, 405), q
        eq(a("POST", "/me/password", {"current": "wrong-pass", "new": "password-9"}).code, 403, "password stays with the web account")
        assert a("GET", "/system/stats").j["ramTotal"]; a("DELETE", f"/projects/{p}"); dev = a("GET", "/computer").j["devices"][0]["id"]; eq(b("DELETE", f"/devices/{dev}").code, 404); eq(a("DELETE", f"/devices/{dev}").code, 200); eq(a("GET", "/projects").code, 503, "disconnected at once")
        end = time.time() + 40
        while os.path.exists(f"{ROOT}/.stack/link.json"): assert time.time() < end, "the computer should forget the link"; time.sleep(.5)
        assert row("select 1 from users where is_owner=1"), "nothing on the computer was deleted"

class Series:
    def item(s, u, **o):
        tag = "tag" + uuid.uuid4().hex[:10]; b = {"topic": {"text": f"A cat finds out who taught it to purr {tag}"}, "episodes": 3, "start": {"config": {"resolution": "720p", "duration": "15"}}, **o}
        r = u("POST", "/series", b); eq(r.code, 200, r.raw); return r.j["id"], tag
    def up(s, u, i, limit=30):
        end = time.time() + limit
        while (x := u("GET", f"/series/{i}").j)["status"] == "planning": assert time.time() < end, "still planning"; time.sleep(.3)
        return x
    def put(s, tag, *has): l = json.loads(urllib.request.urlopen(f"http://127.0.0.1:11500/asked?{tag}").read()); return [p for p in l if all(h in p for h in has)]
    def write(s, u, pid):
        d = u("GET", f"/projects/{pid}").j; t = d["state"]; t["script"] = u("POST", "/ai/script", {"project": pid, "type": t["type"], "topic": t["topic"], "config": t["config"]}).j; eq(u("PATCH", f"/projects/{pid}", {"state": t, "rev": d["rev"]}).code, 200); return t["script"]
    def one_topic_becomes_a_planned_series(s):
        u = U(); eq(u("POST", "/series", {"topic": {"text": "cats"}, "episodes": 3}).code // 100, 4, "no writer"); writer(u)
        for b in ({"topic": {"text": " "}, "episodes": 3}, {"topic": {"text": "x"}, "episodes": 0}, {"topic": {"text": "x"}, "episodes": 21}): eq(u("POST", "/series", b).code, 400, b)
        i, tag = s.item(u, kind="daily"); x = s.up(u, i); eq((x["status"], x["title"], x["kind"], x["main"]), ("ready", "The purring case", "daily", "Who taught Miso to purr?")); eq([e["plan"]["leaves"] for e in x["episodes"]], ["clue 1", "clue 2", "clue 3"]); eq(x["cast"][0]["name"], "Miso")
        ask = s.put(tag, "PLAN EPISODES"); eq(len(ask), 1); assert "Each episode: 15 seconds" in ask[0] and "own small, recognisable problem" in ask[0]; eq([(r["id"], r["episodes"], r["made"]) for r in u("GET", "/series").j], [(i, 3, 0)])
    def each_episode_is_written_from_the_one_before(s):
        u = U(); writer(u); i, tag = s.item(u); s.up(u, i); eq(u("POST", f"/series/{i}/episode", {"n": 2}).code, 409, "episode 1 is not written"); eq(u("POST", f"/series/{i}/episode", {"n": 9}).code, 404)
        with ThreadPoolExecutor(3) as x: ids = {r.j["id"] for r in x.map(lambda _: u("POST", f"/series/{i}/episode", {"n": 1}), range(3))}
        eq(len(ids), 1, "three clicks, one video"); a = ids.pop(); eq(u("POST", f"/series/{i}/episode", {"n": 2}).code, 409); first = s.write(u, a); assert "after" not in first
        d = u("GET", f"/projects/{a}").j; eq((d["series"]["n"], d["series"]["episodes"]), (1, 3)); d["state"]["script"]["sentences"][2]["text"] = "A silver key falls out."; d["state"]["audio"]["speed"] = 1.2; rev = u("PATCH", f"/projects/{a}", {"state": d["state"], "rev": d["rev"]}).j["rev"]
        b = u("POST", f"/series/{i}/episode", {"n": 2}).j["id"]; t = u("GET", f"/projects/{b}").j["state"]; eq(t["audio"]["speed"], 1.2, "settings come from the episode before"); assert "Leaves open: clue 2" in t["topic"]["text"]; assert s.write(u, b)["after"]
        q = s.put(tag, "THIS IS EPISODE 2 OF 3")[0]
        for h in ("A silver key falls out.", "answers, or reacts to, what the last episode left open", "round orange cat with a blue scarf", "watch for episode 3", 'Planned: "clue 2"', "no recap"): assert h in q, h
        eq([e.get("behind") for e in u("GET", f"/series/{i}").j["episodes"]], [False, False, None]); d["state"]["script"]["sentences"][0]["text"] = "Changed later."; eq(u("PATCH", f"/projects/{a}", {"state": d["state"], "rev": rev}).code, 200); eq(u("GET", f"/series/{i}").j["episodes"][1]["behind"], True)
        s.write(u, a); assert 'The next episode is already written and starts with "Episode 2 answers right away."' in s.put(tag, "THIS IS EPISODE 1 OF 3")[-1]
        c = u("POST", f"/series/{i}/episode", {"n": 3}).j["id"]; s.write(u, c); q = s.put(tag, "THIS IS EPISODE 3 OF 3")[0]; assert "This is the last episode" in q and "Do not promise another" in q
    def the_plan_can_be_changed_and_extended(s):
        u = U(); writer(u); i, tag = s.item(u); s.up(u, i); p = lambda **b: u("PATCH", f"/series/{i}", b).code; e = {"n": 2, "title": "Mine", "opens": "o", "happens": "I decide.", "solves": "", "leaves": "a bell"}
        eq(p(title="Purr files", cast=[{"name": "Miso", "role": "cat", "design": "blue"}, {"name": " "}], episode=e), 200); x = u("GET", f"/series/{i}").j; eq((x["title"], len(x["cast"]), x["episodes"][1]["plan"]["leaves"]), ("Purr files", 1, "a bell")); eq(p(title=" "), 400); eq(p(episode={**e, "title": ""}), 400); eq(p(episode={**e, "n": 7}), 404)
        u("POST", f"/series/{i}/episode", {"n": 1}); eq(p(episode={**e, "n": 1}), 409, "it has started"); eq(p(remove=1), 409); eq(p(remove=3), 200)
        eq(u("POST", f"/series/{i}/plan", {"more": 2, "note": "bring a dog"}).code, 200); x = s.up(u, i); eq([y["plan"]["title"] for y in x["episodes"]], ["Purr part 1", "Mine", "Purr part 3", "Purr part 4"]); eq(x["title"], "Purr files"); q = s.put(tag, "PLAN EPISODES 3 TO 4")[0]; assert "bring a dog" in q and "a bell" in q
        eq(u("POST", f"/series/{i}/plan", {}).code, 200); eq([y["plan"]["title"] for y in s.up(u, i)["episodes"]][1], "Purr part 2", "planned again"); eq(u("POST", f"/series/{i}/plan", {"more": 21}).code, 400)
    def a_failed_plan_can_be_tried_again(s):
        u = U(); writer(u)
        for w in ("FAIL_AI", "SHORT_PLAN"): i, _ = s.item(u, topic={"text": f"cats {w}"}); x = s.up(u, i); eq(x["status"], "failed", w); assert x["error"] and "goroutine" not in x["error"]; eq(u("POST", f"/series/{i}/episode", {"n": 1}).code, 404); eq(u("POST", f"/series/{i}/plan").code, 200); eq(s.up(u, i)["status"], "failed")
        i, _ = s.item(u, topic={"text": "cats SLOW_AI"}); eq(u("POST", f"/series/{i}/plan").code, 409, "already planning"); eq(u("PATCH", f"/series/{i}", {"title": "x"}).code, 409); eq(u("DELETE", f"/series/{i}").code, 200); time.sleep(5); assert i not in [r["id"] for r in u("GET", "/series").j], ("a late plan does not bring it back")
    def a_finished_video_can_be_continued(s):
        u = U(); writer(u); eq(u("POST", "/series", {"video": project(u), "episodes": 2}).code, 400, "nothing written"); p = ready(u); d = u("GET", f"/projects/{p}").j; d["state"].update(look={"palette": ["#111111", "#eeeeee"], "world": "a roof", "cast": [{"name": "Tala", "design": "a tall girl in green"}]}); d["state"]["config"]["language"] = "Taglish"; u("PATCH", f"/projects/{p}", {"state": d["state"], "rev": d["rev"]})
        i = u("POST", "/series", {"video": p, "episodes": 2, "note": "she leaves"}).j["id"]; x = s.up(u, i); eq([(e["n"], "video" in e) for e in x["episodes"]], [(1, True), (2, False), (3, False)]); eq([(m["name"], m["design"]) for m in x["cast"]][0], ("Tala", "a tall girl in green")); eq(u("POST", "/series", {"video": p, "episodes": 2}).code, 409, "already in a series")
        n = u("POST", f"/series/{i}/episode", {"n": 2}).j["id"]; t = u("GET", f"/projects/{n}").j["state"]; eq(t["config"]["language"], "Taglish"); eq([v["series"]["n"] for v in u("GET", "/projects").j if v.get("series")], [2, 1]); c = u("POST", f"/projects/{p}/duplicate").j["id"]; assert not u("GET", f"/projects/{c}").j.get("series"), "a copy stands alone"
        u("DELETE", f"/projects/{n}"); x = u("GET", f"/series/{i}").j; assert "video" not in x["episodes"][1]; again = u("POST", f"/series/{i}/episode", {"n": 2}).j["id"]; assert again != n; u("POST", f"/projects/{n}/restore"); eq(u("GET", f"/series/{i}").j["episodes"][1]["video"]["id"], again, "a restored one stands alone")
    def all_episodes_make_themselves_and_look_the_same(s):
        u = U(); writer(u); i, tag = s.item(u, episodes=2); s.up(u, i); a = u("POST", f"/series/{i}/episode", {"n": 1}).j["id"]; s.write(u, a); d = u("GET", f"/projects/{a}").j; d["state"]["script"]["sentences"][1]["text"] = f"My own line about {tag}."; u("PATCH", f"/projects/{a}", {"state": d["state"], "rev": d["rev"]})
        eq(u("POST", f"/series/{i}/auto", {"on": True}).code, 200); end = time.time() + 170
        while (x := u("GET", f"/series/{i}").j)["auto"]: assert time.time() < end and not any((e.get("video") or {}).get("job") and e["video"]["job"]["status"] == "failed" for e in x["episodes"]), x; time.sleep(1)
        v = [e["video"] for e in u("GET", f"/series/{i}").j["episodes"]]; assert all(x["video"]["video"] for x in v), v; one, two = (u("GET", f"/projects/{x['id']}").j["state"] for x in v)
        eq(one["script"]["sentences"][1]["text"], f"My own line about {tag}.", "a person's script is kept"); eq(two["look"]["palette"], one["look"]["palette"]); eq({m["name"]: m["design"] for m in two["look"]["cast"]}, {"Miso": "a round orange cat with a blue scarf", "Bo": "a small white dog"}); eq(two["look"]["world"], "a cellar")
        end = [q for q in s.put(tag, "Narration sentences", "THIS IS EPISODE 2 OF 2")]; assert end and "The last scene of the episode before showed: Miso sits up" in end[0]
        asked = [q for q in s.put("A%20SCENE%20OF%20EPISODE%201")]; assert asked, "the drawing of episode 1 is shown when episode 2 is drawn"
    def stopping_and_deleting(s):
        u = U(); writer(u); i, tag = s.item(u, topic={"text": "cats"}); s.up(u, i); u("PATCH", f"/series/{i}", {"episode": {"n": 1, "title": "Slow", "happens": "SLOW_AI"}}); eq(u("POST", f"/series/{i}/auto", {"on": True}).code, 200); e = u("GET", f"/series/{i}").j["episodes"][0]["video"]; assert e["job"]; eq(u("POST", f"/jobs/{e['job']['id']}/cancel").code, 200); eq(u("GET", f"/series/{i}").j["auto"], False, "stopping one stops the rest")
        o = U()
        for m, p in [("GET", ""), ("PATCH", ""), ("DELETE", ""), ("POST", "/plan"), ("POST", "/episode"), ("POST", "/auto")]: writer(o) if p == "" and m == "GET" else 0; eq(o(m, f"/series/{i}{p}", {"n": 1, "on": True, "title": "x"} if m != "GET" else None).code, 404, (m, p))
        eq(o("POST", "/series", {"video": e["id"], "episodes": 2}).code, 404); eq(U(new=False)("GET", "/series").code, 401); eq(u("DELETE", f"/series/{i}").code, 200); eq(u("GET", f"/projects/{e['id']}").code, 200, "videos stay"); eq(u("DELETE", f"/series/{i}").code, 404)

if __name__ == "__main__":
    login("owner@test.local", "password-1")[1].code == 200 or U(email="owner@test.local")
    want = sys.argv[1:]; tests = [(c.__name__, n, getattr(c(), n)) for c in (Accounts, Projects, Writers, Video, Timing, Long, Studio, Mixing, Voices, Series, Web) if not want or c.__name__ in want for n in vars(c) if not n.startswith("_") and n not in ("item", "line", "up", "put", "make", "write")]; bad = []; lock = threading.Lock()
    def one(t):
        b = time.time()
        try: t[2](); ok = "ok  "
        except Exception as e: ok = "FAIL"; bad.append(t); why = traceback.format_exc().strip().split("\n")
        with lock: print(ok, f"{time.time() - b:5.1f}s", t[0], t[1].replace("_", " ")); ok == "FAIL" and print("       " + "\n       ".join(x for x in why[-3:])[:900])
    with ThreadPoolExecutor(8) as x: list(x.map(one, tests))
    print(f"{len(tests) - len(bad)} of {len(tests)} passed"); sys.exit(bool(bad))
