"use client";
import { useState } from "react";
import { api, fileUrl } from "@/lib/api";
import { lookLine, lookName } from "@/lib/catalog";
import { clock, moveScene, removeScene, sceneSeconds, sceneShot, sceneText } from "@/lib/story";
import type { Scene } from "@/lib/types";
import { useApp } from "../App";
import { Clip, lookSrc } from "../Look";
import StyleDialog from "../StyleDialog";
import { Button, Dialog, Empty, IconButton, Input, Notice, Segmented, Textarea } from "../ui";
import type { StageProps } from "./Editor";

type Pics = Record<string, string>;
/** The scene as it was last drawn. Before the first render there is no picture, so the plan is shown in words. */
const Still = ({ s, pics, st, className = "" }: { s: Scene; pics: Pics; st: StageProps["st"]; className?: string }) => pics[s.id]
  ? <img src={fileUrl(pics[s.id])} alt="" className={`media aspect-9/16 w-full object-cover ${className}`} />
  : <span className={`media flex aspect-9/16 w-full flex-col p-2 md:p-4 ${className}`}><span className="t-small flex-1 text-soft max-md:hidden">Not drawn yet</span><span className="flex gap-1 pb-7 max-md:hidden">{(st.look?.palette ?? []).slice(1, 6).map((c) => <span key={c} className="size-2.5 md:size-4" style={{ background: c }} />)}</span></span>;

export default function Scenes(p: StageProps & { pics: Pics }) {
  const { v, st, styles, go, pics } = p; const [at, setAt] = useState(0); const [open, setOpen] = useState(false); const [drag, setDrag] = useState(-1);
  if (!st.scenes.length) return <div className="px-4 md:px-11"><Empty title="No scenes yet" action={<Button look="ink" onClick={() => go(st.script ? "script" : "idea")}>{st.script ? "Go to the script" : "Go to the idea"}</Button>}>The AI writer directs your script as a chain of scenes, each one animated for this story. Press Plan the scenes in the script.</Empty></div>;
  const i = Math.min(at, st.scenes.length - 1); const len = (s: Scene) => sceneSeconds(st, s); const total = st.scenes.reduce((n, s) => n + len(s), 0);
  const move = (a: number, b: number) => { v.edit((s) => moveScene(s, a, b)); setAt(b); };
  return (
    <div className="md:grid md:h-full md:grid-cols-[minmax(0,1fr)_340px] lg:grid-cols-[minmax(0,1fr)_400px]">
      <section aria-labelledby="c-h" className="px-4 py-6 md:overflow-y-auto md:px-8 lg:px-11 lg:py-9">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><h2 id="c-h" className="t-head flex-1">{st.scenes.length} {st.scenes.length === 1 ? "scene" : "scenes"}, about {clock(total)}</h2><Button look="mark" className="max-md:hidden" onClick={() => go("studio")}>Continue to Studio</Button></div>
        <ol className="mt-5 grid gap-x-5 gap-y-7 max-md:[&>li]:border-t max-md:[&>li]:border-line max-md:gap-y-0 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{st.scenes.map((s, k) => { const x = styles.find((y) => y.id === s.skill); return (
          <li key={s.id} draggable onDragStart={() => setDrag(k)} onDragOver={(e) => { if (drag >= 0) e.preventDefault(); }} onDrop={() => { if (drag >= 0 && drag !== k) move(drag, k); setDrag(-1); }} onDragEnd={() => setDrag(-1)} className={drag === k ? "opacity-40" : ""}>
            <button aria-current={k === i ? "true" : undefined} onClick={() => { setAt(k); if (matchMedia("(max-width: 699.98px)").matches) setOpen(true); }} className="flex w-full items-start gap-4 text-left max-md:py-3 md:block">
              <span className="sr-only">Scene {k + 1}: </span>
              <span className={`relative block w-[72px] shrink-0 md:w-full ${k === i ? "md:outline-3 md:outline-offset-2 md:outline-ink" : ""}`}><Still s={s} pics={pics} st={st} /><span className="absolute bottom-0 left-0 bg-ink px-2 py-0.5 text-[13px] font-semibold text-wall">{clock(len(s))}</span></span>
              <span className="block min-w-0 flex-1 md:mt-3"><span className="line-clamp-3 font-medium">{sceneText(st, s)}</span><span className="mt-1 line-clamp-2 text-[15px] text-soft">{sceneShot(s) || lookName(x ?? s.skill)}</span></span>
            </button></li>); })}</ol>
        <Button look="mark" big className="mt-6 w-full md:hidden" onClick={() => go("studio")}>Continue to Studio</Button>
      </section>
      <aside aria-label="Selected scene" className="border-l border-line bg-sheet px-7 py-9 max-md:hidden md:overflow-y-auto"><Detail key={st.scenes[i].id} {...p} i={i} move={move} /></aside>
      {open && <Dialog title={`Scene ${i + 1}`} full onClose={() => setOpen(false)}><Detail key={st.scenes[i].id} {...p} i={i} move={move} sheet onGone={() => setOpen(false)} /></Dialog>}
    </div>
  );
}

