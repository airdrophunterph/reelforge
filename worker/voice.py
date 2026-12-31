"""Local voices, direction and checking. `line` turns one directed sentence into finished sound:
direction -> what the voice service really supports -> recording -> checking what was said -> at most three tries -> pitch,
emphasis, loudness and the pause before it. What a service cannot do itself is done here afterwards, and is called
approximate in the interface: pitch, emphasis and loudness always, whispering for services without it."""
import hashlib, json, math, os, re, secrets as rnd, socket, subprocess, sys, threading, time
from difflib import SequenceMatcher
from pathlib import Path
import requests
import say

w = sys.modules["__main__"]; ROOT = Path(__file__).resolve().parents[1]; HOME = ROOT / "voice"; MODELS = Path(os.environ.get("REELFORGE_VOICE_MODELS") or HOME / "models")
LOCAL = {"omnivoice-fil": "filipino", "omnivoice": "original"}; TRIES = 3; GOOD = 0.86; RATE = 24000
# speed, pause after (s), pitch (semitones), loudness (dB), and what ElevenLabs gets: stability, style
FEEL = {"conversational": (1.00, .25, 0, 0, .50, .20), "happy": (1.06, .22, .6, .5, .35, .55), "excited": (1.12, .16, 1.0, 1.5, .30, .75), "humorous": (1.05, .28, .5, .3, .32, .60), "motivational": (1.02, .32, .3, 1.2, .40, .60),
        "sad": (.90, .50, -.7, -1.5, .75, .30), "disappointed": (.92, .45, -.5, -1.0, .65, .35), "angry": (1.07, .22, .3, 2.0, .30, .80), "sarcastic": (.95, .35, .2, 0, .40, .60), "nervous": (1.08, .24, .5, -.5, .30, .50),
        "romantic": (.90, .45, -.3, -1.0, .60, .45), "suspenseful": (.87, .55, -.6, -1.0, .60, .50), "serious": (.95, .35, -.5, 0, .70, .20), "dramatic": (.92, .50, -.4, .8, .40, .80)}
PITCH = {"very low": -2.0, "low": -1.0, "normal": 0.0, "high": 1.0, "very high": 2.0}
TAGS = {"laugh": "[laughter]", "sigh": "[sigh]", "surprise": "[surprise-oh]", "gasp": "[surprise-ah]", "wow": "[surprise-wa]", "hmm": "[dissatisfaction-hnn]", "question": "[question-ah]"}


FAKE = os.environ.get("REELFORGE_FAKE_VOICE") == "1"  # automated tests only: a small server that beeps instead of speaking


def installed(name): return FAKE or (HOME / ".venv/bin/python").exists() and (MODELS / name / ("model.bin" if name == "whisper" else "model.safetensors")).exists()
def can_check(): return installed("whisper") and os.environ.get("REELFORGE_VOICE_CHECK") != "0"


class Engine:
    """The voice service in its own process: started when it is needed, and ended to give its memory back."""
    def __init__(self): self.p, self.port, self.token, self.lock, self.users = None, 0, "", threading.Lock(), 0
    def start(self, jid):
        with self.lock:
            if self.p and self.p.poll() is None: return
            with socket.socket() as s: s.bind(("127.0.0.1", 0)); self.port = s.getsockname()[1]
            self.token = rnd.token_hex(16); env = {k: v for k, v in os.environ.items() if not any(x in k for x in ("KEY", "SECRET", "TOKEN"))}
            self.p = subprocess.Popen([*([sys.executable, "-u", str(ROOT / "tests/fixtures/fake_voice.py")] if FAKE else [str(HOME / ".venv/bin/python"), "-u", str(HOME / "server.py")]), str(self.port), self.token], env=env, start_new_session=True, stdout=sys.stdout, stderr=sys.stderr, preexec_fn=None if os.name == "nt" else lambda: os.nice(4)); w.LIVE.add(self.p)
            for _ in range(600):
                if self.p.poll() is not None: raise RuntimeError("The local voice could not start. Run voice/fetch.sh again.")
                try: requests.get(f"http://127.0.0.1:{self.port}/health", headers=self.auth(), timeout=2).raise_for_status(); return
                except requests.RequestException: w.check_cancel(jid); time.sleep(.2)
            raise RuntimeError("The local voice did not start.")
    def auth(self): return {"Authorization": "Bearer " + self.token}
    def ask(self, jid, path, body, waiting=None):
        """Waits while memory is short, and starts the service again when it died, so one bad moment does not lose the work."""
        died, since = 0, time.time()
        while True:
            w.check_cancel(jid); self.start(jid)
            try: r = requests.post(f"http://127.0.0.1:{self.port}{path}", headers=self.auth(), json=body, timeout=600)
            except requests.RequestException as e:
                died += 1; print("the voice service stopped answering:", str(e)[:200], flush=True); self.stop(True)
                if died > 2: raise RuntimeError("The local voice stopped working. Close other large apps and try again.")
                continue
            if r.status_code == 503:
                if time.time() - since > 1200: raise RuntimeError("There was not enough free memory for the local voice. Close other large apps and try again.")
                if waiting: waiting("Waiting for free memory")
                w.pause(jid, time.time() + 5); continue
            if r.status_code >= 300: raise RuntimeError(r.json().get("detail") or "The local voice failed.")
            return r.json()
    def __enter__(self):
        with self.lock: self.users += 1
        return self
    def __exit__(self, *_):
        with self.lock: self.users -= 1
    def stop(self, force=False):
        with self.lock:
            if self.p and (force or self.users <= 0): self.p.poll() is None and w.kill_tree(self.p); self.p.wait(); w.LIVE.discard(self.p); self.p = None


