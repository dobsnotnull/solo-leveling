// The game: what you've learned, what's due, XP, levels, the Daily Quest, and its penalty.
import type { Config } from "./config.js";
import type { Content, Item, Skill } from "./content.js";
import { isCharacter } from "./content.js";
import { getMeta, setMeta, type DB } from "./db.js";
import { addDays, dayOf } from "./time.js";

/** Minutes/days until a card comes back, by box. Wrong answers go to box 0. */
export const INTERVALS_MS = [10 * 60e3, 1, 3, 7, 14, 30, 90].map((d, i) => (i === 0 ? d : d * 86_400_000));
export const MASTERED_BOX = 5;

export const RANKS: [number, string, string][] = [
  [1, "E", "E-Rank Hunter"],
  [8, "D", "D-Rank Hunter"],
  [16, "C", "C-Rank Hunter"],
  [26, "B", "B-Rank Hunter"],
  [38, "A", "A-Rank Hunter"],
  [52, "S", "S-Rank Hunter"],
  [70, "National", "National Level Hunter"],
];

/** XP needed to go from level L to L+1. */
export const stepXp = (level: number) => 100 + 25 * (level - 1);

export function levelOf(xp: number): { level: number; into: number; need: number } {
  let level = 1;
  let left = Math.max(0, xp);
  while (left >= stepXp(level)) { left -= stepXp(level); level++; }
  return { level, into: left, need: stepXp(level) };
}

export function rankOf(level: number) {
  let r = RANKS[0]!;
  for (const x of RANKS) if (level >= x[0]) r = x;
  return { letter: r[1], title: r[2] };
}

export interface Day {
  day: string; learn: number; read: number; read_ok: number; write: number; write_ok: number;
  photo: number; done: number; judged: number;
}

export interface Card { item: Item; skill: Skill; box: number; due_at: number }

export interface XpEvent { amount: number; levelUp?: number; rankUp?: string; levelDown?: number }

export class System {
  constructor(
    public db: DB,
    public cfg: Config,
    public content: Content,
    public tz: string,
    public now: () => number = Date.now,
  ) {}

  today() { return dayOf(this.now(), this.tz, this.cfg.day_ends_at); }

  // ---- XP ---------------------------------------------------------------

  totalXp(): number {
    return (this.db.prepare("SELECT COALESCE(SUM(amount), 0) AS x FROM xp_log").get() as { x: number }).x;
  }

  addXp(amount: number, reason: string, day = this.today()): XpEvent {
    const before = this.totalXp();
    // XP never drops below zero.
    const real = amount < 0 ? -Math.min(before, -amount) : amount;
    if (real === 0 && amount !== 0) return { amount: 0 };
    this.db.prepare("INSERT INTO xp_log (at, day, amount, reason) VALUES (?, ?, ?, ?)").run(this.now(), day, real, reason);
    const a = levelOf(before).level;
    const b = levelOf(before + real).level;
    const ev: XpEvent = { amount: real };
    if (b > a) {
      ev.levelUp = b;
      const ra = rankOf(a).letter, rb = rankOf(b).letter;
      if (ra !== rb) ev.rankUp = rankOf(b).title;
    } else if (b < a) ev.levelDown = b;
    return ev;
  }

  // ---- Days and the Daily Quest -------------------------------------------

  dayRow(day = this.today()): Day {
    if (!getMeta(this.db, "first_day")) setMeta(this.db, "first_day", day);
    this.db.prepare("INSERT OR IGNORE INTO days (day) VALUES (?)").run(day);
    return this.db.prepare("SELECT * FROM days WHERE day = ?").get(day) as Day;
  }

  bump(field: "learn" | "read" | "read_ok" | "write" | "write_ok" | "photo", n = 1, day = this.today()) {
    this.dayRow(day);
    this.db.prepare(`UPDATE days SET ${field} = ${field} + ? WHERE day = ?`).run(n, day);
  }

  questMet(d: Day) {
    const q = this.cfg.quest;
    return d.learn >= q.learn && d.read >= q.read && d.write >= q.write;
  }

