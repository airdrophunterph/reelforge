"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, message } from "@/lib/api";
import { SETTINGS } from "@/lib/settings";
import { ago } from "@/lib/story";
import type { VideoRow } from "@/lib/types";
import { useApp } from "./App";
import { Dialog, Icon } from "./ui";

type Item = { id: string; label: string; hint: string; words?: string; run: () => void };

/** One search box for videos, settings and actions. Opens with ⌘K. */
export default function Command({ onClose }: { onClose: () => void }) {
  const router = useRouter(); const { me, saveMe, signOut, toast } = useApp();
  const [q, setQ] = useState(""); const [at, setAt] = useState(0); const [videos, setVideos] = useState<VideoRow[]>([]); const list = useRef<HTMLUListElement>(null);
  useEffect(() => { void api<VideoRow[]>("/projects").then(setVideos).catch(() => {}); }, []);
  const items = useMemo<Item[]>(() => {
    const go = (href: string) => () => router.push(href);
    const all: Item[] = [
      { id: "new", label: "New video", hint: "Action", words: "create make start", run: go("/create") },
      { id: "videos", label: "All videos", hint: "Page", words: "library projects", run: go("/videos") }, { id: "analytics", label: "Analytics", hint: "Page", words: "time speed slow timing steps", run: go("/analytics") }, { id: "styles", label: "Styles", hint: "Page", words: "looks animation", run: go("/styles") },
      { id: "deleted", label: "Recently deleted", hint: "Page", words: "trash restore", run: go("/videos?view=deleted") },
      { id: "theme", label: document.documentElement.dataset.theme === "dark" ? "Switch to light" : "Switch to dark", hint: "Action", words: "theme appearance", run: () => void saveMe({ theme: document.documentElement.dataset.theme === "dark" ? "light" : "dark" }).catch((e) => toast(message(e), { bad: true })) },
      { id: "out", label: "Sign out", hint: me?.email ?? "", words: "log out", run: () => void signOut() },
      ...SETTINGS.map((s) => ({ id: "s-" + s.id, label: s.title, hint: "Settings", words: s.words, run: go(`/settings?s=${s.id}`) })),
      ...videos.map((v) => ({ id: v.id, label: v.title, hint: ago(v.updatedAt), words: v.topic, run: go(`/edit?id=${v.id}`) })),
    ];
    const t = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return (t.length ? all.filter((i) => t.every((w) => `${i.label} ${i.words ?? ""}`.toLowerCase().includes(w))) : [all[0], ...all.slice(-Math.min(5, videos.length)), ...all.slice(1, 5)].filter((x, k, a) => a.indexOf(x) === k)).slice(0, 30);
  }, [q, videos, me, router, saveMe, signOut, toast]);
  const pick = (i?: Item) => { if (!i) return; onClose(); i.run(); };
  const move = (d: number) => { const n = Math.max(0, Math.min(items.length - 1, at + d)); setAt(n); list.current?.children[n]?.scrollIntoView({ block: "nearest" }); };
  return (
    <Dialog title="Search and commands" hideTitle onClose={onClose} width={600}>
      <div className="sticky top-0 z-10 -mx-5 flex items-center gap-3 border-b border-line bg-raised px-5 md:-mx-6 md:px-6"><Icon n="search" className="text-soft" />
        <input data-first role="combobox" aria-expanded="true" aria-controls="cmd-list" aria-activedescendant={items[at] ? "cmd-" + items[at].id : undefined} aria-label="Search videos, settings and actions" placeholder="Search videos, settings and actions…" className="h-14 w-full bg-transparent text-[17px] outline-none" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }}
          onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); move(1); } else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); } else if (e.key === "Enter") { e.preventDefault(); pick(items[at]); } }} /></div>
      <ul id="cmd-list" ref={list} role="listbox" aria-label="Results" className="-mx-3 pt-2">{items.map((i, k) => (
        <li key={i.id} id={"cmd-" + i.id} role="option" aria-selected={k === at} onMouseMove={() => setAt(k)} onClick={() => pick(i)} className={`flex min-h-(--tap) cursor-pointer items-center gap-4 rounded-ctl px-3 ${k === at ? "bg-ink text-wall" : ""}`}><span className="min-w-0 flex-1 truncate font-medium">{i.label}</span><span className={`t-small shrink-0 ${k === at ? "" : "text-soft"}`}>{i.hint}</span></li>))}</ul>
      {!items.length && <p className="py-6 text-soft">Nothing matches “{q}”. Try a word from the title or the idea.</p>}
    </Dialog>
  );
}
