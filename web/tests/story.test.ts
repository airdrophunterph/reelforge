import { describe, expect, it } from "vitest";
import { addSentence, moveScene, phaseOf, removeScene, removeSentence, renderMinutes, sceneShot, sceneText, scenesFor, span } from "@/lib/story";
import type { VideoState } from "@/lib/types";

const make = (groups: number[][]): VideoState => ({ type: "Explainer", topic: {}, styles: [], audio: { provider: "kokoro", voice: "a", speed: 1, pause: 0 }, subtitles: { style: "classic" }, config: { language: "English", audience: "", tone: "", duration: "30", aspect: "9:16", resolution: "720p", platform: "" },
  script: { sentences: groups.flat().map((i) => ({ text: "line " + i, emotion: "conversational", take: 0 })) }, scenes: groups.map((sentences, k) => ({ id: "s" + k, sentences, skill: "x", transition: "cut" })) });
const texts = (s: VideoState) => s.scenes.map((x) => sceneText(s, x)); const covered = (s: VideoState) => s.scenes.flatMap((x) => x.sentences).sort((a, b) => a - b); const all = (s: VideoState) => s.script!.sentences.map((_, i) => i);

describe("script and scenes stay linked", () => {
  it("adds a sentence to the scene it follows", () => { const s = addSentence(make([[0, 1], [2]]), 0); expect(covered(s)).toEqual(all(s)); expect(s.scenes[0].sentences).toEqual([0, 1, 2]); expect(texts(s)[1]).toBe("line 2"); });
  it("removes a sentence, and a scene left with nothing", () => { const s = removeSentence(make([[0], [1, 2]]), 0); expect(s.scenes).toHaveLength(1); expect(texts(s)).toEqual(["line 1 line 2"]); });
  it("moves narration with its scene", () => { const s = moveScene(make([[0], [1, 2], [3]]), 0, 2); expect(texts(s)).toEqual(["line 1 line 2", "line 3", "line 0"]); expect(s.scenes.flatMap((x) => x.sentences)).toEqual([0, 1, 2, 3]); expect(moveScene(s, 0, -1)).toBe(s); });
  it("never loses narration when a scene goes", () => { for (const i of [0, 1, 2]) { const s = removeScene(make([[0], [1], [2]]), i); expect(texts(s).join(" ")).toBe("line 0 line 1 line 2"); } expect(removeScene(make([[0]]), 0).scenes).toHaveLength(1); });
  it("reads scene notes from before scenes had shots", () => expect(sceneShot({ id: "a", sentences: [0], skill: "x", transition: "cut", note: "old" })).toBe("old"));
  it("expects the first scene alone and then three at a time", () => { expect(renderMinutes(4)).toBe(renderMinutes(2)); expect(renderMinutes(5)).toBeGreaterThan(renderMinutes(2)); expect(renderMinutes(0)).toBe(1); });
  it("estimates from measured scenes once there are three", () => { expect(renderMinutes(1, { scenes: 2, minutes: 60 })).toBe(renderMinutes(1)); expect(renderMinutes(1, { scenes: 3, minutes: 2 })).toBe(3); });
  it("gives long videos fewer, longer scenes", () => { expect(scenesFor(600)).toBeLessThan(55); expect(scenesFor(30)).toBe(6); expect([span(1), span(59), span(62), span(118)]).toEqual(["1 minute", "59 minutes", "1 h", "2 h"]); });
});
describe("status", () => { it("names each state once", () => { const j = (status: string) => ({ job: { id: "1", status: status as "done", progress: 0, stage: "", error: "" } }); expect(phaseOf(j("queued"))).toBe("making"); expect(phaseOf(j("failed"))).toBe("failed"); expect(phaseOf({})).toBe("draft"); expect(phaseOf({ ...j("canceled"), video: { video: "a", poster: "", seconds: 1 } })).toBe("ready"); }); });
