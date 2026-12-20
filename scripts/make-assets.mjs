#!/usr/bin/env node
// Draws every picture on the site that is not a token logo: long-exposure light scenes (SVG shapes, motion-blurred by squeezing
// and stretching, then film grain), the favicon set and the share image. Nothing is taken from another site.
//   npm run assets
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = (p) => path.join(root, p);
fs.mkdirSync(out("public/art"), { recursive: true });

let seed = 1;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const R = (a, b) => a + (b - a) * rnd();
const pick = (a) => a[Math.floor(rnd() * a.length)];
const svg = (w, h, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`);

/** Rasterises a layer on a wider canvas, squeezes it sideways by `k` and stretches it back (motion blur), optionally tilted. */
async function layer(w, h, body, k = 1, tilt = 0, soft = 0, gain = 1) {
  const W = Math.round(w * 1.3);
  const H = Math.round(h * 1.5);
  let img = sharp(svg(W, H, `<g transform="translate(${(W - w) / 2} ${(H - h) / 2})">${body}</g>`));
  let buf = await img.png().toBuffer();
  if (k > 1) {
    if (k > 8) k *= 7; // long exposure
    const small = await sharp(buf).resize(Math.max(6, Math.round(W / k)), H, { kernel: "cubic", fit: "fill" }).png().toBuffer();
    buf = await sharp(small).resize(W, H, { kernel: "cubic", fit: "fill" }).png().toBuffer();
  }
  if (gain !== 1) buf = await sharp(buf).ensureAlpha().linear([1, 1, 1, gain], [0, 0, 0, 0]).png().toBuffer();
  if (soft) buf = await sharp(buf).blur(soft).png().toBuffer();
  if (tilt) {
    const t = await sharp(buf).rotate(tilt, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer({ resolveWithObject: true });
    return sharp(t.data).extract({ left: Math.round((t.info.width - w) / 2), top: Math.round((t.info.height - h) / 2), width: w, height: h }).png().toBuffer();
  }
  return sharp(buf).extract({ left: Math.round((W - w) / 2), top: Math.round((H - h) / 2), width: w, height: h }).png().toBuffer();
}
async function grain(w, h, amount) {
  const b = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = Math.floor(rnd() * 255);
    b.set([v, v, v, amount], i * 4);
  }
  return sharp(b, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
}
async function compose(file, w, h, base, layers, { g = 16, q = 80 } = {}) {
  const comps = layers.map((l) => (Buffer.isBuffer(l) ? { input: l, blend: "screen" } : l));
  await sharp(svg(w, h, base)).composite([...comps, { input: await grain(w, h, g), blend: "soft-light" }]).webp({ quality: q }).toFile(out(file));
}
const grad = (id, stops, v = false) =>
  `<defs><linearGradient id="${id}" x1="0" y1="0" x2="${v ? 0 : 1}" y2="${v ? 1 : 0.35}">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("")}</linearGradient></defs>`;
const full = (w, h, id) => `<rect x="-400" y="-400" width="${w + 800}" height="${h + 800}" fill="url(#${id})"/>`;

/** The same shapes at a third of their strength. */
const dim = (s) => `<g opacity="0.35">${s}</g>`;

/** Horizontal light trails. */
function trails(w, h, n, cols, { y0 = 0, y1 = 1, hMin = 1, hMax = 14, o = 0.7 } = {}) {
  let s = "";
  for (let i = 0; i < n; i++) {
    const len = R(0.1, 0.8) * w;
    const hh = R(hMin, hMax);
    s += `<ellipse cx="${R(-0.1, 1.1) * w}" cy="${R(y0, y1) * h}" rx="${len / 2}" ry="${hh / 2}" fill="${pick(cols)}" opacity="${R(0.2, o)}"/>`;
  }
  return s;
}

async function slides() {
  const w = 1214;
  const h = 683;
  // NVDA: rows of small lights on a board, sliding past, warm on near-black.
  seed = 11;
  let s = "";
  for (let y = 0; y < 13; y++) for (let x = 0; x < 34; x++) if (rnd() > 0.34) s += `<rect x="${x * 38 + R(-5, 5)}" y="${150 + y * 34}" width="${R(8, 26)}" height="${R(4, 12)}" fill="${pick(["#e8a24a", "#f3d7a0", "#b9c95a", "#6f7b3a"])}" opacity="${R(0.2, 0.95)}"/>`;
  await compose("public/art/market-nvda.webp", w, h, grad("a", [[0, "#030403"], [0.6, "#15120a"], [1, "#2c1e0c"]]) + full(w, h, "a"), [
    await layer(w, h, s, 14, -7, 3, 4), await layer(w, h, s, 9, -7, 0.6, 3), await layer(w, h, s, 7.5, -7, 1, 1.3), await layer(w, h, trails(w, h, 40, ["#ffb45c", "#ffe3b0"], { y0: 0.2, hMax: 5 }), 14, -7),
  ]);
  // GOOGL: office windows at dusk seen from a moving train.
  seed = 23;
  s = "";
  for (let b = 0; b < 8; b++) {
    const bx = b * 170 + R(-20, 20);
    const bh = R(260, 560);
    s += `<rect x="${bx}" y="${h - bh}" width="150" height="${bh}" fill="#0b1316"/>`;
    for (let y = h - bh + 18; y < h - 20; y += 30) for (let x = bx + 12; x < bx + 138; x += 26) if (rnd() > 0.5) s += `<rect x="${x}" y="${y}" width="16" height="18" fill="${pick(["#dfe9d8", "#8fb4ad", "#f1d9a6", "#4e7a78"])}" opacity="${R(0.25, 0.95)}"/>`;
  }
  await compose("public/art/market-googl.webp", w, h, grad("a", [[0, "#1c2d30"], [0.55, "#0d1719"], [1, "#04090a"]], true) + full(w, h, "a"), [
    await layer(w, h, s, 9, 0), await layer(w, h, s, 9, 0), await layer(w, h, dim(s), 7, 0, 1.4), await layer(w, h, trails(w, h, 26, ["#d4efe8", "#7fb0a8"], { y0: 0.55, hMax: 4 }), 12),
  ]);
  // SPY: a night road, tail lights and head lights.
  seed = 37;
  s = "";
  for (let i = 0; i < 46; i++) {
    const y = h * (0.42 + 0.5 * Math.pow(rnd(), 1.4));
    const z = (y / h - 0.38) * 1.7;
    s += `<ellipse cx="${R(0, w)}" cy="${y}" rx="${16 * z + 4}" ry="${13 * z + 3}" fill="${pick(["#ff5a36", "#ff8a4a", "#fff0d2", "#ffd08a"])}" opacity="${R(0.4, 1)}"/>`;
  }
  await compose("public/art/market-spy.webp", w, h, grad("a", [[0, "#0a0d12"], [0.45, "#171a20"], [1, "#1c0f0a"]], true) + full(w, h, "a"), [
    await layer(w, h, s, 26, 4, 7, 7), await layer(w, h, s, 14, 4, 1.5, 4), await layer(w, h, s, 8, 4, 2, 1.6), await layer(w, h, trails(w, h, 30, ["#ffb27a", "#fff1da"], { y0: 0.5, y1: 0.95, hMax: 4 }), 16, 4),
  ]);
  // QQQ: cabinets with cold indicator lights.
  seed = 53;
  s = "";
  for (let c = 0; c < 15; c++) {
    const x = c * 84 + 6;
    s += `<rect x="${x}" y="-60" width="70" height="${h + 120}" fill="#0c1622"/>`;
    for (let y = 8; y < h; y += 17) if (rnd() > 0.25) s += `<rect x="${x + 8}" y="${y}" width="${R(6, 50)}" height="5" fill="${pick(["#66b7ff", "#2f74c9", "#d7ecff", "#8a6bd6"])}" opacity="${R(0.2, 0.95)}"/>`;
  }
  await compose("public/art/market-qqq.webp", w, h, grad("a", [[0, "#050a12"], [1, "#0d2036"]]) + full(w, h, "a"), [
    await layer(w, h, s, 9, -3), await layer(w, h, s, 9, -3), await layer(w, h, dim(s), 8, -3, 1.2), await layer(w, h, trails(w, h, 20, ["#a5d6ff", "#5a8fe0"], { hMax: 4 }), 18, -3),
  ]);
}

