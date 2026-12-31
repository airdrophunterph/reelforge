export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

type Listener = () => void;
const ended = new Set<Listener>();
/** Called when the server says the session is over, so one place can ask the person to sign in again. */
export const onSessionEnd = (f: Listener) => { ended.add(f); return () => { ended.delete(f); }; };

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; quiet401?: boolean; signal?: AbortSignal } = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch("/api" + path, {
      method: opts.method ?? (opts.body ? "POST" : "GET"), headers: opts.body ? { "content-type": "application/json" } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: "same-origin", signal: opts.signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError(typeof navigator !== "undefined" && !navigator.onLine ? "You are offline. Reconnect, then try again." : "Reelforge did not answer. Check that it is running, then try again.", 0);
  }
  const txt = await r.text();
  let j: { error?: string; failed?: number } = {};
  try { j = txt ? JSON.parse(txt) : {}; } catch { /* a proxy error page, handled below */ }
  if (!r.ok) {
    if (r.status === 503) dispatchEvent(new Event("rf-away"));
    if (r.status === 401 && !opts.quiet401) ended.forEach((f) => f());
    throw new ApiError(j.error || "Reelforge did not answer. Check that it is running, then try again.", r.status);
  }
  if (j?.error && j.failed) throw new ApiError(j.error, j.failed); // a long answer had already started when it failed
  return j as T;
}

export const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");
export const fileUrl = (p: string, download = false) => `/api/files/${p}${download ? "?download=1" : ""}`;
