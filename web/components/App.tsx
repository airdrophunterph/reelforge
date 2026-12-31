"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { api, message, onSessionEnd } from "@/lib/api";
import type { Connection, Me, Prefs } from "@/lib/types";
import { Button, Dialog, Icon, Input } from "./ui";

type Toast = { id: number; text: string; bad?: boolean; action?: { label: string; run: () => void } };
type Ask = { title: string; body: ReactNode; yes: string; danger?: boolean };
type Ctx = {
  me: Me | null; conns: Connection[] | null; writer?: Connection; failed: string; online: boolean;
  reload: () => Promise<void>; loadConns: () => Promise<Connection[]>; saveMe: (p: { name?: string; theme?: Me["theme"]; prefs?: Partial<Prefs> }) => Promise<void>;
  toast: (text: string, o?: Omit<Toast, "id" | "text">) => void; confirm: (a: Ask) => Promise<boolean>; signOut: () => Promise<void>;
};
const C = createContext<Ctx | null>(null);
export const useApp = () => { const c = useContext(C); if (!c) throw new Error("useApp needs <App>"); return c; };

export function applyTheme(t: Me["theme"]) {
  try { if (t === "system") localStorage.removeItem("rf-theme"); else localStorage.setItem("rf-theme", t); } catch { /* private mode: the theme still applies to this page */ }
  document.documentElement.dataset.theme = t === "system" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : t;
}

export default function App({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null); const [conns, setConns] = useState<Connection[] | null>(null); const [failed, setFailed] = useState("");
  const [toasts, setToasts] = useState<Toast[]>([]); const [ask, setAsk] = useState<(Ask & { done: (v: boolean) => void }) | null>(null);
  const [ended, setEnded] = useState(false); const [online, setOnline] = useState(true); const known = useRef<Me | null>(null); const n = useRef(0);

  const loadConns = useCallback(async () => { const l = await api<Connection[]>("/connections"); setConns(l); return l; }, []);
  const reload = useCallback(async () => {
    setFailed("");
    try { const m = await api<Me>("/me", { quiet401: true }); known.current = m; setMe(m); applyTheme(m.theme); if (!m.hosted || m.connected) await loadConns(); }
    catch (e) { if ((e as { status?: number }).status === 401) router.replace("/login?next=" + encodeURIComponent(location.pathname + location.search)); else setFailed(message(e)); }
  }, [loadConns, router]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads from the server once
    void reload();
    const off = onSessionEnd(() => { if (known.current) setEnded(true); });
    const net = () => setOnline(navigator.onLine); net(); addEventListener("online", net); addEventListener("offline", net);
    // the phone bars leave while someone types, so the keyboard never covers a field
    const typing = () => { const el = document.activeElement; const t = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !["radio", "checkbox", "range", "button"].includes(el.type)); document.documentElement.toggleAttribute("data-typing", t && matchMedia("(pointer: coarse)").matches); };
    const later = () => setTimeout(typing, 60); addEventListener("focusin", typing); addEventListener("focusout", later);
    return () => { off(); removeEventListener("online", net); removeEventListener("offline", net); removeEventListener("focusin", typing); removeEventListener("focusout", later); };
  }, [reload]);
  // web version: the videos are on the person's computer, so notice when it goes and when it comes back
  const away = !!me?.hosted && !me.connected;
  useEffect(() => { const f = () => setMe((m) => (m?.hosted && m.connected ? { ...m, connected: false } : m)); addEventListener("rf-away", f); return () => removeEventListener("rf-away", f); }, []);
  useEffect(() => { if (!away) return; const t = setInterval(() => void api<Me>("/me", { quiet401: true }).then(async (m) => { if (!m.connected) return; await loadConns(); known.current = m; setMe(m); dispatchEvent(new Event("rf-videos")); }).catch(() => {}), 2000); return () => clearInterval(t); }, [away, loadConns]);
  useEffect(() => { if (me?.theme !== "system") return; const q = matchMedia("(prefers-color-scheme: dark)"); const f = () => applyTheme("system"); q.addEventListener("change", f); return () => q.removeEventListener("change", f); }, [me?.theme]);

  const drop = useCallback((id: number) => setToasts((l) => l.filter((t) => t.id !== id)), []);
  const toast = useCallback<Ctx["toast"]>((text, o) => { const id = ++n.current; setToasts((l) => [...l.slice(-2), { id, text, ...o }]); setTimeout(() => drop(id), o?.action || o?.bad ? 9000 : 4500); }, [drop]);
  const confirm = useCallback<Ctx["confirm"]>((a) => new Promise((res) => setAsk({ ...a, done: (v) => { setAsk(null); res(v); } })), []);
  const saveMe = useCallback<Ctx["saveMe"]>(async (p) => { const m = await api<Me>("/me", { method: "PATCH", body: p }); known.current = m; setMe(m); if (p.theme) applyTheme(p.theme); }, []);
  const signOut = useCallback(async () => { await api("/auth/logout", { method: "POST" }); known.current = null; location.assign("/login"); }, []);

  const v = useMemo<Ctx>(() => ({ me, conns, writer: conns?.find((c) => c.kind === "brain" && c.isDefault), failed, online, reload, loadConns, saveMe, toast, confirm, signOut }), [me, conns, failed, online, reload, loadConns, saveMe, toast, confirm, signOut]);
  return (
    <C.Provider value={v}>
      {children}
      {/* a popover sits above open dialogs, so a message is never hidden behind one */}
      <Toasts list={toasts} drop={drop} />
      {ask && <Dialog title={ask.title} onClose={() => ask.done(false)} foot={<><Button data-first onClick={() => ask.done(false)}>Cancel</Button><Button look={ask.danger ? "bad" : "ink"} onClick={() => ask.done(true)}>{ask.yes}</Button></>}><div className="text-soft">{ask.body}</div></Dialog>}
      {ended && me && <SignBackIn me={me} onDone={() => { setEnded(false); toast("Signed in again"); void reload(); dispatchEvent(new Event("rf-signed-in")); }} />}
    </C.Provider>
  );
}

