import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

const hhmm = z.string().regex(/^\d{1,2}:\d{2}$/);

const Schema = z.object({
  day_ends_at: z.number().int().min(0).max(12),
  quest: z.object({ learn: z.number().int().min(0), read: z.number().int().min(0), write: z.number().int().min(0) }),
  session_size: z.number().int().min(3).max(50),
  xp: z.object({
    learn: z.number(), read: z.number(), write: z.number(), photo: z.number(),
    quest: z.number(), streak_bonus: z.number(), penalty: z.number(),
  }),
  reminders: z.object({
    morning: hhmm, afternoon: hhmm, evening: hhmm, warning: hhmm,
    weekly: z.string().regex(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d{1,2}:\d{2}$/),
  }),
});

export type Config = z.infer<typeof Schema>;

export function loadConfig(file = join(process.cwd(), "config/system.yaml")): Config {
  return Schema.parse(parse(readFileSync(file, "utf8")));
}

export function loadEnv() {
  const e = z.object({
    BOT_TOKEN: z.string().min(20),
    OWNER_ID: z.coerce.number().int(),
    PLAYER_NAME: z.string().default("Hunter"),
    DATABASE_PATH: z.string().default("./data/system.db"),
    TZ_NAME: z.string().default("Africa/Lagos"),
  }).parse(process.env);
  return e;
}
export type Env = ReturnType<typeof loadEnv>;
