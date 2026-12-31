"use client";
import { useEffect, useRef, useState } from "react";
import { lookLine, lookName } from "@/lib/catalog";
import type { Style } from "@/lib/types";
import { Icon } from "./ui";

const still = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A real clip of a style. Plays while `play` is true or while pointed at; otherwise rests on one frame. */
export function Clip({ src, poster, play, className = "" }: { src: string; poster?: string; play?: boolean; className?: string }) {
  const v = useRef<HTMLVideoElement>(null); const [near, setNear] = useState(false);
  useEffect(() => { const e = v.current; if (!e) return; const io = new IntersectionObserver(([x]) => setNear(x.isIntersecting), { rootMargin: "200px" }); io.observe(e); return () => io.disconnect(); }, []);
  useEffect(() => { const e = v.current; if (!e) return; if (play && near && !still()) void e.play().catch(() => {}); else e.pause(); }, [play, near, src]);
  return <video ref={v} src={near ? src + (poster ? "" : "#t=2.2") : undefined} poster={poster} muted loop playsInline preload="metadata" aria-hidden="true" tabIndex={-1} className={`media aspect-9/16 w-full object-cover ${className}`} />;
}
export const lookSrc = (id: string) => `/api/skill-previews/${id}.mp4`;

/** One style in a picker or in the library: the picture is the control. */
export function LookTile({ s, on, onPick, multi, extra }: { s: Style; on?: boolean; onPick?: () => void; multi?: boolean; extra?: React.ReactNode }) {
  const [hot, setHot] = useState(false);
  const body = <>
    <span className={`relative block ${on ? "outline-3 outline-offset-2 outline-ink" : ""}`}>
      {s.hasPreview ? <Clip src={lookSrc(s.id)} play={hot || on} /> : <span className="media grid aspect-9/16 place-items-center p-3 text-center text-soft"><span className="t-small">No sample yet</span></span>}
      {on && <span className="absolute top-0 right-0 grid size-9 place-items-center bg-mark text-markink"><Icon n="check" /></span>}
    </span>
    <span className="mt-2 block text-[15px] font-semibold leading-tight">{lookName(s)}</span><span className="t-small mt-0.5 block text-soft">{lookLine(s)}</span></>;
  return (
    <div className="min-w-0" onPointerEnter={(e) => e.pointerType === "mouse" && setHot(true)} onPointerLeave={() => setHot(false)} onFocus={() => setHot(true)} onBlur={() => setHot(false)}>
      {onPick ? <button type="button" role={multi ? "checkbox" : "radio"} aria-checked={!!on} onClick={onPick} className="block w-full text-left">{body}</button> : body}{extra}
    </div>
  );
}
export const Thumbs = ({ ids }: { ids: string[] }) => <div aria-hidden="true" className="mt-3 flex gap-1.5">{ids.slice(0, 6).map((i) => <span key={i} className="w-10"><Clip src={lookSrc(i)} /></span>)}</div>;
