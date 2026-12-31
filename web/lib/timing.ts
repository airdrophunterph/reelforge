export type StepKind = "script" | "plan" | "direct" | "queue" | "voice" | "write" | "fix" | "check" | "draw" | "wait" | "limit" | "join" | "save" | "other";
export type Step = { kind: StepKind; scene: number | null; try: number; note: string; t0: number; t1: number | null; ok: boolean | null; tokensIn: number; tokensOut: number };
export type Run = {
  id: string; projectId: string; title: string; status: string; stage: string; progress: number; seconds: number; scenes: number; written: number;
  started: number; elapsed: number; parts: Partial<Record<StepKind, number>>; tokensOut: number; steps?: Step[]; now: number;
};

/** What each step is called, what happens in it, and what would make it shorter. */
export const STEPS: Record<StepKind, { name: string; what: string; tip?: string }> = {
  script: { name: "Writing the script", what: "The AI writes the narration" },
  plan: { name: "Planning the scenes", what: "The AI decides the look and what each scene shows" },
  queue: { name: "Waiting to start", what: "Another video was being made first" },
  direct: { name: "Directing the voice", what: "The AI writer decides how every line is said" },
  voice: { name: "Recording the voice", what: "Your computer or ElevenLabs speaks every sentence" },
  write: { name: "Animating", what: "The AI writes the animation of each scene", tip: "Fewer scenes or a faster AI model in Settings would shorten this." },
  fix: { name: "Correcting", what: "The AI repairs a scene that failed its check", tip: "Simpler descriptions of what happens in a scene need fewer corrections." },
  check: { name: "Checking", what: "Your computer tries each scene and looks for mistakes" },
  draw: { name: "Drawing", what: "Your computer draws every frame", tip: "720p is quicker to draw than 1080p." },
  wait: { name: "Waiting to draw", what: "Another scene was being drawn" },
  limit: { name: "Waiting for your AI plan", what: "The plan was used up, so Reelforge waited for it to reset", tip: "A smaller AI model uses less of your plan." },
  join: { name: "Joining and subtitles", what: "Your computer puts the scenes, voice and subtitles together" },
  save: { name: "Saving", what: "The finished files are stored" },
  other: { name: "In between", what: "Short gaps between steps" },
};
/** The steps of one scene that get a colour in the timeline, in legend order. */
export const LANE = ["write", "check", "fix", "draw"] as const;
export const ORDER = Object.keys(STEPS) as StepKind[];

export const long = (ms: number) => { const s = Math.round(ms / 1000); if (ms > 0 && ms < 1000) return "under 1 s"; if (s < 60) return ms < 9950 && ms > 0 ? `${(ms / 1000).toFixed(1)} s` : `${s} s`; const m = Math.floor(s / 60); return m < 60 ? `${m} min${s % 60 ? ` ${s % 60} s` : ""}` : `${Math.floor(m / 60)} h ${m % 60} min`; };
export const length = (s: Step, now: number) => Math.max(0, (s.t1 ?? now) - s.t0);
export const parts = (p: Run["parts"]) => (Object.entries(p) as [StepKind, number][]).sort((a, b) => b[1] - a[1]);
export const percent = (v: number, all: number) => { const p = (v / Math.max(1, all)) * 100; return p > 0 && p < 1 ? "under 1%" : `${Math.round(p)}%`; };
export const what = (s: Step) => STEPS[s.kind].name + (s.scene === null ? "" : `, scene ${s.scene + 1}`);
export function sum(runs: Run[]) { const parts: Run["parts"] = {}; for (const r of runs) for (const [k, v] of Object.entries(r.parts) as [StepKind, number][]) parts[k] = (parts[k] ?? 0) + v; return { parts, elapsed: runs.reduce((n, r) => n + r.elapsed, 0) }; }

/** The clock of the timeline: hours in which a stopped video lay still are left out. Returns a place in time and the total. */
export function squeeze(steps: Step[], now: number, hole = 10_000) {
  const l = steps.map((s) => [s.t0, s.t1 ?? now]).sort((a, b) => a[0] - b[0]); const cuts: [number, number][] = []; let end = l[0]?.[0] ?? 0; const start = end;
  for (const [a, b] of l) { if (a - end > hole) cuts.push([end, a - end]); end = Math.max(end, b); }
  const at = (t: number) => t - start - cuts.reduce((n, [from, d]) => n + (t > from ? Math.min(d, t - from) : 0), 0);
  return { at, total: Math.max(1, at(end)), cuts: cuts.length };
}
/** Round marks for the time axis, at most about six. */
export function ticks(total: number) { const step = [5, 10, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400].map((s) => s * 1000).find((s) => total / s <= 6) ?? 28_800_000; return Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step); }

export function csv(r: Run) {
  const q = (v: string | number) => { const s = String(v); return /^[=+\-@]/.test(s) || /[",\n]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : "") + s.replace(/"/g, '""')}"` : s; };
  return [["step", "scene", "try", "started", "seconds", "finished", "tokens read", "tokens written", "note"], ...(r.steps ?? []).map((s) => [STEPS[s.kind].name, s.scene === null ? "" : s.scene + 1, s.try, new Date(s.t0).toISOString(), (length(s, r.now) / 1000).toFixed(1), s.t1 === null ? "running" : s.ok ? "yes" : "no", s.tokensIn, s.tokensOut, s.note])].map((l) => l.map(q).join(",")).join("\n") + "\n";
}
