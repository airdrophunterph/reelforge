export type Emotion = "conversational" | "happy" | "sad" | "excited" | "angry" | "dramatic" | "suspenseful" | "disappointed" | "sarcastic" | "nervous" | "romantic" | "serious" | "motivational" | "humorous";
export type Pitch = "very low" | "low" | "normal" | "high" | "very high";
export type Expression = "" | "laugh" | "sigh" | "surprise" | "gasp" | "wow" | "hmm" | "question" | "whisper";
/** How one line is performed. `speed` 0 is the usual pace of its feeling, `by` tells who decided, and `ok` keeps the line as it is. */
export type Direct = { language?: string; intensity: number; speed: number; pitch: Pitch; pause_before_ms: number; pause_after_ms: number | null; expression: Expression; emphasis: string[]; delivery: string; target_duration_seconds: number; by: "ai" | "you"; ok?: boolean };
export type Sentence = { text: string; emotion: Emotion; take: number; speaker?: string; direct?: Direct };
/** What a recording of a line turned out to be. `notes` are problems that were left after the last try. */
export type LineInfo = { seconds: number; after: number; words: [string, number, number][]; said: string; checked: boolean; score: number; heard: string | null; notes: string[]; tries: number; tone?: { hz: number; range: number } | null; peaks: number[] };
export type LineAudio = { file: string; info: LineInfo };
/** `shot` is what happens, `words` is text in the picture, a higher `take` asks for a fresh animation of the same idea, and `fixes` are changes asked for on the animation that is there. */
export type Scene = { id: string; sentences: number[]; skill: string; shot?: string; words?: string; take?: number; transition: "cut" | "fade"; note?: string; fixes?: string[] };
/** What stays the same in every scene, so characters and places match. */
export type LookPlan = { palette: string[]; world: string; cast: { name: string; design: string }[] };
export type Hook = { text: string; mechanism?: string };
export type Script = { title?: string; hooks?: Hook[]; chosen?: number; why?: string; sentences: Sentence[]; cta?: string; loop_ending?: string;
  /** In a series: which version of the episode before this one continues. */
  after?: string };
export type Topic = { mode?: "idea" | "script" | "page"; text?: string; url?: string };
export type Config = { language: string; audience: string; tone: string; duration: string; aspect: string; resolution: string; platform: string };
export type VoiceMode = "auto" | "assisted" | "manual";
export type Audio = { provider: string; voice: string; speed: number; pause: number; mode?: VoiceMode; /** The person chose this service or voice for this video, so Auto Director leaves it. */ picked?: boolean; cast?: Record<string, { voice: string; note?: string }> };
export type BrandData = { tone?: string; signoff?: string };
export type VideoState = {
  type: string; topic: Topic; config: Config; styles: string[]; script?: Script; scenes: Scene[]; look?: LookPlan; audio: Audio;
  /** The Studio timeline. Videos from before Studio do not have one, and render as before. */
  studio?: import("../components/editor/studio/timeline").Timeline;
  subtitles: { style: "classic" | "pop" | "none"; size?: number; color?: string; box?: string; y?: number; font?: string }; brand?: (BrandData & { id: string; name: string }) | null; title?: string;
};
export type JobStatus = "queued" | "running" | "done" | "failed" | "canceled";
export type JobResult = { studio?: string; video?: string; poster?: string; srt?: string; vtt?: string; project?: string; scenes?: Record<string, string>; seconds?: number; audio?: string; info?: LineInfo; ref?: string; text?: string; notes?: string[]; check?: number[]; lines?: number; resolution?: string; aspect?: string };
export type Job = { id: string; type: string; status: JobStatus; progress: number; stage: string; error: string; result: JobResult; updatedAt?: string; projectId?: string; rev?: number | null };
export type Project = { id: string; title: string; rev: number; state: VideoState; updatedAt: string; series?: { id: string; title: string; n: number; episodes: number; auto: boolean } };
export type VideoRow = {
  id: string; title: string; rev: number; type: string; scenes: number; sentences: number; topic: string; updatedAt: string; createdAt: string; deletedAt?: string | null;
  job?: { id: string; status: JobStatus; progress: number; stage: string; error: string }; video?: { video: string; poster: string; seconds: number }; series?: { id: string; title: string; n: number };
};
/** story: one story that continues. daily: a new problem in every episode. */
export type SeriesKind = "story" | "daily";
export type SeriesMember = { name: string; role: string; design: string };
export type EpisodePlan = { title: string; opens: string; happens: string; solves: string; leaves: string };
export type Episode = { n: number; plan: EpisodePlan; video?: VideoRow; behind?: boolean };
export type SeriesRow = { id: string; title: string; status: "planning" | "ready" | "failed"; episodes: number; made: number; updatedAt: string; poster?: string | null };
export type SeriesDetail = { id: string; title: string; kind: SeriesKind; topic: string; main: string; world: string; cast: SeriesMember[]; status: SeriesRow["status"]; error: string; auto: boolean; asked: { from: number; count: number }; episodes: Episode[] };
export type Style = { id: string; name: string; description: string; kind: string; usable: boolean; why?: string; threeD: boolean; hasPreview: boolean };
export type Connection = {
  id: string; kind: "brain" | "voice"; provider: string; model: string; endpoint: string; isDefault: boolean; status: "ok" | "failed" | "untested"; statusDetail: string;
  tokensIn: number; tokensOut: number; calls: number; charsSpoken: number; hasKey: boolean;
};
export type Defaults = { type?: string; config?: Partial<Config>; audio?: Audio; subtitles?: VideoState["subtitles"]; brand?: VideoState["brand"]; styles?: string[] };
export type Prefs = { setup?: { step: number; role?: string; done?: boolean }; defaults?: Defaults };
export type Me = { desktop?: boolean; id: string; email: string; name: string; theme: "light" | "dark" | "system"; prefs: Prefs; hosted: boolean; connected?: boolean };
export type Computer = { canSignIn?: boolean; hosted: boolean; connected: boolean; name?: string; caps: { claude: boolean; codex: boolean; kokoro: boolean; filipino?: boolean; omni?: boolean; checker?: boolean; ollama: string[] }; link?: string; current?: string; devices?: { id: string; name: string; seenAt: string | null }[] };
export type Named<T> = { id: string; name: string; data: T };
export type VoiceList = {
  provider: string; ready: boolean; note?: string; voices: VoiceRow[];
  capabilities: { label: string; emotion: string; emotionNote: string; filipino: string; costNote?: string; license?: string };
};
export type VoiceRow = { id: string; name: string; gender?: string; age?: string; language?: string; note?: string; feelings?: string[]; own?: boolean; kind?: "copied" | "designed"; who?: string };
export type OwnVoice = { id: string; name: string; gender: string; language: string; note: string; refs: Record<string, { file: string; text: string }>; consent: { kind: "copied" | "designed"; who?: string }; dir: string };
