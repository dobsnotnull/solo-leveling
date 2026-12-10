import { describe, expect, it } from "vitest";
import { buildRead, buildWrite } from "../src/quiz.js";
import { orderSvg, parseGlyph } from "../src/strokes.js";
import { makeSystem } from "./helpers.js";

describe("questions", () => {
  it("read: 4 distinct options with the right one in place", () => {
    const { sys } = makeSystem();
    sys.learn(sys.nextItems(10));
    for (const card of sys.pickCards(10, "read")) {
      const q = buildRead(card, sys.content, sys.learnedIds());
      expect(new Set(q.options).size).toBe(4);
      expect(q.options[q.correct]).toBe(card.item.answer);
    }
  });
  it("write: expects the Japanese", () => {
    const { sys } = makeSystem();
    sys.learn(sys.nextItems(1));
    const q = buildWrite(sys.pickCards(1, "write")[0]!);
    expect(q.expected).toBe("あ");
    expect(q.prompt).toContain("<b>a</b>");
  });
});

describe("strokes", () => {
  it("parses a KanjiVG file in stroke order", () => {
    const svg = `<svg><g id="kvg:StrokePaths_03042"><path id="kvg:03042-s1" d="M1,1L2,2"/><path id="kvg:03042-s2" kvg:type="x" d="M3,3"/></g>
<g id="kvg:StrokeNumbers_03042"><text transform="matrix(1 0 0 1 10.5 20)">1</text><text transform="matrix(1 0 0 1 30 40)">2</text></g></svg>`;
    const g = parseGlyph(svg);
    expect(g.strokes).toEqual(["M1,1L2,2", "M3,3"]);
    expect(g.numbers).toEqual([{ x: 10.5, y: 20 }, { x: 30, y: 40 }]);
    expect(orderSvg([g]).match(/<path transform/g)).toHaveLength(2 * 3); // 3 panels × 2 strokes
  });
});
