"""TEST FIXTURE ONLY. An Ollama-shaped server with canned answers, so tests never spend a real AI plan.
A topic containing FAIL_AI returns a 500; SLOW_AI waits 4 seconds; BAD_JSON answers with prose; SLOW_ANSWER takes 15 seconds."""
import json, re, sys, time, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
SENT = ["Your cat is not always happy when it purrs.", "Purring also happens when cats are scared or hurt.",
        "The low vibration may help them calm themselves.", "So next time, read the whole cat."]
SCRIPT = {"title": "Why cats really purr", "hooks": [{"text": SENT[0], "mechanism": "myth-bust"}] + [{"text": f"Alternative hook number {i}", "mechanism": "question"} for i in range(2, 11)],
          "chosen": 0, "why": "It contradicts a common belief.", "sentences": [{"text": t, "emotion": e} for t, e in zip(SENT, ["suspenseful", "dramatic", "conversational", "happy"])],
          "cta": "Follow for more", "loop_ending": "Is your cat happy?"}

LOOK = {"palette": ["#12355b", "#f2b134", "#e4572e", "#f4f1de"], "world": "a rooftop at dusk", "cast": [{"name": "Miso", "design": "a round orange cat"}]}

def talk(p):
    """A story with people in it (DIALOGUE in the topic). They only speak for themselves when the program says that they have voices."""
    l = [("", "Isang gabi, may kumatok sa pinto."), ("Nanay", "Nanay: Anak, sino yan?"), ("Marco", "Ako po, may dala akong rosas."), ("Lolo Ambo", "Aba, para kanino yan?"), ("Narrator", "Hindi siya nakasagot.")]
    return {**SCRIPT, "sentences": [{**({"speaker": w} if "DIFFERENT VOICES" in p else {}), "text": t, "emotion": "conversational"} for w, t in l]}

def long_script(p):
    a, b = map(int, re.search(r"Length: (\d+) to (\d+) spoken", p).groups()); part = int(re.search(r"WRITE ONLY PART (\d+)", p)[1]); n = round((a + b) / 2 / 11); feel = ["conversational", "happy", "dramatic", "excited"]
    return {"sentences": [{"text": f"Part {part} line {i + 1} says the small cat walks past seven houses.", "emotion": feel[i % 4]} for i in range(n)]}

def story_plan(p):
    n = int(re.search(r"Plan exactly (\d+) parts", p)[1]); return {**{k: SCRIPT[k] for k in ("title", "hooks", "chosen", "why", "cta")}, "parts": [{"beats": f"beat {i}", "opens": "a", "ends": "b"} for i in range(n)]}

def long_board(p):
    a, b = map(int, re.search(r"ONLY for sentences from (\d+) to (\d+)", p).groups())
    return {**({"look": LOOK} if a == 0 else {}), "scenes": [{"sentences": list(range(i, min(i + 3, b + 1))), "skill": "dan-koe", "shot": f"Miso the cat walks past house number {i}.", "words": "", "transition": "cut"} for i in range(a, b + 1, 3)]}

def series_plan(p):
    a, b = map(int, re.search(r"PLAN EPISODES (\d+) TO (\d+) of", p).groups()); mark = (re.findall(r"tag\w+", p) or ["none"])[0]
    out = {"episodes": [{"title": f"Purr part {n}", "opens": f"answers clue {n - 1}", "happens": f"Miso looks behind door {n} for {mark}.", "solves": f"door {n}", "leaves": f"clue {n}" } for n in range(a, b + 1)], "cast": []}
    if "SHORT_PLAN" in p: out["episodes"] = out["episodes"][:-1]
    if '"main"' in p: out.update(title="The purring case", main="Who taught Miso to purr?", world="a rooftop at dusk", cast=[{"name": "Miso", "role": "the cat", "design": "a round orange cat with a blue scarf"}])
    return out

