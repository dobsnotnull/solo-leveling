// Downloads the KanjiVG stroke data for every character the bot teaches (cached in data/kanjivg/).
import { isCharacter, loadContent } from "../src/content.js";
import { Strokes } from "../src/strokes.js";

const s = new Strokes("data/kanjivg");
const chars = [...new Set(loadContent().items.filter(isCharacter).flatMap((i) => [...i.jp]))];
const missing: string[] = [];
for (const c of chars) await s.glyph(c).catch(() => missing.push(c));
console.log(`${chars.length - missing.length}/${chars.length} cached${missing.length ? ` · missing: ${missing.join(" ")}` : ""}`);
