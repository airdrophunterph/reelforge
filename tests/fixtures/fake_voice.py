"""TEST FIXTURE ONLY. Answers like voice/server.py, with a hum instead of speech, so tests of screens and of the queue are quick.
The words it "hears" are the words it was asked to say. MUMBLE: never clear. MUMBLE_ONCE: clear from the second try. SLOWVOICE: takes 6 s.
NOMEMORY_ONCE: no memory the first time. CRASH_ONCE: the program ends the first time."""
import hashlib, json, os, sys, threading, time, wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import numpy as np
LOCK, N, SAID, SEEN = threading.Lock(), [0], {}, os.path.join(os.environ.get("TMPDIR", "/tmp"), "rf-fake-voice"); os.makedirs(SEEN, exist_ok=True); PARENT = os.getppid()
def once(kind, text): f = os.path.join(SEEN, kind + hashlib.sha1(text.encode()).hexdigest()); new = not os.path.exists(f); open(f, "w").close(); return new
class H(BaseHTTPRequestHandler):
    def log_message(s, *a): pass
    def out(s, o, code=200): b = json.dumps(o).encode(); s.send_response(code); s.send_header("Content-Length", str(len(b))); s.end_headers(); s.wfile.write(b)
    def do_GET(s): s.out({"ok": True})
    def do_POST(s):
        q = json.loads(s.rfile.read(int(s.headers["Content-Length"])))
        if s.headers["Authorization"] != "Bearer " + sys.argv[2]: return s.out({"detail": "no"}, 401)
        if s.path == "/speak":
            t = q["text"]
            if "CRASH_ONCE" in t and once("crash", t): os._exit(3)
            if "NOMEMORY_ONCE" in t and once("mem", t): return s.out({"detail": "no memory"}, 503)
            if "SLOWVOICE" in t: time.sleep(6)
            with LOCK: N[0] += 1; hz = 100 + N[0] * 12 % 1200  # every sentence hums its own note, so /hear can tell which one it got
            words = [w for w in t.split() if not w.startswith("[")]; n = int(24000 * max(.6, .33 * len(words)) / q.get("speed", 1)); x = np.sin(np.arange(n) * 2 * np.pi * hz / 24000) * .3 * (0.55 + .45 * np.sin(np.arange(n) * 2 * np.pi * 3 / 24000))
            with wave.open(q["out"], "wb") as f: f.setnchannels(1); f.setsampwidth(2); f.setframerate(24000); f.writeframes((x * 32767).astype("<i2").tobytes())
            SAID[hz] = (t, words, q["seed"]); return s.out({"seconds": n / 24000, "took": .01, "device": "test"})
        if s.path == "/hear":
            with wave.open(q["audio"]) as f: sr = f.getframerate(); x = np.frombuffer(f.readframes(f.getnframes()), "<i2").astype(float); sec = len(x) / sr
            hz = (np.diff(np.sign(x[np.abs(x) > 0])) != 0).sum() / 2 / sec; near = min(SAID, key=lambda k: abs(k - hz), default=None); t, words, seed = SAID[near] if near and abs(near - hz) < 6 else ("", ["Magandang", "araw", "po"], 0)
            if "MUMBLE" in t and ("MUMBLE_ONCE" not in t or seed % 101 < 5): words = ["ng"]
            return s.out({"words": [{"w": w, "a": round(sec * i / len(words), 3), "b": round(sec * (i + .9) / len(words), 3), "p": .9} for i, w in enumerate(words)]})
        s.out({"ok": True})
def watch():
    while os.getppid() == PARENT: time.sleep(1)
    os._exit(0)
threading.Thread(target=watch, daemon=True).start(); ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
