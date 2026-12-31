import Link from "next/link";

export const metadata = { title: "Page not found" };
export default function NotFound() {
  return <main className="mx-auto max-w-xl px-5 py-20"><h1 className="t-title">There is no page here</h1><p className="mt-3 text-soft">The address may be mistyped, or the video was deleted. Deleted videos wait in Recently deleted.</p><div className="mt-6 flex flex-wrap gap-2"><Link className="btn btn-ink" href="/create">Make a video</Link><Link className="btn" href="/videos">Your videos</Link></div></main>;
}
