import type { Scene, Sentence, VideoRow, VideoState } from "./types";

/* Script and scenes are linked by sentence number. Every edit here keeps that link intact, so no narration is lost
   and no scene plan has to be thrown away because of a small change. */

const WORDS_PER_SECOND = 2.9; // measured on finished videos with the local voice, pauses counted separately
export const wordCount = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
export const scriptWords = (l: Sentence[] = []) => l.reduce((n, s) => n + wordCount(s.text), 0);
export const speakSeconds = (l: Sentence[] = []) => Math.round(scriptWords(l) / WORDS_PER_SECOND + l.length * 0.3);

export function addSentence(st: VideoState, after: number): VideoState {
  const list = st.script?.sentences ?? []; const at = Math.min(after + 1, list.length);
  const sentences = [...list.slice(0, at), { text: "", emotion: "conversational" as const, take: 0 }, ...list.slice(at)];
  let placed = false;
  const scenes = st.scenes.map((s) => {
    const moved = s.sentences.map((i) => (i >= at ? i + 1 : i)); const pos = s.sentences.indexOf(at - 1);
    if (placed || pos < 0) return { ...s, sentences: moved };
    placed = true; return { ...s, sentences: [...moved.slice(0, pos + 1), at, ...moved.slice(pos + 1)] };
  });
  if (!placed && scenes.length) scenes[0] = { ...scenes[0], sentences: [at, ...scenes[0].sentences] };
  return { ...st, script: { ...st.script, sentences }, scenes };
}

export function removeSentence(st: VideoState, i: number): VideoState {
  const sentences = (st.script?.sentences ?? []).filter((_, k) => k !== i);
  const scenes = st.scenes.map((s) => ({ ...s, sentences: s.sentences.filter((k) => k !== i).map((k) => (k > i ? k - 1 : k)) })).filter((s) => s.sentences.length);
  return { ...st, script: { ...st.script, sentences }, scenes };
}

/** Puts the script in the same order as the scenes, so what you read is what you hear. */
function follow(st: VideoState, scenes: Scene[]): VideoState {
  const old = st.script?.sentences ?? []; const order = scenes.flatMap((s) => s.sentences); let n = 0;
  return { ...st, script: { ...st.script, sentences: order.map((i) => old[i]) }, scenes: scenes.map((s) => ({ ...s, sentences: s.sentences.map(() => n++) })) };
}

export function moveScene(st: VideoState, from: number, to: number): VideoState {
  if (from === to || to < 0 || to >= st.scenes.length) return st;
  const scenes = [...st.scenes]; const [m] = scenes.splice(from, 1); scenes.splice(to, 0, m);
  return follow(st, scenes);
}

/** Removing a scene removes a picture, not words: its narration joins the neighbouring scene. */
export function removeScene(st: VideoState, i: number): VideoState {
  if (st.scenes.length < 2) return st;
  const gone = st.scenes[i]; const into = i > 0 ? i - 1 : 1;
  const scenes = st.scenes.map((s, k) => (k !== into ? s : { ...s, sentences: i > 0 ? [...s.sentences, ...gone.sentences] : [...gone.sentences, ...s.sentences] })).filter((_, k) => k !== i);
  return { ...st, scenes };
}

export const sceneText = (st: VideoState, s: Scene) => s.sentences.map((i) => st.script?.sentences[i]?.text ?? "").join(" ").trim();
export const sceneShot = (s: Scene) => s.shot || s.note || "";
export const sceneSeconds = (st: VideoState, s: Scene) => Math.max(1.5, wordCount(sceneText(st, s)) / WORDS_PER_SECOND + s.sentences.length * 0.3);
/** How long one scene takes from the first line of code to the finished clip. With fewer than 3 measured scenes on this computer the default is used. */
export type Pace = { scenes: number; minutes: number };
export const MINUTES_PER_SCENE = 6; // two real videos made with Claude Code: 28 minutes for 12 scenes and 23 minutes for 9
export const MINUTES_PER_LONG_SCENE = 7; // one real 12-second scene: 7 min 11 s
export const perScene = (p?: Pace | null, long = false) => (p && p.scenes >= 3 ? p.minutes : long ? MINUTES_PER_LONG_SCENE : MINUTES_PER_SCENE);
/** Rough minutes to make a video: the AI writes the first scene alone, then three at a time. Scenes that did not change are reused. */
export const renderMinutes = (scenes: number, p?: Pace | null, long = false) => (scenes ? Math.max(1, Math.round(1 + perScene(p, long) * (1 + Math.ceil(Math.max(0, scenes - 1) / 3)))) : 1);
/** Scenes a video of this length gets: long videos use longer scenes, because every scene costs minutes. */
export const scenesFor = (seconds: number) => Math.max(1, Math.round(seconds / (seconds > 100 ? 12.5 : 5)));
export const span = (min: number) => { const m = min < 60 ? Math.round(min) : Math.round(min / 5) * 5; const h = Math.floor(m / 60); return !h ? `${m} ${m === 1 ? "minute" : "minutes"}` : `${h} h${m % 60 ? ` ${m % 60} min` : ""}`; };

export type Phase = "draft" | "making" | "ready" | "failed";
export function phaseOf(v: Pick<VideoRow, "job" | "video">): Phase {
  if (v.job && (v.job.status === "queued" || v.job.status === "running")) return "making";
  if (v.job?.status === "failed") return "failed";
  return v.video ? "ready" : "draft";
}
export const PHASES: Record<Phase, string> = { draft: "Draft", making: "Making", ready: "Ready", failed: "Stopped" };

export const clock = (sec: number) => { const s = Math.round(sec); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
export function ago(iso: string, now = Date.now()) {
  const m = Math.round((now - +new Date(iso)) / 60000);
  if (m < 1) return "Just now"; if (m < 60) return `${m} min ago`; if (m < 1440) return `${Math.round(m / 60)} h ago`;
  if (m < 10080) { const d = Math.round(m / 1440); return d === 1 ? "Yesterday" : `${d} days ago`; }
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
}