  /** Call after any progress. Returns the reward when the quest just got completed. */
  checkQuest(day = this.today()): { streak: number; xp: XpEvent } | null {
    const d = this.dayRow(day);
    if (d.done || !this.questMet(d)) return null;
    this.db.prepare("UPDATE days SET done = 1 WHERE day = ?").run(day);
    const streak = this.streak(day);
    const bonus = this.cfg.xp.streak_bonus * Math.min(Math.max(streak - 1, 0), 10);
    return { streak, xp: this.addXp(this.cfg.xp.quest + bonus, `quest ${day} (streak ${streak})`, day) };
  }

  /** Consecutive completed days ending today (or yesterday, if today isn't done yet). */
  streak(today = this.today()): number {
    const done = new Set((this.db.prepare("SELECT day FROM days WHERE done = 1").all() as { day: string }[]).map((r) => r.day));
    let d = done.has(today) ? today : addDays(today, -1);
    let n = 0;
    while (done.has(d)) { n++; d = addDays(d, -1); }
    return n;
  }

  bestStreak(): number {
    const days = (this.db.prepare("SELECT day FROM days WHERE done = 1 ORDER BY day").all() as { day: string }[]).map((r) => r.day);
    let best = 0, run = 0, prev = "";
    for (const d of days) { run = prev && addDays(prev, 1) === d ? run + 1 : 1; best = Math.max(best, run); prev = d; }
    return best;
  }

  /** Judge every finished day not judged yet. Failed days cost XP. */
  judge(): { day: string; failed: boolean; d: Day; xp?: XpEvent }[] {
    const today = this.today();
    const rows = this.db.prepare("SELECT * FROM days WHERE judged = 0 AND day < ? ORDER BY day").all(today) as Day[];
    const out = [];
    for (const d of rows) {
      // The first day is a free one: you may have started late.
      const failed = !d.done && d.day !== getMeta(this.db, "first_day");
      const xp = failed ? this.addXp(-this.cfg.xp.penalty, `penalty ${d.day}`, d.day) : undefined;
      this.db.prepare("UPDATE days SET judged = 1 WHERE day = ?").run(d.day);
      out.push({ day: d.day, failed, d, xp });
    }
    return out;
  }

  // ---- Learning and reviews ---------------------------------------------------

  learnedIds(): Set<string> {
    return new Set((this.db.prepare("SELECT item_id FROM learned").all() as { item_id: string }[]).map((r) => r.item_id));
  }

  /** Has every character this item uses been learned? */
  unlocked(item: Item, learned = this.learnedIds()): boolean {
    return item.needs.every((c) => learned.has(this.content.charIndex.get(c)!));
  }

  /** The next items to learn: characters in order, with up to 2 newly readable words/sentences mixed in. */
  nextItems(n: number): Item[] {
    const learned = this.learnedIds();
    const fresh = this.content.items.filter((i) => !learned.has(i.id));
    const chars = fresh.filter(isCharacter);
    const reads = fresh.filter((i) => !isCharacter(i) && this.unlocked(i, learned));
    // Mostly new characters, plus up to 2 words/sentences you can now read; more of those once characters run out.
    const extra = reads.slice(0, Math.max(Math.min(2, n), n - chars.length));
    const out = [...extra, ...chars].slice(0, n);
    return out;
  }

  learn(items: Item[]): XpEvent[] {
    const day = this.today(), now = this.now();
    const evs: XpEvent[] = [];
    const tx = this.db.transaction(() => {
      for (const i of items) {
        const r = this.db.prepare("INSERT OR IGNORE INTO learned (item_id, day, at) VALUES (?, ?, ?)").run(i.id, day, now);
        if (!r.changes) continue;
        this.db.prepare("INSERT OR IGNORE INTO cards (item_id, skill, box, due_at) VALUES (?, 'read', 0, ?)").run(i.id, now);
        if (i.kind !== "sentence") this.db.prepare("INSERT OR IGNORE INTO cards (item_id, skill, box, due_at) VALUES (?, 'write', 0, ?)").run(i.id, now);
        this.bump("learn", 1, day);
        evs.push(this.addXp(this.cfg.xp.learn, `learn ${i.jp}`, day));
      }
    });
    tx();
    return evs;
  }

  private toCard = (r: { item_id: string; skill: Skill; box: number; due_at: number }): Card | null => {
    const item = this.content.byId.get(r.item_id);
    return item ? { item, skill: r.skill, box: r.box, due_at: r.due_at } : null;
  };

