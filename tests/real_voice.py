"""REAL audio and the REAL AI writer (your own plan is used). Nothing is faked here. It runs on its own copy of the program:
  tests/real_voice.py up                       start the copy on 13300
  tests/real_voice.py samples [kind ...]       direct and record the seven kinds of content, and measure them
  tests/real_voice.py story "topic"            write a Taglish story, let Auto Director choose the voices, and record it
  tests/real_voice.py video 60|120             make a whole video from a topic
  tests/real_voice.py down
Results go to tests/.stack/real-voice/."""
import json, os, re, shutil, subprocess, sys, threading, time, urllib.error, urllib.request, uuid
from http.cookiejar import CookieJar
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); S = f"{ROOT}/tests/.stack"; D = f"{S}/real-voice"; OUT = f"{D}/out"; B = "http://127.0.0.1:13300"; os.makedirs(OUT, exist_ok=True)
KINDS = {
 "storytelling": ("Storytelling", ["Noong bata pa ako, si Lola ang gumigising sa akin tuwing alas singko ng umaga.", "May dala siyang mainit na pandesal, at isang tasa ng kape na mas marami ang gatas.", "Isang araw, nagising ako nang mag-isa. Tahimik ang buong bahay.", "Nasa mesa pa rin ang pandesal. Pero wala na si Lola.", "Hanggang ngayon, tuwing nakakaamoy ako ng bagong lutong tinapay, parang nandito pa rin siya."]),
 "funny": ("Comedy", ["Alam mo yung feeling na kaka-sweldo mo lang, tapos after two days, ubos na agad?", "Sabi ko, isang milk tea lang. Isa lang!", "Eh nag-sale pa ng 50%. Ayun, 50% na lang din yung laman ng wallet ko!", "Tapos tinanong ako ni Mama, anak, may ipon ka na ba?", "Meron po, Ma. Ipon ng resibo."]),
 "dramatic": ("Storytelling", ["Alas dose ng gabi nang tumunog ang telepono.", "Walang nagsasalita. Paghinga lang ang naririnig ko.", "Sino ito? Bakit mo ako tinatawagan?", "At saka ko narinig ang boses ng kapatid ko. Ang kapatid kong tatlong taon nang nawawala!"]),
 "motivational": ("Social media reel", ["Pagod ka na ba? Normal lang yan.", "Hindi mo kailangang maging perfect. Kailangan mo lang magsimula.", "Yung unang hakbang, yun ang pinakamahirap. Pero kaya mo yan!", "Isang taon mula ngayon, magpapasalamat ka na nagsimula ka ngayong araw."]),
 "ad": ("Promotional", ["Late ka na naman ba dahil sa pila sa bigasan?", "Sa BigasGo, mag-order ka lang sa phone mo, at darating ang bigas sa loob ng 2 oras.", "Php1,250 lang ang isang sako, at libre ang delivery hanggang Enero 15, 2027!", "Subukan mo na. Bigas mo, sagot namin."]),
 "dialogue": ("Storytelling", ["Umuwi si Marco na basang-basa sa ulan.", "Nanay: Diyos ko, anak! Saan ka ba nanggaling?", "Marco: Nay, nakapasa po ako. Nakapasa po ako sa board exam!", "Nanay: Totoo ba yan? Halika nga rito, yakapin mo ako!", "Hindi na nila napansin ang ulan."]),
 "explainer": ("Educational", ["Bakit nga ba umuulan?", "Kapag mainit ang araw, umaakyat ang tubig mula sa dagat bilang singaw.", "Sa taas, lumalamig ito at nagiging ulap. Mga 2 kilometro ang taas niyan.", "Kapag mabigat na ang mga patak, bumabagsak sila. Yan ang ulan."])}


class U:
    def __init__(s):
        s.o = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar())); f = f"{D}/account"; new = not os.path.exists(f)  # the first account owns this copy, and only the owner may use the Claude sign-in
        if new: open(f, "w").write(f"real{uuid.uuid4().hex[:8]}@test.local")
        s("POST", "/auth/register" if new else "/auth/login", {"email": open(f).read(), "password": "password-1", "name": "Real"}); s("POST", "/connections", {"kind": "brain", "provider": "claude_cli"})
    def __call__(s, m, p, b=None):
        r = urllib.request.Request(B + "/api" + p, method=m, data=None if b is None else json.dumps(b).encode(), headers={"Content-Type": "application/json"})
        try:
            with s.o.open(r, timeout=400) as x: d = x.read(); return json.loads(d) if x.headers.get("Content-Type", "").startswith("application/json") else d
        except urllib.error.HTTPError as e: raise SystemExit(f"{m} {p}: {e.code} {e.read().decode()[:400]}")
    def wait(s, id, most=3600):
        t = time.time(); old = ""
        while time.time() - t < most:
            j = s("GET", f"/jobs/{id}")
            if j["stage"] != old: old = j["stage"]; print(f"  {time.time() - t:5.0f}s {j['progress'] * 100:3.0f}% {old}", flush=True)
            if j["status"] in ("done", "failed", "canceled"): return j
            time.sleep(1)
        raise SystemExit("too long")


