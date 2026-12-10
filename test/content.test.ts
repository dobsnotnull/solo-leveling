import { describe, expect, it } from "vitest";
import { loadContent, romaji, toKatakana } from "../src/content.js";

describe("content", () => {
  const c = loadContent();
  it("has the full kana sets", () => {
    expect(c.items.filter((i) => i.kind === "hiragana")).toHaveLength(104);
    expect(c.items.filter((i) => i.kind === "katakana")).toHaveLength(104);
    expect(c.byId.get("k:シャ")?.answer).toBe("sha");
  });
  it("every word and sentence is readable from taught characters", () => {
    for (const i of c.items) for (const ch of i.needs) expect(c.charIndex.has(ch), `${i.jp} needs ${ch}`).toBe(true);
  });
  it("romanizes", () => {
    expect(romaji("がっこう")).toBe("gakkou");
    expect(romaji("コーヒー")).toBe("koohii");
    expect(romaji("ちょっと")).toBe("chotto");
    expect(romaji("ジュース")).toBe("juusu");
    expect(romaji("まっちゃ")).toBe("matcha");
    expect(toKatakana("ねこ")).toBe("ネコ");
  });
});
