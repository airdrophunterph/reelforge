"""Studio: small clips to edit with, the person's own files, and the finished video made from a timeline.
`w` is worker.py itself, which runs as the main program and lends its helpers."""
import hashlib, json, math, re, subprocess, sys, threading, time
from pathlib import Path
import requests

w = sys.modules["__main__"]
SAFE = ["-protocol_whitelist", "file,pipe"]
TAG = "h264_metadata=matrix_coefficients=6:colour_primaries=1:transfer_characteristics=1:video_full_range_flag=0"  # what the colours were made with, so every player shows the same ones


def ff(jid, *args, limit=900): return w.run(["ffmpeg", "-v", "error", "-nostdin", "-y", *args], jid, limit)


def strip(jid, src, seconds, out):
    """A row of small pictures, evenly spread, for the timeline."""
    n = max(1, min(120, math.ceil(seconds)))
    ff(jid, *SAFE, "-i", src, "-an", "-vf", f"fps={n / max(seconds, 0.04):.5f}:round=up,scale=-2:72,tile={n}x1", "-frames:v", "1", "-q:v", "5", out, limit=600)


def peaks(src):
    """Loudness, twenty times a second, from 0 to 1."""
    import numpy as np
    raw = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", *SAFE, "-i", str(src), "-vn", "-ac", "1", "-ar", "4000", "-f", "s16le", "-"], stdout=subprocess.PIPE, timeout=900).stdout
    a = np.abs(np.frombuffer(raw[: len(raw) // 2 * 2], dtype=np.int16).astype(np.int32)); n = len(a) // 200
    return [round(float(x) / 32768, 2) for x in a[: n * 200].reshape(n, 200).max(axis=1)] if n else []


def scene_clip(jid, n, clip, parts, seconds, ddir):
    """One scene with its voice, without subtitles: the good copy that goes into the video."""
    key = hashlib.sha1(json.dumps([Path(clip).stem, [(Path(f).stem, round(g, 3)) for f, g in parts], round(seconds, 3), 3]).encode()).hexdigest()[:20]
    out = Path(ddir) / "studio" / f"{key}.mov"; out.parent.mkdir(parents=True, exist_ok=True)
    if not out.exists():
        tmp = out.with_suffix(".part.mov"); cmd = ["-i", clip]
        for f, _ in parts: cmd += ["-i", f]
        filt = [f"[{k + 1}:a]aresample=48000,aformat=channel_layouts=mono,apad=pad_dur={g:.3f}[x{k}]" for k, (_, g) in enumerate(parts)]
        filt.append("".join(f"[x{k}]" for k in range(len(parts))) + f"concat=n={len(parts)}:v=0:a=1,apad=whole_dur={seconds:.3f},atrim=0:{seconds:.3f}[a]")
        ff(jid, *cmd, "-filter_complex", ";".join(filt), "-map", "0:v", "-map", "[a]", "-t", f"{seconds:.3f}", "-c:v", "copy", "-c:a", "pcm_s16le", tmp); tmp.rename(out)
    else: out.touch()
    return key, out


def job_studio(jid, job):
    """Makes what Studio plays while editing: every scene as a light clip with its voice, small pictures and loudness."""
    P = job["payload"]; ddir = w.CACHE / job["userId"]; have = set(P.get("have") or []); W, H = w.dims(P["aspect"], P["resolution"])
    d = w.draw_all(jid, job, W, H, lambda p: p); scenes = {}
    for n, sc in enumerate(P["scenes"]):
        w.check_cancel(jid); w.patch(jid, stage=f"Preparing scene {n + 1} of {len(P['scenes'])} for editing", progress=0.83 + 0.15 * n / len(P["scenes"]))
        seconds, _, parts = d["plan"][n]; key, full = scene_clip(jid, n, d["clips"][n], parts, seconds, ddir); base = full.with_suffix(""); mp4, jpg, meta = (base.with_name(f"st-{key}.{e}") for e in ("mp4", "jpg", "json"))
        if not mp4.exists():
            tmp = base.with_name(f"{key}.part.mp4"); s = 540 / min(W, H)
            ff(jid, "-i", full, "-vf", f"scale={round(W * s / 2) * 2}:{round(H * s / 2) * 2}:out_color_matrix=bt601:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-g", "15", "-pix_fmt", "yuv420p", "-bsf:v", TAG, "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", tmp); tmp.rename(mp4)
        if not jpg.exists(): strip(jid, mp4, seconds, jpg)
        if not meta.exists(): meta.write_text(json.dumps(peaks(full)))
        at = {f.name: f"{P['dir']}/{f.name}" if f.name in have else w.upload(jid, f) for f in (mp4, jpg)}
        scenes[sc["id"]] = {"key": sc["media"], "file": at[mp4.name], "strip": at[jpg.name], "seconds": round(seconds, 3), "peaks": json.loads(meta.read_text()), "captions": [{"t": t, "a": round(a, 3), "b": round(b, 3)} for t, a, b in d["own"][n]]}
    w.patch(jid, tries=6, status="done", progress=1, stage="Done", result={"scenes": scenes}, usage={"chars": d["chars"], "provider": P["audio"]["provider"]})


def fetch(jid, name, to):
    """Brings one of the person's files here."""
    dest = Path(to) / name
    if not dest.exists():
        with requests.get(f"{w.API}/jobs/{jid}/studio/{name}", headers=w.H, timeout=60, stream=True) as r:
            if r.status_code == 404: raise RuntimeError("A file on the timeline is no longer on this computer. Import it again, or remove its clip.")
            r.raise_for_status()
            with open(dest, "wb") as f:
                for b in r.iter_content(1 << 20): w.check_cancel(jid); f.write(b)
    return dest


def probe(path):
    r = subprocess.run(["ffprobe", "-v", "error", *SAFE, "-show_format", "-show_streams", "-of", "json", str(path)], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=120)
    j = json.loads(r.stdout or "{}"); return j.get("format") or {}, j.get("streams") or []


UNREADABLE = "This file could not be read. It may be damaged, or saved in a form Studio does not know. Save it as MP4, PNG or MP3 and try again."


def job_import(jid, job):
    """Checks a file, and makes the light copy that is played while editing. The original stays as it is, and goes into the finished video."""
    import tempfile
    P = job["payload"]; name = P["file"]; w.patch(jid, status="running", stage="Reading the file", progress=0.05)
    with tempfile.TemporaryDirectory(prefix="rf-import-") as td:
        src = fetch(jid, name, td); base = Path(td) / (src.stem + "-p"); ext = src.suffix; root = f"users/{job['userId']}/studio/"
        out = {"id": src.stem[:12], "name": P.get("name") or "File", "file": root + name, "w": 0, "h": 0, "seconds": 0, "sound": False}
        if ext in (".png", ".jpg", ".jpeg", ".webp", ".gif"):
            from PIL import Image, ImageOps
            Image.MAX_IMAGE_PIXELS = 120_000_000
            try:
                im = Image.open(src); moving = getattr(im, "n_frames", 1) > 1
                if not moving: im = ImageOps.exif_transpose(im); im.thumbnail((3000, 3000)); clear = im.mode in ("RGBA", "LA", "PA") or "transparency" in im.info; im = im.convert("RGBA" if clear else "RGB")
            except Exception: raise RuntimeError(UNREADABLE)
            if not moving:
                play = base.with_suffix(".png" if clear else ".jpg"); im.save(play, **({} if clear else {"quality": 92})); path = w.upload(jid, play); small = im.copy(); small.thumbnail((400, 144)); back = Image.new("RGB", small.size, (40, 40, 40)); back.paste(small, mask=small.getchannel("A") if clear else None); thumb = Path(td) / f"{src.stem}-s.jpg"; back.save(thumb, quality=85)
                return w.patch(jid, tries=6, status="done", progress=1, stage="Done", result={"media": {**out, "kind": "image", "file": path, "play": path, "strip": w.upload(jid, thumb), "w": im.width, "h": im.height}})
        fmt, streams = probe(src); pic = next((s for s in streams if s["codec_type"] == "video" and not (s.get("disposition") or {}).get("attached_pic")), None); snd = any(s["codec_type"] == "audio" for s in streams); seconds = float(fmt.get("duration") or 0)
        if not (pic or snd) or seconds < 0.1: raise RuntimeError(UNREADABLE)
        if seconds > 3600: raise RuntimeError("That file is longer than one hour. Cut it shorter first.")
        out.update(seconds=round(seconds, 3), sound=snd, kind="video" if pic else "audio"); w.patch(jid, stage="Making a light copy to edit with", progress=0.2)
        if pic:
            play = base.with_suffix(".mp4")
            ff(jid, *SAFE, "-i", src, "-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale=960:960:force_original_aspect_ratio=decrease:force_divisible_by=2:out_color_matrix=bt601:out_range=tv,fps=30,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-g", "15", "-bsf:v", TAG, "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-movflags", "+faststart", play, limit=3600)
            v = next(s for s in probe(play)[1] if s["codec_type"] == "video"); big = max(pic["width"], pic["height"]) / max(v["width"], v["height"]); out.update(w=round(v["width"] * big), h=round(v["height"] * big)); w.patch(jid, progress=0.8); thumb = Path(td) / f"{src.stem}-s.jpg"; strip(jid, play, seconds, thumb); out["strip"] = w.upload(jid, thumb)
        else: play = base.with_suffix(".m4a"); ff(jid, *SAFE, "-i", src, "-vn", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", play, limit=1800)
        if snd: pk = Path(td) / f"{src.stem}-k.json"; pk.write_text(json.dumps(peaks(play))); out["peaks"] = w.upload(jid, pk)
        w.patch(jid, tries=6, status="done", progress=1, stage="Done", result={"media": {**out, "play": w.upload(jid, play)}})


def export(jid, job, d, work, W, H, at, final):
    """Makes the finished video from the timeline. Returns its subtitles."""
    P = job["payload"]; ddir = w.CACHE / job["userId"]; tl = P["studio"]; scenes, media = {}, {}; files = work / "files"; files.mkdir()
    for n, sc in enumerate(P["scenes"]):
        w.patch(jid, stage="Collecting the scenes", progress=at(0.83)); seconds, _, parts = d["plan"][n]; _, full = scene_clip(jid, n, d["clips"][n], parts, seconds, ddir)
        scenes[sc["id"]] = {"file": str(full), "seconds": seconds, "captions": [{"t": t, "a": a, "b": b} for t, a, b in d["own"][n]]}
    used = {i.get("src") for i in tl.get("items") or []}
    for m in tl.get("media") or []:
        if m["id"] in used: media[m["id"]] = str(fetch(jid, Path(m["file"]).name, files))
    cache = Path(ddir) / "studio"; cache.mkdir(parents=True, exist_ok=True)
    cfg = work / "compose.json"; cfg.write_text(json.dumps({"kit": str(w.KIT), "studio": tl, "order": [{"id": s["id"], "transition": s["transition"]} for s in P["scenes"]], "subs": {"style": "classic", **(P.get("subtitles") or {})}, "w": W, "h": H, "scenes": scenes, "media": media, "cache": str(cache), "work": str(work)}))
    over = threading.Event(); note = work / "progress.json"
    def follow():
        while not over.wait(1.5):
            try: p = json.loads(note.read_text()); w.patch(jid, stage=p["stage"], progress=at(0.84 + 0.1 * p["p"]))
            except (OSError, ValueError): pass
    threading.Thread(target=follow, daemon=True).start()
    try: log = w.run(["node", "--disable-warning=ExperimentalWarning", w.ROOT / "worker" / "compose.mjs", cfg], jid, 4 * 3600, env={k: v for k, v in w.os.environ.items() if not any(x in k for x in ("KEY", "SECRET", "TOKEN"))})
    except RuntimeError as e:
        print("studio export failed:", str(e)[-3000:], flush=True); m = re.search(r"^Error: (?!ffmpeg)(.+)$", str(e), re.M); raise RuntimeError(m[1] if m else "Your edits could not be put together. Nothing in the video was changed. Try again; if it happens again, undo the last edit first.")
    finally: over.set()
    r = json.loads(next(ln for ln in reversed(log.strip().split("\n")) if ln.startswith("{"))); print("studio export:", {k: r[k] for k in ("seconds", "pieces", "made", "drawn")}, flush=True)
    w.patch(jid, stage="Putting the video together", progress=at(0.95))
    ff(jid, "-f", "concat", "-safe", "0", "-i", work / "list.txt", "-f", "f32le", "-ar", "48000", "-ac", "2", "-i", r["mix"], "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-bsf:v", TAG, "-c:a", "aac", "-b:a", "192k", "-t", f"{r['seconds']:.4f}", "-movflags", "+faststart", final)
    return [tuple(c) for c in r["captions"]]