engine = Engine()
clamp = lambda x, a, b: max(a, min(b, x))


def settings(s, audio):
    """What one sentence's direction means in numbers. Nothing here is sent to a service that does not know it."""
    d = s.get("direct") or {}; feel = FEEL.get(s.get("emotion") or "", FEEL["conversational"]); k = clamp(float(d.get("intensity", .6)), 0, 1) / .6  # .6 is the usual strength
    speed = float(d.get("speed") or 1 + (feel[0] - 1) * k) * float(audio.get("speed") or 1); pitch = PITCH.get(d.get("pitch") or "normal", 0) + (feel[2] * k if (d.get("pitch") or "normal") == "normal" else 0)
    after = d.get("pause_after_ms"); after = feel[1] if after is None else clamp(after, 0, 3000) / 1000
    return {"speed": clamp(speed, .7, 1.35), "pitch": clamp(pitch, -2.5, 2.5), "gain": clamp(feel[3] * k, -3, 3), "before": clamp(d.get("pause_before_ms") or 0, 0, 2000) / 1000, "after": after + float(audio.get("pause") or 0),
            "stability": clamp(.5 + (feel[4] - .5) * k, .2, .9), "style": clamp(feel[5] * k, 0, .9), "expression": d.get("expression") or "", "emphasis": d.get("emphasis") or [], "target": float(d.get("target_duration_seconds") or 0), "language": d.get("language") or audio.get("language") or ""}


def compare(pairs, words, language=""):
    """Matches what was heard to what was written. Returns the likeness from 0 to 1, a time for every written word, and what went wrong."""
    said = [(i, say.bare(x)) for i, (_, s) in enumerate(pairs) for x in re.sub(r"[-–]", " ", s).split()]; said = [(i, x) for i, x in said if x]
    a, own = "", []
    for n, (i, x) in enumerate(said): a += x; own += [n] * len(x)
    b, times = "", []
    heard = [{**x, "w": p} for x, (_, s) in zip(words, say.spoken(" ".join(x["w"].replace(" ", "") for x in words), language)) for p in [s]]  # "50%" was heard as fifty percent
    for x in heard:
        t = say.bare(x["w"]); b += t; times += [(x["a"] + (x["b"] - x["a"]) * k / len(t), x["a"] + (x["b"] - x["a"]) * (k + 1) / len(t)) for k in range(len(t))]
    m = SequenceMatcher(None, a, b, autojunk=False); at, hit = {}, {}
    for q in m.get_matching_blocks():
        for k in range(q.size): n = own[q.a + k]; t = times[q.b + k]; lo, hi = at.get(n, t); at[n] = (min(lo, t[0]), max(hi, t[1])); hit[n] = hit.get(n, 0) + 1
    # a written word was heard when about half of its letters were
    lost = [n for n, (_, x) in enumerate(said) if hit.get(n, 0) < max(1, len(x) * .4)]
    spans = {}
    for n, (i, _) in enumerate(said):
        if n in at and n not in lost: lo, hi = spans.get(i, at[n]); spans[i] = (min(lo, at[n][0]), max(hi, at[n][1]))
    trouble = []; missing = sorted({pairs[said[n][0]][0] for n in lost}, key=[p[0] for p in pairs].index)
    if len(lost) > max(1, len(said) * .2): trouble.append("Unclear or missing: " + ", ".join(missing[:4]))
    if said and all(n in lost for n in range(max(0, len(said) - 2), len(said))): trouble.append("The end may be cut off")
    if len(b) > len(a) * 1.35 + 6: trouble.append("Something is said twice or added")
    return m.ratio(), spans, trouble


