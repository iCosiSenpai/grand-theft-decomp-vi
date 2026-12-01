// Generates the project's original visual identity. No fonts, no third-party artwork.
//   node tools/brand/build.mjs            writes assets/brand/*.svg
//   node tools/brand/build.mjs --check    fails if the files on disk are stale
import fs from "node:fs";
import path from "node:path";

const C = { night: "#160d26", dusk: "#2a1745", violet: "#6b3fa0", magenta: "#e5397f", coral: "#ff7a59", amber: "#ffb454", aqua: "#37c9d9", paper: "#f7efe6" };
const SUNSET = [C.amber, C.amber, C.coral, C.coral, C.magenta, C.magenta, C.violet];

// 5x7 letterforms drawn for this project; each cell is one "byte".
const GLYPHS = {
  A: "01110 10001 10001 11111 10001 10001 10001", C: "01111 10000 10000 10000 10000 10000 01111",
  D: "11110 10001 10001 10001 10001 10001 11110", E: "11111 10000 10000 11110 10000 10000 11111",
  F: "11111 10000 10000 11110 10000 10000 10000", G: "01111 10000 10000 10011 10001 10001 01111",
  H: "10001 10001 10001 11111 10001 10001 10001", I: "111 010 010 010 010 010 111",
  M: "10001 11011 10101 10101 10001 10001 10001", N: "10001 11001 10101 10101 10011 10001 10001",
  O: "01110 10001 10001 10001 10001 10001 01110", P: "11110 10001 10001 11110 10000 10000 10000",
  R: "11110 10001 10001 11110 10100 10010 10001", T: "11111 00100 00100 00100 00100 00100 00100",
  V: "10001 10001 10001 10001 10001 01010 00100",
};
const r = (n) => Math.round(n * 100) / 100;

/** Horizontal runs of cells become single rounded bars. */
function word(text, x, y, cell, fill) {
  let out = "";
  for (const ch of text) {
    if (ch === " ") { x += cell * 4; continue; }
    const rows = GLYPHS[ch].split(" ");
    rows.forEach((row, j) => {
      for (const m of row.matchAll(/1+/g)) {
        out += `<rect x="${r(x + m.index * cell)}" y="${r(y + j * cell)}" width="${r(m[0].length * cell - cell * 0.14)}" height="${r(cell * 0.86)}" rx="${r(cell * 0.18)}"/>`;
      }
    });
    x += (rows[0].length + 1) * cell;
  }
  return { svg: `<g fill="${fill}">${out}</g>`, end: x - cell };
}

/** A setting sun assembled from listing lines: bars of varying length, like disassembly. */
function listingSun(cx, cy, radius, rows) {
  const h = (2 * radius) / rows;
  let out = "";
  for (let i = 0; i < rows; i++) {
    const dy = (i + 0.5) * h - radius;
    const half = Math.sqrt(radius * radius - dy * dy);
    const colour = SUNSET[Math.min(SUNSET.length - 1, Math.floor((i / rows) * SUNSET.length))];
    const y = r(cy + dy - h * 0.3), bar = r(h * 0.6);
    // opcode | operands: one gap per row, moved deterministically
    const gap = half * (((i * 37) % 11) / 11 - 0.5), g = h * 0.45;
    for (const [a, b] of [[-half, gap - g], [gap + g, half]]) {
      if (b - a > h * 0.5) out += `<rect x="${r(cx + a)}" y="${y}" width="${r(b - a)}" height="${bar}" rx="${r(bar / 2)}" fill="${colour}"/>`;
    }
  }
  return out;
}

/** A small control-flow graph: branch, two arms, join. */
function flow(x, y, s, stroke) {
  const box = (bx, by, c) => `<rect x="${r(bx - s * 0.5)}" y="${r(by - s * 0.22)}" width="${r(s)}" height="${r(s * 0.44)}" rx="${r(s * 0.1)}" fill="${C.night}" stroke="${c}" stroke-width="${r(s * 0.08)}"/>`;
  const edge = (a, b, c, d) => `<path d="M${r(a)} ${r(b)}C${r(a)} ${r((b + d) / 2)} ${r(c)} ${r((b + d) / 2)} ${r(c)} ${r(d)}" fill="none" stroke="${stroke}" stroke-width="${r(s * 0.08)}"/>`;
  const L = x - s * 0.8, R = x + s * 0.8, y1 = y + s, y2 = y + 2 * s;
  return edge(x, y, L, y1) + edge(x, y, R, y1) + edge(L, y1, x, y2) + edge(R, y1, x, y2) + box(x, y, C.aqua) + box(L, y1, C.coral) + box(R, y1, C.magenta) + box(x, y2, C.aqua);
}

const svg = (w, h, title, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${title}"><title>${title}</title>${body}</svg>\n`;

function poster(w, h, cell, sun) {
  const x = w * 0.06, y = h / 2 - cell * 9.2;
  const top = word("GRAND THEFT", x, y, cell, C.paper);
  const bottom = word("DECOMP VI", x, y + cell * 10, cell, C.aqua);
  return svg(w, h, "Grand Theft Decomp VI",
    `<rect width="${w}" height="${h}" fill="${C.night}"/><rect y="${r(h * 0.82)}" width="${w}" height="${r(h * 0.18)}" fill="${C.dusk}"/>` +
    listingSun(w * 0.8, h * 0.5, sun, 17) + flow(w * 0.8, h * 0.5 - sun * 0.42, sun * 0.42, C.paper) + top.svg + bottom.svg +
    `<rect x="${r(x)}" y="${r(y + cell * 18.6)}" width="${r(bottom.end - x)}" height="${r(cell * 0.35)}" rx="${r(cell * 0.17)}" fill="${C.magenta}"/>`);
}

const files = {
  "banner.svg": poster(1280, 360, 11, 138),
  "social-preview.svg": poster(1280, 640, 11.5, 200),
  "mark.svg": svg(256, 256, "Grand Theft Decomp VI mark", `<rect width="256" height="256" rx="56" fill="${C.night}"/>` + listingSun(128, 128, 100, 7) + flow(128, 64, 64, C.paper)),
};

const dir = path.resolve(import.meta.dirname, "../../assets/brand");
let stale = 0;
for (const [name, data] of Object.entries(files)) {
  const f = path.join(dir, name);
  if (process.argv.includes("--check")) {
    if (!fs.existsSync(f) || fs.readFileSync(f, "utf8") !== data) { console.error(`stale: ${name}`); stale++; }
  } else fs.writeFileSync(f, data);
}
process.exit(stale ? 1 : 0);