async function basics() {
  const w = 822;
  const h = 462;
  const one = async (file, sd, stops, cols, tilt, big) => {
    seed = sd;
    await compose(file, w, h, grad("a", stops) + full(w, h, "a"), [
      await layer(w, h, trails(w, h, 16, cols, { hMin: 50, hMax: big, o: 0.9 }), 22, tilt, 14),
      await layer(w, h, trails(w, h, 70, cols, { hMin: 4, hMax: 26, o: 0.95 }), 16, tilt, 2),
      await layer(w, h, trails(w, h, 26, ["#ffffff", cols[0]], { hMin: 1, hMax: 3, o: 0.8 }), 16, tilt),
    ]);
  };
  await one("public/art/basics-pool.webp", 71, [[0, "#7fb6bd"], [0.45, "#1d4a45"], [1, "#04100d"]], ["#bfe6e4", "#4d9d93", "#1f5a52", "#d9c8b4"], -4, 130);
  await one("public/art/basics-price.webp", 83, [[0, "#3d63a8"], [0.5, "#0f1c36"], [1, "#03060d"]], ["#7fa2e0", "#2c4e92", "#15294f", "#9db6e6"], 14, 150);
  await one("public/art/basics-key.webp", 97, [[0, "#2b3a1c"], [0.5, "#131c10"], [1, "#2e2a10"]], ["#e0873c", "#6f9b4a", "#9fd0e8", "#c8b070"], -3, 60);
}

