"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Computer } from "@/lib/types";

/** The computer that does the work, and what it can do. Asks again every few seconds while nothing is connected. */
export function useComputer(every = 0) {
  const [c, setC] = useState<Computer | null>(null);
  const load = useCallback(() => api<Computer>("/computer").then(setC).catch(() => {}), []);
  const wait = every || (c && !c.connected ? 2000 : 0);
  useEffect(() => { void load(); if (!wait) return; const t = setInterval(() => void load(), wait); return () => clearInterval(t); }, [load, wait]);
  return c;
}
