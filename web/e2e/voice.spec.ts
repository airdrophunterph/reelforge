import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { playable } from "./clips";
import { account, expect, saved, test, video } from "./kit";

test.setTimeout(90_000);
const phone = (p: Page) => (p.viewportSize()?.width ?? 0) < 700;
const FIL = { provider: "omnivoice-fil", voice: "luz", speed: 1, pause: 0, mode: "auto" };
async function open(page: Page, script = ["Alam mo ba ito, kaibigan ko?", "Miso: Hindi ko alam yan, promise.", "Eto na ang sagot diyan."], audio: object = FIL) {
  await page.emulateMedia({ reducedMotion: "reduce" }); await playable(page); await account(page, { writer: true }); const id = await video(page.request, "Pusa", { script, scenes: ["Miso naps.", "Miso wakes."] });
  const d = await (await page.request.get(`/api/projects/${id}`)).json(); d.state.audio = audio; d.state.config.language = "Taglish"; expect((await page.request.patch(`/api/projects/${id}`, { data: { state: d.state, rev: d.rev } })).ok()).toBe(true);
  await page.goto(`/edit?id=${id}&stage=voice`); await expect(page.getByRole("heading", { name: "Script and voice" })).toBeVisible(); return id;
}
const line = async (page: Page, n: number) => { await page.locator("ol.rows > li").nth(n).locator("button[aria-pressed]").click(); };
const shut = async (page: Page) => { if (phone(page)) await page.keyboard.press("Escape"); };
const st = async (page: Page, id: string) => (await saved(page.request, id)).state;
const clean = async (page: Page) => { await page.evaluate(() => Promise.race([Promise.allSettled(document.getAnimations().filter((x) => x.effect?.getComputedTiming().iterations !== Infinity).map((x) => x.finished)), new Promise((r) => setTimeout(r, 1500))])); /* a colour that is still changing is not what people read */ const r = await new AxeBuilder({ page: page as never }).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target} ${n.any.map((x) => x.message).join()}`).join(" ")}`)).toEqual([]); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0); };

test("auto director: direct, record, listen, approve", async ({ page }) => {
  const id = await open(page); await clean(page);
  await page.getByRole("button", { name: "Direct the voice" }).click(); await expect(page.getByText("3 lines were directed")).toBeVisible(); await expect(page.getByLabel("Feeling of sentence 2")).toHaveValue("humorous");
  await page.getByRole("button", { name: "Record every line" }).click(); await expect(page.getByRole("button", { name: "All lines are recorded" })).toBeVisible({ timeout: 30_000 }); await expect(page.getByRole("button", { name: /^Line 1, [\d.]+ seconds/ })).toBeVisible();
  await page.getByRole("button", { name: "Play line 2" }).click(); await expect(page.locator("ol.rows > li").nth(1).getByRole("button", { name: "Stop" })).toBeVisible(); await page.locator("ol.rows > li").nth(1).getByRole("button", { name: "Stop" }).click();
  await line(page, 0); await expect(page.getByText("The words are clear")).toBeVisible(); await page.getByRole("button", { name: "Approve", exact: true }).click(); await expect(page.getByRole("button", { name: "Approved", exact: true })).toBeVisible(); await clean(page); await shut(page);
  await expect.poll(async () => (await st(page, id)).script.sentences[0].direct.ok).toBe(true); await page.reload(); await expect(page.getByRole("button", { name: "All lines are recorded" })).toBeVisible();
});

