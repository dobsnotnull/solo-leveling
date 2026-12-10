// Turns a card into a question.
import type { Card } from "./system.js";
import { shuffle } from "./system.js";
import type { Content, Item } from "./content.js";
import { kindLabel, romaji } from "./content.js";

export interface ReadQ {
  type: "read";
  card: Card;
  prompt: string;     // HTML
  options: string[];
  correct: number;
  /** Shown after answering. */
  explain: string;
}
export interface WriteQ {
  type: "write";
  card: Card;
  prompt: string;     // HTML
  expected: string;   // what to write
  accept: string[];   // typed answers counted as right
}
export type Question = ReadQ | WriteQ;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function describe(i: Item): string {
  switch (i.kind) {
    case "hiragana": case "katakana": return `<b>${i.jp}</b> = <b>${esc(i.answer)}</b>`;
    case "kanji": {
      const on = i.on?.length ? `on: ${i.on.join("、")}` : "";
      const kun = i.kun?.length ? `kun: ${i.kun.join("、")}` : "";
      return `<b>${i.jp}</b> = <b>${esc(i.answer)}</b>\n${[on, kun].filter(Boolean).join(" · ")}`;
    }
    case "word": return i.kana === i.jp
      ? `<b>${i.jp}</b> (${i.romaji}) = <b>${esc(i.answer)}</b>`
      : `<b>${i.jp}</b> → ${i.kana} (${i.romaji}) = <b>${esc(i.answer)}</b>`;
    case "sentence": return `<b>${i.jp}</b>\n${/\p{Script=Han}/u.test(i.jp) ? `${esc(i.kana!)}\n` : ""}<i>${esc(i.romaji!)}</i>\n= <b>${esc(i.answer)}</b>`;
  }
}

function distractors(pool: Item[], right: string, key: (i: Item) => string, n = 3): string[] {
  const seen = new Set([right]);
  const out: string[] = [];
  for (const i of shuffle(pool)) {
    const v = key(i);
    if (!seen.has(v)) { seen.add(v); out.push(v); }
    if (out.length === n) break;
  }
  return out;
}

export function buildRead(card: Card, content: Content, learned: Set<string>, rnd = Math.random): ReadQ {
  const item = card.item;
  // Prefer wrong options you've already met; fall back to the whole set.
  const same = content.items.filter((i) => i.kind === item.kind && i.id !== item.id);
  const known = same.filter((i) => learned.has(i.id));
  const pool = known.length >= 6 ? known : same;

  const askReading = item.kind === "word" && item.kana !== item.jp && rnd() < 0.5;
  const key = askReading ? (i: Item) => i.kana! : (i: Item) => i.answer;
  const right = key(item);
  const poolFor = askReading ? pool.filter((i) => i.kana !== i.jp) : pool;
  const options = shuffle([right, ...distractors(poolFor.length >= 3 ? poolFor : same, right, key)], rnd);

  const q =
    item.kind === "hiragana" || item.kind === "katakana" ? "How do you read this?" :
    item.kind === "kanji" ? "What does this kanji mean?" :
    askReading ? "How is this word read?" :
    item.kind === "word" ? "What does this word mean?" : "What does this sentence say?";
  return {
    type: "read", card,
    prompt: `📖 <b>READ</b> · ${kindLabel[item.kind]}\n\n<b>${item.jp}</b>\n\n${q}`,
    options, correct: options.indexOf(right), explain: describe(item),
  };
}

export function buildWrite(card: Card): WriteQ {
  const i = card.item;
  let cue: string;
  switch (i.kind) {
    case "hiragana": case "katakana": cue = `<b>${esc(i.answer)}</b> in ${kindLabel[i.kind].toLowerCase()}`; break;
    case "kanji": cue = `the kanji for <b>${esc(i.answer)}</b>\n(${[...(i.on ?? []), ...(i.kun ?? [])].join("、")})`; break;
    default: cue = `<b>${esc(i.answer)}</b> — ${i.kana === i.jp ? `<i>${i.romaji}</i>` : `${i.kana} (<i>${i.romaji}</i>)`}`;
  }
  return {
    type: "write", card,
    prompt: `✍️ <b>WRITE</b> · ${kindLabel[i.kind]}\n\nWrite ${cue}\n\nWrite it on paper, then tap <b>Reveal</b>. Or type it with a Japanese keyboard.`,
    expected: i.jp,
    accept: [i.jp],
  };
}

export function normalize(s: string) {
  return s.normalize("NFKC").replace(/[\s。、.,!?！？]/g, "");
}
