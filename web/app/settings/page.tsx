import { Suspense } from "react";
import Settings from "@/components/Settings";
import Shell from "@/components/Shell";

export const metadata = { title: "Settings" };
export default function Page() { return <Shell><Suspense><Settings /></Suspense></Shell>; }
