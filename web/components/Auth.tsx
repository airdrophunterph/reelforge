"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useRef, useState } from "react";
import { api, ApiError, message } from "@/lib/api";
import { Clip } from "./Look";
import { Mark } from "./Shell";
import { Button, Input, Notice } from "./ui";

type Mode = "login" | "register" | "forgot" | "reset";
const T: Record<Mode, { h: string; go: string; p?: string }> = {
  login: { h: "Sign in", go: "Sign in" }, register: { h: "Create your account", go: "Create account", p: "Your videos and settings stay with it." },
  forgot: { h: "Reset your password", go: "Make a reset link", p: "Enter the email you signed up with." }, reset: { h: "Choose a new password", go: "Save password", p: "You will be signed out everywhere else." },
};
/** Only paths inside the app: a link from elsewhere must not send someone off after they sign in. */
export const safeNext = (n: string | null) => (n && /^\/(?![/\\])/.test(n) ? n : "/create");

function Form({ mode }: { mode: Mode }) {
  const router = useRouter(); const q = useSearchParams(); const [f, setF] = useState({ email: "", password: "", name: "" });
  const [errs, setErrs] = useState<{ email?: string; password?: string; form?: string }>({}); const [sent, setSent] = useState(false); const [busy, setBusy] = useState(false); const [show, setShow] = useState(false); const form = useRef<HTMLFormElement>(null);
  const t = T[mode]; const isNew = mode === "register" || mode === "reset"; const token = q.get("token");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return;
    const x: typeof errs = {};
    if (mode !== "reset" && !/^\S+@\S+\.\S+$/.test(f.email.trim())) x.email = "Enter a full email address, like ana@example.com.";
    if (mode !== "forgot" && !f.password) x.password = "Enter your password."; else if (isNew && f.password.length < 8) x.password = "Use at least 8 characters.";
    setErrs(x); if (x.email || x.password) { form.current?.querySelector<HTMLInputElement>(`[name=${x.email ? "email" : "password"}]`)?.focus(); return; }
    setBusy(true);
    try {
      if (mode === "forgot") { await api("/auth/forgot", { body: { email: f.email }, quiet401: true }); setSent(true); setBusy(false); }
      else if (mode === "reset") { await api("/auth/reset", { body: { token, password: f.password }, quiet401: true }); router.push("/login?reset=1"); }
      else { await api(`/auth/${mode}`, { body: f, quiet401: true }); router.push(mode === "register" ? "/welcome" : safeNext(q.get("next"))); router.refresh(); }
    } catch (e2) { setErrs(e2 instanceof ApiError && e2.status === 409 ? { email: e2.message } : { form: message(e2) }); setBusy(false); }
  };
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
      <main className="flex flex-col px-5 py-6 md:px-12 lg:px-16"><Link href="/" className="flex w-fit items-center gap-2.5 text-[17px] font-semibold tracking-tight" translate="no"><Mark size={26} />Reelforge</Link>
        <div className="flex flex-1 items-center py-10"><div className="w-full max-w-[400px] md:mx-auto lg:mx-0">
          <h1 className="t-title">{sent ? "Your link is ready" : t.h}</h1>
          {sent ? <div className="mt-4 space-y-5"><p className="text-soft">If <b className="text-ink">{f.email}</b> has an account, a reset link was made. It works for one hour.</p><p className="text-soft">Reelforge does not send email. The link is written in the file <code className="font-mono text-[13px]">run/reelforge.log</code> on the computer that runs it, on the line that starts with PASSWORD RESET LINK.</p><Link className="btn" href="/login">Back to sign in</Link></div>
            : mode === "reset" && !token ? <div className="mt-4 space-y-5"><p className="text-soft">This page needs the full link, including the part after “token”.</p><Link className="btn" href="/forgot">Make a new link</Link></div>
            : <form ref={form} onSubmit={submit} noValidate className="mt-3 space-y-5">
              {t.p && <p className="text-soft">{t.p}</p>}{mode === "login" && q.get("reset") && <Notice kind="good" title="Password changed">Sign in with the new one.</Notice>}
              {mode === "register" && <Input label="Name" hint="Optional" name="name" autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}
              {mode !== "reset" && <Input label="Email" name="email" type="email" inputMode="email" autoComplete="username" spellCheck={false} autoCapitalize="none" value={f.email} error={errs.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}
              {mode !== "forgot" && <div><div className="relative"><Input label={mode === "reset" ? "New password" : "Password"} name="password" type={show ? "text" : "password"} autoComplete={isNew ? "new-password" : "current-password"} className="pr-20" value={f.password} error={errs.password} hint={isNew ? "8 characters or more" : undefined} onChange={(e) => setF({ ...f, password: e.target.value })} />
                <button type="button" aria-pressed={show} onClick={() => setShow(!show)} className="absolute top-[29px] right-1 min-h-[calc(var(--tap)-2px)] px-3 text-[15px] font-medium underline underline-offset-4">{show ? "Hide" : "Show"}<span className="sr-only"> password</span></button></div></div>}
              {errs.form && <Notice kind="bad" title={errs.form} />}
              <Button look="mark" big type="submit" busy={busy} className="w-full">{t.go}</Button>
              <p className="flex flex-wrap justify-between gap-3 text-[15px]">{mode === "login" ? <><span>New here? <Link className="link font-semibold" href="/register">Create an account</Link></span><Link className="link" href="/forgot">Forgot password</Link></> : <span>{mode === "register" ? "Have an account? " : ""}<Link className="link font-semibold" href="/login">Sign in</Link></span>}</p>
            </form>}
        </div></div></main>
      <div aria-hidden="true" className="relative hidden overflow-hidden bg-well lg:block"><div className="absolute inset-0 grid grid-cols-2 gap-3 p-3">{["kurzgesagt", "dan-koe", "vox", "low-poly"].map((id, i) => <Clip key={id} src={`/media/${id}.mp4`} poster={`/media/${id}.jpg`} play={i === 0} className="h-full" />)}</div></div>
    </div>
  );
}
export default function Auth({ mode }: { mode: Mode }) { return <Suspense><Form mode={mode} /></Suspense>; }
