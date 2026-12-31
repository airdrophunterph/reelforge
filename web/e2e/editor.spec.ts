import { account, expect, saved, test, video } from "./kit";
const LINES = ["Cats purr when happy.", "They also purr when hurt.", "So read the whole cat."]; const SHOTS = ["A cat naps.", "A cat limps.", "A cat winks."];

test("from an idea to a finished video", async ({ page }) => {
  test.setTimeout(100_000); await account(page); await page.goto("/create"); await page.getByRole("button", { name: "Make video" }).click(); await expect(page.getByText("Write one sentence about the video first.")).toBeVisible();
  await page.getByLabel("Your idea").fill("why cats purr"); await page.getByRole("button", { name: "Make video" }).click(); await expect(page.getByRole("heading", { name: /(Writing|Making) your video/ })).toBeVisible(); await page.reload();
  await expect(page.getByRole("heading", { name: "Your video is ready" })).toBeVisible({ timeout: 80_000 }); const v = page.locator("section[aria-label=Video] video"); await expect.poll(() => v.evaluate((x: HTMLVideoElement) => x.duration)).toBeGreaterThan(5);
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download video" }).click()]); expect(d.suggestedFilename()).toMatch(/\.mp4$/);
  await page.getByRole("button", { name: "Scenes" }).click(); await expect(page.locator("main ol img").first()).toBeVisible();
});

test("edit the script; every change is saved", async ({ page }) => {
  await account(page); const r = page.context().request; const id = await video(r, "Cats", { script: LINES, scenes: SHOTS }); await page.goto(`/edit?id=${id}&stage=script`);
  await page.getByLabel("Sentence 1", { exact: true }).fill("Cats purr."); await page.getByLabel("Feeling of sentence 1").selectOption("sad"); await page.getByLabel("Sentence 1", { exact: true }).press("Enter"); await expect(page.getByLabel("Sentence 2", { exact: true })).toBeFocused(); await page.keyboard.type("A new line.");
  await expect.poll(async () => (await saved(r, id)).state.script.sentences.map((x: { text: string }) => x.text)).toEqual(["Cats purr.", "A new line.", LINES[1], LINES[2]]); let s = (await saved(r, id)).state; expect(s.script.sentences[0].emotion).toBe("sad"); expect(s.scenes.flatMap((x: { sentences: number[] }) => x.sentences)).toEqual([0, 1, 2, 3]);
  await page.getByRole("button", { name: "More for sentence 2" }).click(); await page.getByRole("button", { name: "Remove", exact: true }).click(); await expect(page.getByText("Sentence removed")).toBeVisible(); await page.locator("[role=status],[popover]").getByRole("button", { name: "Undo" }).first().click(); await expect(page.getByLabel("Sentence 2", { exact: true })).toHaveValue("A new line.");
  await page.getByRole("button", { name: "Try another opening" }).click(); await page.getByRole("button", { name: "Another way in." }).click(); await expect(page.getByLabel("Sentence 1", { exact: true })).toHaveValue("Another way in."); await expect.poll(async () => (await saved(r, id)).state.script.sentences[0].text).toBe("Another way in."); await page.reload(); await expect(page.getByLabel("Sentence 1", { exact: true })).toHaveValue("Another way in."); s = (await saved(r, id)).state; expect(s.scenes).toHaveLength(3);
});

test("write a script and plan scenes step by step", async ({ page }) => {
  await account(page); const id = await video(page.context().request); await page.goto(`/edit?id=${id}&stage=idea`); await page.getByLabel("Your idea").fill(""); await page.getByRole("button", { name: "Write the script" }).click(); await expect(page.getByText("Write one sentence about the video first.")).toBeVisible(); await page.getByLabel("Your idea").fill("cats"); await page.getByRole("button", { name: "Write the script" }).click();
  await expect(page.getByLabel("Sentence 4", { exact: true })).toBeVisible(); await page.getByRole("button", { name: "Plan the scenes" }).click(); await expect(page.getByRole("heading", { name: /^2 scenes/ })).toBeVisible(); expect((await saved(page.context().request, id)).state.look.cast[0].name).toBe("Miso");
});

