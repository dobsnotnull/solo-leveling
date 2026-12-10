// Stroke-order pictures, drawn from KanjiVG (https://kanjivg.tagaini.net, CC BY-SA 3.0).
// The SVG for each character is downloaded once and cached under data/kanjivg/.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";

const SOURCE = "https://raw.githubusercontent.com/KanjiVG/kanjivg/master/kanji";
const BOX = 109; // KanjiVG's viewBox is 109×109
const SMALL = new Set([..."ゃゅょっぁぃぅぇぉャュョッァィゥェォ"]);
const glyphTransform = (g: Glyph, dx: number, dy: number) =>
  g.small ? `translate(${dx + 10} ${dy + 34}) scale(0.68)` : `translate(${dx} ${dy})`;

export interface Glyph {
  /** Small kana (ゃ ゅ ょ っ…) are drawn smaller, low in the box. */
  small?: boolean;
  strokes: string[];
  numbers: { x: number; y: number }[];
}

export class Strokes {
  constructor(private cacheDir: string) {
    mkdirSync(cacheDir, { recursive: true });
  }

  async svg(ch: string): Promise<string> {
    const hex = ch.codePointAt(0)!.toString(16).padStart(5, "0");
    const file = join(this.cacheDir, `${hex}.svg`);
    if (existsSync(file)) return readFileSync(file, "utf8");
    const res = await fetch(`${SOURCE}/${hex}.svg`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`KanjiVG has no ${ch} (${res.status})`);
    const text = await res.text();
    writeFileSync(file, text);
    return text;
  }

  async glyph(ch: string): Promise<Glyph> {
    return { ...parseGlyph(await this.svg(ch)), small: SMALL.has(ch) };
  }

  /** A strip of panels: the whole character with stroke numbers, then one panel per stroke. */
  async orderPng(text: string, opts: { cols?: number; scale?: number } = {}): Promise<Buffer> {
    const glyphs = await Promise.all([...text].map((c) => this.glyph(c)));
    return render(orderSvg(glyphs, opts.cols), opts.scale ?? 2);
  }
}

export function parseGlyph(svg: string): Glyph {
  const strokes = [...svg.matchAll(/<path\b[^>]*?\sd="([^"]+)"/g)].map((m) => m[1]!);
  const numbers = [...svg.matchAll(/<text transform="matrix\(1 0 0 1 ([\d.-]+) ([\d.-]+)\)">\d+<\/text>/g)]
    .map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
  if (!strokes.length) throw new Error("no strokes in SVG");
  return { strokes, numbers };
}

const guides = (w: number, x0: number, y0: number) =>
  `<rect x="${x0 + 1}" y="${y0 + 1}" width="${w - 2}" height="${BOX - 2}" fill="#fff" stroke="#cfcfcf" stroke-width="1"/>` +
  `<path d="M${x0 + w / 2} ${y0 + 2}V${y0 + BOX - 2}M${x0 + 2} ${y0 + BOX / 2}H${x0 + w - 2}" stroke="#e4e4e4" stroke-width="0.8" stroke-dasharray="3 3"/>`;

function panel(glyphs: Glyph[], x0: number, y0: number, upto: number | "numbers"): string {
  const w = BOX * glyphs.length;
  let out = guides(w, x0, y0);
  let n = 0;
  glyphs.forEach((g, gi) => {
    const dx = x0 + gi * BOX;
    g.strokes.forEach((d, si) => {
      n++;
      let color = "#111";
      if (upto !== "numbers") {
        if (n > upto) color = "#dedede";
        else if (n === upto) color = "#d62828";
      }
      out += `<path transform="${glyphTransform(g, dx, y0)}" d="${d}" fill="none" stroke="${color}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`;
      if (upto === "numbers") {
        const p = g.numbers[si];
        const k = g.small ? 0.68 : 1;
        const [ox, oy] = g.small ? [10, 34] : [0, 0];
        if (p) out += `<text x="${dx + ox + p.x * k}" y="${y0 + oy + p.y * k}" font-family="DejaVu Sans, Liberation Sans, Arial, sans-serif" font-size="9" fill="#d62828">${n}</text>`;
      }
    });
  });
  return out;
}

export function orderSvg(glyphs: Glyph[], cols?: number): string {
  const total = glyphs.reduce((s, g) => s + g.strokes.length, 0);
  const panels = total + 1;
  const w = BOX * glyphs.length;
  const c = Math.min(panels, cols ?? (glyphs.length === 1 ? 5 : 3));
  const rows = Math.ceil(panels / c);
  const gap = 6;
  const W = c * w + (c + 1) * gap;
  const H = rows * BOX + (rows + 1) * gap;
  let body = "";
  for (let p = 0; p < panels; p++) {
    const x = gap + (p % c) * (w + gap);
    const y = gap + Math.floor(p / c) * (BOX + gap);
    body += panel(glyphs, x, y, p === 0 ? "numbers" : p);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="100%" height="100%" fill="#f6f6f6"/>${body}</svg>`;
}

/** The character alone, thick black strokes on white: the logo look. */
export function boldSvg(glyphs: Glyph[], size = 1024, weight = 7.5): string {
  const w = BOX * glyphs.length;
  const pad = 14;
  const paths = glyphs
    .flatMap((g, gi) => g.strokes.map((d) => `<path transform="${glyphTransform(g, gi * BOX, 0)}" d="${d}"/>`))
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${-pad} ${-pad} ${w + 2 * pad} ${BOX + 2 * pad}">` +
    `<rect x="${-pad}" y="${-pad}" width="${w + 2 * pad}" height="${BOX + 2 * pad}" fill="#ffffff"/>` +
    `<g fill="none" stroke="#000000" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
}

export function render(svg: string, scale = 2): Buffer {
  const r = new Resvg(svg, { fitTo: { mode: "zoom", value: scale }, font: { loadSystemFonts: true } });
  return Buffer.from(r.render().asPng());
}
