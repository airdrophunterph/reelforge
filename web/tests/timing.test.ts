import { describe, expect, it } from "vitest";
import { csv, long, percent, squeeze, sum, ticks, type Run, type Step } from "@/lib/timing";

const step = (kind: Step["kind"], t0: number, t1: number | null, scene: number | null = 0, note = ""): Step => ({ kind, scene, try: 1, note, t0, t1, ok: true, tokensIn: 1, tokensOut: 2 });
describe("timings", () => {
  it("reads like a person would say it", () => expect([long(400), long(2500), long(61_000), long(3_720_000), percent(1, 1000), percent(500, 1000)]).toEqual(["under 1 s", "2.5 s", "1 min 1 s", "1 h 2 min", "under 1%", "50%"]));
  it("leaves out the hours a video lay still, and grows with a running step", () => { const s = squeeze([step("write", 1000, 5000), step("write", 3_605_000, null)], 3_607_000); expect(s.cuts).toBe(1); expect(s.total).toBe(6000); expect(s.at(3_605_000)).toBe(4000); });
  it("keeps short holes", () => expect(squeeze([step("write", 0, 1000), step("draw", 3000, 4000)], 0).total).toBe(4000));
  it("has at most seven marks at any length", () => { for (const t of [3000, 60_000, 1_400_000, 12_000_000, 100_000_000]) expect(ticks(t).length).toBeLessThanOrEqual(7); });
  it("adds videos up", () => expect(sum([{ elapsed: 5, parts: { write: 3 } }, { elapsed: 7, parts: { write: 1, draw: 6 } }] as Run[])).toEqual({ elapsed: 12, parts: { write: 4, draw: 6 } }));
  it("writes a safe spreadsheet", () => { const t = csv({ now: 0, steps: [step("write", 0, 1500, 2, '=cmd("x")')] } as unknown as Run); expect(t.split("\n")[1]).toBe(`Animating,3,1,1970-01-01T00:00:00.000Z,1.5,yes,1,2,"'=cmd(""x"")"`); });
});
