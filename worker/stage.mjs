// Draws one scene that the AI wrote. The scene's code runs only inside Chromium's own sandbox, on a page that has no
// network, no files and no data except this scene: every request is answered here or refused.
//   node stage.mjs <config.json>   {kit, style, code, w, h, scale, dur, fps, cues, out?}
//   without `out` it only checks the scene; with `out` it draws every frame. Prints one line of JSON.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const cfg = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const { chromium } = createRequire(path.join(cfg.kit, 'package.json'))('playwright');
const THREE = path.join(cfg.kit, 'node_modules/three'); const HOST = 'http://scene.invalid/';
const FONTS = { Poppins: [['poppins-latin-400-normal', 400], ['poppins-latin-500-normal', 500], ['poppins-latin-600-normal', 600]], Inter: [['inter-500-normal', 500], ['inter-600-normal', 600], ['inter-700-normal', 700]], 'Archivo Black': [['archivo-black-400-normal', 400]], Montserrat: [['montserrat-latin-800-normal', 800]], Newsreader: [['Newsreader-500-normal', 500]], 'Pixelify Sans': [['PixelifySans-700-normal', 700]], 'JetBrains Mono': [['jetbrains-mono-latin-500-normal', 500]] };
const faces = Object.entries(FONTS).flatMap(([f, l]) => l.map(([file, w]) => `@font-face{font-family:'${f}';font-weight:${w};src:url(fonts/${file}.woff2) format('woff2')}`)).join('');
const CSP = "default-src 'none'; script-src 'unsafe-inline' http://scene.invalid; style-src 'unsafe-inline'; font-src http://scene.invalid; img-src data: blob:";

