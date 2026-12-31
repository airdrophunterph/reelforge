"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, message } from "@/lib/api";
import { sells, tongue, VOICES } from "@/lib/catalog";
import type { Audio, VoiceList } from "@/lib/types";
import { useApp } from "./App";
import { useComputer } from "./useComputer";
import { useSpeak } from "./useSpeak";
import { Button, Notice, Range, Select } from "./ui";

const SAMPLES: Record<string, string> = { Taglish: "Alam mo, every good story starts with one honest question. Kaya makinig ka muna sa akin.", Filipino: "Ang bawat magandang kuwento ay nagsisimula sa isang tapat na tanong. Makinig ka muna sa akin." };
export const SAMPLE = "Here is a small secret. Every good story starts with one honest question.";

/** Voice choice with a listen button. Used in setup, in the script, and for the defaults in Settings. */
export default function VoiceFields({ value, onChange, language, simple, type }: { value: Audio; onChange: (a: Audio) => void; language?: string; simple?: boolean; type?: string }) {
  const { conns, toast } = useApp(); const [loaded, setLoaded] = useState<{ for: string; list?: VoiceList; err?: string } | null>(null);
  const s = useSpeak(useCallback((m: string) => toast(m, { bad: true }), [toast]));
  const p = value.provider; const pc = useComputer(); const caps = pc?.caps; const local = p.startsWith("omnivoice"); const lang = tongue(language); const fil = lang === "Filipino" || lang === "Taglish"; const earns = local && sells(type); const auto = value.mode === "auto" && !value.picked && fil && !local && !!caps?.filipino && !sells(type); const eleven = !!conns?.some((c) => c.provider === "elevenlabs");
  useEffect(() => { let live = true; api<VoiceList>(`/voices?provider=${p}`).then((list) => live && setLoaded({ for: p, list }), (e) => live && setLoaded({ for: p, err: message(e) })); return () => { live = false; }; }, [p]);
  const now = loaded?.for === p ? loaded : null; const list = now?.list; const cap = list?.capabilities;
  useEffect(() => { if (list?.voices.length && !value.voice) onChange({ ...value, voice: list.voices[0].id }); }, [list, value, onChange]);
  const foreign = language && language !== "English" && p === "kokoro" && !auto;
  return (
    <div className="space-y-4">
      {(!simple || eleven || caps?.filipino) && <Select label="Voice service" value={p} onChange={(e) => { s.stop(); onChange({ ...value, provider: e.target.value, voice: "" }); }} options={[["omnivoice-fil", `${VOICES["omnivoice-fil"].name} (free, non-commercial)`, !caps?.filipino && p !== "omnivoice-fil"], ["omnivoice", `${VOICES.omnivoice.name} (free, non-commercial)`, !caps?.omni && p !== "omnivoice"], ["kokoro", `${VOICES.kokoro.name}, English (free)`], ["elevenlabs", eleven ? VOICES.elevenlabs.name : "ElevenLabs (add a key in Settings)", !eleven]]} />}
      <div className="flex items-end gap-2">
        <Select wrap="min-w-0 flex-1" label="Voice" value={value.voice} disabled={!list?.voices.length} onChange={(e) => onChange({ ...value, voice: e.target.value })} options={list ? list.voices.map((v) => [v.id, v.own ? `${v.name} (yours)` : v.name] as const) : [[value.voice, "Loading voices…"]]} />
        <Button icon={s.on ? "stop" : "play"} busy={!!s.busy} disabled={!value.voice} onClick={() => (s.on ? s.stop() : void s.speak("sample", value, SAMPLES[lang] ?? SAMPLE, "conversational", 0, language))}>{s.on ? "Stop" : "Listen"}</Button>
      </div>
      {!simple && <><Range label="Speed" value={value.speed} min={0.7} max={1.3} step={0.05} show={value.speed === 1 ? "Normal" : `${value.speed.toFixed(2)}×`} onChange={(speed) => onChange({ ...value, speed })} />
        <Range label="Extra pause between sentences" value={value.pause} min={0} max={1} step={0.05} show={value.pause ? `${value.pause.toFixed(2)} s` : "None"} onChange={(pause) => onChange({ ...value, pause })} /></>}
      {cap?.license && <Notice kind={earns ? "bad" : "warn"} title={earns ? "Not for a video that sells something" : "For non-commercial videos only"}>{earns ? "This is a promotional video, and the makers of this voice model do not allow that use. Choose ElevenLabs or Kokoro." : "The makers of this voice model do not allow its use in ads, client work or anything that earns money."}</Notice>}
      {now?.err && <Notice kind="bad" title="The voices did not load">{now.err}</Notice>}
      {list && !list.ready && <Notice title="This voice service is not ready">{list.note ?? "The voice files are missing on this computer. Run the voice setup from the README."}</Notice>}
      {auto && <Notice title="Auto Director uses the Filipino voices">When it directs this video, it gives the narrator and each character a Filipino voice of their own. Choose a service or a voice here yourself to keep that one.</Notice>}
      {foreign && <Notice title="Kokoro only speaks English well">It reads {language} with an English accent. {caps?.filipino && fil ? "The Filipino voices on this computer sound natural, for non-commercial videos." : eleven ? "Switch to ElevenLabs for a natural reading." : <>For a natural reading, <Link className="link" href="/settings?s=voice">add an ElevenLabs key</Link>.</>}</Notice>}
      {!simple && cap && <p className="t-small text-soft">{local ? "Runs on this computer, without the internet. Feelings come from recordings of the voice in that feeling, and every line is checked after it is recorded." : p === "kokoro" ? "Feelings change the speed and the pauses. Kokoro cannot change its tone." : "Feelings change how steady and expressive the voice is. Each new recording is billed per character; lines you did not change are reused."}</p>}
    </div>
  );
}
