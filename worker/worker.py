#!/usr/bin/env python3
"""The part of Reelforge that does the work: records voices, draws scenes, and asks the AI signed in on this computer.
Reelforge starts it by itself. It asks the server for work over HTTP, so the server can be this computer or the web
version. Three lanes, so a voice preview or an AI request never waits behind a render, and renders run one at a time."""
import base64, hashlib, json, os, re, shutil, signal, subprocess, sys, tempfile, threading, time, traceback
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import requests

API = os.environ.get("REELFORGE_SERVER", "http://127.0.0.1:3100").rstrip("/") + "/api/worker"
H = {"Authorization": "Bearer " + os.environ.pop("REELFORGE_TOKEN", "")}  # popped, so no child process can read it
ROOT = Path(__file__).resolve().parents[1]
SKILLS = Path(os.environ.get("SKILLS_DIR") or ROOT / "vendor/claude-animation-skills/skills")
KIT = ROOT / "vendor/claude-animation-skills/kit"
CACHE = Path(os.environ.get("REELFORGE_CACHE") or ROOT / "data" / "cache")
OLLAMA = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
NICE = int(os.environ.get("RENDER_NICE", "8"))
STOP, ACTIVE = set(), set()


class Canceled(Exception): pass
class TookTooLong(RuntimeError): pass
class SceneFailed(RuntimeError): pass  # this scene cannot be animated as described; the others still can
class PlanLimit(RuntimeError):
    """The AI plan is used up. `at` is when it opens again, in seconds since 1970, or 0 when the AI did not say."""
    def __init__(self, text, at=0): super().__init__(text); self.at = at


def patch(jid, tries=1, **kw):
    """Reports progress. The final report is retried, or a finished render could look stuck forever."""
    for n in range(tries):
        try:
            r = requests.patch(f"{API}/jobs/{jid}", headers=H, json=kw, timeout=20); r.raise_for_status()
            if not r.json().get("ok"): STOP.add(jid)  # canceled, or given to another computer
            return
        except Exception as e:
            print("report failed", e, file=sys.stderr)
            if n + 1 < tries: time.sleep(2 ** n)


def upload(jid, path, name=None):
    """Hands a finished file to the server, which decides where it is kept. Returns that place."""
    for n in range(5):
        try:
            with open(path, "rb") as f: r = requests.put(f"{API}/jobs/{jid}/files/{name or Path(path).name}", headers=H, data=f, timeout=900)
            if r.status_code == 409: raise Canceled()
            r.raise_for_status(); return r.json()["path"]
        except requests.RequestException as e:
            print("upload failed", e, file=sys.stderr)
            if n == 4: raise RuntimeError("The finished file could not be saved. Check the connection and the free disk space, then try again.")
            time.sleep(2 ** n)


def fetch_file(jid, name, to):
    """Brings one of the person's voice recordings here."""
    dest = Path(to) / name
    if not dest.exists():
        r = requests.get(f"{API}/jobs/{jid}/voice/{name}", headers=H, timeout=60)
        if r.status_code == 404: raise RuntimeError("The recording of this voice is no longer on this computer. Choose another voice, or add the recording again.")
        r.raise_for_status(); part = dest.with_suffix(".part"); part.write_bytes(r.content); part.rename(dest)
    return dest


def check_cancel(jid):
    if jid in STOP: raise Canceled()


def pause(jid, until):
    """Waits for a moment on the clock, in short sleeps, so it is right again after the computer slept."""
    while time.time() < until: check_cancel(jid); time.sleep(1)


class timed:
    """Times one step of a video, live. Steps are only a record: when one cannot be saved, the work goes on."""
    def __init__(self, jid, kind, scene=None, go=1, note=""): self.jid, self.a, self.id, self.more = jid, {"kind": kind, "scene": scene, "try": go, "note": str(note)}, 0, {}
    def send(self, **kw):
        try: r = requests.post(f"{API}/jobs/{self.jid}/steps", headers=H, json=kw, timeout=10); return r.json().get("id", 0) if r.ok else 0
        except Exception as e: print("step not recorded", e, file=sys.stderr); return 0
    def __enter__(self): self.id = self.send(**self.a); return self
    def __exit__(self, kind, *_):
        if self.id: self.send(id=self.id, **{"ok": kind is None, **self.more})


def kill_tree(p):
    """Kills the child's whole process tree. Headless Chrome started by the renderer can sit outside the child's process group."""
    if os.name == "nt":
        if p.poll() is None:
            subprocess.run(["taskkill.exe", "/PID", str(p.pid), "/T", "/F"], capture_output=True)
        return
    kids, frontier = set(), [p.pid]
    table = subprocess.run(["ps", "-A", "-o", "pid=,ppid="], capture_output=True, text=True).stdout.split("\n")
    pairs = [tuple(int(x) for x in ln.split()) for ln in table if ln.strip()]
    while frontier:
        cur = frontier.pop()
        for pid, pp in pairs:
            if pp == cur and pid not in kids: kids.add(pid); frontier.append(pid)
    try: os.killpg(p.pid, signal.SIGKILL)
    except Exception: pass
    for pid in kids:
        try: os.kill(pid, signal.SIGKILL)
        except Exception: pass


LIVE = set()


def stop(*_):
    """On shutdown, take the running renders down too; the next start puts them back in the queue."""
    for p in list(LIVE): kill_tree(p)
    os._exit(0)


def run(cmd, jid, timeout, cwd=None, env=None):
    """Runs a child process in its own group, polling for cancel; kills the whole group on cancel or timeout."""
    p = subprocess.Popen([str(c) for c in cmd], cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                         start_new_session=True, preexec_fn=None if os.name == "nt" else lambda: os.nice(NICE))
    t0 = time.time(); LIVE.add(p)
    try: return _wait(p, jid, timeout, t0)
    finally: LIVE.discard(p)


