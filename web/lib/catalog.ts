import type { Config, Defaults, Emotion, SeriesKind, Style } from "./types";

export const TYPES = ["Explainer", "Storytelling", "Educational", "Comedy", "Promotional", "Product demo", "Documentary", "Social media reel"];
export const LANGUAGES = [["English", "English"], ["Taglish (Tagalog + English)", "Taglish"], ["Filipino", "Filipino"], ["Spanish", "Spanish"], ["French", "French"], ["German", "German"], ["Portuguese", "Portuguese"], ["Japanese", "Japanese"]] as const;
/** The short name of a language that the local voices know. */
export const tongue = (l = "") => (/taglish/i.test(l) ? "Taglish" : /filipino|tagalog/i.test(l) ? "Filipino" : /^english/i.test(l) ? "English" : "");
/** Videos that sell something may not use the free Filipino voices. */
export const sells = (type?: string) => type === "Promotional" || type === "Product demo";
export const TONES = ["friendly", "funny", "serious", "dramatic", "calm", "energetic", "inspiring"];
export const LENGTHS = [["15", "15 seconds"], ["25", "25 seconds"], ["30", "30 seconds"], ["45", "45 seconds"], ["60", "1 minute"], ["90", "1 min 30 s"], ["120", "2 minutes"], ["180", "3 minutes"], ["300", "5 minutes"], ["420", "7 minutes"], ["600", "10 minutes"]] as const;
export const SHAPES = [["9:16", "Vertical 9:16"], ["1:1", "Square 1:1"], ["4:5", "Portrait 4:5"], ["16:9", "Wide 16:9"]] as const;
export const COUNTS = ["1", "2", "3", "4", "5", "7", "10", "14"] as const;
export const KINDS: [SeriesKind, string, string][] = [["story", "One story that continues", "Every episode breaks off, and the next one answers it."], ["daily", "A new problem each time", "The same people solve one thing per episode, and the end shows what comes next."]];
export const PLATFORMS = ["TikTok, Reels and Shorts", "YouTube", "Facebook", "Website"];
export const FEELINGS: [Emotion, string][] = [["conversational", "Natural"], ["happy", "Happy"], ["excited", "Excited"], ["dramatic", "Dramatic"], ["suspenseful", "Suspense"], ["sad", "Sad"], ["angry", "Angry"], ["humorous", "Funny"], ["sarcastic", "Sarcastic"], ["motivational", "Motivating"], ["serious", "Serious"], ["nervous", "Nervous"], ["romantic", "Romantic"], ["disappointed", "Disappointed"]];
export const PITCHES = [["very low", "Very low"], ["low", "Low"], ["normal", "Normal"], ["high", "High"], ["very high", "Very high"]] as const;
export const SOUNDS = [["", "None"], ["laugh", "Laugh first"], ["sigh", "Sigh first"], ["surprise", "Oh!"], ["gasp", "Gasp first"], ["wow", "Wow!"], ["hmm", "Hmm first"], ["question", "Asking sound"], ["whisper", "Whisper it"]] as const;
export const SUBTITLES = [["classic", "White"], ["pop", "Yellow"], ["none", "Off"]] as const;

/** Plain names for the styles that ship with the kit. A style added later falls back to its own name. */
const LOOKS: Record<string, [string, string]> = {
  "dan-koe": ["Growing line", "One white dot becomes a line drawing"],
  "minimalistic-graphics": ["Rising steps", "Thin outlined steps, one at a time"],
  graph: ["Line graph", "A single line that climbs to a number"],
  kurzgesagt: ["Flat space", "Bright flat planets on deep navy"],
  vox: ["Paper collage", "Maps and cut-outs on a real desk"],
  anthropic: ["Locked horizon", "One steady horizon, many worlds"],
  ps2: ["2000s console", "An open-world game on an old TV"],
  "low-poly": ["Low poly", "Chunky early 3D, quiet mood"],
  minecraft: ["Blocks", "A place builds itself block by block"],
  roblox: ["Plastic people", "Rounded toy figures and big words"],
  sims: ["Cutaway house", "A home seen from above, with status bars"],
  "map-route": ["Map route", "A route draws itself across a 3D city"],
  "stick-figure": ["Stick figures", "Ink characters acting out the story"],
  "zach-d-films": ["3D cartoon", "Rounded cartoon people in a bright studio world"],
  breakdown: ["Exploded view", "A product comes apart, layer by layer"],
};
export const lookName = (s: Pick<Style, "id" | "name"> | string) => { const id = typeof s === "string" ? s : s.id; return LOOKS[id]?.[0] ?? (typeof s === "string" ? s : s.name).replace(/-/g, " "); };
export const lookLine = (s: Style) => LOOKS[s.id]?.[1] ?? s.description;