class Memory(threading.Thread):
    """The most memory the voice program and the whole computer used, looked at four times a second."""
    def __init__(s): super().__init__(daemon=True); s.on = True; s.voice = s.used = 0; s.start()
    def run(s):
        import psutil
        while s.on:
            for p in psutil.process_iter(["cmdline"]):
                try:
                    if "voice/server.py" in " ".join(p.info["cmdline"] or []): s.voice = max(s.voice, p.memory_info().rss)
                except Exception: pass
            m = psutil.virtual_memory(); s.used = max(s.used, m.total - m.available); time.sleep(.25)
    def stop(s): s.on = False; return {"voice_program_gb": round(s.voice / 2**30, 2), "whole_computer_gb": round(s.used / 2**30, 2)}


def up():
    env = {**os.environ, "REELFORGE_HOME": ROOT, "SECRET_KEY": "", "DATA_DIR": f"{D}/data", "REELFORGE_CACHE": f"{D}/cache", "REELFORGE_LINK_FILE": f"{D}/link.json", "PORT": "13300", "AUTH_RATE_MAX": "1000"}; env.pop("REELFORGE_FAKE_VOICE", None)
    subprocess.run(["go", "build", "-o", f"{D}/reelforge", "."], cwd=f"{ROOT}/api", check=True); p = subprocess.Popen([f"{D}/reelforge"], env=env, cwd=D, stdout=open(f"{D}/app.log", "w"), stderr=subprocess.STDOUT, start_new_session=True); open(f"{D}/app.pid", "w").write(str(p.pid))
    for _ in range(80):
        try: urllib.request.urlopen(B + "/api/health"); break
        except Exception: time.sleep(.25)
    u = U(); time.sleep(4); print(json.dumps(u("GET", "/computer")["caps"], ensure_ascii=False)[:600]); print([v["id"] for v in u("GET", "/voices?provider=omnivoice-fil")["voices"]])


def samples(only, provider="omnivoice-fil"):
    u = U(); f = f"{D}/samples.json"; res = json.load(open(f)) if os.path.exists(f) else {}
    for kind, (type_, lines) in KINDS.items():
        if only and kind not in only: continue
        print(kind, flush=True); id = u("POST", "/projects", {"title": kind, "type": type_, "state": {"topic": {"mode": "idea", "text": lines[0]}}})["id"]; p = u("GET", f"/projects/{id}"); st = p["state"]
        st["config"]["language"] = "Taglish"; st["audio"] = {"provider": provider, "voice": "luz" if kind != "explainer" else "marco", "speed": 1, "pause": 0, "mode": "auto"}; st["script"] = {"sentences": [{"text": t, "emotion": "conversational", "take": 0} for t in lines]}; st["scenes"] = [{"id": "s0", "sentences": list(range(len(lines))), "skill": "dan-koe", "shot": "A simple scene.", "words": "", "take": 0, "transition": "cut"}]
        u("PATCH", f"/projects/{id}", {"state": st, "rev": p["rev"]}); t = time.time(); u("POST", f"/projects/{id}/direct", {}); td = time.time() - t; st = u("GET", f"/projects/{id}")["state"]
        m = Memory(); t = time.time(); j = u.wait(u("POST", f"/projects/{id}/voice", {})["jobId"]); tv = time.time() - t; mem = m.stop()
        if j["status"] != "done": print("FAILED", j["error"]); res[kind] = {"error": j["error"]}; continue
        parts = []; rows = []
        for i, (x, s) in enumerate(zip(u("GET", f"/projects/{id}/voice")["lines"], st["script"]["sentences"])):
            w = f"{D}/{kind}-{i}.wav"; open(w, "wb").write(u("GET", f"/files/{x['file']}")); n = x["info"]; parts.append((w, n["after"])); d = s["direct"]; rows.append({"text": s["text"], "who": s.get("speaker", ""), "emotion": s["emotion"], **{k: d[k] for k in ("intensity", "speed", "pitch", "pause_before_ms", "pause_after_ms", "expression", "emphasis", "delivery")}, "heard": n.get("heard"), "score": n["score"], "tries": n["tries"], "notes": n["notes"], "seconds": n["seconds"], "after": n["after"]})
            print(f"    {s['emotion']:13}{d['intensity']:.1f} {d['speed']}x {d['pitch']:7} {d['expression']:9} score {n['score']} tries {n['tries']} {n['seconds']:.1f}s {n['notes']} | {s['text'][:60]}", flush=True)
        a = "".join(f"[{i}:a]apad=pad_dur={g}[a{i}];" for i, (_, g) in enumerate(parts)); subprocess.run(["ffmpeg", "-v", "error", "-y", *sum((["-i", w] for w, _ in parts), []), "-filter_complex", a + "".join(f"[a{i}]" for i in range(len(parts))) + f"concat=n={len(parts)}:v=0:a=1", "-b:a", "160k", f"{OUT}/{kind}.mp3"], check=True); [os.remove(w) for w, _ in parts]
        sec = sum(r["seconds"] for r in rows); res[kind] = {"cast": st["audio"].get("cast"), "audio_seconds": round(sec, 1), "directing_seconds": round(td, 1), "recording_seconds": round(tv, 1), "seconds_of_work_per_second": round(tv / sec, 2), **mem, "lines": rows}; json.dump(res, open(f, "w"), ensure_ascii=False, indent=1); print(f"  {sec:.1f}s of voice, directed in {td:.0f}s, recorded and checked in {tv:.0f}s, {mem}", flush=True)


