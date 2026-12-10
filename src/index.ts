import "dotenv/config";
import { join } from "node:path";
import { createBot } from "./bot.js";
import { loadConfig, loadEnv } from "./config.js";
import { loadContent } from "./content.js";
import { openDb } from "./db.js";
import { Strokes } from "./strokes.js";
import { System } from "./system.js";

// No reminders: the System only answers when you message it.
const env = loadEnv();
const cfg = loadConfig();
const content = loadContent();
const db = openDb(env.DATABASE_PATH);
const sys = new System(db, cfg, content, env.TZ_NAME);
const strokes = new Strokes(join(process.cwd(), "data/kanjivg"));
const { bot } = createBot(env, sys, strokes);

await bot.api.setMyCommands([
  { command: "quest", description: "Today's Daily Quest" },
  { command: "learn", description: "Learn new characters" },
  { command: "read", description: "Reading drill" },
  { command: "write", description: "Writing drill" },
  { command: "review", description: "Mixed review" },
  { command: "status", description: "XP, streak, progress" },
  { command: "chart", description: "Kana chart" },
  { command: "stop", description: "End the session" },
  { command: "help", description: "How it works" },
]);
console.log(`System online · ${content.items.length} items · day ${sys.today()}`);
const stop = () => { bot.stop(); db.close(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
await bot.start({ drop_pending_updates: true });