def episode(p):
    n, of = map(int, re.search(r"THIS IS EPISODE (\d+) OF (\d+)", p).groups()); mark = (re.findall(r"tag\w+", p) or ["none"])[0]
    t = [f"Episode {n} answers right away.", f"Miso opens door {n}, {mark}.", f"Clue {n} falls out.", f"Watch for episode {n + 1}." if n < of else "And that was Miso."]
    return {**SCRIPT, "title": f"Door {n}", "loop_ending": "", "hooks": [{"text": t[0], "mechanism": "answer"}] + SCRIPT["hooks"][1:], "sentences": [{"text": x, "emotion": "conversational"} for x in t]}

def episode_board(p, n):
    """Forgets the look on purpose: other colours, and another Miso. The program has to put the series' own back."""
    b = board(n)
    if "THIS IS EPISODE 1 OF" not in p: b["look"] = {"palette": ["#000000", "#ffffff"], "world": "a cellar", "cast": [{"name": "Miso", "design": "a thin grey cat"}, {"name": "Bo", "design": "a small white dog"}]}
    return b

def directions(p):
    """The voice director. DIRECT_WILD in the script answers with values no voice could follow, which the program has to tame."""
    lines = re.findall(r"^(\d+)\. \(scene (\d+)\) (.*)$", p.split("LINES TO DIRECT")[1], re.M); out = []
    for k, (n, sc, t) in enumerate(lines):
        said = re.search(r" \[said by (.+)\]$", t); t = t[:said.start()] if said else t; who = said[1] if said else "Miso" if t.startswith("Miso:") else "Narrator"; w = t.split()
        d = {"n": int(n), "scene": int(sc), "speaker": who, "language": "Taglish", "emotion": ["suspenseful", "humorous", "conversational", "motivational"][k % 4], "intensity": .7, "speed": .95, "pitch": "normal", "pause_before_ms": 0, "pause_after_ms": 300, "expression": "", "emphasis": [w[-1]], "delivery": "Lean in, as if telling a secret.", "target_duration_seconds": 0}
        if "DIRECT_WILD" in p: d.update(emotion="furious", intensity=9, speed=4, pitch="stratospheric", pause_before_ms=99999, pause_after_ms=-5, expression="burp", emphasis=["notinline"] + w * 3, target_duration_seconds=.1)
        out.append(d)
    return {"cast": [{"name": "Narrator", "gender": "female", "age": "adult", "personality": "warm"}, {"name": "Miso", "gender": "male", "age": "old", "personality": "a grumpy cat"}, {"name": "Nanay", "gender": "female", "age": "adult", "personality": "worried", "voice": "carmen"}, {"name": "Marco", "gender": "male", "age": "young", "personality": "shy", "voice": "carmen"}, {"name": "Lolo Ambo", "gender": "male", "age": "old", "personality": "teasing", "voice": "nobody"}], "lines": out}

ASKED = []  # what the program sent, so tests can check what the AI gets to know

