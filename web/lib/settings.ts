export type Section = { id: string; title: string; line: string; words: string };
/** Every settings section, with the words people actually search for. Used by Settings and by the search box. */
export const SETTINGS: Section[] = [
  { id: "writer", title: "AI writer", line: "Who writes scripts and plans scenes", words: "ai brain claude codex ollama openai anthropic api key model connect sign in test usage" },
  { id: "voice", title: "Voice", line: "Who reads them aloud", words: "kokoro elevenlabs api key speech tts narrator characters test" },
  { id: "defaults", title: "New video defaults", line: "What every new video starts with", words: "language taglish tone length duration shape aspect ratio resolution quality subtitles captions audience speed" },
  { id: "brand", title: "Brand voices and presets", line: "Wording and settings you reuse", words: "brand kit tone sign-off preset template rename delete" },
  { id: "look", title: "Appearance", line: "Light or dark", words: "theme dark light system colour color" },
  { id: "account", title: "Account", line: "Name, password and sign out", words: "email name password change sign out log out security devices" },
  { id: "computer", title: "This computer", line: "What it can do, and how busy it is", words: "cpu gpu ram memory load companion connect device disconnect status" },
];
