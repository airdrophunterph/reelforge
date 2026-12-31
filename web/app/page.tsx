import type { Metadata } from "next";
import Landing from "@/components/Landing";

/** Visitors only: the program sends signed-in people from here to /create. */
export const metadata: Metadata = { title: { absolute: "Reelforge: type an idea, get a narrated video" } };
export default function Page() { return <Landing />; }
