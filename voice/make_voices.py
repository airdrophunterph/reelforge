"""Makes the voices that come with Reelforge (voices/*.flac and voices.json). They are designed by the model from a description,
so they copy nobody. The model has no switch for feelings: each feeling is a recording of the same voice saying a line that
calls for it, tried a few times. The try that moves furthest in the right direction (pace, pitch, liveliness) is kept.
Run: .venv/bin/python make_voices.py [names]"""
import json, os, sys, time
from pathlib import Path
os.environ.update(HF_HUB_OFFLINE="1", PYTORCH_ENABLE_MPS_FALLBACK="1"); H = Path(__file__).resolve().parent; sys.path.insert(0, str(H.parent / "worker"))
import numpy as np, soundfile as sf, torch, torchaudio, say
from difflib import SequenceMatcher
from faster_whisper import WhisperModel
from omnivoice import OmniVoice
import voice as V  # for its measurements only

VOICES = [("luz", "Luz", "female", "adult", "young adult, moderate pitch", "Warm storyteller"), ("tala", "Tala", "female", "young", "teenager, high pitch", "Bright and playful"), ("carmen", "Carmen", "female", "adult", "middle-aged, moderate pitch", "Calm and sure"), ("ising", "Lola Ising", "female", "old", "elderly, moderate pitch", "A grandmother"), ("ligaya", "Ligaya", "female", "adult", "young adult, low pitch", "Low and close"),
          ("marco", "Marco", "male", "adult", "young adult, moderate pitch", "Friendly and easy"), ("diego", "Diego", "male", "adult", "young adult, low pitch", "Deep narrator"), ("jun", "Jun", "male", "young", "teenager, moderate pitch", "Young and quick"), ("ben", "Mang Ben", "male", "adult", "middle-aged, low pitch", "Everyday and earthy"), ("andoy", "Lolo Andoy", "male", "old", "elderly, low pitch", "A grandfather")]
SAY = {"neutral": ("Magandang araw sa inyong lahat. Halika, may ikukuwento ako sa inyo ngayon.", 1.0, 0, 0), "happy": ("Ay, ang saya-saya ko ngayon! Salamat talaga sa inyong lahat!", 1.06, 1, 1), "excited": ("Grabe, hindi ako makapaniwala! Nanalo tayo! Nanalo talaga tayo!", 1.14, 2, 1), "sad": ("Hindi na siya bumalik. Hinintay ko siya gabi-gabi, pero wala na.", .86, -1, -1),
       "angry": ("Ano ba! Ilang beses ko nang sinabi sa iyo, huwag mong gagawin iyan!", 1.08, 1, 1), "suspenseful": ("Tahimik ang buong bahay. Pero may narinig akong yabag, sa likod ng pinto.", .84, -1, -.5), "humorous": ("Naku, alam mo ba kung ano ang ginawa niya? Natulog sa loob ng ref!", 1.05, 1, 1), "whisper": ("Halika, lumapit ka. May sasabihin akong sikreto sa iyo.", .95, 0, 0)}
only = sys.argv[1:]; m = OmniVoice.from_pretrained(str(H / "models/filipino"), device_map="mps", dtype=torch.float16); ear = WhisperModel(str(H / "models/whisper"), device="mps", compute_type="float16", local_files_only=True)
out = H / "voices"; meta = {v["id"]: v for v in json.loads((out / "voices.json").read_text())} if (out / "voices.json").exists() else {}


def heard(x, text):
    y = torchaudio.functional.resample(torch.from_numpy(x), 24000, 16000).numpy(); h = " ".join(s.text for s in ear.transcribe(y, language="tl", beam_size=1, condition_on_previous_text=False)[0]); b = lambda s: "".join(say.bare(w) for w in s.split()); return SequenceMatcher(None, b(text), b(h), autojunk=False).ratio()


for vid, name, gender, age, look, note in VOICES:
    if only and vid not in only: continue
    t0 = time.time(); base, prompt, refs, tones = None, None, {}, {}
    for feel, (text, speed, up, lively) in SAY.items():
        best = None
        for seed in range(3 if feel == "neutral" else 2):
            torch.manual_seed(100 + seed); kw = {"instruct": f"{gender}, {look}" if feel == "neutral" else f"{gender}, {look.split(',')[0]}, whisper"} if feel in ("neutral", "whisper") else {"voice_clone_prompt": prompt}
            x = m.generate(text=text, language="Filipino", num_step=24 if feel == "neutral" else 16, speed=speed, **kw)[0]; i, j = V.edges(x, 24000); x = np.array(x[i:j]); ok = heard(x, text); tone = V.pitch_of(x, 24000) or {"hz": 0, "range": 0}
            fit = ok * 3 + (0 if feel in ("neutral", "whisper") or not tone["hz"] or not base["hz"] else np.clip(12 * np.log2(tone["hz"] / base["hz"]) * np.sign(up), -4, 4) * .25 + (tone["range"] - base["range"]) * lively * .15)
            if ok > .85 and (best is None or fit > best[0]) or best is None: best = (fit, x, tone, ok)
        _, x, tone, ok = best; x = x / np.abs(x).max() * .7; f = f"{vid}-{feel}.flac"; sf.write(str(out / f), x, 24000, subtype="PCM_16"); refs[feel] = {"file": f, "text": text}; tones[feel] = (tone["hz"], tone["range"], round(len(x) / 24000, 1), round(ok, 2))
        if feel == "neutral": base = tone; prompt = m.create_voice_clone_prompt(ref_audio=(torch.from_numpy(x)[None], 24000), ref_text=text)
    meta[vid] = {"id": vid, "name": name, "gender": gender, "age": age, "language": "Filipino, Taglish, English", "note": note, "refs": refs}; print(vid, round(time.time() - t0), "s", tones, flush=True)
    (out / "voices.json").write_text(json.dumps([meta[v[0]] for v in VOICES if v[0] in meta], ensure_ascii=False, indent=1))
