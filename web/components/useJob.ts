"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { Job } from "@/lib/types";

export const active = (j?: { status: string } | null) => !!j && (j.status === "queued" || j.status === "running");

/** Follows a job live. If the live stream drops (sleep, restart, network), it asks again every few seconds instead of going quiet. */
export function useJob(id: string | null, onChange?: (j: Job, prev: Job | null) => void) {
  const [job, setJob] = useState<Job | null>(null); const cb = useRef(onChange); const last = useRef<Job | null>(null);
  useEffect(() => { cb.current = onChange; });
  useEffect(() => {
    if (!id) return;
    let live = true, es: EventSource | null = null, t: ReturnType<typeof setTimeout> | undefined;
    const got = (j: Job) => { if (!live) return; const prev = last.current?.id === j.id ? last.current : null; last.current = j; setJob(j); cb.current?.(j, prev); if (!active(j)) es?.close(); };
    const listen = () => { es = new EventSource(`/api/jobs/${id}/events`); es.onmessage = (m) => got(JSON.parse(m.data)); es.onerror = () => { es?.close(); again(); }; };
    const again = () => { if (!live) return; t = setTimeout(async () => { try { const j = await api<Job>(`/jobs/${id}`); got(j); if (live && active(j)) listen(); } catch { again(); } }, 3000); };
    listen();
    return () => { live = false; es?.close(); clearTimeout(t); };
  }, [id]);
  return id && job?.id === id ? job : null;
}
