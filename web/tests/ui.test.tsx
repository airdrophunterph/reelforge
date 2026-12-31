import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { safeNext } from "@/components/Auth";
import { Input, Segmented } from "@/components/ui";
import { api, ApiError, onSessionEnd } from "@/lib/api";
vi.mock("next/navigation", () => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/" }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const answer = (status: number, body: string) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));

describe("controls", () => {
  it("ties an error to its field", () => { render(<Input label="Email" error="Enter an email." />); const i = screen.getByLabelText("Email"); expect(i.getAttribute("aria-invalid")).toBe("true"); expect(document.getElementById(i.getAttribute("aria-describedby")!.split(" ").pop()!)?.textContent).toContain("Enter an email."); });
  it("a choice reports what was picked", async () => { const f = vi.fn(); render(<Segmented label="Show" value="a" onChange={f} options={[["a", "One"], ["b", "Two"]]} />); await userEvent.click(screen.getByText("Two")); expect(f).toHaveBeenCalledWith("b"); });
});
describe("requests", () => {
  it("shows the server's own words", async () => { answer(400, '{"error":"Too short."}'); await expect(api("/x")).rejects.toMatchObject({ message: "Too short.", status: 400 }); });
  it("survives an error page that is not JSON", async () => { answer(502, "<html>"); await expect(api("/x")).rejects.toBeInstanceOf(ApiError); });
  it("announces an ended session, unless asked not to", async () => { const f = vi.fn(); const off = onSessionEnd(f); answer(401, "{}"); await api("/x", { quiet401: true }).catch(() => {}); expect(f).not.toHaveBeenCalled(); await api("/x").catch(() => {}); expect(f).toHaveBeenCalledTimes(1); off(); });
  it("only follows links inside the app", () => { for (const [a, b] of [["/videos", "/videos"], ["//evil.example", "/create"], ["/\\evil", "/create"], ["https://evil.example", "/create"], [null, "/create"]] as const) expect(safeNext(a)).toBe(b); });
});
