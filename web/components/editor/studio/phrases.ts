/* Understands the common editing requests by itself, so voice answers at once and works without an AI. What it is not
   sure about it leaves for the AI. */
import type { Cmd } from "./timeline";

export type Hearing = { playhead: number; total: number; selected: boolean; note?: { x: number; y: number; w: number; h: number } | null; musicVolume?: number; captionSize?: number };
export type Heard = { text: string; cmds: Cmd[] | null; topic?: string };
const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, half: 0.5, "half a": 0.5 };
const N = "(\\d+(?:\\.\\d+)?|half an?|half|an?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty)"; const num = (s = "one") => NUM[s.replace(/^half an?$/, "half")] ?? Number(s);
const COLORS = "white|black|yellow|red|blue|green|orange|pink|purple|cyan"; const SUBS = "(?:subtitles?|captions?|sub titles)"; const clean = (s: string) => s.toLowerCase().replace(/[“”"]/g, "").replace(/[.!?…]+$/g, "").replace(/\s+/g, " ").trim();
const LEAD = /^(?:(?:and|then|now|also|okay|ok|please|so|um|uh|hey|actually|no|wait|alright|can you|could you|just|go ahead and|let'?s)[, ]+)+/;
export const isStop = (s: string) => /^(?:(?:no|okay|ok|wait)[, ]+)*(?:stop(?: (?:it|that))?|cancel(?: (?:it|that))?|never ?mind|forget it|hold on)$/.test(clean(s));
export const isCorrection = (s: string) => /^(?:actually|no\b|wait|instead|i mean|not that|sorry|rather)/.test(clean(s));

const TOPIC: [RegExp, string][] = [[/zoom/, "zoom"], [/music|song/, "music"], [/subtitle|caption/, "captions"], [/volume|sound/, "volume"], [/effect|filter|look|black and white/, "effect"], [/transition/, "transition"], [/speed|slow|fast/, "speed"], [/crop/, "crop"], [/text|title/, "text"], [/move|position/, "position"]];
export const topicOf = (s: string) => TOPIC.find(([r]) => r.test(s.toLowerCase()))?.[1];

/** One request, or null when it needs the AI. */
export function understand(raw: string, h: Hearing): Cmd[] | null {
  const s = clean(raw).replace(LEAD, "").trim(); if (!s) return []; let m: RegExpMatchArray | null; const is = (r: string) => (m = s.match(new RegExp(`^(?:${r})$`)));
  if (is("(?:undo|take back|go back|remove|revert)(?: (?:that|this|it|the last (?:one|edit|change|step)))?") && /^(undo|take back|go back|revert)/.test(s)) return [{ op: "undo" }]; if (is("redo(?: (?:that|it))?")) return [{ op: "redo" }];
  if (is("(?:undo|take back|revert) (?:the |that |my )?(.+)")) { const t = topicOf(m![1]); return t ? [{ op: "undo", what: t }] : null; }
  if (is("(?:remove|delete|take out|no) (?:the |all )?(?:zoom)")) return [{ op: "zoomToRegion", id: "selected", scale: 1 }];
  if (is(`(?:cut|remove|delete|trim|take)(?: off| out)? the first (?:${N}(?: and a half)? ?(?:seconds?|secs?|s)?|second)(?: off)?`)) return [{ op: "cutRange", from: 0, to: num(m![1]) + (/and a half/.test(s) ? 0.5 : 0) }];
  if (is(`(?:cut|remove|delete|trim|take)(?: off| out)? the last (?:${N}(?: and a half)? ?(?:seconds?|secs?|s)?|second)(?: off)?`)) return [{ op: "cutRange", from: h.total - num(m![1]) - (/and a half/.test(s) ? 0.5 : 0), to: h.total }];
  if (is(`(?:cut|remove|delete)(?: out)?(?: the part)?(?: from)? ${N}(?: seconds?)? (?:to|until) ${N}(?: seconds?)?`)) return [{ op: "cutRange", from: num(m![1]), to: num(m![2]) }];
  if (is("(?:split|cut)(?: (?:it|this|the clip|this clip))?(?: right)?(?: here| now| at the playhead)?")) return [{ op: "splitClip", at: h.playhead }];
  if (is("(?:delete|remove)(?: (?:it|this|that|(?:the|this|that) (?:selected )?clip))")) return h.selected ? [{ op: "deleteClip", id: "selected" }] : null; if (is("duplicate(?: (?:it|this|the clip|this clip))?")) return [{ op: "duplicateClip", id: "selected" }];
  if (is("(?:make (?:it|this|the clip|this clip) )?(?:faster|speed (?:it |this |the clip )?up)")) return [{ op: "setSpeed", id: "selected", speed: 1.5 }]; if (is("(?:make (?:it|this|the clip|this clip) )?(?:slower|slow (?:it |this |the clip )?down)")) return [{ op: "setSpeed", id: "selected", speed: 0.6 }];
  if (is("(?:make (?:it|this|the clip) )?(?:twice|two times|double) (?:as fast|the speed|speed)")) return [{ op: "setSpeed", id: "selected", speed: 2 }]; if (is("(?:make (?:it|this|the clip) )?(?:half speed|half as fast|slow motion)")) return [{ op: "setSpeed", id: "selected", speed: 0.5 }];
  const music = "(?:the |that )?(?:background )?(?:music|song)";
  if (is(`(?:lower|turn down|reduce|quiet|soften) ${music}(?: a (?:bit|little))?|(?:turn|bring) ${music} down(?: a (?:bit|little))?|make ${music} (?:quieter|softer|lower)`)) return [{ op: "adjustVolume", id: "music", volume: Math.round((h.musicVolume ?? 0.35) * (/bit|little/.test(s) ? 70 : 50)) / 100 }];
  if (is(`(?:raise|turn up|increase) ${music}(?: a (?:bit|little))?|turn ${music} up(?: a (?:bit|little))?|make ${music} louder`)) return [{ op: "adjustVolume", id: "music", volume: Math.min(1, Math.round((h.musicVolume ?? 0.35) * (/bit|little/.test(s) ? 130 : 170)) / 100) }];
  if (is(`(?:remove|delete|mute|stop|turn off) ${music}|turn ${music} off`)) return [/^mute/.test(s) ? { op: "adjustVolume", id: "music", volume: 0 } : { op: "deleteClip", id: "music" }];
  if (is(`(?:set |make )?${music}(?: volume)?(?: to| at)? (\\d+) ?(?:%|percent)`)) return [{ op: "adjustVolume", id: "music", volume: Number(m![1]) / 100 }];
  if (is("mute(?: (?:it|this|the clip|this clip))")) return [{ op: "adjustVolume", id: "selected", volume: 0 }]; if (is("unmute(?: (?:it|this|the clip|this clip))")) return [{ op: "adjustVolume", id: "selected", volume: 1 }];
  if (is(`(?:add|show|turn on|put(?: on)?|enable)(?: the| some)? ${SUBS}(?: on)?|turn(?: the)? ${SUBS} on`)) return [{ op: "updateCaption", show: true }]; if (is(`(?:remove|hide|turn off|disable|delete)(?: the| all)? ${SUBS}|(?:turn(?: the)? ${SUBS} off|no ${SUBS})`)) return [{ op: "updateCaption", show: false }];
  if (is(`(?:make|turn|set|change)?(?: the)? ?${SUBS}(?: colou?r)?(?: to)? (${COLORS})`) || is(`(${COLORS}) ${SUBS}`)) return [{ op: "updateCaption", color: m![1] }];
  if (is(`(?:make )?(?:the )?${SUBS} (?:a (?:bit|little) )?(?:bigger|larger)|(?:bigger|larger) ${SUBS}`)) return [{ op: "updateCaption", size: Math.min(2.5, Math.round((h.captionSize ?? 1) * 125) / 100) }]; if (is(`(?:make )?(?:the )?${SUBS} (?:a (?:bit|little) )?smaller|smaller ${SUBS}`)) return [{ op: "updateCaption", size: Math.round((h.captionSize ?? 1) * 80) / 100 }];
  if (is(`(?:move|put) (?:the )?${SUBS} (?:to|at|on)? ?(?:the )?(top|middle|cent(?:er|re)|bottom)`)) return [{ op: "updateCaption", y: { t: 0.12, m: 0.5, c: 0.5, b: 0.82 }[m![1][0]] }];
  if (is("zoom in(?: (?:on )?(?:here|this|that|there))?(?: a (?:bit|little))?")) return h.note ? [{ op: "zoomToRegion", id: "selected", x: h.note.x + h.note.w / 2, y: h.note.y + h.note.h / 2, w: Math.abs(h.note.w), h: Math.abs(h.note.h) }] : / (here|this|that|there)/.test(s) ? null : [{ op: "zoomToRegion", id: "selected", scale: /bit|little/.test(s) ? 1.25 : 1.6 }]; if (is("zoom (?:back )?out|reset (?:the )?zoom")) return [{ op: "zoomToRegion", id: "selected", scale: 1 }];
  if (is("(?:make (?:it|this|the clip|this clip) |turn (?:it|this) )?(?:black and white|gr[ae]y ?scale)")) return [{ op: "setEffect", id: "selected", preset: "mono" }]; if (is("(?:make (?:it|this|the clip|this clip) )(?:look )?(warmer|cooler|brighter|darker)")) return [{ op: "setEffect", id: "selected", fx: { warmer: { warm: 0.5 }, cooler: { warm: -0.5 }, brighter: { bright: 0.3 }, darker: { bright: -0.3 } }[m![1]]! }]; if (is("(?:remove|clear) (?:the |all )?(?:effects?|filters?)")) return [{ op: "setEffect", id: "selected", preset: "none" }];
  if (is("(?:add|put) (?:a )?(?:(fade|slide|wipe|zoom) )?transitions?(?: (everywhere|between (?:all|every|the) (?:clips?|scenes?)))?")) return [{ op: "addTransition", ...(m![2] ? { all: true } : { id: "selected" }), type: m![1] ?? "fade" }]; if (is("(?:remove|delete) (?:the |all )?(?:the )?transitions")) return [{ op: "addTransition", all: true, type: "none" }];
  if (is("(?:add|put)(?: some| the)? (?:text|title|words?)(?: that says| saying| reading|:)? (.+)")) { const t = raw.trim().replace(/[.“”"]+$/g, ""); return [{ op: "addText", at: h.playhead, text: t.slice(-m![1].length).replace(/^./, (x) => x.toUpperCase()) }]; }
  return null;
}
/** Cuts what was said into requests. "and" only separates when both sides stand on their own as something to do. */
export const hear = (text: string, h: Hearing): Heard[] => split(text).map((p) => ({ text: p, cmds: understand(p, h), topic: topicOf(p) }));
export function split(text: string): string[] {
  const VERB = "(?:cut|trim|split|delete|remove|undo|redo|zoom|make|lower|raise|turn|add|put|show|hide|move|mute|unmute|speed|slow|change|set|replace|duplicate|take|regenerate|redraw|draw|fade|crop|rotate|flip|bring|reset|give|swap|play|insert|highlight|reduce|increase)\\b";
  return text.replace(/\s+/g, " ").split(new RegExp(`(?:[,;.…!?]+ *(?:(?:and|then|also|actually|no|wait|now)[, ]+)*|\\s+(?:and then|and also|then|and|actually)\\s+)(?=(?:(?:please|also|just|actually|then) )*${VERB})`, "i")).map((x) => x.trim()).filter((x) => x.replace(/[^\p{L}\p{N}]/gu, ""));
}

/** Follows a sentence while it is being spoken, and hands over each request as soon as the next one has begun and its words have settled. */
export class Listener {
  private done = 0; private seen: { text: string; at: number }[] = [];
  feed(partial: string, now: number): string[] {
    const p = split(partial); this.seen = p.map((text, k) => (this.seen[k]?.text === text ? this.seen[k] : { text, at: now })); const out: string[] = [];
    while (this.done < p.length - 1 && now - this.seen[this.done].at >= 600) out.push(p[this.done++]); return out;
  }
  finish(final: string): string[] { const l = split(final).slice(this.done); this.done = 0; this.seen = []; return l; }
}
