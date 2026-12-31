import AxeBuilder from "@axe-core/playwright";
import { account, expect, saved, test, video } from "./kit";

const clean = async (page: import("@playwright/test").Page) => { await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => 0)))); const r = await new AxeBuilder({ page: page as never }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes[0].html} ${v.nodes[0].any[0]?.message ?? ""}`)).toEqual([]); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0); };

test("one topic becomes a series, and each episode continues the last", async ({ page }, info) => {
  await account(page); const r = page.context().request; await page.goto("/create"); await page.getByLabel("Your idea").fill("A cat finds out who taught it to purr");
  await page.getByLabel("Episodes", { exact: true }).selectOption("3"); await expect(page.getByRole("button", { name: "Edit step by step" })).toHaveCount(0); await page.getByRole("radio", { name: /A new problem each time/ }).check(); await clean(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/create-${info.project.name}.png`, fullPage: true });
  await page.getByRole("button", { name: "Plan the series" }).click(); await expect(page).toHaveURL(/\/series\?id=/); await expect(page.getByRole("heading", { level: 1, name: "The purring case" })).toBeVisible(); await expect(page.getByText("3 episodes, 0 ready")).toBeVisible(); await clean(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/series-${info.project.name}.png`, fullPage: true });
  await page.getByRole("button", { name: "Change the plan of episode 2" }).click(); const d = page.getByRole("dialog"); await d.getByLabel("Title").fill("The silver key"); await clean(page); await d.getByRole("button", { name: "Save plan" }).click(); await expect(page.getByRole("heading", { name: "Episode 2: The silver key" })).toBeVisible();
  await page.getByRole("button", { name: "Change name and people" }).click(); await d.getByLabel("Name of the series").fill("Purr files"); await d.getByLabel("How they are drawn").fill("a round blue cat"); await clean(page); await d.getByRole("button", { name: "Save", exact: true }).click(); await expect(page.getByRole("heading", { level: 1, name: "Purr files" })).toBeVisible(); await expect(page.getByText("a round blue cat")).toBeVisible();
  await page.getByRole("button", { name: "Write it step by step" }).click(); await expect(page).toHaveURL(/\/edit\?id=/); await expect(page.getByRole("link", { name: /^Episode 1/ })).toBeVisible();
  await page.getByRole("button", { name: /^Write the script/ }).first().click(); await expect(page.getByText("Miso opens door 1").first()).toBeVisible(); await clean(page);
  const id = new URL(page.url()).searchParams.get("id")!; await expect.poll(async () => (await saved(r, id)).state.script?.sentences.length).toBe(4);
  await page.getByRole("link", { name: /^Episode 1/ }).click(); await expect(page.getByRole("button", { name: "Make episode 2" })).toHaveCount(0); await page.getByRole("button", { name: "Write it step by step" }).click(); await page.getByRole("button", { name: /^Write the script/ }).first().click(); await expect(page.getByText("Episode 2 answers right away.").first()).toBeVisible();
  await page.goto("/videos"); await expect(page.getByRole("heading", { name: "Series" })).toBeVisible(); await expect(page.getByRole("link", { name: "Episode 1 of Purr files" })).toBeVisible(); await clean(page); await page.getByRole("link", { name: /Purr files.*of 3 ready/ }).click(); await expect(page.getByRole("heading", { level: 1, name: "Purr files" })).toBeVisible();
  await page.getByRole("button", { name: "Add more episodes" }).click(); await d.getByLabel("How many").selectOption("2"); await d.getByRole("button", { name: "Plan them" }).click(); await expect(page.getByRole("heading", { name: "Episode 5: Purr part 5" })).toBeVisible();
  await page.getByRole("button", { name: "Delete series" }).click(); await page.getByRole("dialog").getByRole("button", { name: "Delete series" }).click(); await expect(page).toHaveURL(/\/videos/); expect((await (await r.get("/api/projects")).json()).length).toBe(2);
});

test("a video that exists is continued, and episodes make themselves", async ({ page }) => {
  test.setTimeout(150_000); await account(page); const r = page.context().request; const id = await video(r, "Cats at dusk", { script: ["Miso hears a bell."], scenes: ["Miso looks up."] });
  await page.goto(`/edit?id=${id}&stage=export`); await page.getByRole("button", { name: "Continue as a series" }).click(); const d = page.getByRole("dialog"); await d.getByLabel("Episodes to add").selectOption("1"); await clean(page); await d.getByRole("button", { name: "Plan the episodes" }).click();
  await expect(page.getByRole("heading", { name: "Episode 2: Purr part 2" })).toBeVisible(); await expect(page.getByRole("heading", { name: "Episode 1: Cats at dusk" })).toBeVisible(); await page.getByRole("button", { name: "Make all 2 that are left" }).click();
  await expect(page.getByText("Making every episode, one after another")).toBeVisible(); await expect(page.getByText("2 episodes, 2 ready")).toBeVisible({ timeout: 130_000 }); await expect(page.getByText("Making every episode, one after another")).toHaveCount(0); await expect(page.getByRole("button", { name: "Add more episodes" })).toBeVisible();
});

test("a plan that failed says so, and an unknown series is explained", async ({ page }) => {
  await account(page); const { id } = await (await page.context().request.post("/api/series", { data: { topic: { text: "cats FAIL_AI" }, episodes: 2 } })).json(); await page.goto(`/series?id=${id}`); await expect(page.getByText("The episodes were not planned")).toBeVisible(); await page.getByRole("button", { name: "Try again" }).click(); await expect(page.getByText("The episodes were not planned")).toBeVisible({ timeout: 15_000 }); await clean(page);
  await page.goto("/series?id=nope"); await expect(page.getByRole("heading", { name: "This series is not here" })).toBeVisible();
});