const HARNESS = `
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
const C = window.__cfg; const W = C.w, H = C.h, K = C.scale;
let seed = 7; const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
Math.random = rnd; Date.now = () => 0; performance.now = () => 0;
for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebSocket', 'WebTransport', 'EventSource', 'Worker', 'SharedWorker', 'open']) try { Object.defineProperty(window, k, { value: undefined }); } catch {}
const flat = document.createElement('canvas'); flat.width = Math.round(W * K); flat.height = Math.round(H * K); const ctx = flat.getContext('2d');
const all = document.createElement('canvas'); all.width = flat.width; all.height = flat.height; const mix = all.getContext('2d', { willReadFrequently: true });
let gl = null, shown = null; const texts = [];
const fill = ctx.fillText.bind(ctx);
ctx.fillText = (s, x, y, mw) => {
  const m = ctx.measureText(s), tr = ctx.getTransform(), size = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  if (String(s).trim().length > 1 && ctx.globalAlpha > .45) { const p = [[x - m.actualBoundingBoxLeft, y - m.actualBoundingBoxAscent], [x + m.actualBoundingBoxRight, y + m.actualBoundingBoxDescent]].map(([a, b]) => [(tr.a * a + tr.c * b + tr.e) / K, (tr.b * a + tr.d * b + tr.f) / K]);
    if (size > 0) texts.push({ s: String(s), x0: Math.min(p[0][0], p[1][0]), x1: Math.max(p[0][0], p[1][0]), y0: Math.min(p[0][1], p[1][1]), y1: Math.max(p[0][1], p[1][1]) }); }
  return mw === undefined ? fill(s, x, y) : fill(s, x, y, mw);
};
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = { linear: (x) => clamp(x), in: (x) => clamp(x) ** 3, out: (x) => 1 - (1 - clamp(x)) ** 3, inOut: (x) => { x = clamp(x); return x < .5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2; }, back: (x) => { x = clamp(x); return 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2; }, elastic: (x) => { x = clamp(x); return x === 0 || x === 1 ? x : 2 ** (-10 * x) * Math.sin((x * 10 - .75) * 2.0944) + 1; }, bounce: (x) => { x = clamp(x); const n = 7.5625, d = 2.75; return x < 1 / d ? n * x * x : x < 2 / d ? n * (x -= 1.5 / d) * x + .75 : x < 2.5 / d ? n * (x -= 2.25 / d) * x + .9375 : n * (x -= 2.625 / d) * x + .984375; } };
const S = {
  W, H, DUR: C.dur, cues: C.cues, THREE, addons: { RoundedBoxGeometry, RoomEnvironment, mergeGeometries }, ctx, rnd, clamp, ease,
  lerp: (a, b, k) => a + (b - a) * k, smooth: (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); },
  when: (word, i = 0) => { const k = (x) => x.toLowerCase().replace(/[^\\p{L}\\p{N}]/gu, ''), hits = []; for (const c of C.cues) { if (c.words) { for (const [x, a] of c.words) if (k(x) === k(word) || (k(word).length > 3 && k(x).startsWith(k(word)))) hits.push(a); continue; } const l = c.text.split(/\\s+/).filter(Boolean), all = l.reduce((n, x) => n + x.length + 1, 0); let at = 0; for (const x of l) { if (k(x) === k(word) || (k(word).length > 3 && k(x).startsWith(k(word)))) hits.push(c.start + (c.end - c.start) * at / all); at += x.length + 1; } } return hits[i] ?? hits[hits.length - 1] ?? C.dur * .35; },
  talk: (t, who) => { for (const c of C.cues) { if (!c.mouth || t < c.at || (who !== undefined && String(who).toLowerCase() !== String(c.who || '').toLowerCase())) continue; const x = (t - c.at) * 30, i = Math.floor(x); if (i < c.mouth.length) return c.mouth[i] + ((c.mouth[i + 1] ?? 0) - c.mouth[i]) * (x - i); } return 0; },
  seg: (t, a, b, e = ease.inOut) => e(clamp((t - a) / Math.max(1e-6, b - a))),
  canvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; },
  renderer: (o = {}) => { if (gl) return gl; const px = o.pixel || 1; gl = new THREE.WebGLRenderer({ antialias: px === 1, alpha: !!o.alpha, preserveDrawingBuffer: true, powerPreference: 'high-performance' }); gl.setPixelRatio(1); gl.setSize(Math.round(W * (px === 1 ? K : 1 / px)), Math.round(H * (px === 1 ? K : 1 / px)), false); gl.shadowMap.enabled = true; gl.shadowMap.type = THREE.PCFSoftShadowMap; gl.toneMapping = THREE.ACESFilmicToneMapping; gl.__px = px !== 1; const go = gl.render.bind(gl); gl.render = (sc, cam) => { if (!gl.getRenderTarget()) shown = [sc, cam]; return go(sc, cam); }; return gl; },
  text: (s, x, y, o = {}) => {
    const { size = 64, font = 'Poppins', weight = 600, color = '#fff', align = 'center', maxWidth = W * .84, line = 1.15, alpha = 1, stroke, strokeWidth = 0 } = o; ctx.save(); ctx.globalAlpha *= clamp(alpha); ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    let z = size, lines; for (;;) { ctx.font = weight + ' ' + z + "px '" + font + "'"; lines = []; let cur = ''; for (const w of String(s).split(/\\s+/)) { const n = cur ? cur + ' ' + w : w; if (cur && ctx.measureText(n).width > maxWidth) { lines.push(cur); cur = w; } else cur = n; } lines.push(cur); if (z <= 20 || lines.every((l) => ctx.measureText(l).width <= maxWidth)) break; z *= .92; }
    lines.forEach((l, i) => { const yy = y + (i - (lines.length - 1) / 2) * z * line; if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = strokeWidth || z * .16; ctx.strokeText(l, x, yy); } ctx.fillStyle = color; ctx.fillText(l, x, yy); }); ctx.restore(); return lines.length * z * line;
  },
};
let draw;
window.__start = async () => { await Promise.all([...document.fonts].map((f) => f.load())); const m = await import('./scene.js'); if (typeof m.default !== 'function') throw new Error('scene.js must export a default function scene(S) that returns draw(t)'); draw = await m.default(S); if (typeof draw !== 'function') throw new Error('scene(S) must return a function draw(t)'); };
const frame = (t) => { seed = 1234; texts.length = 0; ctx.reset(); ctx.setTransform(K, 0, 0, K, 0, 0); draw(Math.min(t, C.dur)); mix.imageSmoothingEnabled = !(gl && gl.__px); mix.fillStyle = '#000'; mix.fillRect(0, 0, all.width, all.height); if (gl) mix.drawImage(gl.domElement, 0, 0, all.width, all.height); mix.drawImage(flat, 0, 0); };
window.__jpg = async (t) => { frame(t); const b = await new Promise((r) => all.toBlob(r, 'image/jpeg', .94)); return await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result.slice(23)); f.readAsDataURL(b); }); };
const small = S.canvas(54, 96).getContext('2d', { willReadFrequently: true });
const look = (t) => { frame(t); small.drawImage(all, 0, 0, 54, 96); const d = small.getImageData(0, 0, 54, 96).data, o = new Float32Array(54 * 96 * 3); for (let i = 0, j = 0; i < d.length; i += 4) { o[j++] = d[i]; o[j++] = d[i + 1]; o[j++] = d[i + 2]; } return { px: o, texts: texts.map((x) => ({ ...x })) }; };
const diff = (a, b) => a.reduce((n, x, i) => n + Math.abs(x - b[i]), 0) / a.length; const dev = (a) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };
// The one shape that stands right in front of the camera now, and how much of the picture it hides. Distances are compared with the rest of what is seen.
const inFront = (t) => {
  shown = null; frame(t); if (!shown || !shown[1].isPerspectiveCamera) return null; const [sc, cam] = shown, ray = new THREE.Raycaster(), near = new Map(), far = []; ray.camera = cam; sc.updateMatrixWorld(); cam.updateMatrixWorld();
  const seen = (o) => { for (let x = o; x; x = x.parent) if (!x.visible) return false; const m = [].concat(o.material)[0]; return m && m.visible && !(m.transparent && m.opacity < .6) && m.side !== THREE.BackSide; }; let n = 0;
  for (let i = 0; i < 7; i++) for (let j = 0; j < 11; j++) { n++; ray.setFromCamera(new THREE.Vector2((i + .5) / 3.5 - 1, (j + .5) / 5.5 - 1), cam); const h = ray.intersectObject(sc, true).find((x) => x.object.isMesh && seen(x.object)); if (!h) continue; far.push(h.distance); const o = near.get(h.object) || near.set(h.object, []).get(h.object); o.push(h.distance); }
  let best = null; for (const [o, d] of near) { const rest = far.length - d.length; if (!best || d.length > best.n) best = { o, n: d.length, share: d.length / n, d: d.reduce((a, b) => a + b, 0) / d.length, rest }; }
  if (!best) return null; const others = [...near].filter(([o]) => o !== best.o).flatMap(([, d]) => d).sort((a, b) => a - b); best.ratio = others.length ? best.d / others[others.length >> 1] : 1; return best;
};
window.__check = () => {
  const at = [.04, .15, .3, .45, .6, .75, .9, .99].map((k) => k * C.dur), L = at.map(look), hard = [], soft = [], back = look(at[2]);
  if (Math.max(...L.map((x) => dev(x.px))) < 4) hard.push('The picture is blank or almost one flat colour at every moment.');
  else if (L.filter((x) => dev(x.px) < 3).length > 2) soft.push('The picture is empty for part of the scene. Something must be on screen from the first moment to the last.');
  const moves = L.slice(1).map((x, i) => diff(x.px, L[i].px)); if (Math.max(...moves) < .5) hard.push('Nothing moves. The scene must be clearly animated from start to end.'); else if (moves.filter((m) => m < .25).length >= 4) soft.push('Long stretches stand still. Keep something meaningful moving the whole time.');
  if (diff(back.px, L[2].px) > 1.2) hard.push('draw(t) gives a different picture when the same t is drawn again. It must depend only on t: no counters, no += between calls, no stored state.');
  const front = Array.from({ length: 12 }, (_, k) => (k + .5) / 12 * C.dur).filter((t) => { const b = inFront(t); return b && b.share >= .4 && b.ratio < .2; });
  if (front.length) soft.push('Something stands right in front of the camera and hides the picture at ' + front.map((t) => t.toFixed(1) + ' s').join(', ') + '. Move that object or the camera path, so that nothing comes that close to the lens.');
  const off = new Set(), low = new Set(), hit = new Set(), band = [H * .755, H * .9];
  L.forEach(({ texts: T }) => T.forEach((a, i) => {
    if ((a.x0 < -4 && a.x1 > W * .1) || (a.x1 > W + 4 && a.x0 < W * .9)) off.add(a.s); const cy = (a.y0 + a.y1) / 2; if (cy > band[0] && cy < band[1] && a.x1 > 0 && a.x0 < W) low.add(a.s);
    for (const b of T.slice(i + 1)) if (b.s !== a.s) { const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0); if (ox > 0 && oy > 0 && ox * oy > .35 * Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0))) hit.add(a.s + '” and “' + b.s); }
  }));
  const say = (s, f) => { if (s.size) soft.push(f([...s].slice(0, 4).map((x) => '“' + x.slice(0, 60) + '”').join(', '))); };
  say(off, (x) => 'This text runs off the side of the frame: ' + x + '.'); say(low, (x) => 'This text sits where the subtitles go (between 75% and 90% of the height): ' + x + '. Move it up.'); say(hit, (x) => 'These texts overlap: ' + x + '.');
  return { hard, soft };
};
`;
// Styles that come with their own engine offer it to the scene as modules: style/human.js, or style/stick.js (joined from classic scripts).
const styleFile = (f) => {
  const web = path.join(cfg.style, 'engine/template/web'), src = path.join(cfg.style, 'engine/src');
  if (f === 'stick.js' && fs.existsSync(web)) { const js = ['lib.js', 'chars.js', 'env.js'].map((x) => fs.readFileSync(path.join(web, x), 'utf8')).join('\n'); const names = new Set(); for (const m of js.matchAll(/^(?:function|const|let) +(\w+)/gm)) names.add(m[1]); return js + `\nexport { ${[...names].join(', ')} };`; }
  const p = path.join(src, f); return /^\w+\.js$/.test(f) && f !== 'main.js' && f !== 'shots.js' && fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
};
const page_ = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><style>${faces}</style><script>window.__cfg=${JSON.stringify({ w: cfg.w, h: cfg.h, scale: cfg.scale, dur: cfg.dur, cues: cfg.cues }).replace(/</g, '\\u003c')}</script><script type="importmap">{"imports":{"three":"${HOST}three/build/three.module.js","three/addons/":"${HOST}three/examples/jsm/","style/":"${HOST}style/"}}</script><script type="module" src="harness.js"></script>`;

const say = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const browser = await chromium.launch({ chromiumSandbox: true, args: ['--use-angle=' + (process.env.REELFORGE_GL || (process.platform === 'darwin' ? 'metal' : 'default')), '--enable-gpu', '--ignore-gpu-blocklist', '--host-resolver-rules=MAP * ~NOTFOUND', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--js-flags=--max-old-space-size=1500'] });
async function open() {
  const cx = await browser.newContext({ viewport: { width: 400, height: 400 }, serviceWorkers: 'block', acceptDownloads: false }); const p = await cx.newPage(); const errs = [];
  p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.dismiss()); cx.on('page', (x) => { if (x !== p) x.close(); });
  await cx.route('**/*', (r) => {
    const u = new URL(r.request().url()); const send = (body, contentType) => r.fulfill({ body, contentType, headers: { 'access-control-allow-origin': '*' } });
    if (u.origin + '/' !== HOST) return r.abort(); const f = decodeURIComponent(u.pathname);
    if (f === '/') return send(page_, 'text/html'); if (f === '/harness.js') return send(HARNESS, 'text/javascript'); if (f === '/scene.js') return send(cfg.code, 'text/javascript');
    if (f.startsWith('/style/')) { const js = styleFile(f.slice(7)); return js === null ? r.abort() : send(js, 'text/javascript'); }
    const m = /^\/(fonts|three)\/([\w./-]+)$/.exec(f); if (!m || f.includes('..')) return r.abort();
    const file = m[1] === 'fonts' ? path.join(cfg.kit, 'fonts', m[2]) : path.join(THREE, m[2]); if (!fs.existsSync(file)) return r.abort();
    return send(fs.readFileSync(file), m[1] === 'fonts' ? 'font/woff2' : 'text/javascript');
  });
  await p.goto(HOST); await p.waitForFunction(() => window.__start && window.__check, null, { timeout: 20000 });
  await p.evaluate(() => window.__start()); if (errs.length) throw new Error(errs[0]);
  return p;
}
const clean = (e) => String(e.message || e).replace(/^page\.evaluate: /, '').replace(/http:\/\/scene\.invalid\//g, '').split('\n').filter((l) => !/UtilityScript|eval at|<anonymous>:\d+:\d+\)?$/.test(l) || /scene\.js/.test(l)).slice(0, 6).join('\n');
try {
  const first = await open();
  if (!cfg.out) { const r = await first.evaluate(() => window.__check()); say({ ok: !r.hard.length, ...r }); }
  else {
    const n = Math.max(1, Math.round(cfg.dur * cfg.fps)), lanes = Math.min(3, n), pages = [first, ...await Promise.all(Array.from({ length: lanes - 1 }, open))];
    const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(cfg.fps), '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', cfg.out], { stdio: ['pipe', 'inherit', 'pipe'] });
    let err = ''; ff.stderr.on('data', (d) => { err += d; }); const ended = new Promise((r) => ff.on('close', r)); ff.stdin.on('error', () => {});
    // Bound buffered preview frames by pixel count so large scenes leave room for Studio.
    const buffered = Math.max(lanes, Math.min(24, Math.floor(24000000 / (cfg.w * cfg.h * cfg.scale ** 2))));
    const got = new Map(); let next = 0, take = 0; const wake = [];
    const pump = async () => { while (got.has(next)) { const b = got.get(next); got.delete(next++); if (!ff.stdin.write(b)) await new Promise((r) => { ff.stdin.once('drain', r); ff.once('close', r); }); } wake.splice(0).forEach((f) => f()); };
    let tail = Promise.resolve(); let failed = null;
    await Promise.all(pages.map(async (p) => { while (take < n && !failed) { const i = take++; while (i - next > buffered && !failed) await new Promise((r) => { wake.push(r); setTimeout(r, 200); }); try { got.set(i, Buffer.from(await p.evaluate((t) => window.__jpg(t), i / cfg.fps), 'base64')); } catch (e) { failed = e; } tail = tail.then(pump); if (i % 15 === 0) process.stderr.write(`frame ${i}/${n}\n`); } }));
    await tail; ff.stdin.end(); const code = await ended; if (failed) throw failed; if (code) throw new Error('ffmpeg: ' + err.slice(-400)); say({ ok: true, frames: n });
  }
} catch (e) { say({ ok: false, hard: [clean(e)], soft: [] }); }
await browser.close();