export const WRITERS: Record<string, { name: string; line: string; needs: "signin" | "key" | "address"; cost: string }> = {
  claude_cli: { name: "Claude Code", line: "Uses the Claude plan already signed in on this computer.", needs: "signin", cost: "Part of your Claude plan" },
  codex_cli: { name: "Codex", line: "Uses the ChatGPT plan already signed in on this computer.", needs: "signin", cost: "Part of your ChatGPT plan" },
  ollama: { name: "Ollama", line: "Runs a free model on this computer. Nothing leaves it.", needs: "address", cost: "Free" },
  anthropic: { name: "Anthropic key", line: "Pay per use with a key from console.anthropic.com.", needs: "key", cost: "Billed by Anthropic" },
  openai: { name: "OpenAI key", line: "Pay per use with a key from platform.openai.com.", needs: "key", cost: "Billed by OpenAI" },
};
export const VOICES: Record<string, { name: string; line: string }> = {
  kokoro: { name: "Kokoro", line: "Free, and runs on this computer. English voices." },
  "omnivoice-fil": { name: "Filipino voices", line: "Free, and on this computer. Made for Filipino and Taglish, with real feelings. Non-commercial videos only." },
  omnivoice: { name: "Many languages", line: "Free, and on this computer. Filipino, English and many more. Non-commercial videos only." },
  elevenlabs: { name: "ElevenLabs", line: "Richer voices in many languages, billed per character from your balance." },
};

type Role = { id: string; name: string; line: string; defaults: Defaults & { config: Partial<Config> }; ideas: string[] };
export const ROLES: Role[] = [
  { id: "creator", name: "Social videos", line: "Short vertical videos for TikTok, Reels and Shorts",
    defaults: { type: "Social media reel", config: { tone: "energetic", duration: "25", aspect: "9:16", platform: PLATFORMS[0], audience: "people scrolling on their phone" }, subtitles: { style: "pop" } },
    ideas: ["Why do cats purr? It is not always because they are happy", "The strange reason airplane windows are round", "What one minute of silence does to a crowd"] },
  { id: "teacher", name: "Lessons", line: "Clear explanations for students or a course",
    defaults: { type: "Educational", config: { tone: "calm", duration: "45", aspect: "9:16", platform: "YouTube", audience: "students new to the topic" }, subtitles: { style: "classic" } },
    ideas: ["How a seed knows which way is up", "Compound interest, explained with a jar of coins", "Why the sky turns red at sunset"] },
  { id: "business", name: "A business", line: "Product explainers and promotions",
    defaults: { type: "Promotional", config: { tone: "friendly", duration: "30", aspect: "9:16", platform: "Facebook", audience: "customers who have never heard of us" }, subtitles: { style: "classic" } },
    ideas: ["Three questions to ask before you buy a point-of-sale system", "What happens to your order after you press Pay", "Why small shops lose track of stock, and one habit that fixes it"] },
  { id: "story", name: "Stories", line: "True stories, history and fiction",
    defaults: { type: "Storytelling", config: { tone: "dramatic", duration: "45", aspect: "9:16", platform: PLATFORMS[0], audience: "people who like a good story" }, subtitles: { style: "classic" } },
    ideas: ["The dog who waited at a train station for almost ten years", "The night a whole town forgot to lock its doors", "How a wrong turn led to a new recipe"] },
];
export const ideasFor = (role?: string) => (ROLES.find((r) => r.id === role) ?? ROLES[0]).ideas;
