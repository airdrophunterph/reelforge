import { Suspense } from "react";
import Series from "@/components/Series";
import Shell from "@/components/Shell";

export const metadata = { title: "Series" };
export default function Page() { return <Shell><Suspense><Series /></Suspense></Shell>; }