test("a Taglish story: characters get their own Filipino voices, and an assigned one stays", async ({ page }) => {
  const id = await open(page, ["Alam mo ba ito, kaibigan ko?", "Miso: Hindi ko alam yan, promise.", "Eto na ang sagot diyan."], { provider: "kokoro", voice: "af_heart", speed: 1, pause: 0, mode: "auto" });
  const d = await (await page.request.get(`/api/projects/${id}`)).json(); d.state.config.language = "Taglish (Tagalog + English)"; expect((await page.request.patch(`/api/projects/${id}`, { data: { state: d.state, rev: d.rev } })).ok()).toBe(true); await page.reload();
  const settings = async () => { if (phone(page)) await page.getByRole("button", { name: "Voice settings" }).click(); };
  await settings(); await expect(page.getByText("Auto Director uses the Filipino voices")).toBeVisible(); await clean(page); await shut(page);
  await page.getByRole("button", { name: "Direct the voice" }).click(); await expect(page.getByText("3 lines were directed")).toBeVisible(); await settings();
  const miso = page.getByLabel("Miso, 1 line", { exact: true }); await expect(miso).toHaveValue("andoy"); await expect(page.getByText("For non-commercial videos only")).toBeVisible(); const a = (await st(page, id)).audio; expect(a.provider).toBe("omnivoice-fil"); expect(a.voice).not.toBe("andoy"); await clean(page);
  await page.getByRole("button", { name: "Listen to Miso" }).click(); await expect(page.getByRole("heading", { name: "Characters" }).locator("..").getByRole("button", { name: "Stop" })).toBeVisible({ timeout: 20_000 });
  await miso.selectOption("diego"); await expect.poll(async () => (await st(page, id)).audio.cast.Miso.voice).toBe("diego"); await shut(page);
  await page.getByRole("button", { name: "Direct again" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Direct again" }).click(); await expect(page.getByText("3 lines were directed").last()).toBeVisible(); expect((await st(page, id)).audio.cast.Miso.voice).toBe("diego");
});

test("assisted: feeling, strength, speed, pause, and undo", async ({ page }) => {
  const id = await open(page); await page.getByRole("radio", { name: "Assisted" }).or(page.getByRole("button", { name: "Assisted" })).first().click(); await line(page, 2); const s = async () => (await st(page, id)).script.sentences;
  await page.getByLabel("Feeling", { exact: true }).selectOption("sad"); await page.getByLabel("Strength", { exact: true }).fill("0.9"); await page.getByLabel("Speed", { exact: true }).first().fill("0.85"); await page.getByLabel("Pause after").fill("900");
  await expect.poll(async () => { const x = (await s())[2]; return [x.emotion, x.direct?.intensity, x.direct?.speed, x.direct?.pause_after_ms, x.direct?.by]; }).toEqual(["sad", 0.9, 0.85, 900, "you"]); await clean(page);
  await page.getByRole("button", { name: "The whole video" }).click(); await expect.poll(async () => (await s()).map((x: { emotion: string }) => x.emotion)).toEqual(["sad", "sad", "sad"]); await page.getByRole("button", { name: "Undo" }).last().click(); await expect.poll(async () => (await s())[0].emotion).not.toBe("sad"); expect((await s())[2].emotion).toBe("sad");
});

test("manual: pitch, sounds, stress, language and a character's own voice", async ({ page }) => {
  const id = await open(page); await page.getByRole("radio", { name: "Manual" }).or(page.getByRole("button", { name: "Manual" })).first().click(); await expect(page.getByRole("button", { name: "Direct the voice" })).toHaveCount(0); await line(page, 1);
  await page.getByLabel("Pitch", { exact: true }).selectOption("low"); await page.getByLabel("Extra sound").selectOption("sigh"); await page.getByRole("button", { name: "promise", exact: true }).click(); await page.getByLabel("Pause before").fill("400"); await page.getByLabel("Language", { exact: true }).last().selectOption("Filipino"); await page.getByLabel("Fit into").fill("4"); await clean(page);
  await page.getByLabel("Who says it").selectOption("+"); await page.getByLabel("Name of the character").fill("Miso"); await page.getByRole("button", { name: "Add", exact: true }).click(); await expect(page.getByLabel("Voice of Miso")).toBeVisible();
  await expect.poll(async () => { const x = (await st(page, id)); const l = x.script.sentences[1]; return [l.speaker, l.direct?.pitch, l.direct?.expression, l.direct?.emphasis, l.direct?.pause_before_ms, l.direct?.language, l.direct?.target_duration_seconds, x.audio.cast?.Miso?.voice, x.audio.mode]; }).toEqual(["Miso", "low", "sigh", ["promise"], 400, "Filipino", 4, "luz", "manual"]);
  await page.getByRole("button", { name: "Record again" }).click(); await expect(page.getByText("The words are clear")).toBeVisible({ timeout: 20_000 });
});

test("a line that stays unclear asks for a person's ear", async ({ page }) => {
  await open(page, [`MUMBLE ${Date.now()} hindi malinaw.`, "Malinaw ito."]); await page.getByRole("button", { name: "Record every line" }).click(); await expect(page.getByText("One line needs your ear")).toBeVisible({ timeout: 30_000 }); await line(page, 0); await expect(page.getByText(/3 tries/)).toBeVisible(); await clean(page);
  await page.getByRole("button", { name: "Approve", exact: true }).click(); await shut(page); await expect(page.getByText("One line needs your ear")).toHaveCount(0);
});

test("changing the voice service, the licence note, and saving a voice", async ({ page }) => {
  const id = await open(page); if (phone(page)) await page.getByRole("button", { name: "Voice settings" }).click(); await expect(page.getByText("For non-commercial videos only")).toBeVisible(); await clean(page);
  await page.getByRole("button", { name: "Save this voice" }).click(); await page.getByLabel("Name", { exact: true }).fill("Kuwento"); await page.getByRole("button", { name: "Save", exact: true }).click(); await expect(page.getByText("Voice saved")).toBeVisible();
  const by = page.getByLabel(/^(Voice service|Service|Made by)/).first(); await by.selectOption("kokoro"); await expect(page.getByText("For non-commercial videos only")).toHaveCount(0); await expect.poll(async () => (await st(page, id)).audio.provider).toBe("kokoro");
  await page.getByLabel("Saved voices").selectOption({ label: "Kuwento" }); await expect.poll(async () => { const a = (await st(page, id)).audio; return [a.provider, a.voice, a.mode]; }).toEqual(["omnivoice-fil", "luz", "auto"]);
});

test("voice library: make a voice, copy one only with permission, teach a word", async ({ page }) => {
  await playable(page); await account(page, { writer: true }); await page.goto("/settings?s=voice"); await expect(page.getByRole("heading", { name: "Your voices" })).toBeVisible(); await clean(page);
  await page.getByRole("button", { name: "Make a voice" }).click(); await page.getByRole("button", { name: "Make the voice" }).click(); await page.getByLabel("Name", { exact: true }).fill("Aling Nena", { timeout: 20_000 }); await page.getByRole("button", { name: "Save voice" }).click(); await expect(page.getByText("Aling Nena", { exact: true })).toBeVisible();
  const n = 16000 * 6, b = Buffer.alloc(44 + n * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(9000 * Math.sin(i / 9) * Math.abs(Math.sin(i / 4000))), 44 + i * 2);
  await page.getByRole("button", { name: "Copy a voice" }).click(); await page.getByLabel("Sound file").setInputFiles({ name: "me.wav", mimeType: "audio/wav", buffer: b }); await expect(page.getByLabel("What is said in it")).toBeVisible({ timeout: 20_000 }); await page.getByLabel("What is said in it").fill("Magandang araw po"); await page.getByLabel("Name of the voice").fill("Boses ko");
  const save = page.getByRole("button", { name: "Save voice" }); await expect(save).toBeDisabled(); await page.getByLabel("Whose voice is this?").fill("Test Person"); await expect(save).toBeDisabled(); await clean(page); await page.getByRole("checkbox").check(); await save.click(); await expect(page.getByText(/Copied with permission of Test Person/)).toBeVisible();
  await page.getByRole("button", { name: "Delete Boses ko" }).click(); await page.getByRole("button", { name: "Delete voice" }).click(); await expect(page.getByText(/Copied with permission/)).toHaveCount(0);
  await page.getByLabel("Word", { exact: true }).fill("SkyCode"); await page.getByLabel("Sounds like").fill("iskay kowd"); await page.getByRole("button", { name: "Add word" }).click(); await expect(page.getByText("sounds like iskay kowd")).toBeVisible(); await page.getByRole("button", { name: "Remove SkyCode" }).click(); await expect(page.getByText("sounds like iskay kowd")).toHaveCount(0);
});

test("the script directs itself after it is written, and typing meanwhile is never lost", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" }); await playable(page); await account(page, { writer: true }); const id = await video(page.request, "Pusa"); const d = await saved(page.request, id); d.state.audio = FIL; expect((await page.request.patch(`/api/projects/${id}`, { data: { state: d.state, rev: d.rev } })).ok()).toBe(true);
  await page.route("**/api/projects/*/direct", async (r) => { await new Promise((k) => setTimeout(k, 2500)); await r.continue(); });
  await page.goto(`/edit?id=${id}&stage=idea`); await page.getByRole("button", { name: "Write the script" }).click(); await expect(page.getByText(/The AI writer is reading the whole story/)).toBeVisible({ timeout: 20_000 });
  await page.getByLabel("Sentence 2", { exact: true }).fill("My own words."); await page.getByLabel("Sentence 2", { exact: true }).press("Enter"); await page.keyboard.type("A line I added."); await expect(page.getByText(/The AI writer is reading the whole story/)).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(async () => (await st(page, id)).script.sentences.slice(0, 4).map((x: { text: string; direct?: { by: string } }, i: number) => (i === 1 || i === 2 ? x.text : x.direct?.by))).toEqual(["ai", "My own words.", "A line I added.", "ai"]); await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Direct the voice" }).click(); await expect.poll(async () => (await st(page, id)).script.sentences.every((x: { direct?: object }) => x.direct), { timeout: 15_000 }).toBe(true); expect(await page.getByRole("button", { name: "Voice", exact: true }).count()).toBe(0);
});

test("a recording goes away the moment its words change", async ({ page }) => {
  await open(page); await page.getByRole("button", { name: "Record every line" }).click(); await expect(page.getByRole("button", { name: "All lines are recorded" })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Sentence 1", { exact: true }).fill("Iba na ang sinasabi nito."); await expect(page.getByRole("button", { name: "Record and play line 1" })).toBeVisible(); await page.getByRole("button", { name: "Record the other 1" }).click(); await expect(page.getByRole("button", { name: "All lines are recorded" })).toBeVisible({ timeout: 30_000 });
});
