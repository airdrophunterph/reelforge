"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Pace } from "@/lib/story";

/** How fast scenes really get made on this computer, for the estimates. Null until known. */
export function usePace() {
  const [p, setP] = useState<Pace | null>(null);
  useEffect(() => { let live = true; void api<Pace>("/pace").then((x) => { if (live) setP(x); }).catch(() => {}); return () => { live = false; }; }, []);
  return p;
}
