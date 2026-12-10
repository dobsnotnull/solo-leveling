// Draws the logo: 字 ("ji", character / letter), black on white, from KanjiVG strokes.
import { writeFileSync } from "node:fs";
import { boldSvg, render, Strokes } from "../src/strokes.js";

const ch = process.argv[2] ?? "字";
const strokes = new Strokes("data/kanjivg");
const svg = boldSvg([await strokes.glyph(ch)]);
writeFileSync("assets/logo.svg", svg);
writeFileSync("assets/logo.png", render(svg, 1));
console.log(`assets/logo.svg + assets/logo.png (${ch})`);
