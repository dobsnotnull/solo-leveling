import { describe, expect, it } from "vitest";
import { levelOf, rankOf } from "../src/system.js";
import { DAY, HOUR, makeSystem } from "./helpers.js";

describe("levels", () => {
  it("climbs", () => {
    expect(levelOf(0).level).toBe(1);
    expect(levelOf(99).level).toBe(1);
    expect(levelOf(100).level).toBe(2);
    expect(levelOf(225).level).toBe(3);
    expect(rankOf(1).letter).toBe("E");
    expect(rankOf(52).letter).toBe("S");
  });
});

describe("learning", () => {
  it("teaches hiragana in order and unlocks words once their kana are known", () => {
    const { sys } = makeSystem();
    expect(sys.nextItems(5).map((i) => i.jp)).toEqual(["あ", "い", "う", "え", "お"]);
    sys.learn(sys.nextItems(5));
    // あいうえお → いいえ, いえ are now readable
    const next = sys.nextItems(5).map((i) => i.jp);
    expect(next.slice(0, 2)).toEqual(["いいえ", "いえ"]);
    expect(next.slice(2)).toEqual(["か", "き", "く"]);
  });

  it("gives XP and counts the quest", () => {
    const { sys } = makeSystem();
    const evs = sys.learn(sys.nextItems(5));
    expect(evs.reduce((s, e) => s + e.amount, 0)).toBe(25);
    expect(sys.dayRow().learn).toBe(5);
    expect(sys.dueCount()).toBe(10); // read + write for each
  });
});

describe("reviews", () => {
  it("moves a due card up a box and back to 0 when wrong", () => {
    const { sys, advance } = makeSystem();
    sys.learn(sys.nextItems(1));
    const [card] = sys.pickCards(1, "read");
    sys.grade(card!, true);
    expect(sys.dueCount("read")).toBe(0);
    advance(DAY + HOUR);
    const [again] = sys.pickCards(1, "read");
    sys.grade(again!, false);
    const row = sys.db.prepare("SELECT box, wrong FROM cards WHERE skill='read'").get() as any;
    expect(row).toEqual({ box: 0, wrong: 1 });
  });

  it("extra practice on a card that isn't due doesn't move it", () => {
    const { sys } = makeSystem();
    sys.learn(sys.nextItems(1));
    const [c] = sys.pickCards(1, "read");
    sys.grade(c!, true);
    const before = sys.db.prepare("SELECT box, due_at FROM cards WHERE skill='read'").get();
    const [practice] = sys.pickCards(1, "read");
    expect(sys.grade(practice!, true)?.amount).toBe(2);
    expect(sys.db.prepare("SELECT box, due_at FROM cards WHERE skill='read'").get()).toEqual(before);
  });
});

describe("daily quest", () => {
  function clear(sys: ReturnType<typeof makeSystem>["sys"]) {
    sys.learn(sys.nextItems(5));
    for (let i = 0; i < 25; i++) sys.grade(sys.pickCards(1, "read")[0]!, true);
    for (let i = 0; i < 10; i++) sys.grade(sys.pickCards(1, "write")[0]!, true);
    return sys.checkQuest();
  }

  it("completes once, with a growing streak bonus", () => {
    const { sys, advance } = makeSystem();
    expect(clear(sys)?.xp.amount).toBe(50);
    expect(sys.checkQuest()).toBeNull();
    advance(DAY);
    const r = clear(sys);
    expect(r?.streak).toBe(2);
    expect(r?.xp.amount).toBe(55);
  });

  it("penalises a failed day (but not the first) and breaks the streak", () => {
    const { sys, advance } = makeSystem();
    clear(sys);
    advance(DAY);
    sys.dayRow(); // day 2: bot running, nothing done
    advance(DAY);
    const xpBefore = sys.totalXp();
    const res = sys.judge();
    expect(res.map((r) => r.failed)).toEqual([false, true]);
    expect(sys.totalXp()).toBe(xpBefore - 30);
    expect(sys.streak()).toBe(0);
    expect(sys.judge()).toEqual([]);
  });

  it("counts 1 a.m. as the previous day", () => {
    const { sys, setNow } = makeSystem();
    setNow(Date.parse("2026-12-11T00:30:00Z")); // 01:30 in Lagos
    expect(sys.today()).toBe("2026-12-10");
    setNow(Date.parse("2026-12-11T03:30:00Z")); // 04:30
    expect(sys.today()).toBe("2026-12-11");
  });

  it("XP never goes below zero", () => {
    const { sys } = makeSystem();
    sys.addXp(10, "x");
    expect(sys.addXp(-30, "penalty").amount).toBe(-10);
    expect(sys.totalXp()).toBe(0);
  });
});
