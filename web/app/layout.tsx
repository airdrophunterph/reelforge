import type { Metadata, Viewport } from "next";
import { Schibsted_Grotesk } from "next/font/google";
import "./globals.css";

const face = Schibsted_Grotesk({ subsets: ["latin", "latin-ext"], variable: "--font-face", weight: "variable" });
export const metadata: Metadata = { title: { default: "Reelforge", template: "%s | Reelforge" }, description: "Type an idea and get a narrated, animated video, made on your own computer." };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", interactiveWidget: "resizes-content", themeColor: [{ media: "(prefers-color-scheme: light)", color: "#ececea" }, { media: "(prefers-color-scheme: dark)", color: "#161616" }] };

/** Runs before the first paint so the page never flashes the wrong theme. */
const theme = `try{var t=localStorage.getItem("rf-theme");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=t}catch(e){}`;

export default function Root({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={face.variable} suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: theme }} /></head><body>{children}</body></html>;
}
