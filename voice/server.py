"""The local voice engine: OmniVoice for speaking, Whisper for checking what was said. Nothing leaves this computer.
Reelforge's worker starts it when a local voice is needed and it ends by itself after a few idle minutes, which gives all
of its memory back. One request at a time. python server.py <port> <token>"""
import gc, os, sys, threading, time
from pathlib import Path
os.environ.setdefault("HF_HUB_OFFLINE", "1"); os.environ.setdefault("TRANSFORMERS_OFFLINE", "1"); os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1"); os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
import psutil, uvicorn
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel

HERE = Path(__file__).resolve().parent; MODELS = Path(os.environ.get("REELFORGE_VOICE_MODELS") or HERE / "models"); IDLE = int(os.environ.get("REELFORGE_VOICE_IDLE", "150"))
PORT, TOKEN = int(sys.argv[1]), sys.argv[2]; PARENT = os.getppid(); GB = 1 << 30
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None); one = threading.Lock(); box = {"model": None, "name": "", "device": "", "asr": None, "prompts": {}, "used": time.time(), "busy": False}


class Speak(BaseModel):
    model: str; text: str; out: str; language: str = ""; ref: str = ""; ref_text: str = ""; instruct: str = ""; speed: float = 1.0; duration: float = 0; steps: int = 16; guidance: float = 2.0; seed: int = 1
class Hear(BaseModel):
    audio: str; language: str = "tl"
class Drop(BaseModel):
    what: str = "all"


def ours(t):
    if t != "Bearer " + TOKEN: raise HTTPException(401, "no")


def drop(what="all"):
    import torch
    if what in ("all", "speak"): box.update(model=None, name="", prompts={})
    if what in ("all", "hear"): box["asr"] = None
    gc.collect(); torch.backends.mps.is_available() and torch.mps.empty_cache()


def load(name, device=None):
    import torch
    from omnivoice import OmniVoice
    if box["name"] == name and (device is None or box["device"] == device): return box["model"]
    drop("speak"); folder = MODELS / name
    if not (folder / "model.safetensors").exists(): raise HTTPException(424, "This voice model is not installed. Run voice/fetch.sh.")
    device = device or os.environ.get("REELFORGE_VOICE_DEVICE") or ("mps" if torch.backends.mps.is_available() else "cpu")
    if psutil.virtual_memory().available < 2.2 * GB: raise HTTPException(503, "There is not enough free memory for the local voice right now.")
    t = time.time(); m = OmniVoice.from_pretrained(str(folder), device_map=device, dtype=torch.float16 if device == "mps" else torch.float32)
    box.update(model=m, name=name, device=device); print(f"loaded {name} on {device} in {time.time() - t:.1f}s", flush=True); return m


def asr():
    """The checker runs three times faster on the graphics chip. With little memory left it uses the processor, in a smaller form."""
    from faster_whisper import WhisperModel
    if box["device"] != "cpu" and psutil.virtual_memory().available > 2.5 * GB:
        try: return WhisperModel(str(MODELS / "whisper"), device="mps", compute_type="float16", local_files_only=True)
        except Exception as e: print("checking on the processor:", str(e)[:200], flush=True)
    return WhisperModel(str(MODELS / "whisper"), device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)


def make(q, device=None):
    import soundfile as sf, torch
    m = load(q.model, device); kw = {}
    if q.ref:
        key = (q.ref, os.path.getmtime(q.ref), q.ref_text)
        if key not in box["prompts"]: box["prompts"] = dict(list(box["prompts"].items())[-11:]); box["prompts"][key] = m.create_voice_clone_prompt(ref_audio=q.ref, ref_text=q.ref_text)
        kw["voice_clone_prompt"] = box["prompts"][key]
    if q.instruct: kw["instruct"] = q.instruct
    if q.duration: kw["duration"] = q.duration
    else: kw["speed"] = q.speed
    torch.manual_seed(q.seed)
    with torch.inference_mode(): a = m.generate(text=q.text, language=q.language or None, num_step=q.steps, guidance_scale=q.guidance, **kw)[0]
    tmp = q.out + ".part.wav"; sf.write(tmp, a, 24000); os.replace(tmp, q.out); return len(a) / 24000


@app.get("/health")
def health(authorization: str = Header("")):
    ours(authorization); import torch
    return {"ok": True, "model": box["name"], "device": box["device"], "asr": bool(box["asr"]), "rss": psutil.Process().memory_info().rss, "gpu": torch.mps.driver_allocated_memory() if torch.backends.mps.is_available() else 0}


@app.post("/speak")
def speak(q: Speak, authorization: str = Header("")):
    ours(authorization); import torch
    if q.model not in ("filipino", "original"): raise HTTPException(400, "unknown model")
    with one:
        box["busy"] = True; t = time.time()
        try:
            try: s = make(q)
            except (RuntimeError, torch.OutOfMemoryError) as e:  # the graphics chip ran out, or cannot do this: once more after cleaning up, then on the processor
                print("speak failed on", box["device"], str(e)[:300], flush=True); name = "clean"; drop()
                try: s = make(q)
                except RuntimeError as e2: print("speaking on the processor:", str(e2)[:200], flush=True); drop(); s = make(q, "cpu")
            return {"seconds": s, "took": time.time() - t, "device": box["device"]}
        except ValueError as e: raise HTTPException(400, str(e)[:300])
        finally: box.update(busy=False, used=time.time())


@app.post("/hear")
def hear(q: Hear, authorization: str = Header("")):
    ours(authorization)
    with one:
        box["busy"] = True
        try:
            if box["asr"] is None:
                t = time.time(); box["asr"] = asr(); print(f"loaded whisper in {time.time() - t:.1f}s", flush=True)
            import soundfile as sf, torch, torchaudio
            x, sr = sf.read(q.audio, dtype="float32", always_2d=True); x = torchaudio.functional.resample(torch.from_numpy(x.mean(axis=1)), sr, 16000).numpy()
            segs, info = box["asr"].transcribe(x, language=q.language, beam_size=1, word_timestamps=True, condition_on_previous_text=False, vad_filter=False)
            return {"words": [{"w": w.word.strip(), "a": round(w.start, 3), "b": round(w.end, 3), "p": round(w.probability, 3)} for s in segs for w in s.words or []]}
        finally: box.update(busy=False, used=time.time())


@app.post("/drop")
def free(q: Drop, authorization: str = Header("")):
    ours(authorization)
    with one: drop(q.what)
    return {"ok": True}


def watch():
    while True:
        time.sleep(2)
        if os.getppid() != PARENT or (not box["busy"] and time.time() - box["used"] > IDLE): os._exit(0)


threading.Thread(target=watch, daemon=True).start()
uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")