def _wait(p, jid, timeout, t0):
    while True:
        try:
            out, _ = p.communicate(timeout=0.7)
            if p.returncode != 0: raise RuntimeError((out or "")[-1500:])
            return out
        except subprocess.TimeoutExpired:
            try: check_cancel(jid)
            except Canceled:
                kill_tree(p); raise
            if time.time() - t0 > timeout:
                kill_tree(p); raise TookTooLong(f"This step took longer than {timeout // 60} minutes and was stopped. Try a simpler style or 720p.")


def dur(path):
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)], text=True).strip())

# ---------------------------------------------------------------- voice
EMO = {  # speed multiplier, pause after sentence (s), ElevenLabs stability/style
    "conversational": (1.00, 0.25, 0.50, 0.20), "happy": (1.07, 0.20, 0.35, 0.55), "sad": (0.88, 0.45, 0.75, 0.30),
    "excited": (1.14, 0.15, 0.30, 0.75), "angry": (1.08, 0.20, 0.30, 0.80), "dramatic": (0.92, 0.50, 0.40, 0.80),
    "suspenseful": (0.86, 0.55, 0.60, 0.50)}
_kokoro, _speak = None, threading.Lock()


def kokoro():
    global _kokoro
    if _kokoro is None:
        import tempfile as tf, shutil as sh
        from kokoro_onnx import Kokoro, EspeakConfig
        import espeakng_loader
        data = espeakng_loader.get_data_path()
        if len(data) > 100:
            short = os.path.join(tf.gettempdir(), "kokoro-espeak-ng-data")
            if not os.path.exists(os.path.join(short, "phontab")): sh.copytree(data, short, dirs_exist_ok=True)
            data = short
        cfg = EspeakConfig(lib_path=espeakng_loader.get_library_path(), data_path=data)
        _kokoro = Kokoro(str(KIT / "models/kokoro-v1.0.onnx"), str(KIT / "models/voices-v1.0.bin"), espeak_config=cfg)
    return _kokoro


def eleven(voice, text, settings, take, secrets, out):
    k = secrets.get("elevenlabs")
    if not k: raise RuntimeError("No ElevenLabs key is saved. Add it in Settings.")
    body = {"text": text, "model_id": "eleven_multilingual_v2", "voice_settings": settings}
    if take: body["seed"] = int(take)
    r = requests.post(f"https://api.elevenlabs.io/v1/text-to-speech/{voice}?output_format=mp3_44100_128", headers={"xi-api-key": k}, json=body, timeout=120)
    if r.status_code >= 300: raise RuntimeError(f"ElevenLabs {r.status_code}: {r.text[:300]}")
    mp3 = Path(out).with_suffix(".mp3"); mp3.write_bytes(r.content)
    subprocess.check_call(["ffmpeg", "-v", "error", "-y", "-i", str(mp3), "-ac", "1", "-ar", "44100", str(out)]); mp3.unlink(); return Path(out)


def tts(a, secrets, ddir):
    """a: provider, voice, text, emotion, speed, take. Returns wav path (cached by content hash)."""
    emo = EMO.get(a.get("emotion") or "conversational", EMO["conversational"])
    speed = max(0.6, min(1.5, (a.get("speed") or 1.0) * emo[0]))
    key = hashlib.sha1(json.dumps([a["provider"], a.get("voice"), a["text"], a.get("emotion"), round(speed, 3), a.get("take", 0)]).encode()).hexdigest()[:20]
    out = Path(ddir) / "audio" / f"{key}.wav"
    if out.exists(): return out, 0
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(f".{threading.get_ident()}.part.wav")
    chars = 0
    if a["provider"] == "kokoro":
        import numpy as np, soundfile as sf
        with _speak: s, sr = kokoro().create(a["text"], voice=a.get("voice") or "af_heart", speed=speed, lang="en-us")
        idx = np.where(np.abs(s) > 0.01)[0]
        if len(idx): s = s[max(0, idx[0] - int(0.02 * sr)): idx[-1] + int(0.06 * sr)]
        sf.write(str(tmp), s, sr)
    elif a["provider"] == "elevenlabs":
        eleven(a["voice"], a["text"], {"stability": emo[2], "similarity_boost": 0.75, "style": emo[3], "use_speaker_boost": True, "speed": max(0.7, min(1.2, speed))}, a.get("take"), secrets, tmp)
        chars = len(a["text"])
    else:
        raise RuntimeError("unknown voice provider")
    tmp.replace(out)
    return out, chars


def job_tts(jid, job):
    p = job["payload"]; ddir = CACHE / job["userId"]
    if p.get("lines"):
        patch(jid, status="running", stage="Speaking", progress=0.1); r = say_line(jid, job, p["lines"][0], ddir)
        return patch(jid, tries=5, status="done", progress=1, stage="Done", result={"audio": r["file"], "seconds": r["seconds"], "info": told(r)}, usage={"chars": r["chars"], "provider": p["audio"]["provider"]})
    patch(jid, status="running", stage="Speaking", progress=0.1)
    wav, chars = tts(p, job["secrets"], ddir)
    patch(jid, tries=5, status="done", progress=1, stage="Done", result={"audio": upload(jid, wav), "seconds": dur(wav)}, usage={"chars": chars, "provider": p["provider"]})


def told(r): return {k: r[k] for k in ("seconds", "words", "said", "checked", "score", "heard", "notes", "tries", "chosen", "tone", "peaks", "after") if k in r}


