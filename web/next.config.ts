import type { NextConfig } from "next";

const dev = process.env.NODE_ENV === "development";
const api = process.env.API_URL || "http://127.0.0.1:3100";
/** The build is plain files that get packed into the Reelforge program. `next dev` talks to a running copy instead. */
const config: NextConfig = dev ? { rewrites: async () => [{ source: "/api/:path*", destination: `${api}/api/:path*` }] } : { output: "export" };
export default config;
