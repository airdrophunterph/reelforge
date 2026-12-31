"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

type Stats = { cores?: number; cpuPercent?: number; gpuPercent?: number; gpuName?: string; ramPercent?: number; ramUsed?: number; ramTotal?: number; unavailable?: boolean };

/** Live CPU, GPU and memory of the computer that renders. */
export default function Load({ large }: { large?: boolean }) {
  const [s, setS] = useState<Stats | null>(null);
  useEffect(() => {
    let live = true; const tick = () => { if (document.visibilityState === "visible") void api<Stats>("/system/stats").then((x) => { if (live) setS(x); }).catch(() => {}); };
    tick(); const t = setInterval(tick, 2500); return () => { live = false; clearInterval(t); };
  }, []);
  const gb = (b = 0) => (b / 1e9).toFixed(1);
  if (s?.unavailable) return <p className="t-small text-soft">Your computer is not connected.</p>;
  const rows: [string, number | undefined, string][] = [["CPU", s?.cpuPercent, `${s?.cores ?? 0} cores`], ["GPU", s?.gpuPercent, s?.gpuName || "Not readable here"], ["Memory", s?.ramPercent, `${gb(s?.ramUsed)} of ${gb(s?.ramTotal)} GB`]];
  return (
    <section aria-label="Computer load" className={large ? "grid grid-cols-3 gap-x-5" : "space-y-2"}>{rows.map(([n, v, d]) => {
      const p = Math.min(100, Math.max(0, v ?? 0));
      return (
        <div key={n} title={d} className={large ? "" : "grid grid-cols-[56px_1fr_36px] items-center gap-2"}>
          <span className="t-small text-soft">{n}</span>{large && <span className="num float-right text-[13px] font-medium">{v === undefined ? "n/a" : `${p.toFixed(0)}%`}</span>}
          <span className={`block h-1 overflow-hidden bg-well ${large ? "mt-1" : ""}`}><span className="block h-full bg-ink transition-[width] duration-500" style={{ width: `${p}%` }} /></span>
          {!large && <span className="num t-small text-right">{v === undefined ? "n/a" : `${p.toFixed(0)}%`}</span>}
          {large && <span className="t-small mt-1 block text-soft">{p > 92 ? "Very busy" : d}</span>}
        </div>);
    })}</section>
  );
}