def say_line(jid, job, s, ddir):
    """One directed line: recorded, checked, and handed over at once, so the voice screen can play it."""
    import voice
    a = job["payload"]["audio"]; r = voice.line(jid, {**s, "provider": a["provider"]}, a, job["secrets"], ddir, lambda t: patch(jid, stage=t))
    r["file"] = upload(jid, r["path"], f"{r['key']}.wav")
    if job.get("projectId") and s.get("key"):
        try: requests.post(f"{API}/jobs/{jid}/line", headers=H, json={"key": s["key"], "file": r["file"], "info": told(r)}, timeout=20)
        except requests.RequestException as e: print("line not listed", e, file=sys.stderr)
    return r


def say_all(jid, job, sents, ddir, at):
    """Records the lines, and what each one took. The voice model is let go afterwards, so drawing has the memory."""
    import voice
    out, bill = [], 0
    try:
        for i, s in enumerate(sents):
            check_cancel(jid); patch(jid, stage=f"Recording line {i + 1} of {len(sents)}", progress=at(i / len(sents)))
            with voice.engine: r = say_line(jid, job, s, ddir)
            bill += r["chars"]; out.append(r)
    finally: voice.engine.stop()
    return out, bill


def job_voice(jid, job):
    p = job["payload"]; ddir = CACHE / job["userId"]; patch(jid, status="running", stage="Recording the voice", progress=0.01)
    l, chars = say_all(jid, job, p["lines"], ddir, lambda x: 0.02 + 0.96 * x)
    patch(jid, tries=5, status="done", progress=1, stage="Done", result={"lines": len(l), "seconds": round(sum(r["seconds"] + r["after"] for r in l), 1), "check": [i for i, r in enumerate(l) if r["notes"]]}, usage={"chars": chars, "provider": p["audio"]["provider"]})


def job_voice_ref(jid, job): import voice; voice.make_ref(jid, job)