async function quote() {
  seed = 131;
  const w = 1920;
  const h = 912;
  await compose("public/art/quote.webp", w, h, grad("a", [[0, "#6ba6d6"], [0.2, "#0f5d86"], [0.45, "#03202f"], [1, "#05090c"]]) + full(w, h, "a"), [
    await layer(w, h, trails(w, h, 12, ["#b4dcff", "#3f9fdc", "#1a78a8", "#0c4766"], { hMin: 60, hMax: 220, o: 0.85 }), 40, -8, 26),
    await layer(w, h, trails(w, h, 24, ["#3b9bd0", "#8fd0f5", "#125a80"], { hMin: 6, hMax: 44, o: 0.95 }), 34, -8, 5),
    await layer(w, h, trails(w, h, 12, ["#d8f0ff"], { hMin: 1, hMax: 5, o: 0.5 }), 24, -8, 1),
  ], { g: 22, q: 82 });
}

// ------------------------------------------------------------------ brand
const logo = fs.readFileSync(out("src/components/site/Logo.tsx"), "utf8");
const path1 = (name) => logo.match(new RegExp(`export const ${name} = "([^"]+)"`))[1];
const MARK = `<path d="${path1("MARK")}" fill="currentColor"/>`;

/** Puts mark and lettering in place of the name at the foot of the share image. Headline and lines stay as they are. */
async function share() {
  const file = out("src/app/opengraph-image.jpg");
  const lockup = `<rect x="440" y="530" width="320" height="70" fill="#f5f5f5"/><g transform="translate(509 548)"><path d="${path1("MARK")}" transform="scale(1.806) translate(0 -3.97)"/><path d="${path1("WORD")}" fill-rule="evenodd" transform="translate(53 4.5)"/></g>`;
  const img = await sharp(fs.readFileSync(file)).composite([{ input: svg(1200, 630, lockup) }]).jpeg({ quality: 92 }).toBuffer();
  fs.writeFileSync(file, img);
}

async function brand() {
  const tile = (size, pad, r) => svg(size, size, `<rect width="${size}" height="${size}" rx="${r}" fill="#f2f2f2"/><g transform="translate(${pad} ${pad}) scale(${(size - pad * 2) / 24})" color="#000">${MARK}</g>`);
  await sharp(tile(192, 24, 44)).png().toFile(out("src/app/icon.png"));
  await sharp(tile(180, 26, 0)).png().toFile(out("src/app/apple-icon.png"));
  await sharp(tile(512, 80, 0)).webp({ quality: 92 }).toFile(out("public/icon-512.webp"));
  await sharp(tile(192, 30, 0)).webp({ quality: 92 }).toFile(out("public/icon-192.webp"));
  const png = await sharp(tile(48, 3, 10)).png().toBuffer();
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); head.writeUInt8(48, 6); head.writeUInt8(48, 7);
  head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12); head.writeUInt32LE(png.length, 14); head.writeUInt32LE(22, 18);
  fs.writeFileSync(out("src/app/favicon.ico"), Buffer.concat([head, png]));
}

const jobs = { slides, basics, quote, brand, share };
const want = process.argv.slice(2);
for (const [name, run] of Object.entries(jobs)) if (!want.length || want.includes(name)) await run();
console.log(fs.readdirSync(out("public/art")).map((f) => `${f} ${(fs.statSync(out(`public/art/${f}`)).size / 1024).toFixed(0)} KB`).join("\n"));
