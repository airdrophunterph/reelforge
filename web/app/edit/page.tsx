import { Suspense } from "react";
import Editor from "@/components/editor/Editor";
import Shell from "@/components/Shell";

export const metadata = { title: "Edit video" };
export default function Page() { return <Shell bare wide><Suspense><Editor /></Suspense></Shell>; }
