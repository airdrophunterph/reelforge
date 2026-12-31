import { test as base, expect, type APIRequestContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

export const PASSWORD = "password-1";
export type Row = { id: string; title: string };
/** A signed-in test account with a fake AI writer and finished setup. */
export async function account(page: Page, o: { writer?: boolean; done?: boolean; base?: string } = {}) {
  const r = page.context().request; const email = `e2e${randomUUID().slice(0, 12)}@test.local`; const b = o.base ?? "";
  expect((await r.post(`${b}/api/auth/register`, { data: { email, password: PASSWORD, name: "Eve" } })).ok()).toBe(true);
  if (o.writer !== false) await r.post(`${b}/api/connections`, { data: { kind: "brain", provider: "ollama", model: "fixture:latest" } });
  if (o.done !== false) await r.patch(`${b}/api/me`, { data: { prefs: { setup: { step: 3, role: "stories", done: true } } } });
  return email;
}
export async function video(r: APIRequestContext, title = "Cats", o: { script?: string[]; scenes?: string[]; text?: string } = {}) {
  const { id } = await (await r.post("/api/projects", { data: { title, state: { topic: { mode: "idea", text: o.text ?? "why cats purr" } } } })).json(); const p = await (await r.get(`/api/projects/${id}`)).json();
  if (o.script) p.state.script = { sentences: o.script.map((text) => ({ text, emotion: "conversational", take: 0 })), hooks: [{ text: o.script[0] }, { text: "Another way in." }] };
  if (o.scenes) p.state.scenes = o.scenes.map((shot, i) => ({ id: "s" + i, sentences: i === o.scenes!.length - 1 ? o.script!.map((_, k) => k).slice(i) : [i], skill: "dan-koe", shot, words: "", take: 0, transition: "cut" }));
  if (o.script) expect((await r.patch(`/api/projects/${id}`, { data: { state: p.state, rev: p.rev } })).ok()).toBe(true);
  return id as string;
}
export const saved = async (r: APIRequestContext, id: string) => (await r.get(`/api/projects/${id}`)).json();
/** Fails a test when the page throws or logs an error nobody expected. */
export const test = base.extend<{ quiet: void }>({
  quiet: [async ({ page }, use) => { const bad: string[] = []; page.on("pageerror", (e) => bad.push(e.message)); page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) bad.push(m.text()); }); await use(); expect(bad, "errors in the page").toEqual([]); }, { auto: true }],
});
export { expect };