def fill(pairs, spans, a, b):
    """Gives every written word a time inside a..b, in order, also the ones that were not recognized."""
    n = len(pairs); size = [max(1, len(say.bare(s))) for _, s in pairs]; out = [None] * n; last = a
    for i in range(n):
        if i in spans and spans[i][1] > last: out[i] = [max(last, spans[i][0]), spans[i][1]]; last = out[i][1]
    i = 0
    while i < n:
        if out[i]: i += 1; continue
        j = i
        while j < n and not out[j]: j += 1
        lo = out[i - 1][1] if i else a; hi = out[j][0] if j < n else max(b, lo + .04 * (j - i))
        if hi - lo < .04 * (j - i) and i: out[i - 1][1] = lo = max(out[i - 1][0] + .02, hi - .06 * (j - i))  # makes room by ending the word before a little earlier
        t = lo; tot = sum(size[i:j])
        for k in range(i, j): e = t + max(0, hi - lo) * size[k] / tot; out[k] = [t, e]; t = e
        i = j
    return [[round(x, 3), round(max(x + .02, y), 3)] for x, y in out]


def read(path):
    import numpy as np, soundfile as sf
    x, sr = sf.read(str(path), dtype="float32", always_2d=True); return x.mean(axis=1) if x.shape[1] > 1 else np.array(x[:, 0]), sr


def edges(x, sr):
    import numpy as np
    n = max(1, int(sr * .01)); e = np.sqrt(np.convolve(x ** 2, np.ones(n) / n, "same")); on = np.where(e > max(.004, e.max() * .02))[0]
    return (0, len(x)) if not len(on) else (max(0, on[0] - int(.03 * sr)), min(len(x), on[-1] + int(.08 * sr)))


