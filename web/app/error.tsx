"use client";
/** Last resort if a screen crashes: say it plainly and offer the way back. */
export default function Broken({ reset }: { error: Error; reset: () => void }) {
  return <main className="mx-auto max-w-xl px-5 py-20" role="alert"><h1 className="t-title">This screen stopped working</h1><p className="mt-3 text-soft">Your saved work is safe. Try the screen again, or go back to your videos.</p><div className="mt-6 flex flex-wrap gap-2"><button className="btn btn-ink" onClick={reset}>Try again</button><a className="btn" href="/videos">Your videos</a></div></main>;
}