function Detail({ v, st, styles, ask, busy, pics, i, move, sheet, onGone }: StageProps & { pics: Pics } & { i: number; move: (a: number, b: number) => void; sheet?: boolean; onGone?: () => void }) {
  const { toast, writer } = useApp(); const s = st.scenes[i]; const x = styles.find((y) => y.id === s.skill); const [picking, setPicking] = useState(false); const [note, setNote] = useState(""); const [drawn] = useState(s.take ?? 0);
  const set = (o: Partial<Scene>, key = "") => v.edit((a) => ({ ...a, scenes: a.scenes.map((y) => (y.id === s.id ? { ...y, ...o } : y)) }), key);
  const other = () => ask("scene", async () => { const r = await api<{ skill: string; shot: string; words: string }>("/ai/scene", { body: { styles: st.styles, look: st.look, note, scene: { skill: s.skill, shot: sceneShot(s), sentences: s.sentences.map((k) => st.script?.sentences[k]?.text) } } }); set(r); setNote(""); toast("New idea in place", { action: { label: "Undo", run: v.undo } }); });
  return (
    <div className="space-y-7">
      <div className="flex items-center gap-1">{!sheet && <h2 className="t-head flex-1">Scene {i + 1}</h2>}<IconButton icon="left" label="Move earlier" disabled={i === 0} onClick={() => move(i, i - 1)} /><IconButton icon="right" label="Move later" disabled={i === st.scenes.length - 1} onClick={() => move(i, i + 1)} /><IconButton icon="trash" label="Remove this scene" disabled={st.scenes.length < 2} onClick={() => { v.edit((a) => removeScene(a, i)); onGone?.(); toast("Scene removed. Its narration joined the scene next to it.", { action: { label: "Undo", run: v.undo } }); }} /></div>
      <blockquote className="text-[17px] leading-normal">{sceneText(st, s)}</blockquote>
      <section aria-label="Style" className="flex items-center gap-4"><span className="w-14 shrink-0">{x?.hasPreview && <Clip src={lookSrc(s.skill)} />}</span><span className="min-w-0 flex-1"><b className="block font-semibold">{lookName(x ?? s.skill)}</b><span className="block text-[15px] text-soft">{x ? lookLine(x) : "This style is no longer in the folder"}</span></span><Button onClick={() => setPicking(true)}>Change</Button></section>
      <section className="space-y-4"><Textarea label="What happens" rows={6} maxLength={1200} value={sceneShot(s)} placeholder="Leave it empty and the AI decides…" hint="The AI animates this from scratch: who is there, what they do, how the camera moves." onChange={(e) => set({ shot: e.target.value, note: undefined }, s.id + "shot")} />
        <Input label="Words in the picture" value={s.words ?? ""} maxLength={80} placeholder="None" hint="A label or a sign. Subtitles are added by themselves." onChange={(e) => set({ words: e.target.value }, s.id + "words")} /></section>
      <div><span className="mb-1.5 block text-[15px] font-medium">How it starts and ends</span><Segmented label="How it starts and ends" value={s.transition} onChange={(t) => set({ transition: t as Scene["transition"] })} options={[["cut", "Straight cut"], ["fade", "Fade"]]} /></div>
      <section className="space-y-3 border-t border-line pt-6"><Input label="Ask the AI for another idea" placeholder="For example, show it from above…" value={note} onChange={(e) => setNote(e.target.value)} hint="Optional. Leave it empty for a surprise." /><Button busy={busy === "scene"} disabled={!writer || !!busy} onClick={() => void other()}>{busy === "scene" ? "Thinking…" : "Suggest another"}</Button></section>
      {pics[s.id] && <section className="space-y-3 border-t border-line pt-6"><h3 className="t-sub">Not happy with how it was drawn?</h3>{s.take && s.take !== drawn ? <Notice kind="good" title="It will be animated again">Go to Export and press Make it again. The other scenes are kept.</Notice> : <><p className="text-[15px] text-soft">Keep the idea and have the AI animate it again. Only this scene is redone.</p><Button icon="swap" onClick={() => set({ take: (s.take ?? 0) + 1 })}>Animate it again</Button></>}</section>}
      {picking && <StyleDialog all={styles} value={[s.skill]} onClose={() => setPicking(false)} onSave={([id]) => { set({ skill: id }); setPicking(false); }} />}
    </div>
  );
}
