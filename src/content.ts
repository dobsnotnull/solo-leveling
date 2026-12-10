import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

export type Kind = "hiragana" | "katakana" | "kanji" | "word" | "sentence";
export type Skill = "read" | "write";

export interface Item {
  id: string;
  kind: Kind;
  /** What you read or write. */
  jp: string;
  /** Kana: romaji. Kanji/word/sentence: English meaning. */
  answer: string;
  /** Reading in kana (words) or readings (kanji). */
  kana?: string;
  romaji?: string;
  on?: string[];
  kun?: string[];
  /** Characters that must be learned before this unlocks (words and sentences). */
  needs: string[];
  note?: string;
  group?: string;
}

// Hiragana in teaching order. Katakana is the same table shifted by 0x60.
const BASIC: [string, string][] = [
  ["あ", "a"], ["い", "i"], ["う", "u"], ["え", "e"], ["お", "o"],
  ["か", "ka"], ["き", "ki"], ["く", "ku"], ["け", "ke"], ["こ", "ko"],
  ["さ", "sa"], ["し", "shi"], ["す", "su"], ["せ", "se"], ["そ", "so"],
  ["た", "ta"], ["ち", "chi"], ["つ", "tsu"], ["て", "te"], ["と", "to"],
  ["な", "na"], ["に", "ni"], ["ぬ", "nu"], ["ね", "ne"], ["の", "no"],
  ["は", "ha"], ["ひ", "hi"], ["ふ", "fu"], ["へ", "he"], ["ほ", "ho"],
  ["ま", "ma"], ["み", "mi"], ["む", "mu"], ["め", "me"], ["も", "mo"],
  ["や", "ya"], ["ゆ", "yu"], ["よ", "yo"],
  ["ら", "ra"], ["り", "ri"], ["る", "ru"], ["れ", "re"], ["ろ", "ro"],
  ["わ", "wa"], ["を", "wo"], ["ん", "n"],
];
const DAKUTEN: [string, string][] = [
  ["が", "ga"], ["ぎ", "gi"], ["ぐ", "gu"], ["げ", "ge"], ["ご", "go"],
  ["ざ", "za"], ["じ", "ji"], ["ず", "zu"], ["ぜ", "ze"], ["ぞ", "zo"],
  ["だ", "da"], ["ぢ", "ji (ぢ)"], ["づ", "zu (づ)"], ["で", "de"], ["ど", "do"],
  ["ば", "ba"], ["び", "bi"], ["ぶ", "bu"], ["べ", "be"], ["ぼ", "bo"],
  ["ぱ", "pa"], ["ぴ", "pi"], ["ぷ", "pu"], ["ぺ", "pe"], ["ぽ", "po"],
];
const YOON: [string, string][] = [
  ["きゃ", "kya"], ["きゅ", "kyu"], ["きょ", "kyo"],
  ["しゃ", "sha"], ["しゅ", "shu"], ["しょ", "sho"],
  ["ちゃ", "cha"], ["ちゅ", "chu"], ["ちょ", "cho"],
  ["にゃ", "nya"], ["にゅ", "nyu"], ["にょ", "nyo"],
  ["ひゃ", "hya"], ["ひゅ", "hyu"], ["ひょ", "hyo"],
  ["みゃ", "mya"], ["みゅ", "myu"], ["みょ", "myo"],
  ["りゃ", "rya"], ["りゅ", "ryu"], ["りょ", "ryo"],
  ["ぎゃ", "gya"], ["ぎゅ", "gyu"], ["ぎょ", "gyo"],
  ["じゃ", "ja"], ["じゅ", "ju"], ["じょ", "jo"],
  ["びゃ", "bya"], ["びゅ", "byu"], ["びょ", "byo"],
  ["ぴゃ", "pya"], ["ぴゅ", "pyu"], ["ぴょ", "pyo"],
];

const NOTES: Record<string, string> = {
  "h:あ": "Hiragana is the main Japanese alphabet: every sound has one character. Learn the shape, the sound, and the stroke order.",
  "h:が": "Two little marks (゛, dakuten) make a sound voiced: か ka → が ga. A small circle (゜) turns h into p: は ha → ぱ pa.",
  "h:きゃ": "A small ゃ ゅ ょ after an i-sound fuses with it: き + ゃ = きゃ kya. A small っ doubles the next consonant: きって = kitte.",
  "k:ア": "Katakana is the second alphabet, same sounds, sharper shapes. It's used for foreign words like コーヒー (coffee). The dash ー makes a vowel long.",
  "j:一": "Kanji are meaning-characters from Chinese. Each has a meaning and usually two kinds of reading: on'yomi (Chinese-style, shown in katakana) and kun'yomi (native, in hiragana).",
};

export const toKatakana = (s: string) =>
  [...s].map((c) => {
    const n = c.codePointAt(0)!;
    return n >= 0x3041 && n <= 0x3096 ? String.fromCodePoint(n + 0x60) : c;
  }).join("");
export const toHiragana = (s: string) =>
  [...s].map((c) => {
    const n = c.codePointAt(0)!;
    return n >= 0x30a1 && n <= 0x30f6 ? String.fromCodePoint(n - 0x60) : c;
  }).join("");