function Toasts({ list, drop }: { list: Toast[]; drop: (id: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = ref.current; if (!el?.showPopover) return; if (el.matches(":popover-open")) el.hidePopover(); if (list.length) el.showPopover(); }, [list]);
  return (
    <div ref={ref} popover="manual" className="fixed inset-x-0 top-auto bottom-[calc(84px+env(safe-area-inset-bottom))] m-0 mx-auto w-[min(440px,calc(100vw-32px))] overflow-visible bg-transparent text-ink lg:bottom-8">
      <div role="status" aria-live="polite" className="space-y-2">{list.map((t) => (
        <div key={t.id} className="flex items-center gap-3 rounded-ctl bg-ink py-1.5 pr-1.5 pl-4 text-wall shadow-(--float)">
          <Icon n={t.bad ? "warn" : "check"} size={18} /><span className="min-w-0 flex-1 py-1.5 text-[15px] font-medium">{t.text}</span>
          {t.action && <button className="min-h-9 rounded-ctl px-3 font-semibold underline underline-offset-4" onClick={() => { t.action!.run(); drop(t.id); }}>{t.action.label}</button>}
          <button aria-label="Dismiss" className="grid size-9 place-items-center rounded-ctl" onClick={() => drop(t.id)}><Icon n="x" size={16} /></button>
        </div>))}</div>
    </div>
  );
}

/** The session can end in the middle of an edit. Signing in here keeps everything on the page. */
function SignBackIn({ me, onDone }: { me: Me; onDone: () => void }) {
  const [pw, setPw] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try { await api("/auth/login", { body: { email: me.email, password: pw }, quiet401: true }); onDone(); } catch (x) { setErr(message(x)); setBusy(false); }
  };
  return (
    <Dialog title="Your session ended" locked onClose={() => {}}>
      <form onSubmit={go} className="space-y-4"><p className="text-soft">Sign in again to carry on. What you wrote on this page is still here.</p>
        <input type="email" autoComplete="username" value={me.email} readOnly hidden />
        <Input data-first label={`Password for ${me.email}`} type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} error={err} required />
        <div className="flex flex-wrap gap-2"><Button look="mark" type="submit" busy={busy}>Sign in</Button><a className="btn btn-quiet" href="/login">Use another account</a></div></form>
    </Dialog>
  );
}