# ---------------------------------------------------------------- render
FONT_CANDIDATES = [str(Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts/arialbd.ttf"), "/System/Library/Fonts/Supplemental/Arial Bold.ttf", "/Library/Fonts/Arial Bold.ttf",
                   "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf"]


def caption_png(text, w, h, style, path):
    from PIL import Image, ImageDraw, ImageFont
    font_path = next((f for f in FONT_CANDIDATES if os.path.exists(f)), None)
    size = int(w * (0.075 if h > w else 0.05))
    font = ImageFont.truetype(font_path, size) if font_path else ImageFont.load_default()
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(img)
    words, lines, cur = text.split(), [], ""
    for wd in words:
        t = (cur + " " + wd).strip()
        if d.textlength(t, font=font) > w * 0.86 and cur: lines.append(cur); cur = wd
        else: cur = t
    lines.append(cur)
    lh = int(size * 1.25); y = int(h * (0.82 if h > w else 0.86)) - lh * len(lines) // 2
    fill = (255, 230, 0, 255) if style == "pop" else (255, 255, 255, 255)
    for ln in lines:
        x = (w - d.textlength(ln, font=font)) / 2
        d.text((x, y), ln, font=font, fill=fill, stroke_width=max(3, size // 10), stroke_fill=(0, 0, 0, 255)); y += lh
    img.save(path)


def phrases(text, t0, t1, n=4):
    ws = text.split(); chunks = [ws[i:i + n] for i in range(0, len(ws), n)] or [[""]]
    tot = sum(len(" ".join(c)) for c in chunks) or 1; t = t0; out = []
    for c in chunks:
        d = (t1 - t0) * len(" ".join(c)) / tot; out.append((" ".join(c), t, t + d)); t += d
    return out


def word_phrases(words, start, n=4):
    """Subtitles from the moment each word is really said. A phrase ends early at punctuation, and stays until the next one starts."""
    out, cur = [], []
    for k, (t, a, b) in enumerate(words):
        cur.append((t, a, b)); left = len(words) - k - 1; end = t[-1:] in ".,!?…:;" and len(cur) >= 2 and left != 1
        if len(cur) == n or end or not left: out.append([" ".join(x[0] for x in cur), start + cur[0][1], start + cur[-1][2]]); cur = []
    for a, b in zip(out, out[1:]): a[2] = b[1] if b[1] - a[2] < .6 else a[2] + .25
    return [tuple(x) for x in out]


def srt_time(t, sep=","):
    ms = int(round(t * 1000)); return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02}{sep}{ms % 1000:03}"


def dims(aspect, res):
    base = 720 if res == "720p" else 1080
    return {"9:16": (base, base * 16 // 9), "16:9": (base * 16 // 9, base), "1:1": (base, base), "4:5": (base, base * 5 // 4)}.get(aspect, (base, base * 16 // 9))


FRAMES = {"9:16": (1080, 1920), "16:9": (1920, 1080), "1:1": (1080, 1080), "4:5": (1080, 1350)}
WRITE_TRIES = 4
_gpu = threading.Lock()  # one scene is drawn at a time, so the computer stays usable


def stage(jid, n, go, sdir, code, w, h, scale, seconds, cues, out=None):
    """Checks (or, with out, draws) one AI-written scene in the locked-down browser page of stage.mjs."""
    with tempfile.TemporaryDirectory(prefix="rf-scene-") as td:
        cfg = {"kit": str(KIT), "style": str(sdir), "code": code, "w": w, "h": h, "scale": scale, "dur": round(seconds, 3), "fps": 30, "cues": cues, **({"out": str(out)} if out else {})}
        (Path(td) / "scene.json").write_text(json.dumps(cfg))
        env = {k: v for k, v in os.environ.items() if not any(x in k for x in ("KEY", "SECRET", "TOKEN"))}
        if not _gpu.acquire(blocking=False):
            with timed(jid, "wait", n, go): _gpu.acquire()
        try:
            check_cancel(jid)
            with timed(jid, "draw" if out else "check", n, go) as step:
                try: log = run(["node", ROOT / "worker" / "stage.mjs", Path(td) / "scene.json"], jid, max(600, int(60 * seconds)) if out else 120, cwd=td, env=env)
                except TookTooLong:
                    step.more = {"ok": False, "note": "Too slow to draw"}
                    return {"ok": False, "hard": ["Drawing took far too long, or never finished. Look for an endless loop, and make each frame much cheaper."], "soft": []}
        finally: _gpu.release()
    for ln in reversed(log.strip().split("\n")):
        if ln.startswith("{"): return json.loads(ln)
    raise RuntimeError("The scene renderer did not answer. " + log[-300:])


def server(jid, method, body, wait):
    r = requests.request(method, f"{API}/jobs/{jid}/scene", headers=H, json=body, timeout=wait)
    if r.status_code == 409: STOP.add(jid); raise Canceled()
    if r.status_code == 429: raise PlanLimit(r.json().get("error") or "Your AI writer has reached its limit for now.", r.json().get("resetsAt") or 0)
    if r.status_code >= 300: raise RuntimeError(r.json().get("error") or "The AI writer did not answer.")
    return r.json()


MAX_WAIT = 8 * 3600  # a plan that opens later than this (a weekly limit) stops the video instead
HOPELESS = re.compile(r"signed out|not accepted|not installed|[Oo]nly the owner|no models|[Cc]hoose|[Cc]onnect|style that is not available")  # asking again cannot help


def ask_scene(jid, n, go, body, say):
    """Asks the AI for one scene. Waits when the plan is used up, and tries again after a short failure, so hours of work are not lost to one bad minute."""
    kind = "fix" if body["problems"] and body["code"] else "write"; bad = 0
    while True:
        say(n, kind)
        try:
            with timed(jid, kind, n, go) as step:
                r = server(jid, "POST", body, 660)
                step.more = {"tokensIn": r.get("in") or 0, "tokensOut": r.get("out") or 0, "note": "Reused" if r.get("saved") else (r.get("by") or ""), "ok": bool(r["code"])}
            return r
        except PlanLimit as e:
            at = e.at or time.time() + 600
            if at - time.time() > MAX_WAIT: raise RuntimeError(str(e))
            at = max(at, time.time()) + 15 + 5 * (n % 3); RESUMES[jid] = at; say(n, "limit")
            with timed(jid, "limit", n, go): pause(jid, at)
        except (RuntimeError, requests.RequestException) as e:
            bad += 1
            if bad > 2 or HOPELESS.search(str(e)): raise
            print(f"scene {n + 1}: the AI did not answer, trying again:", str(e)[:300], flush=True); pause(jid, time.time() + (5, 45)[bad - 1])


RESUMES = {}  # job -> when the AI plan opens again


def make_scene(jid, n, sc, w, h, scale, seconds, cues, ddir, say):
    """Gets one scene written, checks it, sends problems back to be corrected, then draws it. Returns the clip."""
    sdir = SKILLS / sc["skill"]
    if not re.fullmatch(r"[A-Za-z0-9_-]+", sc["skill"]) or not (sdir / "SKILL.md").exists(): raise RuntimeError("This computer does not have that style. Update Reelforge on it.")
    code, problems, spare = "", [], None
    for go in range(WRITE_TRIES):
        check_cancel(jid)
        r = ask_scene(jid, n, go + 1, {"n": n, "w": w, "h": h, "seconds": seconds, "code": code, "problems": problems}, say)
        if not r["code"]: problems = [r["problem"]]; continue
        code = r["code"]; say(n, "check"); got = stage(jid, n, go + 1, sdir, code, w, h, scale, seconds, cues)
        problems = got["hard"] + got["soft"]
        if got["ok"]: spare = code
        # a scene that works but has a flaw is corrected once; a scene that does not work gets every try
        if not problems or r.get("saved") and got["ok"] or (got["ok"] and go >= 1): break
        print(f"scene {n + 1} try {go + 1}:", problems, flush=True)
    if spare is None: raise SceneFailed(f"Scene {n + 1} could not be animated after {WRITE_TRIES} tries. Change what happens in it, or try again. Last problem: {problems[0][:300] if problems else 'unknown'}")
    server(jid, "PUT", {"n": n, "w": w, "h": h, "code": spare}, 30)
    key = hashlib.sha1(json.dumps([spare, w, h, scale, round(seconds, 3), cues]).encode()).hexdigest()[:20]
    out = Path(ddir) / "clips" / f"{key}.mp4"
    if not out.exists():
        out.parent.mkdir(parents=True, exist_ok=True); part = out.with_suffix(f".{threading.get_ident()}.part.mp4"); say(n, "draw")
        try:
            got = stage(jid, n, 1, sdir, spare, w, h, scale, seconds, cues, part)
            if not got["ok"]: raise SceneFailed(f"Scene {n + 1} stopped while it was drawn: {got['hard'][0][:300]}")
            part.replace(out)
        finally: part.unlink(missing_ok=True)
    say(n, "done"); return out


def draw_all(jid, job, W, Hh, at):
    """Records the voice and gets every scene drawn. Everything is kept, so what did not change takes no time and no AI."""
    P = job["payload"]; ddir = CACHE / job["userId"]; audio, sents, scenes, aspect = P["audio"], P["sentences"], P["scenes"], P.get("aspect") or "9:16"; chars_total = 0
    if not scenes: return {"plan": [], "own": [], "caps": [], "clips": [], "chars": 0}
    # 1 voice, per sentence (cached, so only edited sentences are billed again)
    wavs, spoken = [], None
    if audio.get("directed"):
        with timed(jid, "voice", note=f"{len(sents)} lines") as step:
            spoken, chars_total = say_all(jid, job, sents, ddir, lambda x: at(0.02 + 0.1 * x)); again = sum(r["tries"] > 1 for r in spoken); bad = sum(bool(r["notes"]) for r in spoken)
            step.more = {"note": f"{len(sents)} lines" + (f", {again} said again" if again else "") + (f", {bad} to listen to" if bad else "")}
        import voice
    else:
        with timed(jid, "voice", note=f"{len(sents)} sentences"):
            for i, s in enumerate(sents):
                check_cancel(jid)
                patch(jid, stage=f"Recording sentence {i + 1} of {len(sents)}", progress=at(0.02 + 0.1 * i / len(sents)))
                w, ch = tts({"provider": audio["provider"], "voice": audio.get("voice"), "text": s["text"], "emotion": s.get("emotion") or audio.get("emotion"),
                             "speed": audio.get("speed", 1.0), "take": s.get("take", 0)}, job["secrets"], ddir)
                chars_total += ch; wavs.append(w)
    pause_extra = float(audio.get("pause", 0.0))
    # 2 the length of each scene follows its narration
    offset, caps, plan, own = 0.0, [], [], []  # own: the subtitles of each scene, on its own clock
    for sc in scenes:
        parts, cues, cursor = [], [], 0.0; own.append([])
        for si in sc["sentences"] if spoken else []:
            r = spoken[si]; own[-1] += word_phrases(r["words"], cursor); first = r["words"][0][1]
            cues.append({"text": sents[si]["text"], "start": round(cursor + first, 3), "end": round(cursor + r["words"][-1][2], 3), "words": [[w, round(cursor + a, 3), round(cursor + b, 3)] for w, a, b in r["words"]],
                         "emotion": sents[si].get("emotion") or "conversational", "who": sents[si].get("speaker") or "", "at": round(cursor, 3), "mouth": voice.mouth(r["path"])})
            parts.append((r["path"], r["after"])); cursor += r["seconds"] + r["after"]
        for si in sc["sentences"] if not spoken else []:
            gap = EMO.get(sents[si].get("emotion") or audio.get("emotion") or "conversational", EMO["conversational"])[1] + pause_extra; d = dur(wavs[si])
            own[-1] += phrases(sents[si]["text"], cursor, cursor + d)
            cues.append({"text": sents[si]["text"], "start": round(cursor, 3), "end": round(cursor + d, 3)}); parts.append((wavs[si], gap)); cursor += d + gap
        T = max(1.5, round((cursor + 0.15) * 30) / 30); plan.append((T, cues, parts)); caps += [(t, offset + a, offset + b) for t, a, b in own[-1]]; offset += T
    room = shutil.disk_usage(tempfile.gettempdir()).free; need = 5e8 + offset * 5e6 * (W * Hh) / (1080 * 1920)
    if room < need: raise RuntimeError(f"This video needs about {need / 1e9:.1f} GB of free space while it is made, and this computer has {room / 1e9:.1f} GB. Free some space, then try again.")
    # 3 the AI animates each scene; the first goes ahead, because the others copy its characters
    fw, fh = FRAMES.get(aspect, FRAMES["9:16"]); scale = min(W, Hh) / min(fw, fh); doing = {}; weight = {"limit": 0.05, "failed": 1, "write": 0.05, "check": 0.6, "fix": 0.65, "draw": 0.8, "done": 1}
    words = {"write": "Animating", "fix": "Correcting", "check": "Checking", "draw": "Drawing"}; over = threading.Event(); lock = threading.Lock()
    def show():
        with lock: at_work = dict(doing)
        now = sorted(k for k, v in at_work.items() if v not in ("done", "failed")); part = 0
        for k in now: part += min(0.5, TYPED.get(f"{jid}:{k}", 0) / 24000) if at_work[k] == "write" else 0
        busy = [k for k in now if at_work[k] != "limit"]; lines = sum(TYPED.get(f"{jid}:{k}", 0) for k in now) // 38
        text = f"{words[at_work[busy[0]]]} scene {' and '.join(str(k + 1) for k in busy if at_work[k] == at_work[busy[0]])} of {len(scenes)}" + (f", {lines} lines written" if lines else "") if busy else f"{len(at_work)} of {len(scenes)} scenes ready"
        if now and not busy: text = f"Waiting for your AI plan. Carries on at {time.strftime('%-I:%M %p', time.localtime(RESUMES.get(jid, 0)))}"
        patch(jid, stage=text, progress=at(0.12 + 0.7 * (sum(weight[v] for v in at_work.values()) + part) / len(scenes)))
    def say(n, what):
        if over.is_set(): raise Canceled()
        with lock: doing[n] = what
        show()
    def tick():
        while not over.wait(3):
            if TYPED: show()
    threading.Thread(target=tick, daemon=True).start()
    failed, broke = {}, []
    def make(n):
        try: return make_scene(jid, n, scenes[n], fw, fh, scale, plan[n][0], plan[n][1], ddir, say)
        except SceneFailed as e: failed[n] = str(e); say(n, "failed")  # the other scenes go on, so a long video does not stop overnight for one of them
        except Exception as e: broke.append(e); over.set(); raise  # nothing can go on, for example because the AI is signed out
    pool = ThreadPoolExecutor(3)
    try: clips = [make(0)]; clips += list(pool.map(make, range(1, len(scenes))))
    except Exception:
        if broke: raise broke[0]
        raise
    finally: over.set(); pool.shutdown(wait=False, cancel_futures=True)
    if failed:
        left = len(scenes) - len(failed)
        raise RuntimeError(failed[min(failed)] + (f" Scene {' and '.join(str(n + 1) for n in sorted(failed)[1:])} failed too." if len(failed) > 1 else "") + (f" The other {left} scenes are ready and are kept." if left > 1 else ""))
    return {"plan": plan, "own": own, "caps": caps, "clips": clips, "chars": chars_total}


def level(lst, jid):
    """The filter that brings the whole sound to the loudness of social videos: one step for the whole video, so quiet lines stay quieter than loud ones."""
    m = re.findall(r"I:\s+(-?[\d.]+) LUFS", subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-f", "concat", "-safe", "0", "-i", str(lst), "-vn", "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True, timeout=300).stderr)
    up = min(9.0, max(0.0, -15 - float(m[-1]))) if m and float(m[-1]) > -45 else 0.0
    return f"volume={up:.2f}dB,alimiter=limit=0.84:attack=5:release=60:level=disabled:latency=1"


def job_render(jid, job):
    P = job["payload"]; ddir = CACHE / job["userId"]
    audio, scenes = P["audio"], P["scenes"]
    res, aspect = P["resolution"], P.get("aspect") or "9:16"
    W, Hh = dims(aspect, res)
    sub = (P.get("subtitles") or {}).get("style", "classic")
    ts = time.strftime("%Y%m%d-%H%M%S"); slug = re.sub(r"[^a-z0-9]+", "-", (P.get("title") or "video").lower()).strip("-")[:40] or "video"
    work = Path(tempfile.mkdtemp(prefix="rf-compose-")); rdir = work / "out"; rdir.mkdir()
    awake = subprocess.Popen(["caffeinate", "-i", "-w", str(os.getpid())]) if shutil.which("caffeinate") else None  # the Mac may turn its screen off, but not go to sleep, while a video is made
    base = float(P.get("base") or 0); at = lambda p: base + (1 - base) * p  # writing already filled the first part of the bar
    try:
        patch(jid, status="running", stage="Recording the voice", progress=at(0.02))
        d = draw_all(jid, job, W, Hh, at); plan, own, caps, clips = d["plan"], d["own"], d["caps"], d["clips"]
        patch(jid, stage="Joining the scenes", progress=at(0.83)); segs = []; edited = ((P.get("studio") or {}).get("items") or (P.get("studio") or {}).get("clips")); joining = timed(jid, "join", note=f"{len(scenes)} scenes"); joining.__enter__()
        for n, sc in enumerate(scenes):
            check_cancel(jid); T, _, parts = plan[n]; seg = work / f"v{n}.mov"
            run(["ffmpeg", "-v", "error", "-y", "-ss", f"{T * 0.55:.2f}", "-i", clips[n], "-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "4", rdir / f"scene-{sc['id']}-{ts}.jpg"], jid, 60)
            if edited: continue
            cmd = ["ffmpeg", "-v", "error", "-y", "-i", clips[n]]
            for f, _ in parts: cmd += ["-i", f]
            filt = [f"[{k + 1}:a]aresample=44100,aformat=channel_layouts=mono,apad=pad_dur={g:.3f}[x{k}]" for k, (_, g) in enumerate(parts)]
            filt.append("".join(f"[x{k}]" for k in range(len(parts))) + f"concat=n={len(parts)}:v=0:a=1,apad=whole_dur={T:.3f},atrim=0:{T:.3f}[a]")
            last = "[v]"; over_ = own[n] if sub != "none" else []  # subtitles go on scene by scene: one pass over a long video would need hundreds of pictures at once
            for k, (txt, a, b) in enumerate(over_): png = work / f"c{n}-{k}.png"; caption_png(txt, W, Hh, sub, png); cmd += ["-i", png]
            filt.append(f"[0:v]scale={W}:{Hh},setsar=1" + (f",fade=t=in:st=0:d=0.15,fade=t=out:st={T - 0.15:.3f}:d=0.15" if sc.get("transition") == "fade" else "") + "[v]")
            for k, (_, a, b) in enumerate(over_): filt.append(f"{last}[{k + 1 + len(parts)}:v]overlay=0:0:enable='between(t,{a:.3f},{b:.3f})'[o{k}]"); last = f"[o{k}]"
            run(cmd + ["-filter_complex", ";".join(filt), "-map", last, "-map", "[a]", "-t", f"{T:.3f}", "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", seg], jid, 300)
            segs.append(seg)
            patch(jid, progress=at(0.83 + 0.07 * (n + 1) / len(scenes)))
        # 4 one file; the sound is only compressed here, in one piece, so it cannot drift from the picture
        lst = work / "list.txt"; lst.write_text("".join(f"file '{s.name}'\n" for s in segs))
        final = rdir / f"{slug}-{res}-{ts}.mp4"; patch(jid, stage="Putting the video together", progress=at(0.92))
        if edited:  # made in Studio: the timeline decides what shows and sounds when
            import studio
            caps = studio.export(jid, job, d, work, W, Hh, at, final)
        else:
            louder = level(lst, jid)
            run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c:v", "copy", "-af", louder, "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", final], jid, 900)
        poster = final.with_suffix(".jpg")
        run(["ffmpeg", "-v", "error", "-y", "-ss", f"{min(2.0, dur(final) / 2):.2f}", "-i", final, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", poster], jid, 60)
        joining.__exit__(None)
        # 5 sidecars: SRT/VTT/project file
        srt = rdir / f"{slug}-{ts}.srt"; vtt = rdir / f"{slug}-{ts}.vtt"
        srt.write_text("".join(f"{i + 1}\n{srt_time(a)} --> {srt_time(b)}\n{t}\n\n" for i, (t, a, b) in enumerate(caps)))
        vtt.write_text("WEBVTT\n\n" + "".join(f"{srt_time(a, '.')} --> {srt_time(b, '.')}\n{t}\n\n" for t, a, b in caps))
        pj = rdir / f"{slug}-{ts}.project.json"; pj.write_text(json.dumps(P, indent=1))
        patch(jid, stage="Saving", progress=at(0.97)); check_cancel(jid)
        with timed(jid, "save"):
            res_ = {k: upload(jid, p) for k, p in (("video", final), ("poster", poster), ("srt", srt), ("vtt", vtt), ("project", pj))}
            res_["scenes"] = {sc["id"]: upload(jid, rdir / f"scene-{sc['id']}-{ts}.jpg") for sc in scenes}
        patch(jid, tries=6, status="done", progress=1, stage="Done", result={**res_, "resolution": res, "aspect": aspect, "seconds": dur(final)}, usage={"chars": d["chars"], "provider": audio["provider"]})
    finally:
        RESUMES.pop(jid, None); shutil.rmtree(work, ignore_errors=True)
        if awake: awake.terminate()


# ---------------------------------------------------------------- AI signed in on this computer
TYPED = {}  # "<render>:<scene>" -> characters of code written so far, shown while a scene is written


LIMIT = re.compile(r"(hit|reached) your .{0,40}limit|usage limit|limit reached|out of (extra )?usage|too many requests|rate.?limit", re.I)


def limit_mark(text, info=None):
    """Recognizes "the plan is used up", so the video can wait for it: "LIMIT:<when it opens, seconds since 1970, or 0>|<what the AI said>"."""
    info = info or {}
    if info.get("status") != "rejected" and not LIMIT.search(text or ""): return None
    at = info.get("resetsAt") or 0; at = at / 1000 if at > 1e11 else at
    if not at and (m := re.search(r"resets?(?: at)? (\d{1,2})(?::(\d\d))? ?([ap]m)", text or "", re.I)):
        t = time.localtime(); h = int(m[1]) % 12 + (12 if m[3].lower() == "pm" else 0)
        at = time.mktime((t.tm_year, t.tm_mon, t.tm_mday, h, int(m[2] or 0), 0, 0, 0, -1)); at += 86400 if at < time.time() else 0
    return f"LIMIT:{int(at)}|{text or 'The AI plan is used up for now.'}"


def ask_claude(p, tmp, jid):
    # no tools, and none of the owner's settings, skills or MCP servers: safer, and a call costs about 1k tokens instead of 31k
    cmd = ["claude", "-p", "--output-format", "stream-json", "--include-partial-messages", "--verbose", "--no-session-persistence", "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--effort", "medium"]
    if p.get("model") and not p["model"].startswith("-"): cmd += ["--model", p["model"]]
    if p.get("system"): cmd += ["--system-prompt", p["system"]]
    tag, final, limit = p.get("tag"), {}, {}
    def line(ln):
        try: m = json.loads(ln)
        except ValueError: return
        if m.get("type") == "result": final.update(m)
        elif m.get("type") == "rate_limit_event":
            info = m.get("rate_limit_info") or {}; limit.update(info); minutes = {"five_hour": 300, "seven_day": 10080}.get(info.get("rateLimitType")); used = info.get("utilization")
            if minutes and isinstance(used, (float, int)) and 0 <= used <= 1 and info.get("resetsAt"): p.setdefault("windows", []).append({"windowDurationMins": minutes, "usedPercent": used * 100, "resetsAt": info["resetsAt"]})
        elif tag and m.get("type") == "stream_event" and (m["event"].get("delta") or {}).get("type") == "text_delta": TYPED[tag] = TYPED.get(tag, 0) + len(m["event"]["delta"]["text"])
    text = p["prompt"]
    if p.get("image"):  # a picture can only be given as a message in JSON
        cmd += ["--input-format", "stream-json"]; text = json.dumps({"type": "user", "message": {"role": "user", "content": [{"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": p["image"]}}, {"type": "text", "text": text}]}}) + "\n"
    try: code, out, err = ask_cli(cmd, text, tmp, jid, p.get("limit") or 240, line)
    finally: TYPED.pop(tag, None)
    if not final: raise RuntimeError(limit_mark(err, limit) or "Claude Code did not answer. " + (err or out)[-400:].strip())
    if final.get("is_error"): raise RuntimeError(limit_mark(str(final.get("result")), limit) or str(final.get("result")))
    u = final.get("usage") or {}
    return final.get("result", ""), sum(u.get(k) or 0 for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")), u.get("output_tokens") or 0


def ask_codex(p, tmp, jid):
    last = Path(tmp) / "last.txt"
    cmd = ["codex", "exec", "--skip-git-repo-check", "-s", "read-only", "--output-last-message", str(last)]
    if p.get("image"): frame = Path(tmp) / "preview.jpg"; frame.write_bytes(base64.b64decode(p["image"], validate=True)); cmd += ["--image", str(frame)]
    if p.get("model") and not p["model"].startswith("-"): cmd += ["-m", p["model"]]
    code, out, err = ask_cli(cmd + ["-"], p.get("system", "") + "\n\n" + p["prompt"], tmp, jid, p.get("limit") or 240)
    if not last.exists(): raise RuntimeError(limit_mark(err or out) or "Codex did not answer. " + (err or out)[-400:].strip())
    return last.read_text(), 0, 0


def ask_cli(cmd, text, tmp, jid, limit=240, line=None):
    """Runs an AI command with the prompt on stdin. `line` sees each line of output as it arrives."""
    if not shutil.which(cmd[0]): raise RuntimeError(f"{'Claude Code' if cmd[0] == 'claude' else 'Codex'} is not installed on this computer.")
    cmd[0] = shutil.which(cmd[0])
    p = subprocess.Popen(cmd, cwd=tmp, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, start_new_session=True)
    LIVE.add(p); t0 = time.time(); out, err = [], []
    def give():
        try: p.stdin.write(text); p.stdin.close()
        except OSError: pass  # it stopped before reading everything; its own message says why
    def read(pipe, into):
        for ln in pipe:
            into.append(ln)
            if line and into is out: line(ln)
    ts = [threading.Thread(target=f, args=a, daemon=True) for f, a in ((give, ()), (read, (p.stdout, out)), (read, (p.stderr, err)))]
    for t in ts: t.start()
    try:
        while p.poll() is None:
            time.sleep(0.2)
            if jid in STOP: raise Canceled()
            if time.time() - t0 > limit: raise RuntimeError(f"It took longer than {limit // 60} minutes to answer.")
        for t in ts: t.join(5)
        return p.returncode, "".join(out), "".join(err)
    finally:
        if p.poll() is None: kill_tree(p)
        LIVE.discard(p)


def ask_ollama(p, tmp, jid):
    model = p.get("model") or next(iter(ollama_models()), "")
    if not model: raise RuntimeError("Ollama is not running on this computer, or it has no models yet.")
    msgs = ([{"role": "system", "content": p["system"]}] if p.get("system") else []) + [{"role": "user", "content": p["prompt"]}]
    try: r = requests.post(OLLAMA + "/api/chat", json={"model": model, "messages": msgs, "stream": False}, timeout=p.get("limit") or 240)
    except requests.RequestException: raise RuntimeError("Ollama did not answer on this computer.")
    if r.status_code >= 300: raise RuntimeError("Ollama: " + r.text[:300])
    j = r.json(); return j["message"]["content"], j.get("prompt_eval_count") or 0, j.get("eval_count") or 0


def job_ai(jid, job):
    p = job["payload"]
    with tempfile.TemporaryDirectory(prefix="rf-ai-") as tmp:
        text, a, b = {"claude_cli": ask_claude, "codex_cli": ask_codex, "ollama": ask_ollama}[p["provider"]](p, tmp, jid)
    patch(jid, tries=5, status="done", progress=1, result={"text": text, "in": a, "out": b, "windows": p.get("windows")})


def ollama_models():
    try: return [m["name"] for m in requests.get(OLLAMA + "/api/tags", timeout=2).json().get("models", [])]
    except Exception: return []


def abilities():
    import voice
    return {"filipino": voice.installed("filipino"), "omni": voice.installed("original"), "checker": voice.installed("whisper"), "claude": bool(shutil.which("claude")), "codex": bool(shutil.which("codex")), "kokoro": (KIT / "models/kokoro-v1.0.onnx").exists(), "ollama": ollama_models()}


def studio_job(name):
    def f(jid, job): import studio; getattr(studio, name)(jid, job)
    return f


HANDLERS = {"tts_sentence": job_tts, "voice": job_voice, "voice_ref": job_voice_ref, "render_video": job_render, "studio": studio_job("job_studio"), "import": studio_job("job_import"), "ai": job_ai}


def handle(job):
    jid = job["id"]; ACTIVE.add(jid)
    try:
        patch(jid, stage="Starting", progress=max(0.01, float((job["payload"] or {}).get("base") or 0)))
        HANDLERS[job["type"]](jid, job)
    except Canceled: pass  # the server already knows
    except Exception as e:
        if jid not in STOP:
            traceback.print_exc(); patch(jid, tries=6, status="failed", stage="", error=str(e)[-1200:] if not str(e).startswith("LIMIT:") else str(e)[:1200])
    finally: ACTIVE.discard(jid); STOP.discard(jid)


def lane(name):
    wait = 1
    while True:
        try:
            r = requests.post(f"{API}/claim", params={"lane": name}, headers=H, timeout=40); r.raise_for_status(); job = r.json().get("job"); wait = 1
        except Exception as e:
            print(name, "cannot reach the server, will retry:", e, flush=True); time.sleep(wait); wait = min(wait * 2, 15); continue
        if job: handle(job)


def trim_cache(limit=4 << 30):
    """Recordings and clips are kept so an unchanged scene is never made twice. The oldest go once they pass 4 GB."""
    files = sorted((f for f in CACHE.rglob("*") if f.is_file()), key=lambda f: f.stat().st_mtime) if CACHE.exists() else []
    size = sum(f.stat().st_size for f in files)
    for f in files:
        if size <= limit: break
        size -= f.stat().st_size; f.unlink(missing_ok=True)


def main():
    signal.signal(signal.SIGTERM, stop); signal.signal(signal.SIGINT, stop)
    parent = os.getppid()
    CACHE.mkdir(parents=True, exist_ok=True); trim_cache()
    while True:
        try: r = requests.post(f"{API}/hello", headers=H, timeout=20); r.raise_for_status(); print("ready", r.json(), flush=True); break
        except Exception as e:
            if os.getppid() != parent: return
            print("waiting for the server:", e, flush=True); time.sleep(1)
    n, can = 0, abilities()
    def beat():
        r = requests.post(f"{API}/beat", headers=H, json={"jobs": list(ACTIVE), "caps": can}, timeout=10); r.raise_for_status()
        STOP.update(j for j in r.json()["stop"] if j in ACTIVE)
    try: beat()
    except Exception as e: print("beat failed", e, flush=True)
    for l in ("heavy", "light", "ai", "ai", "ai"): threading.Thread(target=lane, args=(l,), daemon=True).start()
    while True:
        time.sleep(3); n += 1
        if os.getppid() != parent: stop()  # Reelforge itself is gone
        if n % 5 == 0: can = abilities()
        try: beat()
        except Exception as e: print("beat failed", e, flush=True)


if __name__ == "__main__": main()
