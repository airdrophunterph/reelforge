import { account, expect, PASSWORD, test } from "./kit";

test("sign up, set up in four steps, and reach the first video", async ({ page }) => {
  await page.goto("/"); await page.getByRole("link", { name: "Make a video" }).first().click();
  await page.getByRole("button", { name: "Create account" }).click(); await expect(page.getByLabel("Email")).toBeFocused();
  await page.getByLabel("Email").fill(`e2e${Date.now()}${Math.random().toString().slice(2, 7)}@test.local`); await page.getByLabel("Password", { exact: true }).fill("short"); await page.getByRole("button", { name: "Create account" }).click(); await expect(page.getByText("Use at least 8 characters.")).toBeVisible();
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD); await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "What will you make?" })).toBeVisible(); await page.getByRole("button", { name: "Continue" }).click(); await expect(page.getByText("Choose the closest one.")).toBeVisible();
  await page.getByRole("radio").first().check(); await page.getByRole("button", { name: "Continue" }).click(); await expect(page.getByRole("heading", { name: "Who writes the scripts?" })).toBeVisible();
  // leave and come back: it carries on at the same step
  await page.getByRole("button", { name: "Finish later" }).click(); await expect(page.getByText("Your setup is not finished")).toBeVisible(); await page.getByRole("link", { name: "Continue setup" }).click(); await expect(page.getByRole("heading", { name: "Who writes the scripts?" })).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Ollama/ })).toBeChecked(); await page.getByRole("button", { name: "Connect and test" }).click();
  await expect(page.getByRole("heading", { name: "Who reads them aloud?" })).toBeVisible(); await page.getByRole("button", { name: "Use this voice" }).click();
  await expect(page.getByRole("heading", { name: "Make your first video" })).toBeVisible(); await page.getByRole("button", { name: "Make my video" }).click(); await expect(page.getByText("Pick an idea or write your own first.")).toBeVisible();
  await page.getByLabel("Your idea").fill("SLOW_AI why cats purr"); await page.getByRole("button", { name: "Make my video" }).click(); await expect(page.getByRole("heading", { name: /(Writing|Making) your video/ })).toBeVisible();
  await page.getByRole("button", { name: "Stop", exact: true }).click(); await page.getByRole("dialog").getByRole("button", { name: "Stop", exact: true }).click(); await expect(page.getByText("Stopped", { exact: true }).first()).toBeVisible();
});

test("sign in, wrong password, sign out", async ({ page }) => {
  const email = await account(page); await page.context().clearCookies(); await page.goto("/videos?show=ready"); await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel("Email").fill(email); await page.getByLabel("Password", { exact: true }).fill("wrong-pass"); await page.getByRole("button", { name: "Sign in" }).click(); await expect(page.getByText("That email and password do not match.")).toBeVisible();
  await page.getByRole("button", { name: "Show password" }).click(); await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "text");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD); await page.getByRole("button", { name: "Sign in" }).click(); await expect(page).toHaveURL(/\/videos\?show=ready/);
  await page.goto("/settings?s=account"); await page.getByRole("button", { name: "Sign out" }).click(); await expect(page).toHaveURL(/\/login/); await page.goto("/create"); await expect(page).toHaveURL(/\/login/);
});

test("a link that leads elsewhere is ignored after signing in", async ({ page }) => {
  const email = await account(page); await page.context().clearCookies(); await page.goto("/login?next=//evil.example"); await page.getByLabel("Email").fill(email); await page.getByLabel("Password", { exact: true }).fill(PASSWORD); await page.getByRole("button", { name: "Sign in" }).click(); await expect(page).toHaveURL(/127\.0\.0\.1:13100\/create/);
});

test("forgot password never says whether an account exists", async ({ page }) => {
  await page.goto("/login"); await page.getByRole("link", { name: "Forgot password" }).click(); await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible(); await page.getByLabel("Email").fill("nobody@test.local"); await page.getByRole("button", { name: "Make a reset link" }).click(); await expect(page.getByRole("heading", { name: "Your link is ready" })).toBeVisible(); await expect(page.getByText("has an account")).toBeVisible();
  await page.goto("/reset"); await expect(page.getByText("This page needs the full link")).toBeVisible();
  await page.goto("/reset?token=nope"); await page.getByLabel("New password", { exact: true }).fill(PASSWORD); await page.getByRole("button", { name: "Save password" }).click(); await expect(page.getByText("already used")).toBeVisible();
});

test("a session that ended keeps the page and asks to sign in again", async ({ page }) => {
  const email = await account(page); await page.goto("/create"); await page.getByLabel("Your idea").fill("Do not lose me"); await page.context().clearCookies(); await page.getByRole("button", { name: "Make video" }).click();
  const d = page.getByRole("dialog"); await expect(d).toBeVisible(); await d.getByLabel("Password").first().fill(PASSWORD); await d.getByRole("button", { name: "Sign in" }).click(); await expect(d).toBeHidden(); await expect(page.getByLabel("Your idea")).toHaveValue("Do not lose me"); expect(email).toBeTruthy();
});
