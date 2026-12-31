import { Suspense } from "react";
import Analytics from "@/components/Analytics";
import Shell from "@/components/Shell";

export const metadata = { title: "Analytics" };
export default function Page() { return <Shell><Suspense><Analytics /></Suspense></Shell>; }
