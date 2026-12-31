"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { FEELINGS, lookLine, lookName, VOICES, WRITERS } from "@/lib/catalog";
import type { Style } from "@/lib/types";
import { Clip } from "./Look";
import { Mark } from "./Shell";
import { Icon } from "./ui";

const FAST = ["kurzgesagt", "vox", "graph", "dan-koe", "minimalistic-graphics", "map-route", "stick-figure"]; const DEEP = ["low-poly", "minecraft", "ps2", "sims", "roblox", "breakdown", "anthropic"];
const as = (id: string) => ({ id, name: id, description: "" }) as Style; const wrap = "mx-auto max-w-[1180px] px-5 md:px-8 lg:px-12";
const ASK: [string, string][] = [
  ["Does it cost anything?", "The app, the styles and the Kokoro voices are free to use. An AI writer uses the plan or key you already have. ElevenLabs is optional and bills you per character."],
  ["How long does a video take?", "About a minute for the script, then four to five minutes for the AI to animate each scene, three scenes at a time. A 17-second film with four scenes took about fifteen minutes. You can close the page while it works."],
  ["Can I change what the AI wrote?", "Yes, all of it. Edit any sentence, change its feeling, rewrite what happens in a scene, or paste your own script and skip the AI’s words."],
  ["What do I get at the end?", "An MP4 in the shape you chose, with subtitles drawn in, plus separate SRT and VTT subtitle files."],
  ["Which languages work?", "Scripts can be written in English, Taglish, Filipino, Spanish, French, German, Portuguese and Japanese. Kokoro reads English well; for the others, use an ElevenLabs voice."],
];

