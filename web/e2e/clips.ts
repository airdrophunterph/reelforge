import type { Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const HOME = path.resolve(import.meta.dirname, "../../tests/.stack"); const DIR = path.join(HOME, "webm");
/** The browser used for tests cannot play H.264, which every real one can. This gives it the same clips in a form it knows. */
export async function playable(page: Page) {
  fs.mkdirSync(DIR, { recursive: true });
  await page.route(/\/api\/files\/.*\.(mp4|m4a)$/, async (route) => {
    const src = path.join(HOME, "local", decodeURIComponent(new URL(route.request().url()).pathname).replace("/api/files/", "")); if (!fs.existsSync(src)) return route.continue(); const out = path.join(DIR, createHash("sha1").update("2" + src + fs.statSync(src).mtimeMs).digest("hex") + ".webm");
    if (!fs.existsSync(out)) { const tmp = out + process.pid + Math.random() + ".webm"; await promisify(execFile)("ffmpeg", ["-v", "error", "-y", "-i", src, "-vf", "scale=360:-2", "-c:v", "libvpx", "-threads", "1", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "1500k", "-g", "15", "-c:a", "libopus", tmp]); fs.renameSync(tmp, out); }
    const all = fs.readFileSync(out); const m = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? ""); const a = m ? +m[1] : 0, b = m?.[2] ? +m[2] : all.length - 1; await route.fulfill({ status: m ? 206 : 200, headers: { "content-type": "video/webm", "accept-ranges": "bytes", ...(m ? { "content-range": `bytes ${a}-${b}/${all.length}` } : {}) }, body: all.subarray(a, b + 1) });
  });
}