def faults(x, sr, pairs):
    """Sound that is broken, whatever the words are."""
    import numpy as np
    out = []; sec = len(x) / sr; letters = sum(len(say.bare(s)) for _, s in pairs)
    if not len(x) or np.abs(x).max() < .01: return ["No sound"]
    if (np.abs(x) > .995).sum() > sr * .002: out.append("Distorted")
    n = int(sr * .02); e = np.sqrt((x[: len(x) // n * n].reshape(-1, n) ** 2).mean(axis=1)); quiet = e < e.max() * .02; run = best = 0
    for q in quiet: run = run + 1 if q else 0; best = max(best, run)
    if best * .02 > 1.1: out.append("A long silence in the middle")
    if letters > 12 and letters / sec > 24: out.append("Rushed")
    if letters > 12 and letters / sec < 4.5: out.append("Dragging")
    return out


def pitch_of(x, sr):
    """Middle pitch in Hz and how much it moves (semitones), measured on the voiced parts. A description of the sound, not of the feeling."""
    import numpy as np
    y = x[:: max(1, sr // 8000)]; r = sr / max(1, sr // 8000); n = int(r * .04); out = []
    for i in range(0, len(y) - n * 2, int(r * .02)):
        f = y[i:i + n * 2]; f = f - f.mean()
        if np.sqrt((f ** 2).mean()) < .02: continue
        c = np.fft.irfft(np.abs(np.fft.rfft(f, n * 4)) ** 2)[: n]; lo, hi = int(r / 400), min(n - 1, int(r / 70)); k = lo + int(c[lo:hi].argmax())
        if c[k] > .45 * c[0]: out.append(r / k)
    if len(out) < 5: return None
    m = float(np.median(out)); return {"hz": round(m), "range": round(float(np.std(12 * np.log2(np.array(out) / m))), 1)}


def finish(x, sr, k, pairs, times):
    """Emphasis, an even loudness, and the pause before. Times move along with the pause."""
    import numpy as np
    strong = {say.bare(e) for e in k["emphasis"]}; g = np.ones(len(x), dtype="float32")
    for (word, _), (a, b) in zip(pairs, times):
        if say.bare(word) in strong:
            i, j = int(a * sr), min(len(x), int(b * sr)); r = min(int(.03 * sr), max(1, (j - i) // 3)); env = np.ones(max(0, j - i), dtype="float32")
            if len(env) > 2 * r: env[:r] = np.linspace(0, 1, r); env[-r:] = np.linspace(1, 0, r); g[i:j] += env * .38  # about 2.8 dB
    x = x * g; loud = np.abs(x) > .02; rms = float(np.sqrt((x[loud] ** 2).mean())) if loud.any() else .1; x = x * min(10 ** ((-19 + k["gain"]) / 20) / max(rms, 1e-4), 12)
    top = np.abs(x) > .7; x = np.where(top, np.sign(x) * (.7 + .25 * np.tanh((np.abs(x) - .7) / .25)), x)  # rounds off peaks instead of cutting them
    n = min(int(.008 * sr), len(x) // 4); x[:n] *= np.linspace(0, 1, n); x[-n:] *= np.linspace(1, 0, n); lead = int(k["before"] * sr)
    return np.concatenate([np.zeros(lead, dtype="float32"), x.astype("float32")]), [[round(a + lead / sr, 3), round(b + lead / sr, 3)] for a, b in times]


def shift(x, sr, semis):
    """Pitch by playing faster or slower. The recording was made that much slower or faster, so its length stays right."""
    import numpy as np
    if abs(semis) < .05: return x
    r = 2 ** (semis / 12); n = int(len(x) / r); p = subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(int(sr * r)), "-ac", "1", "-i", "-", "-ar", str(sr), "-f", "f32le", "-"], input=x.astype("float32").tobytes(), stdout=subprocess.PIPE, check=True).stdout
    y = np.frombuffer(p, dtype="float32"); return np.array(y[:n] if len(y) > n else y)


def tempo(x, sr, by):
    import numpy as np
    if abs(by - 1) < .01: return x
    p = subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(sr), "-ac", "1", "-i", "-", "-af", f"atempo={by:.4f}", "-f", "f32le", "-"], input=x.astype("float32").tobytes(), stdout=subprocess.PIPE, check=True).stdout; return np.array(np.frombuffer(p, dtype="float32"))


def record(jid, a, k, pairs, voice, secrets, ddir, go, waiting):
    """One try, as the service gives it. Returns the sound, its rate, and the characters that were paid for."""
    text = say.join(pairs); r = 2 ** (k["pitch"] / 12); tmp = Path(ddir) / "audio" / f"{rnd.token_hex(8)}.wav"; tmp.parent.mkdir(parents=True, exist_ok=True)
    if a["provider"] in LOCAL:
        ref = pick_ref(jid, voice, a.get("emotion"), k["expression"]); tag = TAGS.get(k["expression"], "")
        body = {"model": LOCAL[a["provider"]], "text": (tag + " " + text).strip(), "language": {"english": "English"}.get(k["language"].lower(), "Filipino"), "ref": str(ref["path"]), "ref_text": ref["text"], "speed": k["speed"] / r, "seed": 1 + int(a.get("take") or 0) * 101 + go * 7, "out": str(tmp)}
        if k["expression"] == "whisper": body["instruct"] = "whisper"
        try: engine.ask(jid, "/speak", body, waiting); x, sr = read(tmp)
        finally: tmp.unlink(missing_ok=True)
        return shift(x, sr, k["pitch"]), sr, 0
    if a["provider"] == "kokoro":
        with w._speak: x, sr = w.kokoro().create(text, voice=a.get("voice") or "af_heart", speed=clamp(k["speed"] / r, .5, 2), lang="en-us")
        return shift(x, sr, k["pitch"]), sr, 0
    want = k["speed"] / r; own = clamp(want, .7, 1.2); src = w.eleven(a["voice"], text, {"stability": round(k["stability"], 2), "similarity_boost": .75, "style": round(k["style"], 2), "use_speaker_boost": True, "speed": round(own, 3)}, int(a.get("take") or 0), secrets, tmp)
    try: x, sr = read(src)
    finally: src.unlink(missing_ok=True)
    return shift(tempo(x, sr, want / own), sr, k["pitch"]), sr, len(text)


def builtin():
    try: return {v["id"]: v for v in json.loads((HOME / "voices/voices.json").read_text())}
    except OSError: return {}


def pick_ref(jid, voice, emotion, expression):
    """The recording the voice is copied from. A recording made for this feeling carries it better than any setting."""
    refs = voice["refs"]; near = {"excited": "happy", "humorous": "happy", "motivational": "excited", "disappointed": "sad", "romantic": "sad", "nervous": "suspenseful", "dramatic": "suspenseful", "sarcastic": "humorous"}
    for name in ([expression] if expression == "whisper" else []) + [emotion or "", near.get(emotion or "", ""), "neutral"]:
        if name in refs: r = refs[name]; break
    else: r = next(iter(refs.values()))
    if voice.get("builtin"): return {"path": HOME / "voices" / r["file"], "text": r["text"]}
    folder = w.CACHE / "voices"; folder.mkdir(parents=True, exist_ok=True); return {"path": w.fetch_file(jid, r["file"], folder), "text": r["text"]}


def line(jid, a, audio, secrets, ddir, waiting=None):
    """Finished sound for one sentence: {path, seconds, words, score, tries, heard, notes, after, chars}. Kept by everything it is made from."""
    k = settings(a, audio); voice = (audio.get("voices") or {}).get(a.get("voice")) or builtin().get(a.get("voice")); local = a["provider"] in LOCAL
    if local and voice is None: raise RuntimeError("That voice is no longer in your voice library. Choose another one.")
    if local and not installed(LOCAL[a["provider"]]): raise RuntimeError("The local Filipino voice is not installed on this computer. Run voice/fetch.sh.")
    if voice and "refs" in voice and a.get("voice") in builtin(): voice = {**voice, "builtin": True}
    pairs = say.hush(say.spoken(a["text"], k["language"], audio.get("lexicon")), a.get("speaker")); check = can_check()
    body = {x: k[x] for x in ("speed", "pitch", "gain", "before", "stability", "style", "expression", "emphasis", "target")}
    key = "l" + hashlib.sha1(json.dumps([3, a["provider"], a.get("voice"), voice and voice["refs"], a["text"], pairs, a.get("emotion"), a.get("take", 0), body, check, k["language"]], sort_keys=True).encode()).hexdigest()[:20]
    out = Path(ddir) / "audio" / f"{key}.wav"; meta = out.with_suffix(".json")
    if out.exists() and meta.exists(): out.touch(); return {**json.loads(meta.read_text()), "path": out, "key": key, "after": k["after"], "chars": 0}
    out.parent.mkdir(parents=True, exist_ok=True); best = None; chars = 0; lang = "en" if k["language"].lower() == "english" or a["provider"] == "kokoro" else "tl"; tries = TRIES if local and check else 1
    with engine:
        for go in range(tries):
            w.check_cancel(jid); x, sr, paid = record(jid, a, k, pairs, voice, secrets, ddir, go, waiting); chars += paid; i, j = edges(x, sr); x = x[i:j]; sec = len(x) / sr
            if go == 0 and k["target"] and k["target"] < 60:  # a wished length is followed only as far as speech stays natural
                room = max(.5, k["target"] - k["before"]); by = clamp(sec / room, .88, 1.14)
                if abs(by - 1) > .04: k = {**k, "speed": clamp(k["speed"] * by, .7, 1.35)}; x = tempo(x, sr, by); sec = len(x) / sr
            notes = faults(x, sr, pairs); score, spans, heard = 1.0, {}, None
            if check:
                import soundfile as sf
                t = out.with_name(f"{rnd.token_hex(8)}.wav"); sf.write(str(t), x, sr)
                try: words = engine.ask(jid, "/hear", {"audio": str(t), "language": lang}, waiting)["words"]
                finally: t.unlink(missing_ok=True)
                heard = " ".join(q["w"] for q in words); score, spans, more = compare(pairs, words, k["language"]); notes += more
            rank = score - .15 * len(notes); got = (rank, x, sr, spans, notes, heard, score, go + 1)
            if best is None or rank > best[0]: best = got
            if not notes and score >= GOOD: break
        if best: rank, x, sr, spans, notes, heard, score, chosen = best
    if check and score < .7 and not notes: notes = ["It does not match the text well"]
    times = fill(pairs, spans, 0.0, len(x) / sr); tone = pitch_of(x, sr); x, times = finish(x, sr, k, pairs, times); import soundfile as sf, numpy as np
    n = max(1, int(sr / 20)); peaks = [round(float(v), 2) for v in np.abs(x[: len(x) // n * n].reshape(-1, n)).max(axis=1)]
    info = {"seconds": round(len(x) / sr, 3), "words": [[p[0], *t] for p, t in zip(pairs, times)], "said": say.join(pairs), "checked": check, "score": round(score, 3), "heard": heard, "notes": notes, "tries": go + 1, "chosen": chosen, "tone": tone, "peaks": peaks}
    t = out.with_suffix(f".{threading.get_ident()}.part.wav"); sf.write(str(t), x, sr, subtype="PCM_16"); meta.write_text(json.dumps(info)); t.rename(out)
    return {**info, "path": out, "key": key, "after": k["after"], "chars": chars}


def mouth(path, fps=30):
    """How open a mouth is, 30 times a second, from the loudness of the voice. Scenes use it to move lips."""
    import numpy as np
    x, sr = read(path); n = int(sr / fps); e = np.sqrt((x[: len(x) // n * n].reshape(-1, n) ** 2).mean(axis=1)) if len(x) >= n else np.zeros(1); return [round(float(v), 2) for v in np.clip(e / max(np.percentile(e, 95), .02), 0, 1)]


SAMPLE = {"Filipino": "Magandang araw sa inyong lahat. Kumusta kayo? Halika, may ikukuwento ako sa inyo ngayon.", "Taglish": "Magandang araw sa inyong lahat. Kumusta kayo? Halika, may ikukuwento ako sa inyo ngayon.", "English": "Good morning, everyone. How are you today? Come closer, I have a story to tell you."}


def make_ref(jid, job):
    """A recording to speak from: one the person brought, cleaned and written down, or a new voice made from a description."""
    import numpy as np, soundfile as sf
    p = job["payload"]; ddir = w.CACHE / job["userId"] / "audio"; ddir.mkdir(parents=True, exist_ok=True); tmp = ddir / f"{rnd.token_hex(8)}.wav"; w.patch(jid, status="running", stage="Listening", progress=.1)
    try:
        with engine:
            if d := p.get("design"):
                if not installed("original") and not installed("filipino"): raise RuntimeError("The local voices are not installed on this computer. Run voice/fetch.sh.")
                w.patch(jid, stage="Making a voice", progress=.2); text = SAMPLE["Filipino"]; which = "filipino" if installed("filipino") else "original"
                engine.ask(jid, "/speak", {"model": which, "text": text, "language": "Filipino", "instruct": f"{d['gender']}, {d['age']}, {'moderate' if d['pitch'] == 'normal' else d['pitch']} pitch", "seed": 11 + int(p.get("seed") or 0), "out": str(tmp)}, lambda t: w.patch(jid, stage=t)); x, sr = read(tmp)
            else:
                import studio
                src = w.fetch_file(jid, p["file"], ddir)
                try: subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-y", *studio.SAFE, "-i", str(src), "-vn", "-ac", "1", "-ar", str(RATE), "-af", "highpass=f=70", "-t", "600", str(tmp)], check=True, timeout=120)
                except subprocess.CalledProcessError: raise RuntimeError("This sound file could not be read. Save it as WAV, MP3 or M4A and try again.")
                finally: src.unlink(missing_ok=True)
                x, sr = read(tmp); i, j = edges(x, sr); x = x[i:j]
                if len(x) / sr < 3: raise RuntimeError("That recording is too short. Use 5 to 15 seconds of one person speaking clearly.")
                if len(x) / sr > 14:  # ends at the quietest moment between 8 and 14 seconds
                    n = int(.2 * sr); part = x[8 * sr:14 * sr]; e = [float((part[k:k + n] ** 2).mean()) for k in range(0, len(part) - n, n // 4)]; x = x[: 8 * sr + int(np.argmin(e)) * (n // 4) + n // 2]
            x = x / max(1e-4, float(np.abs(x).max())) * .7; sf.write(str(tmp), x, sr, subtype="PCM_16"); heard, notes = "", []
            if can_check() and not p.get("design"): w.patch(jid, stage="Writing down what is said", progress=.6); heard = " ".join(q["w"] for q in engine.ask(jid, "/hear", {"audio": str(tmp), "language": "en" if p.get("language") == "English" else "tl"})["words"])
            if p.get("design"): heard = text
            n = int(sr * .05); lv = np.sort(np.sqrt((x[: len(x) // n * n].reshape(-1, n) ** 2).mean(axis=1)))
            if lv[len(lv) // 20] > .12 * lv[-len(lv) // 5]: notes.append("There is a lot of noise or music behind the voice.")
            if (np.abs(x) > .695).sum() > sr * .01: notes.append("The recording is distorted.")
        name = "r" + hashlib.sha1(tmp.read_bytes()).hexdigest()[:20] + ".wav"; at = w.upload(jid, tmp, name)
        w.patch(jid, tries=5, status="done", progress=1, stage="Done", result={"audio": at, "ref": name, "text": heard, "seconds": round(len(x) / sr, 2), "notes": notes, "tone": pitch_of(x, sr)})
    finally: tmp.unlink(missing_ok=True)