test("change, move, redo and remove a scene", async ({ page }, info) => {
  await account(page); const r = page.context().request; const id = await video(r, "Cats", { script: LINES, scenes: SHOTS }); await page.goto(`/edit?id=${id}&stage=scenes`); const phone = info.project.name === "phone"; await page.getByRole("button", { name: /^Scene 1:/ }).click(); const box = phone ? page.getByRole("dialog") : page.getByRole("complementary", { name: "Selected scene" });
  await box.getByLabel("What happens").fill("The cat dances."); await box.getByLabel("Words in the picture").fill("purr"); await box.getByText("Fade", { exact: true }).click(); await expect.poll(async () => { const s = (await saved(r, id)).state.scenes[0]; return [s.shot, s.words, s.transition]; }).toEqual(["The cat dances.", "purr", "fade"]);
  await box.getByRole("button", { name: "Suggest another" }).click(); await expect(box.getByLabel("What happens")).toHaveValue(/purring planet/); await box.getByRole("button", { name: "Move later" }).click(); await expect.poll(async () => (await saved(r, id)).state.script.sentences.map((x: { text: string }) => x.text)).toEqual([LINES[1], LINES[0], LINES[2]]);
  await box.getByRole("button", { name: "Remove this scene" }).click(); await expect.poll(async () => { const s = (await saved(r, id)).state; return [s.scenes.length, s.script.sentences.length, s.scenes.flatMap((x: { sentences: number[] }) => x.sentences).length]; }).toEqual([2, 3, 3]);
});

test("losing the connection keeps the edit and saves it later", async ({ page }) => {
  await account(page); const r = page.context().request; const id = await video(r, "Cats", { script: LINES, scenes: SHOTS }); await page.goto(`/edit?id=${id}&stage=script`); await expect(page.getByLabel("Sentence 1", { exact: true })).toBeVisible(); await page.context().setOffline(true); await expect(page.getByText("You are offline. Reelforge")).toBeVisible(); await page.getByLabel("Sentence 1", { exact: true }).fill("Written offline."); await page.waitForTimeout(1200); await page.context().setOffline(false);
  await expect.poll(async () => (await saved(r, id)).state.script.sentences[0].text, { timeout: 12_000 }).toBe("Written offline.");
});

test("two windows cannot overwrite each other", async ({ page }) => {
  await account(page); const r = page.context().request; const id = await video(r, "Cats", { script: LINES, scenes: SHOTS }); await page.goto(`/edit?id=${id}&stage=script`); await expect(page.getByLabel("Sentence 1", { exact: true })).toBeVisible(); const p = await saved(r, id); p.state.script.sentences[0].text = "From the other window."; await r.patch(`/api/projects/${id}`, { data: { state: p.state, rev: p.rev } });
  await page.getByLabel("Sentence 1", { exact: true }).fill("Mine."); await expect(page.getByText(/changed (somewhere else|in another)/i).first()).toBeVisible(); expect((await saved(r, id)).state.script.sentences[0].text).toBe("From the other window.");
});

test("history brings an earlier version back", async ({ page }) => {
  await account(page); const r = page.context().request; const id = await video(r, "Cats", { script: LINES, scenes: SHOTS }); const p = await saved(r, id); p.state.script.sentences[0].text = "Later."; await r.patch(`/api/projects/${id}`, { data: { state: p.state, rev: p.rev, snapshot: "Later one" } }); await page.goto(`/edit?id=${id}&stage=script`); await expect(page.getByLabel("Sentence 1", { exact: true })).toHaveValue("Later.");
  await page.getByRole("button", { name: "History" }).click(); await page.getByRole("dialog").getByRole("button", { name: /Restore|Bring back|Use/ }).last().click(); await expect.poll(async () => (await saved(r, id)).state.script?.sentences?.[0]?.text ?? "none").not.toBe("Later.");
});

test("an AI that fails says why and changes nothing", async ({ page }) => {
  await account(page); const id = await video(page.context().request, "Cats", { text: "FAIL_AI" }); await page.goto(`/edit?id=${id}&stage=idea`); await page.getByRole("button", { name: "Write the script" }).click(); await expect(page.getByText(/crashed|did not answer|failed/i).first()).toBeVisible(); expect((await saved(page.context().request, id)).state.script ?? null).toBeNull();
});

test("a render that fails offers another try", async ({ page }) => {
  test.setTimeout(80_000); await account(page); const id = await video(page.context().request, "Cats", { script: ["Hi there."], scenes: ["BROKEN_ALWAYS"] }); await page.goto(`/edit?id=${id}&stage=export`); await expect(page.getByRole("heading", { name: "Ready to make" })).toBeVisible(); await page.getByRole("button", { name: "Make video" }).click(); await expect(page.getByText("The video was not finished")).toBeVisible({ timeout: 60_000 }); await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("a video that is not yours does not open", async ({ page }) => { await account(page); await page.goto("/edit?id=nope"); await expect(page.getByText(/does not exist|not here|was deleted/i).first()).toBeVisible(); });
