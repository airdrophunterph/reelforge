// Turns a Studio timeline into the finished picture and sound. It reads the same timeline.ts and draw.ts as the preview.
//   node compose.mjs <config.json>   {kit, studio, order, subs, w, h, scenes, media, cache, work}
// The video is made in short pieces. A piece where the scene shows as it is, with nothing moving over it, is copied by
// ffmpeg with one picture laid on top; the others are drawn frame by frame. Every piece is kept by what is in it, so
// after an edit only the changed pieces are made again. Prints one line of JSON at the end.
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const cfg = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')); const { w: W, h: H } = cfg;
const CORE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../web/components/editor/studio'); const src = (f) => fs.readFileSync(path.join(CORE, f), 'utf8');
const T = await import(pathToFileURL(path.join(CORE, 'timeline.ts'))), D = await import(pathToFileURL(path.join(CORE, 'draw.ts'))); const { FPS } = T; const RATE = 48000, VERSION = 1;
const sha = (x) => createHash('sha1').update(x).digest('hex').slice(0, 24); const code = sha(src('timeline.ts') + src('draw.ts') + VERSION);
const tell = (stage, p) => { fs.writeFileSync(path.join(cfg.work, 'progress.part'), JSON.stringify({ stage, p })); fs.renameSync(path.join(cfg.work, 'progress.part'), path.join(cfg.work, 'progress.json')); };
const children = new Set(); process.on('exit', () => children.forEach((c) => c.kill('SIGKILL')));
const ff = (args, stdio) => { const p = spawn('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args.map(String)], { stdio }); children.add(p); let err = ''; p.stderr.on('data', (d) => { err += d; }); p.done = new Promise((ok, no) => { p.on('error', no); p.on('close', (c) => { children.delete(p); c ? no(new Error('ffmpeg: ' + err.slice(-500))) : ok(); }); }); p.done.catch(() => {}); return p; };

const assets = { w: W, h: H, scenes: cfg.scenes }; const old = cfg.studio; const tl = old?.v === 2 ? T.fit(old, cfg.order, assets) : T.upgrade(old, cfg.order, assets); const subs = cfg.subs; const captions = T.captionsOf(tl, assets); const what = { tl, subs, assets, captions };
const total = Math.round(T.length(tl) * FPS); if (!total) throw new Error('The timeline is empty.');
const fileOf = (i) => { const f = i.kind === 'scene' ? cfg.scenes[i.src]?.file : cfg.media[i.src]; if (!f) throw new Error('A file on the timeline is missing. Import it again, or remove its clip.'); return f; };
const line = T.main(tl); const shown = (id) => { const t = tl.tracks.find((x) => x.id === id); return t && !t.hidden && t.kind !== 'audio'; };

// ---- picture
const cut = (t) => Math.min(total, Math.max(0, Math.ceil(t * FPS - 1e-3))); const at = new Set([0, total]); const mark = (...l) => l.forEach((t) => at.add(cut(t)));
for (const i of tl.items) if (shown(i.track)) { mark(i.at, T.end(i)); if (i.trans) mark(i.at + i.trans.dur); if (i.fadeIn) mark(i.at + i.fadeIn); if (i.fadeOut) mark(T.end(i) - i.fadeOut); if (i.text && i.text.anim !== 'none' && i.text.anim !== 'type') mark(i.at + 0.36); }
if (subs.style !== 'none') for (const c of captions) mark(c.a, c.b);
for (const m of tl.marks) if (m.show) { const s = T.markSpan(tl, m); if (s) mark(...s); }
const cuts = [...at].sort((a, b) => a - b); const pieces = []; const mainHidden = tl.tracks.find((t) => t.kind === 'main').hidden;
for (let n = 0; n + 1 < cuts.length; n++) {
  const a = cuts[n], b = cuts[n + 1]; const m = line.find((i) => T.active(i, a / FPS)); const flat = !mainHidden && D.plain(m, a / FPS) && D.still(what, a / FPS, b / FPS); const step = flat ? 300 : 90; const last = pieces.at(-1);
  if (!flat && last && !last.flat && b - last.a <= step) { last.b = b; continue; } for (let x = a; x < b; x += step) pieces.push({ a: x, b: Math.min(b, x + step), flat, m });
}
const near = (i, a, b) => shown(i.track) && i.at < b / FPS && T.end(i) > a / FPS;
for (const p of pieces) {
  const t0 = p.a / FPS; const rel = ({ id, at: t, ...i }) => ({ ...i, id: 0, at: Math.round((t - t0) * 1e4), file: i.kind === 'text' ? 0 : path.basename(fileOf(i)) });
  p.items = tl.items.filter((i) => near(i, p.a, p.b)); p.before = p.items.filter((i) => i.trans && t0 < i.at + i.trans.dur && line.indexOf(i) > 0).map((i) => line[line.indexOf(i) - 1]);
  const marks = tl.marks.filter((m) => m.show).map((m) => [T.markSpan(tl, m), m]).filter(([s]) => s && s[0] < p.b / FPS && s[1] > t0).map(([s, m]) => [Math.round((s[0] - t0) * 1e4), Math.round((s[1] - t0) * 1e4), m.kind, m.x, m.y, m.w, m.h, m.points]);
  p.key = sha(JSON.stringify([code, W, H, p.b - p.a, p.flat, tl.tracks.map((t) => [t.kind, !!t.hidden]), p.items.map((i) => [tl.tracks.findIndex((t) => t.id === i.track), rel(i)]), p.before.map(rel), subs, captions.filter((c) => c.a < p.b / FPS && c.b > t0).map((c) => [c.text, Math.round((c.a - t0) * 1e4), Math.round((c.b - t0) * 1e4)]), marks]));
  p.out = path.join(cfg.cache, `seg-${p.key}.mp4`);
}
const ENC = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', FPS, '-video_track_timescale', 15360, '-an'];
const COLOR = 'out_color_matrix=bt601';

// the page that draws: no network, no files, only this program's own drawing code
let browser; // started once, by the first piece that needs drawing
async function page() {
  browser ??= (() => { const { chromium } = createRequire(path.join(cfg.kit, 'package.json'))('playwright'); return chromium.launch({ chromiumSandbox: true, args: ['--use-angle=' + (process.env.REELFORGE_GL || (process.platform === 'darwin' ? 'metal' : 'default')), '--enable-gpu', '--ignore-gpu-blocklist', '--host-resolver-rules=MAP * ~NOTFOUND'] }); })();
  const HOST = 'http://studio.invalid/'; const cx = await (await browser).newContext({ viewport: { width: 200, height: 200 }, serviceWorkers: 'block' }); const p = await cx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const js = { '/timeline.ts': src('timeline.ts'), '/draw.ts': src('draw.ts') }; const main = `
import * as D from './draw.ts'; const C = window.__c; const cv = document.createElement('canvas'); cv.width = C.W; cv.height = C.H; const g = cv.getContext('2d', { willReadFrequently: true }); const pics = new Map();
const bytes = (s) => { const b = atob(s), a = new Uint8Array(b.length); for (let i = 0; i < a.length; i++) a[i] = b.charCodeAt(i); return a; };
window.__load = async (l, drop) => { for (const k of drop) { pics.get(k)?.src.close(); pics.delete(k); } await Promise.all(l.map(async ([k, s, type]) => { const b = await createImageBitmap(new Blob([bytes(s)], { type })); pics.get(k)?.src.close(); pics.set(k, { src: b, w: b.width, h: b.height }); })); };
window.__draw = async (t, part, type) => { D.paint(g, C.W, C.H, C.what, t, (i, s, held) => pics.get((held ? 'held:' : '') + i.id) ?? null, { part }); const b = await new Promise((r) => cv.toBlob(r, type, .95)); return await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result.slice(f.result.indexOf(',') + 1)); f.readAsDataURL(b); }); };
window.__ready = true;`;
  const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' ${HOST.slice(0, -1)}; img-src blob: data:"><script>window.__c=${JSON.stringify({ W, H, what }).replace(/</g, '\\u003c')}</script><script type="module" src="main.js"></script>`;
  await cx.route('**/*', (r) => { const f = new URL(r.request().url()).pathname; const send = (body, contentType) => r.fulfill({ body, contentType }); if (f === '/') return send(html, 'text/html'); if (f === '/main.js') return send(main, 'text/javascript'); if (js[f]) return send(stripTypeScriptTypes(js[f]), 'text/javascript'); return r.abort(); });
  await p.goto(HOST); await p.waitForFunction(() => window.__ready, null, { timeout: 20000 }).catch(() => { throw new Error(errs[0] || 'The drawing page did not start.'); }); return p;
}
/** One JPEG after another from a stretch of video. The last one repeats when the material ends early. */
function frames(file, from, speed, count) {
  const p = ff(['-ss', Math.max(0, from - 0.004).toFixed(4), '-i', file, '-an', '-vf', `setpts=(PTS-STARTPTS)/${speed},fps=${FPS},scale='min(iw,${Math.max(W, H) * 2})':-2:${COLOR}:out_range=pc,format=yuvj420p`, '-frames:v', count, '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '2', '-'], ['ignore', 'pipe', 'pipe']);
  let buf = Buffer.alloc(0), last = null, ended = false; const got = []; let wake = () => {}; const it = p.stdout;
  it.on('data', (d) => { buf = buf.length ? Buffer.concat([buf, d]) : d; for (;;) { const e = buf.indexOf(Buffer.from([0xff, 0xd9])); if (e < 0) break; got.push(buf.subarray(0, e + 2)); buf = buf.subarray(e + 2); } if (got.length > 20) it.pause(); wake(); }); it.on('close', () => { ended = true; wake(); }); p.done.catch(() => { ended = true; wake(); });
  return { async next() { while (!got.length && !ended) await new Promise((r) => { wake = r; }); if (got.length) last = got.shift(); if (got.length < 6) it.resume(); if (!last) { await p.done; throw new Error('No picture could be read from ' + path.basename(file)); } return last; }, stop() { p.kill('SIGKILL'); } };
}
const type = (f) => ({ '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' })[path.extname(f)] ?? 'image/jpeg';
async function make(p, pg) {
  const part = p.out + `.${process.pid}.part.mp4`, n = p.b - p.a, t0 = p.a / FPS; const load = [], held = new Set(), stills = new Set();
  const still_ = async (i) => { load.push([i.id, fs.readFileSync(fileOf(i)).toString('base64'), type(fileOf(i))]); stills.add(i.id); };
  if (p.flat) {
    for (const i of p.items) if (i.kind === 'image') await still_(i);
    const over = p.items.some((i) => i !== p.m && i.track !== p.m.track) || (subs.style !== 'none' && captions.some((c) => c.a <= t0 + 1e-6 && c.b > t0)) || tl.marks.some((m) => m.show); let png;
    if (over) { await pg.evaluate(([l]) => window.__load(l, []), [load]); png = part + '.png'; fs.writeFileSync(png, Buffer.from(await pg.evaluate((t) => window.__draw(t, 'over', 'image/png'), t0), 'base64')); await pg.evaluate(([d]) => window.__load([], d), [[...stills]]); }
    const from = Math.max(0, T.sourceAt(p.m, t0) - 0.004).toFixed(4);
    await ff(['-ss', from, '-i', fileOf(p.m), ...(png ? ['-i', png] : []), '-filter_complex', `[0:v]setpts=(PTS-STARTPTS)/${p.m.speed},fps=${FPS},tpad=stop_mode=clone:stop_duration=2,scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=bicubic:${COLOR}:out_range=tv,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[v]` + (png ? `;[1:v]scale=${COLOR}:out_range=tv,format=yuva420p[o];[v][o]overlay=0:0[x]` : ''), '-map', png ? '[x]' : '[v]', '-frames:v', n, ...ENC, part], ['ignore', 'ignore', 'pipe']).done; if (png) fs.unlinkSync(png);
  } else {
    const reads = new Map();
    for (const i of p.items) { if (i.kind === 'image') await still_(i); else if (i.kind === 'scene' || i.kind === 'video') { const a = Math.max(p.a, cut(i.at)); reads.set(i.id, { a, b: Math.min(p.b, cut(T.end(i))), r: frames(fileOf(i), T.sourceAt(i, a / FPS), i.speed, Math.min(p.b, cut(T.end(i))) - a + 1) }); } }
    for (const i of p.before) { if (held.has(i.id)) continue; held.add(i.id); if (i.kind === 'image') load.push(['held:' + i.id, fs.readFileSync(fileOf(i)).toString('base64'), type(fileOf(i))]); else { const r = frames(fileOf(i), T.sourceAt(i, T.end(i) - 1 / FPS), 1, 1); load.push(['held:' + i.id, (await r.next()).toString('base64'), 'image/jpeg']); r.stop(); } }
    await pg.evaluate(([l]) => window.__load(l, []), [load]);
    const enc = ff(['-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', FPS, '-i', '-', '-vf', `scale=in_range=pc:out_range=tv,format=yuv420p`, ...ENC, part], ['pipe', 'ignore', 'pipe']); enc.stdin.on('error', () => {});
    try {
      for (let k = p.a; k < p.b; k++) { const l = []; for (const [id, r] of reads) if (k >= r.a && k < r.b) l.push([id, (await r.r.next()).toString('base64'), 'image/jpeg']); const jpg = await pg.evaluate(async ([list, t]) => { await window.__load(list, []); return window.__draw(t, undefined, 'image/jpeg'); }, [l, k / FPS]); if (!enc.stdin.write(Buffer.from(jpg, 'base64'))) await new Promise((r) => { enc.stdin.once('drain', r); enc.once('close', r); }); made++; }
      enc.stdin.end(); await enc.done;
    } finally { for (const r of reads.values()) r.r.stop(); await pg.evaluate(([d]) => window.__load([], d), [[...reads.keys(), ...stills, ...[...held].map((x) => 'held:' + x)]]); }
  }
  fs.renameSync(part, p.out);
}
let made = 0; const todo = pieces.filter((p, n) => !fs.existsSync(p.out) && pieces.findIndex((x) => x.key === p.key) === n); const now = new Date(); for (const p of pieces) if (fs.existsSync(p.out)) fs.utimesSync(p.out, now, now);
const all = todo.reduce((n, p) => n + (p.b - p.a) * (p.flat ? 0.15 : 1), 0) || 1; let done = 0; const queue = [...todo].sort((a, b) => (b.b - b.a) - (a.b - a.a)); let failed;
try {
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => { const pg = await page(); while (queue.length && !failed) { const p = queue.shift(); try { await make(p, pg); } catch (e) { failed = e; } done += (p.b - p.a) * (p.flat ? 0.15 : 1); tell('Putting your edits together', 0.9 * done / all); } }));
} finally { await (await browser)?.close(); }
if (failed) throw failed;

// ---- sound: every clip is added at its place into one long file, with the same loudness curve the preview uses
tell('Mixing the sound', 0.92); const raw = path.join(cfg.work, 'mix.f32'), samples = Math.round((total / FPS) * RATE); const fd = fs.openSync(raw, 'w+'); fs.ftruncateSync(fd, samples * 8); const talk = T.talkOf(tl, assets); let loud = false;
const next = (i) => tl.items.find((x) => x !== i && x.src === i.src && x.speed === i.speed && Math.abs(x.at - T.end(i)) < 1e-3 && Math.abs(x.in - (i.in + i.dur * i.speed)) < 0.02);
for (const i of tl.items) {
  if (!T.hasSound(tl, i) || tl.tracks.find((t) => t.id === i.track)?.muted || (!i.volume && !i.keys)) continue; if (i.at * FPS >= total) continue;
  const tempo = []; let s = i.speed; while (s > 2) { tempo.push('atempo=2'); s /= 2; } while (s < 0.5) { tempo.push('atempo=0.5'); s /= 0.5; } tempo.push('atempo=' + s); const len = Math.min(i.dur, total / FPS - i.at);
  const p = ff([...(i.loop ? ['-stream_loop', '-1', '-i', fileOf(i)] : ['-ss', i.in.toFixed(4), '-i', fileOf(i)]), '-vn', '-af', (i.loop ? `atrim=start=${i.in},asetpts=PTS-STARTPTS,` : '') + (i.speed === 1 ? '' : tempo.join(',') + ',') + `aresample=${RATE}`, '-ac', '2', '-ar', RATE, '-t', len, '-f', 'f32le', '-'], ['ignore', 'pipe', 'pipe']);
  let pos = Math.round(i.at * RATE), n = 0, rest = Buffer.alloc(0); const count = Math.round(len * RATE); const joined = next(i), before = tl.items.some((x) => next(x) === i); let g0 = 0, g1 = 0, gk = -1;
  for await (const d of p.stdout) {
    const b = rest.length ? Buffer.concat([rest, d]) : d; const f = Math.min(Math.floor(b.length / 8), samples - pos, count - n); rest = b.subarray(Math.floor(b.length / 8) * 8); if (f <= 0) continue; const mix = Buffer.alloc(f * 8); fs.readSync(fd, mix, 0, mix.length, pos * 8); loud = true;
    for (let k = 0; k < f; k++) { const x = n + k, c = Math.floor(x / 480); if (c !== gk) { const g = (z) => T.gainAt(tl, i, Math.min(T.end(i) - 1e-3, i.at + (z * 480) / RATE), talk); g0 = c === gk + 1 && gk >= 0 ? g1 : g(c); g1 = g(c + 1); gk = c; } let g = g0 + (g1 - g0) * ((x % 480) / 480); if (!before && x < 144) g *= x / 144; if (!joined && count - x < 144) g *= (count - x) / 144; for (const o of [k * 8, k * 8 + 4]) mix.writeFloatLE(mix.readFloatLE(o) + b.readFloatLE(o) * g, o); }
    fs.writeSync(fd, mix, 0, mix.length, pos * 8); pos += f; n += f;
  }
  await p.done;
}
fs.closeSync(fd);
fs.writeFileSync(path.join(cfg.work, 'list.txt'), pieces.map((p) => `file '${p.out.split(path.sep).join('/').replace(/'/g, "'\\''")}'\n`).join(''));
process.stdout.write(JSON.stringify({ ok: true, seconds: total / FPS, pieces: pieces.length, made: todo.length, drawn: made, captions: subs.style === 'none' ? [] : captions.filter((c) => c.text).map((c) => [c.text, c.a, c.b]), mix: raw, loud }) + '\n');
