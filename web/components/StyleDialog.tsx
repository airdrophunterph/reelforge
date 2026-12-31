"use client";
import { useState } from "react";
import { lookName } from "@/lib/catalog";
import type { Style } from "@/lib/types";
import { LookTile } from "./Look";
import { Button, Dialog, Input, Segmented } from "./ui";

/** Choose by looking. Several styles for a whole video, or one for a scene. */
export default function StyleDialog({ all, value, multi, onSave, onClose }: { all: Style[]; value: string[]; multi?: boolean; onSave: (ids: string[]) => void; onClose: () => void }) {
  const [sel, setSel] = useState(value); const [q, setQ] = useState(""); const [kind, setKind] = useState("all");
  const list = all.filter((s) => s.usable && (kind === "all" || s.threeD === (kind === "3d")) && `${lookName(s)} ${s.name} ${s.description}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Dialog title={multi ? "Choose styles" : "Choose a style"} width={940} full onClose={onClose} foot={multi ? <><Button disabled={!sel.length} onClick={() => setSel([])}>Let the AI choose</Button><Button look="ink" onClick={() => onSave(sel)}>{sel.length ? `Use ${sel.length} ${sel.length === 1 ? "style" : "styles"}` : "Let the AI choose"}</Button></> : undefined}>
      <div className="sticky top-0 z-10 -mx-1 flex flex-wrap gap-3 bg-raised px-1 pb-4"><Input label="Search styles" hideLabel wrap="min-w-40 flex-1" type="search" placeholder="Search styles…" value={q} onChange={(e) => setQ(e.target.value)} />
        <Segmented label="Kind" value={kind} onChange={setKind} options={[["all", "All"], ["2d", "2D"], ["3d", "3D"]]} /></div>
      {multi && <p className="mb-4 max-w-prose text-[15px] text-soft">These clips are samples of each style. Your scenes are animated from scratch for your story. Pick one for a consistent video, or several and the AI chooses between them.</p>}
      {list.length ? <div role={multi ? "group" : "radiogroup"} aria-label="Styles" className="grid grid-cols-2 gap-x-4 gap-y-6 p-1 md:grid-cols-4 lg:grid-cols-5">{list.map((s) => <LookTile key={s.id} s={s} multi={multi} on={sel.includes(s.id)} onPick={() => { if (!multi) return onSave([s.id]); setSel((x) => (x.includes(s.id) ? x.filter((i) => i !== s.id) : [...x, s.id])); }} />)}</div>
        : <p className="py-8 text-soft">No style matches. <button className="link" onClick={() => { setQ(""); setKind("all"); }}>Show all styles</button></p>}
    </Dialog>
  );
}
