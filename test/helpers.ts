import { loadConfig } from "../src/config.js";
import { loadContent } from "../src/content.js";
import { openDb } from "../src/db.js";
import { System } from "../src/system.js";

export function makeSystem(start = Date.parse("2026-12-10T10:00:00Z")) {
  let now = start;
  const sys = new System(openDb(":memory:"), loadConfig(), loadContent(), "Africa/Lagos", () => now);
  return { sys, advance: (ms: number) => { now += ms; }, setNow: (t: number) => { now = t; } };
}
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
