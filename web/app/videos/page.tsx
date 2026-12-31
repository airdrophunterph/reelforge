import { Suspense } from "react";
import Shell from "@/components/Shell";
import Videos from "@/components/Videos";

export const metadata = { title: "Videos" };
export default function Page() { return <Shell wide><Suspense><Videos /></Suspense></Shell>; }