const ROMAJI = new Map<string, string>();
for (const [k, r] of [...BASIC, ...DAKUTEN, ...YOON]) ROMAJI.set(k, r.replace(/ \(.*\)$/, ""));
ROMAJI.set("ぁ", "a").set("ぃ", "i").set("ぅ", "u").set("ぇ", "e").set("ぉ", "o");

/** Hepburn-ish romaji for kana text. Spaces split words; a lone は/を/へ is read as a particle (wa/o/e). */
export function romaji(text: string): string {
  return text.trim().split(/\s+/).map(romajiWord).join(" ");
}

const PARTICLES: Record<string, string> = { "は": "wa", "を": "o", "へ": "e" };
const VOWEL_Y = /^[aeiouy]/;

function romajiWord(word: string): string {
  if (PARTICLES[word]) return PARTICLES[word];
  // Greetings that end in the particle は: こんにちは, こんばんは.
  let s = toHiragana(word);
  let tail = "";
  if (/(にち|ばん)は$/.test(s)) { s = s.slice(0, -1); tail = "wa"; }
  let out = "";
  let double = false;
  for (let i = 0; i < s.length; i++) {
    const afterN = s[i - 1] === "ん";
    const two = s.slice(i, i + 2);
    let r = ROMAJI.get(two);
    if (r) i++;
    else r = ROMAJI.get(s[i]!);
    if (s[i] === "っ") { double = true; continue; }
    if (s[i] === "ー") { out += out.at(-1) ?? ""; continue; }
    if (s[i] === "。") { out += "."; continue; }
    if (s[i] === "、") { out += ","; continue; }
    if (r === undefined) r = s[i]!;
    if (double) { out += r.startsWith("ch") ? "t" : r[0]; double = false; }
    if (afterN && VOWEL_Y.test(r)) out += "'";
    out += r;
  }
  return out + tail;
}

const IGNORE = new Set([..."ゃゅょャュョっッぁぃぅぇぉァィゥェォーー。、？！?! 　"]);
function needsOf(text: string): string[] {
  return [...new Set([...text].filter((c) => !IGNORE.has(c)))];
}

function kanaItems(kind: "hiragana" | "katakana"): Item[] {
  const p = kind === "hiragana" ? "h" : "k";
  const tables: [string, [string, string][]][] = [["basic", BASIC], ["dakuten", DAKUTEN], ["combo", YOON]];
  const items: Item[] = [];
  for (const [group, table] of tables) {
    for (const [h, r] of table) {
      const jp = kind === "hiragana" ? h : toKatakana(h);
      const id = `${p}:${jp}`;
      items.push({ id, kind, jp, answer: r, romaji: r, needs: [], group, note: NOTES[id] });
    }
  }
  return items;
}

type KanjiRow = [string, string, string, string];
type WordRow = [string, string, string];
/** [sentence, reading in kana with spaces between words, meaning]. The old two-column form still loads. */
type SentenceRow = [string, string, string?];

const load = <T>(dir: string, file: string): T[] => parse(readFileSync(join(dir, file), "utf8")) as T[];
const split = (s: string) => (s ?? "").split(/\s+/).filter(Boolean);

export interface Content {
  /** Every item, in teaching order. */
  items: Item[];
  byId: Map<string, Item>;
  /** Single characters (kana/kanji) → item id, used to check what a word needs. */
  charIndex: Map<string, string>;
}

export function loadContent(dir = join(process.cwd(), "content")): Content {
  const kanji: Item[] = load<KanjiRow>(dir, "kanji.yaml").map(([jp, meaning, on, kun]) => ({
    id: `j:${jp}`, kind: "kanji", jp, answer: String(meaning), on: split(on), kun: split(kun), needs: [], note: NOTES[`j:${jp}`],
  }));
  const words: Item[] = load<WordRow>(dir, "words.yaml").map(([jp, kana, meaning]) => ({
    id: `w:${jp}`, kind: "word", jp, kana, romaji: romaji(kana), answer: String(meaning), needs: needsOf(jp),
  }));
  const sentences: Item[] = load<SentenceRow>(dir, "sentences.yaml").map(([jp, a, b]) => {
    const [kana, meaning] = b === undefined ? [jp, a] : [a, b];
    return { id: `s:${jp}`, kind: "sentence", jp, kana, romaji: romaji(kana), answer: String(meaning), needs: needsOf(jp) };
  });
  const items = [...kanaItems("hiragana"), ...kanaItems("katakana"), ...kanji, ...words, ...sentences];
  const byId = new Map(items.map((i) => [i.id, i]));
  if (byId.size !== items.length) throw new Error("duplicate item in content/");
  const charIndex = new Map<string, string>();
  for (const i of items) if ((i.kind !== "word" && i.kind !== "sentence") && [...i.jp].length === 1) charIndex.set(i.jp, i.id);
  for (const i of [...words, ...sentences]) {
    const missing = i.needs.filter((c) => !charIndex.has(c));
    if (missing.length) throw new Error(`${i.id} uses characters that aren't taught: ${missing.join(" ")}`);
  }
  return { items, byId, charIndex };
}

/** Is this item one you trace stroke by stroke (a kana, a combo, or a kanji)? */
export const isCharacter = (i: Item) => i.kind === "hiragana" || i.kind === "katakana" || i.kind === "kanji";

export const kindLabel: Record<Kind, string> = {
  hiragana: "Hiragana", katakana: "Katakana", kanji: "Kanji", word: "Word", sentence: "Sentence",
};
