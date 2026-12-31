import { describe, expect, it } from "vitest";
import { hear, isCorrection, isStop, Listener, split } from "../components/editor/studio/phrases";
const h = { playhead: 3, total: 20, selected: true };
const ops = (t: string) => hear(t, h).map((x) => x.cmds?.map((c) => c.op).join("+") ?? "?" + x.text);
describe("spoken requests", () => {
  it("takes the example from the brief apart", () => expect(ops("Cut the first two seconds, zoom in on the character, lower the music and add subtitles… actually undo the zoom and make the subtitles yellow.")).toEqual(["cutRange", "?zoom in on the character", "adjustVolume", "updateCaption", "undo", "updateCaption"]));
  it("works without punctuation", () => expect(ops("cut the last three seconds and mute it and then split it here")).toEqual(["cutRange", "adjustVolume", "splitClip"]));
  it("keeps one request with “and” in one piece", () => expect(split("make it black and white")).toEqual(["make it black and white"]));
  it("reads numbers", () => { expect(hear("cut the first two and a half seconds", h)[0].cmds).toEqual([{ op: "cutRange", from: 0, to: 2.5 }]); expect(hear("cut the first second", h)[0].cmds).toEqual([{ op: "cutRange", from: 0, to: 1 }]); expect(hear("remove the last 1.5 seconds", h)[0].cmds).toEqual([{ op: "cutRange", from: 18.5, to: 20 }]); expect(hear("set the music to 20%", h)[0].cmds).toEqual([{ op: "adjustVolume", id: "music", volume: 0.2 }]); });
  it("leaves what it does not know to the AI", () => { for (const t of ["move this character to the left", "remove this object", "change this background", "zoom in on the cat", "zoom in here", "make it dreamy", "delete the scene with the dog", "regenerate only this scene"]) expect(hear(t, h)[0].cmds, t).toBeNull(); });
  it("knows stop from a correction", () => { expect(isStop("Stop.")).toBe(true); expect(isStop("never mind")).toBe(true); expect(isStop("stop the music")).toBe(false); expect(isCorrection("actually make it blue")).toBe(true); });
  it("hands requests over while the person still speaks, each once", () => { const l = new Listener(); expect(l.feed("mute it", 0)).toEqual([]); expect(l.feed("mute it, split it", 500)).toEqual([]); expect(l.feed("mute it, split it", 1200)).toEqual(["mute it"]); expect(l.feed("mute it, split it here", 1300)).toEqual([]); expect(l.finish("Mute it, split it here.")).toEqual(["split it here."]); expect(l.finish("undo")).toEqual(["undo"]); });
});