export default function Landing() {
  const [look, setLook] = useState("kurzgesagt"); const [on, setOn] = useState(false); const film = useRef<HTMLVideoElement>(null);
  const play = () => { const f = film.current; if (!f) return; if (f.paused) void f.play(); else f.pause(); };
  return (
    <>
      <header className={`${wrap} flex items-center gap-2 py-4`}><Link href="/" className="flex flex-1 items-center gap-2.5 text-[17px] font-semibold tracking-tight" translate="no"><Mark size={26} />Reelforge</Link><Link className="btn btn-quiet" href="/login">Sign in</Link><Link className="btn btn-ink max-md:hidden" href="/register">Create an account</Link></header>
      <main id="main">
        <section className={`${wrap} grid items-center gap-x-16 gap-y-10 pt-8 pb-20 md:grid-cols-[minmax(0,1fr)_240px] lg:grid-cols-[minmax(0,1fr)_340px] lg:pt-10 lg:pb-28`}>
          <div><h1 className="max-w-[13ch] text-[clamp(44px,8.2vw,104px)] leading-[.94] font-semibold tracking-[-.045em]">Type an idea. Get a narrated video.</h1>
            <p className="mt-7 max-w-[46ch] text-[18px] text-soft lg:text-[20px]">Reelforge writes the script, animates every scene for your story, reads it aloud and joins it all. The work and the files stay on your own computer.</p>
            <div className="mt-8 flex flex-col gap-2 md:flex-row"><Link className="btn btn-mark btn-big" href="/register">Make a video</Link><a className="btn btn-big" href="#example">See one it made</a></div></div>
          <div className="max-md:mx-auto max-md:w-[220px]"><Clip src="/media/kurzgesagt.mp4" poster="/media/kurzgesagt.jpg" play /></div>
        </section>

        <section id="example" aria-labelledby="l-e" className="bg-ink py-16 text-wall md:py-24"><div className={`${wrap} grid items-center gap-x-16 gap-y-10 md:grid-cols-[280px_minmax(0,1fr)] lg:grid-cols-[340px_minmax(0,1fr)]`}>
          <div className="relative max-md:mx-auto max-md:w-[260px]"><video ref={film} src="/media/sample.mp4" poster="/media/sample.jpg" preload="none" playsInline onPlay={() => setOn(true)} onPause={() => setOn(false)} aria-label="Sample video made with Reelforge" className="media aspect-9/16 w-full bg-black" /><button onClick={play} aria-label={on ? "Pause the sample" : "Play the sample with sound"} className="absolute bottom-3 left-3 grid size-12 place-items-center rounded-ctl bg-mark text-markink"><Icon n={on ? "stop" : "play"} /></button></div>
          <div><h2 id="l-e" className="max-w-[16ch] text-[clamp(32px,4.6vw,56px)] leading-none font-semibold tracking-[-.035em]">One sentence in. This film came out.</h2><p className="mt-5 max-w-[48ch] text-[18px] opacity-80">The AI wrote the script, designed the dog and the professor, and animated four scenes from scratch. The voice is Kokoro, which is free.</p></div></div></section>

        <section aria-labelledby="l-s" className={`${wrap} grid gap-x-16 gap-y-8 py-20 md:grid-cols-[minmax(0,1fr)_260px] lg:py-28`}>
          <div><h2 id="l-s" className="text-[clamp(30px,4vw,48px)] leading-none font-semibold tracking-[-.035em]">Fourteen ways to say it</h2><p className="mt-4 max-w-[52ch] text-[18px] text-soft">Choose the style. The AI studies it, then animates your story in it from scratch, scene by scene.</p>
            {[["Flat and fast", FAST], ["In three dimensions", DEEP]].map(([h, l]) => <div key={h as string} className="mt-8"><h3 className="t-small font-medium text-soft">{h}</h3><ul className="mt-1 flex flex-wrap gap-x-5 lg:gap-x-7">{(l as string[]).map((i) => <li key={i}><button aria-pressed={look === i} onClick={() => setLook(i)} onPointerEnter={(e) => e.pointerType === "mouse" && setLook(i)} className={`min-h-11 text-[clamp(20px,2.4vw,28px)] font-semibold tracking-tight ${look === i ? "underline decoration-mark decoration-4 underline-offset-6" : "text-soft hover:text-ink"}`}>{lookName(as(i))}</button></li>)}</ul></div>)}</div>
          <figure className="max-md:order-first max-md:mx-auto max-md:w-[220px]"><Clip key={look} src={`/media/${look}.mp4`} poster={`/media/${look}.jpg`} play /><figcaption aria-live="polite" className="mt-3 text-[15px]"><b className="font-semibold">{lookName(as(look))}</b><span className="block text-soft">{lookLine(as(look))}</span></figcaption></figure>
        </section>

        <section aria-labelledby="l-h" className="border-y border-line bg-sheet py-20 lg:py-28"><div className={wrap}><h2 id="l-h" className="max-w-[18ch] text-[clamp(30px,4vw,48px)] leading-none font-semibold tracking-[-.035em]">One button, or every step in your hands</h2>
          <ol className="mt-10 grid gap-x-8 gap-y-8 md:grid-cols-4">{[["Idea", "Type a sentence, paste a script, or give it a web page."], ["Script", "Ten openings to choose from. Edit any line and hear it at once."], ["Scenes", "Every line becomes a new animation. Say what happens, or ask for another idea."], ["Export", "Vertical, square, portrait or wide, with subtitles."]].map(([h, t]) => <li key={h} className="border-t-2 border-ink pt-4"><h3 className="t-head">{h}</h3><p className="mt-1.5 text-soft">{t}</p></li>)}</ol></div></section>

        <section aria-labelledby="l-v" className={`${wrap} py-20 lg:py-28`}><h2 id="l-v" className="max-w-[20ch] text-[clamp(30px,4vw,48px)] leading-none font-semibold tracking-[-.035em]">Give every sentence its own feeling</h2>
          <p className="mt-8 flex flex-wrap gap-x-6 gap-y-1 text-[clamp(22px,3vw,34px)] font-semibold tracking-tight">{FEELINGS.map(([k, l]) => <span key={k}>{l}</span>)}</p>
          <dl className="mt-10 grid gap-x-16 gap-y-6 md:grid-cols-2">{Object.values(VOICES).map((v) => <div key={v.name}><dt className="t-head">{v.name}</dt><dd className="mt-1 max-w-[44ch] text-soft">{v.line}</dd></div>)}</dl></section>

        <section aria-labelledby="l-c" className="border-t border-line py-20 lg:py-28"><div className={`${wrap} grid gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]`}><h2 id="l-c" className="max-w-[14ch] text-[clamp(30px,4vw,48px)] leading-none font-semibold tracking-[-.035em]">Your computer does the work</h2>
          <div className="space-y-5 text-[18px]"><p>Voices are recorded and scenes are drawn on your own machine, so there is no line to wait in and no charge per video.</p><p className="text-soft">Live meters show how hard the processor, graphics and memory are working. Close the page if you like; the render carries on.</p><p className="text-soft">Your script goes to the AI writer you choose, and to ElevenLabs if you add it. With Ollama and Kokoro, nothing leaves the machine.</p></div></div></section>

        <section aria-labelledby="l-w" className="border-t border-line py-20 lg:py-28"><div className={wrap}><h2 id="l-w" className="text-[clamp(30px,4vw,48px)] leading-none font-semibold tracking-[-.035em]">Bring the AI you already use</h2>
          <table className="mt-8 block w-full text-left md:table"><caption className="sr-only">AI writers that work with Reelforge</caption><thead className="max-md:sr-only"><tr className="t-small text-soft"><th className="py-2 pr-6 font-medium">Writer</th><th className="py-2 pr-6 font-medium">How it connects</th><th className="py-2 font-medium">Cost</th></tr></thead><tbody className="rows max-md:block">{Object.values(WRITERS).map((w) => <tr key={w.name} className="row max-md:block max-md:py-4"><th scope="row" className="t-sub pr-6 max-md:block md:py-4">{w.name}</th><td className="pr-6 text-soft max-md:block md:py-4">{w.line}</td><td className="max-md:block md:py-4">{w.cost}</td></tr>)}</tbody></table></div></section>

        <section aria-labelledby="l-q" className="border-t border-line py-20 lg:py-28"><div className={`${wrap} grid gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]`}><h2 id="l-q" className="text-[clamp(30px,4vw,48px)] leading-none font-semibold tracking-[-.035em]">Questions</h2>
          <div className="rows">{ASK.map(([a, b]) => <details key={a} className="row group"><summary className="flex min-h-14 list-none items-center gap-4 py-3 text-[18px] font-semibold [&::-webkit-details-marker]:hidden"><span className="flex-1">{a}</span><Icon n="down" className="transition-transform group-open:rotate-180" /></summary><p className="max-w-prose pb-5 text-soft">{b}</p></details>)}</div></div></section>

        <section aria-labelledby="l-z" className="bg-mark py-20 text-markink lg:py-28"><div className={`${wrap} flex flex-wrap items-end justify-between gap-8`}><h2 id="l-z" className="max-w-[14ch] text-[clamp(40px,6.4vw,84px)] leading-[.95] font-semibold tracking-[-.045em]">What should your first one say?</h2><Link className="btn btn-big border-markink bg-markink text-mark hover:!bg-markink" href="/register">Make a video</Link></div></section>
      </main>
      <footer className={`${wrap} safe-b flex flex-wrap items-center gap-x-6 gap-y-2 py-8 text-[15px] text-soft`}><span className="flex-1">Reelforge</span><a className="link" href="https://github.com/artemnovitckii/claude-animation-skills">Animation styles by artemnovitckii</a><Link className="link" href="/login">Sign in</Link></footer>
    </>
  );
}
