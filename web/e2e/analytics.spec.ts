import { account, expect, test, video } from "./kit";

test("an empty Analytics page says what will appear", async ({ page }) => { await account(page); await page.goto("/analytics"); await expect(page.getByRole("heading", { name: "Nothing measured yet" })).toBeVisible(); });

test("shows where the time goes, live and afterwards", async ({ page }) => {
  test.setTimeout(150_000); await account(page); const r = page.context().request; const id = await video(r, "Timed cats", { script: ["Cats purr when happy.", "They also purr when hurt."], scenes: ["A cat naps.", "A cat limps."] });
  await page.goto(`/edit?id=${id}&stage=export`); await page.getByRole("button", { name: "Make video" }).click();
  await expect(page.getByRole("region", { name: "Happening now" })).toBeVisible({ timeout: 60_000 }); await page.getByRole("link", { name: "See where the time goes" }).click();
  await expect(page.getByRole("heading", { name: "Time by step" })).toBeVisible(); await expect(page.getByText(/to make 0:0\d of video, 2 scenes animated/)).toBeVisible({ timeout: 120_000 });
  await expect(page.getByRole("heading", { name: "Happening now" })).toHaveCount(0); await expect(page.getByRole("img", { name: /^Scene 2: / })).toBeVisible();
  await page.getByText("Every step as a table").click(); await expect(page.getByRole("region", { name: "Every step" }).getByRole("row")).not.toHaveCount(1);
  const got = page.waitForEvent("download"); await page.getByRole("button", { name: "Save as a spreadsheet" }).click(); expect((await got).suggestedFilename()).toBe("timing-timed-cats.csv");
  await page.getByText("All videos", { exact: true }).click(); await expect(page.getByText(/of work on 1 measured video\./)).toBeVisible(); await page.getByRole("button", { name: "Timed cats" }).click(); await expect(page).toHaveURL(/v=\w{20,}/);
});

test("says how long a long video takes before it starts", async ({ page }) => {
  await account(page); await page.goto("/create"); await expect(page.getByText(/Takes about \d+ minutes to make, with around 6 scenes/)).toBeVisible();
  await page.getByLabel("Length", { exact: true }).selectOption({ label: "10 minutes" }); await expect(page.getByText(/Takes about 2 h to make, with around 48 scenes.*waits for it to reset and carries on by itself/)).toBeVisible();
  await page.getByText("My script", { exact: true }).click(); await page.getByLabel("Your script").fill("This line has exactly eight words in it. ".repeat(300)); await expect(page.getByText(/takes about 15 minutes to say. The longest video is 10 minutes/)).toBeVisible();
});
