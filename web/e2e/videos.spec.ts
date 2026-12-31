import { account, expect, saved, test, video, type Row } from "./kit";
const list = async (page: import("@playwright/test").Page, q = "") => (await (await page.context().request.get("/api/projects" + q)).json()) as Row[];

test("search, filter, sort and an address that remembers them", async ({ page }) => {
  await account(page); const r = page.context().request; for (const t of ["Banana bread", "Apple pie", "Zebra run"]) await video(r, t); await page.goto("/videos");
  await expect(page.getByText("Banana bread").locator("visible=true").first()).toBeVisible(); await page.getByLabel("Search videos").fill("apple"); await expect(page).toHaveURL(/q=apple/); await expect(page.getByRole("button", { name: "Actions for Zebra run" })).toHaveCount(0); await page.reload(); await expect(page.getByLabel("Search videos")).toHaveValue("apple");
  await page.getByLabel("Search videos").fill("nothing"); await expect(page.getByText("No video matches")).toBeVisible(); await page.getByRole("button", { name: "Clear search and filters" }).click(); await expect(page.getByRole("button", { name: /^Actions for/ })).toHaveCount(3);
  await page.getByLabel("Sort").selectOption("name"); await expect(page.getByRole("button", { name: /^Actions for/ }).first()).toHaveAccessibleName("Actions for Apple pie");
  await page.getByRole("button", { name: /^Ready/ }).click(); await expect(page.getByText("No video matches")).toBeVisible(); await page.getByRole("button", { name: /^Drafts/ }).click(); await expect(page.getByRole("button", { name: /^Actions for/ })).toHaveCount(3);
});

test("rename, duplicate, delete, undo, restore and delete for good", async ({ page }) => {
  await account(page); const id = await video(page.context().request, "First"); await page.goto("/videos"); const act = async (n: string, b: string) => { await page.getByRole("button", { name: `Actions for ${n}`, exact: true }).click(); await page.getByRole("dialog").getByRole("button", { name: b }).click(); };
  await act("First", "Rename"); await page.getByRole("textbox", { name: "Name" }).fill(" "); await page.getByRole("button", { name: "Save name" }).click(); await expect(page.getByText("Give it a name.")).toBeVisible(); await page.getByRole("textbox", { name: "Name" }).fill("Second"); await page.getByRole("button", { name: "Save name" }).click(); await expect(page.getByText("Renamed")).toBeVisible(); expect((await saved(page.context().request, id)).title).toBe("Second");
  await act("Second", "Duplicate"); await expect(page.getByRole("button", { name: "Actions for Second (copy)" })).toBeVisible();
  await act("Second", "Delete"); await expect(page.getByText("Video moved to Recently deleted")).toBeVisible(); await page.getByRole("button", { name: "Undo" }).click(); await expect(page.getByRole("button", { name: "Actions for Second", exact: true })).toBeVisible();
  await act("Second", "Delete"); await expect(page.getByRole("button", { name: "Actions for Second", exact: true })).toHaveCount(0); expect(await list(page)).toHaveLength(1);
  await page.getByRole("link", { name: "Recently deleted" }).click(); await act("Second", "Restore"); await expect(page.getByText("Nothing here")).toBeVisible(); expect(await list(page)).toHaveLength(2);
  await page.goto("/videos"); await act("Second", "Delete"); await expect(page.getByText("Video moved to Recently deleted")).toBeVisible(); await page.goto("/videos?view=deleted"); await act("Second", "Delete for good"); const d = page.getByRole("dialog"); await expect(d.getByText("cannot be undone")).toBeVisible(); await d.getByRole("button", { name: "Cancel" }).click(); expect(await list(page, "?deleted=1")).toHaveLength(1);
  await act("Second", "Delete for good"); await page.getByRole("dialog").getByRole("button", { name: "Delete for good" }).click(); await expect(page.getByText("Video deleted for good")).toBeVisible(); expect(await list(page, "?deleted=1")).toHaveLength(0);
});

test("select several at once", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "phones act on one video at a time");
  await account(page); for (const t of ["A", "B", "C"]) await video(page.context().request, t); await page.goto("/videos"); await page.getByLabel("Select A", { exact: true }).check(); await page.getByLabel("Select B", { exact: true }).check(); const bar = page.getByRole("region", { name: "Selected videos" }); await expect(bar.getByText("2 selected")).toBeVisible(); await bar.getByRole("button", { name: "Delete" }).click(); await expect(page.getByText("2 videos moved to Recently deleted")).toBeVisible(); expect((await list(page)).map((x) => x.title)).toEqual(["C"]);
});

test("the keyboard does everything", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "needs a keyboard");
  await account(page); const a = await video(page.context().request, "Older"); await video(page.context().request, "Newer"); await page.goto("/videos"); await expect(page.getByRole("button", { name: "Actions for Newer" })).toBeVisible();
  await page.keyboard.press("j"); await expect(page.getByRole("complementary", { name: "Selected video" }).getByRole("heading", { name: "Newer" })).toBeVisible(); await page.keyboard.press("j"); await expect(page.getByRole("complementary", { name: "Selected video" }).getByRole("heading", { name: "Older" })).toBeVisible(); await page.keyboard.press("?"); await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible(); await page.keyboard.press("Escape"); await page.keyboard.press("/"); await expect(page.getByLabel("Search videos")).toBeFocused(); await page.keyboard.press("Escape"); await page.keyboard.press("Enter"); await expect(page).toHaveURL(new RegExp(a));
  await page.keyboard.press("ControlOrMeta+k"); await page.keyboard.type("newer"); await page.keyboard.press("Enter"); await expect(page.getByRole("button", { name: /Newer/ }).or(page.getByText("Newer")).first()).toBeVisible();
});

test("a list that does not load says so and tries again", async ({ page }) => {
  await account(page); await page.route("**/api/projects", (r) => r.fulfill({ status: 500, json: { error: "Something went wrong. Try again." } })); await page.goto("/videos"); await expect(page.getByText("Your videos did not load")).toBeVisible(); await page.unroute("**/api/projects"); await page.getByRole("button", { name: "Try again" }).click(); await expect(page.getByText("Your first video starts with a sentence")).toBeVisible();
});
