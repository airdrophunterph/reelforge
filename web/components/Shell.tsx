"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { phaseOf } from "@/lib/story";
import type { VideoRow } from "@/lib/types";
import App, { useApp } from "./App";
import Command from "./Command";
import Connect from "./Connect";
import Load from "./Load";
import { Button, Icon, Notice, Skeleton } from "./ui";
import type { IconName } from "./ui/Icon";

export const NAV: { href: string; label: string; icon: IconName }[] = [
  { href: "/create", label: "Create", icon: "pen" }, { href: "/videos", label: "Videos", icon: "film" }, { href: "/styles", label: "Styles", icon: "looks" }, { href: "/analytics", label: "Analytics", icon: "chart" }, { href: "/settings", label: "Settings", icon: "gear" },
];
export const Mark = ({ size = 22 }: { size?: number }) => <svg aria-hidden="true" width={size} height={size} viewBox="0 0 32 32"><rect width="32" height="32" rx="4" fill="var(--ink)" /><path d="M8 24 22 7" stroke="var(--mark)" strokeWidth="5" strokeLinecap="round" /><path d="M19 24h6" stroke="var(--wall)" strokeWidth="3" strokeLinecap="round" /></svg>;

/** App frame: bottom bar on phones, icon rail on tablets, sidebar on desktop. `bare` hides the phone bar when a screen brings its own. */
export default function Shell(p: { children: ReactNode; bare?: boolean; wide?: boolean }) { return <App><Frame {...p} /></App>; }

function Frame({ children, bare, wide }: { children: ReactNode; bare?: boolean; wide?: boolean }) {
  const path = usePathname(); const [open, setOpen] = useState<string | null>(null); const { me, conns, failed, reload, online } = useApp(); const away = !!me?.hosted && !me.connected; const [recent, setRecent] = useState<VideoRow[]>([]); const [cmd, setCmd] = useState(false);
  const on = (h: string) => path.startsWith(h) || (h === "/videos" && path === "/edit");
  const id = me?.id;
  // eslint-disable-next-line react-hooks/set-state-in-effect -- read from the address after each move
  useEffect(() => { setOpen(new URLSearchParams(location.search).get("id")); }, [path, recent]);
  useEffect(() => { if (!id || away) return; const f = () => void api<VideoRow[]>("/projects").then((l) => setRecent(l.slice(0, 5))).catch(() => {}); f(); addEventListener("rf-videos", f); return () => removeEventListener("rf-videos", f); }, [id, path, away]);
  useEffect(() => { const f = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setCmd((x) => !x); } }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, []);
  return (
    <div className="md:grid md:min-h-dvh md:grid-cols-[84px_minmax(0,1fr)] lg:grid-cols-[232px_minmax(0,1fr)]">
      <a href="#main" className="btn btn-ink fixed top-2 left-2 z-50 -translate-y-20 focus:translate-y-0">Skip to content</a>
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line md:flex">
        <Link href="/create" className="flex items-center gap-2.5 px-5 pt-6 pb-6 text-[17px] font-semibold tracking-tight max-lg:justify-center max-lg:px-0" aria-label="Reelforge, home"><Mark size={26} /><span className="max-lg:hidden" translate="no">Reelforge</span></Link>
        <nav aria-label="Main" className="space-y-1 px-2 lg:px-3">{NAV.map((n) => (
          <Link key={n.href} href={n.href} aria-current={on(n.href) ? "page" : undefined} className={`flex min-h-(--tap) items-center gap-3 rounded-ctl px-2 font-medium max-lg:flex-col max-lg:justify-center max-lg:gap-1 max-lg:py-2.5 max-lg:text-[13px] ${on(n.href) ? "bg-mark text-markink" : "text-soft hover:text-ink"}`}><Icon n={n.icon} />{n.label}</Link>))}</nav>
        <button onClick={() => setCmd(true)} className="mx-3 mt-4 flex min-h-9 items-center gap-3 rounded-ctl border border-line px-2 text-soft hover:border-edge hover:text-ink max-lg:mx-auto max-lg:size-11 max-lg:justify-center" aria-label="Search ⌘K"><Icon n="search" size={18} /><span className="flex-1 text-left max-lg:hidden">Search</span><kbd className="t-small font-sans max-lg:hidden">⌘K</kbd></button>
        {recent.length > 0 && <div className="mt-8 min-h-0 flex-1 overflow-y-auto px-3 max-lg:hidden"><h2 className="t-small px-2 pb-1 font-medium text-soft">Recent videos</h2><ul>{recent.map((v) => (
          <li key={v.id}><Link href={`/edit?id=${v.id}`} className={`flex min-h-8 items-center gap-2 rounded-ctl px-2 text-[14px] hover:bg-sheet ${path === "/edit" && open === v.id ? "font-semibold" : ""}`}><span className="truncate">{v.title}</span>{phaseOf(v) === "making" && <span className="t-small ml-auto shrink-0 text-soft">Making</span>}</Link></li>))}</ul></div>}
        <div className="mt-auto px-5 pt-4 pb-5 max-lg:hidden"><Load /></div>
      </aside>
      <div className={`min-w-0 ${bare ? "" : "max-md:pb-[calc(72px+env(safe-area-inset-bottom))]"}`}>
        {!online && <p role="status" className="flex items-center justify-center gap-2 bg-ink px-4 py-2 text-center text-[15px] font-medium text-wall"><Icon n="warn" size={18} />You are offline. Reelforge will save your changes when you reconnect.</p>}
        {online && away && conns && <p role="status" className="flex items-center justify-center gap-2 bg-ink px-4 py-2 text-center text-[15px] font-medium text-wall"><Icon n="warn" size={18} />Your computer is not connected. Open Reelforge on it to carry on.</p>}
        <main id="main" tabIndex={-1} className={`mx-auto outline-none ${wide ? "" : "max-w-[1180px] px-4 pt-6 pb-10 md:px-8 md:pt-9 lg:px-12 lg:pt-12"}`}>
          {failed ? <div className="p-4"><Notice kind="bad" title="Reelforge could not load" action={<Button onClick={() => void reload()}>Try again</Button>}>{failed}</Notice></div> : away && !conns && path !== "/settings" ? <div className={wide ? "mx-auto max-w-[1180px] p-6" : ""}><Connect /></div> : me ? children : <div className={wide ? "p-6" : ""}><Skeleton /></div>}
        </main>
      </div>
      {!bare && <nav aria-label="Main" className="thumb fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-sheet px-2 pt-1.5 pb-[max(6px,env(safe-area-inset-bottom))] md:hidden">{NAV.map((n) => (
        <Link key={n.href} href={n.href} aria-current={on(n.href) ? "page" : undefined} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[13px] font-medium ${on(n.href) ? "text-ink" : "text-soft"}`}><span className={`grid h-7 w-12 place-items-center rounded-ctl ${on(n.href) ? "bg-mark text-markink" : ""}`}><Icon n={n.icon} /></span>{n.label}</Link>))}</nav>}
      {cmd && <Command onClose={() => setCmd(false)} />}
    </div>
  );
}