  dueCount(skill?: Skill): number {
    const q = skill
      ? this.db.prepare("SELECT COUNT(*) AS n FROM cards WHERE due_at <= ? AND skill = ?").get(this.now(), skill)
      : this.db.prepare("SELECT COUNT(*) AS n FROM cards WHERE due_at <= ?").get(this.now());
    return (q as { n: number }).n;
  }

  /** Due cards first (oldest first); topped up with your weakest cards so there's always practice. */
  pickCards(n: number, skill?: Skill): Card[] {
    const where = skill ? "AND skill = ?" : "";
    const args = skill ? [skill] : [];
    const due = (this.db.prepare(`SELECT * FROM cards WHERE due_at <= ? ${where} ORDER BY due_at LIMIT ?`)
      .all(this.now(), ...args, n) as any[]).map(this.toCard).filter((c): c is Card => !!c);
    if (due.length < n) {
      const pool = (this.db.prepare(`SELECT * FROM cards WHERE due_at > ? ${where} ORDER BY box, RANDOM() LIMIT ?`)
        .all(this.now(), ...args, n - due.length) as any[]).map(this.toCard).filter((c): c is Card => !!c);
      due.push(...pool);
    }
    return shuffle(due);
  }

  /** Grade one answer. Only a due card moves between boxes; extra practice just earns XP. */
  grade(card: Card, correct: boolean): XpEvent | null {
    const now = this.now();
    const row = this.db.prepare("SELECT box, due_at FROM cards WHERE item_id = ? AND skill = ?").get(card.item.id, card.skill) as { box: number; due_at: number } | undefined;
    if (!row) return null;
    const wasDue = row.due_at <= now;
    let box = row.box;
    if (!correct) box = 0;
    else if (wasDue) box = Math.min(box + 1, INTERVALS_MS.length - 1);
    const due = !correct ? now + INTERVALS_MS[0]! : wasDue ? now + INTERVALS_MS[box]! : row.due_at;
    this.db.prepare(`UPDATE cards SET box = ?, due_at = ?, ${correct ? "right = right + 1" : "wrong = wrong + 1"} WHERE item_id = ? AND skill = ?`)
      .run(box, due, card.item.id, card.skill);
    const day = this.today();
    this.bump(card.skill, 1, day);
    if (!correct) return null;
    this.bump(card.skill === "read" ? "read_ok" : "write_ok", 1, day);
    return this.addXp(card.skill === "read" ? this.cfg.xp.read : this.cfg.xp.write, `${card.skill} ${card.item.jp}`, day);
  }

  photo(): XpEvent | null {
    const d = this.dayRow();
    if (d.photo) return null;
    this.bump("photo");
    return this.addXp(this.cfg.xp.photo, "handwriting photo");
  }

  // ---- Stats ----------------------------------------------------------------------

  progressByKind() {
    const rows = this.db.prepare(`
      SELECT l.item_id AS id, MIN(c.box) AS box FROM learned l LEFT JOIN cards c ON c.item_id = l.item_id GROUP BY l.item_id`).all() as { id: string; box: number | null }[];
    const box = new Map(rows.map((r) => [r.id, r.box ?? 0]));
    const out: Record<string, { total: number; learned: number; mastered: number }> = {};
    for (const i of this.content.items) {
      const o = (out[i.kind] ??= { total: 0, learned: 0, mastered: 0 });
      o.total++;
      if (box.has(i.id)) { o.learned++; if (box.get(i.id)! >= MASTERED_BOX) o.mastered++; }
    }
    return out;
  }

  week(endDay = this.today()) {
    const from = addDays(endDay, -6);
    const days = this.db.prepare("SELECT * FROM days WHERE day BETWEEN ? AND ? ORDER BY day").all(from, endDay) as Day[];
    const xp = (this.db.prepare("SELECT COALESCE(SUM(amount),0) AS x FROM xp_log WHERE day BETWEEN ? AND ?").get(from, endDay) as { x: number }).x;
    const sum = (k: keyof Day) => days.reduce((s, d) => s + Number(d[k]), 0);
    return {
      from, to: endDay, xp, done: sum("done"), learn: sum("learn"),
      read: sum("read"), read_ok: sum("read_ok"), write: sum("write"), write_ok: sum("write_ok"),
    };
  }
}

export function shuffle<T>(a: T[], rnd = Math.random): T[] {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j]!, b[i]!]; }
  return b;
}