def story(topic, sec="30"):
    """A new video starts on Kokoro with one voice. The program has to bring in the Filipino voices, and one for each character."""
    u = U(); st = {"type": "Storytelling", "topic": {"mode": "idea", "text": topic}, "config": {"duration": sec, "language": "Taglish (Tagalog + English)", "resolution": "720p"}, "audio": {"provider": "kokoro", "voice": "af_heart", "speed": 1, "pause": 0, "mode": "auto"}}
    id = u("POST", "/projects", {"title": "story", "state": st, "type": "Storytelling"})["id"]; sc = u("POST", "/ai/script", {"project": id, **st}); p = u("GET", f"/projects/{id}"); p["state"]["script"] = sc; u("PATCH", f"/projects/{id}", {"state": p["state"], "rev": p["rev"]}); u("POST", f"/projects/{id}/direct", {}); st = u("GET", f"/projects/{id}")["state"]; a = st["audio"]
    print(sc["title"], "|", a["provider"], "narrator:", a["voice"], json.dumps(a.get("cast"), ensure_ascii=False)); j = u.wait(u("POST", f"/projects/{id}/voice", {})["jobId"]); print(j["status"], j["error"]); parts = []
    for i, (x, s) in enumerate(zip(u("GET", f"/projects/{id}/voice")["lines"], st["script"]["sentences"])): w = f"{D}/story-{i}.wav"; open(w, "wb").write(u("GET", f"/files/{x['file']}")); parts.append((w, x["info"]["after"])); print(f"{s.get('speaker', 'Narrator'):12} {s['emotion']:13} score {x['info']['score']} tries {x['info']['tries']} | {s['text']}")
    k = len(parts); subprocess.run(["ffmpeg", "-v", "error", "-y", *sum((["-i", w] for w, _ in parts), []), "-filter_complex", "".join(f"[{i}:a]apad=pad_dur={g}[a{i}];" for i, (_, g) in enumerate(parts)) + "".join(f"[a{i}]" for i in range(k)) + f"concat=n={k}:v=0:a=1,loudnorm=I=-15:TP=-1.5", "-ar", "48000", "-b:a", "160k", f"{OUT}/story.mp3"], check=True); [os.remove(w) for w, _ in parts]


def video(sec, topic):
    u = U(); id = u("POST", "/projects", {"title": f"{sec} s", "type": "Storytelling", "state": {"topic": {"mode": "idea", "text": topic}, "config": {"duration": str(sec), "language": "Taglish", "resolution": "720p"}}})["id"]; p = u("GET", f"/projects/{id}"); st = p["state"]; st["config"].update(duration=str(sec), language="Taglish", resolution="720p", tone="dramatic"); st["audio"] = {"provider": "omnivoice-fil", "voice": "luz", "speed": 1, "pause": 0, "mode": "auto"}; u("PATCH", f"/projects/{id}", {"state": st, "rev": p["rev"]})
    m = Memory(); t = time.time(); r = u("POST", f"/projects/{id}/make", {}); j = u.wait(r.get("jobId") or r.get("id"), 7200); print(j["status"], j["error"], round(time.time() - t), "s", m.stop())
    if j["status"] == "done": v = j["result"]["video"]; open(f"{OUT}/video-{sec}.mp4", "wb").write(u("GET", f"/files/{v}")); json.dump({"project": u("GET", f"/projects/{id}")["state"], "voice": u("GET", f"/projects/{id}/voice"), "timing": u("GET", f"/jobs/{j['id']}/timing"), "result": j["result"], "seconds": time.time() - t, **m.stop()}, open(f"{D}/video-{sec}.json", "w"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    a = sys.argv[1:] or [""]
    if a[0] == "up": up()
    elif a[0] == "down": os.kill(int(open(f"{D}/app.pid").read()), 15)
    elif a[0] == "samples": samples(a[1:])
    elif a[0] == "story": story(" ".join(a[1:]))
    elif a[0] == "video": video(int(a[1]), " ".join(a[2:]))
    else: print(__doc__)