def board(n):
    idx = list(range(n)); half = max(1, n // 2)
    out = [{"sentences": idx[:half], "skill": "dan-koe", "shot": "Miso the cat curls up on a rooftop and purrs while the moon rises.", "words": "purr", "transition": "cut"}]
    if idx[half:]: out.append({"sentences": idx[half:], "skill": "dan-koe", "shot": "Miso sits up, looks around and stretches.", "words": "", "transition": "fade"})
    return {"look": LOOK, "scenes": out}

SCENE = """```js
export default function scene(S) {
  const { W, H, ctx } = S, hue = %d;
  return function draw(t) {
    ctx.fillStyle = `hsl(${hue} 45%% 28%%)`; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#f2b134'; ctx.beginPath(); ctx.arc(W * .75, H * (.4 - .2 * S.seg(t, 0, S.DUR)), 90, 0, 7); ctx.fill();
    const hop = Math.abs(Math.sin(t * 3)) * 60; ctx.fillStyle = '#e4572e'; ctx.beginPath(); ctx.ellipse(W / 2 + Math.sin(t) * 120, H * .55 - hop, 260, 190, 0, 0, 7); ctx.fill();
    S.text('purr', W / 2, H * .2, { size: 110 });
  };
}
```"""

def studio(say):
    """Studio's editing assistant. SLOW_AI in the request makes it slow, WRONG gives a command that does not exist."""
    if "WRONG" in say: return {"commands": [{"op": "adjustVolume", "id": "all", "volume": 0.1}, {"op": "format"}], "say": "Done."}
    if "hat" in say: return {"commands": [{"op": "regenerateScene", "id": "selected", "instruction": "Give the cat a red hat at 0.4, 0.3."}], "say": "Drawing the hat."}
    if "faster" in say: return {"commands": [{"op": "setSpeed", "id": "selected", "speed": 2}], "say": "Twice as fast."}
    return {"commands": [{"op": "setEffect", "id": "selected", "preset": "mono"}], "say": "Now in black and white."}

def scene(p):
    """BROKEN_ONCE fails its first check and is right after the correction; BROKEN_ALWAYS never works."""
    fixed = "YOUR PREVIOUS VERSION" in p; mine = p.split("YOUR SCENE")[-1]
    if "BROKEN_ALWAYS" in mine or ("BROKEN_ONCE" in mine and not fixed): return "```js\nexport default function scene(S) { return (t) => { S.nothing.here(t); }; }\n```"
    if "ESCAPE" in mine: return "```js\nexport default async function scene(S) { await fetch('http://127.0.0.1:13100/api/health'); return () => {}; }\n```"
    if "THIS SCENE IS ALREADY DRAWN" in p: return p.split("The version to change:\n")[1].split("```\n")[0].replace("size: 110 }", "size: 110, color: '#ff2020' }") + "```"
    return SCENE % (sum(map(ord, mine)) % 360)

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def out(self, o, code=200):
        b = json.dumps(o).encode(); self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        if self.path.startswith("/asked?"): return self.out([x for x in ASKED if urllib.parse.unquote(self.path.split("?")[1]) in x])
        self.out({"models": [{"name": "fixture:latest"}, {"name": "fixture:small"}]})
    def do_POST(self):
        p = json.loads(self.rfile.read(int(self.headers["Content-Length"])))["messages"][-1]["content"]
        ASKED.append(p); del ASKED[:-600]
        if "SLOW_ANSWER" in p: time.sleep(15)
        if "FAIL_AI" in p: return self.out({"error": "the model crashed"}, 500)
        if "SLOW_AI" in p: time.sleep(4)
        if "BAD_JSON" in p: t = "Sorry, I would rather chat."
        elif "THE PERSON SAYS:" in p: t = json.dumps(studio(p.split("THE PERSON SAYS:\n")[1].split("\n\nThe picture is")[0]))
        elif p == "ping": t = "OK"
        elif "LINES TO DIRECT" in p: t = json.dumps(directions(p))
        elif "PLAN EPISODES" in p: t = json.dumps(series_plan(p))
        elif "PLAN a story" in p: t = json.dumps(story_plan(p))
        elif "WRITE ONLY PART" in p: t = json.dumps(long_script(p))
        elif "THIS IS A LONG VIDEO" in p: t = json.dumps(long_board(p))
        elif "Narration sentences" in p: k = len(re.findall(r"^\d+: ", p, re.M)); t = json.dumps(episode_board(p, k) if "THIS IS EPISODE" in p else board(k))
        elif "Re-do ONE scene" in p: t = json.dumps({"skill": "kurzgesagt", "shot": "The cat floats past a purring planet.", "words": ""})
        elif "YOU ANIMATE THIS ONE" in p: t = scene(p)
        elif "THIS SCRIPT IS TOO LONG" in p: t = json.dumps({"title": "x", "sentences": [{"text": SENT[0], "emotion": "suspenseful"}] + ([{"text": "word " * 11, "emotion": "sad"}] * (6 if "KEEPS_LONG" not in p else 30))})
        elif "DIALOGUE" in p: t = json.dumps(talk(p))
        elif "TOO_LONG" in p: t = json.dumps({**SCRIPT, "sentences": [{"text": SENT[0], "emotion": "suspenseful"}] + [{"text": ("KEEPS_LONG " if "KEEPS_LONG" in p else "") + "word " * 11, "emotion": "sad"}] * 12})
        elif "THIS IS EPISODE" in p: t = json.dumps(episode(p))
        else: t = "Here you go:\n" + json.dumps(SCRIPT)
        self.out({"message": {"content": t}, "prompt_eval_count": 100, "eval_count": 200})
ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
