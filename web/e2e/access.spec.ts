import AxeBuilder from "@axe-core/playwright";
import { account, expect, test, video } from "./kit";
const S = ["Cats purr when happy.", "So read the whole cat."];

for (const theme of ["light", "dark"] as const) test(`every screen passes the WCAG 2.2 AA checks and fits, ${theme}`, async ({ page }) => {
  test.setTimeout(90_000); await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" }); const bad: string[] = [];
  const check = async (u: string) => {
    await page.goto(u); await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(250);
    const r = await new AxeBuilder({ page: page as never }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze(); for (const x of r.violations) bad.push(`${u} ${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target + " " + (n.any[0]?.message ?? "")).join(" | ")}`);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (over > 0) bad.push(`${u} is ${over}px too wide`);
  };
  for (const u of ["/", "/login", "/register", "/forgot", "/reset?token=x", "/nowhere"]) await check(u);
  await account(page); const id = await video(page.context().request, "A long title that has to wrap somewhere sensible on a small phone", { script: S, scenes: ["A cat naps.", "A cat winks."] });
  for (const u of ["/create", "/videos", `/videos?v=${id}`, "/videos?view=deleted", "/styles", "/analytics", "/welcome", "/settings", ...["writer", "voice", "defaults", "brand", "look", "account", "computer"].map((s) => `/settings?s=${s}`), ...["idea", "script", "scenes", "export"].map((s) => `/edit?id=${id}&stage=${s}`)]) await check(u);
  expect(bad).toEqual([]);
});

test("touch targets are large enough", async ({ page }, info) => {
  test.skip(info.project.name === "desktop", "touch only"); await account(page); const id = await video(page.context().request, "Cats", { script: S, scenes: ["A", "B"] }); const small: string[] = [];
  for (const u of ["/create", "/videos", "/styles", "/analytics", "/settings?s=writer", ...["idea", "script", "scenes", "export"].map((s) => `/edit?id=${id}&stage=${s}`)]) { await page.goto(u); await page.waitForTimeout(500); small.push(...(await page.evaluate((u) => [...document.querySelectorAll<HTMLElement>("button,select,a.btn,nav a")].filter((e) => { const r = e.getBoundingClientRect(); return e.checkVisibility() && r.width > 1 && (r.height < 43.5 || r.width < 40); }).map((e) => `${u} ${e.tagName} ${(e.ariaLabel ?? e.textContent ?? "").slice(0, 30)} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`), u))); }
  expect(small).toEqual([]);
});
