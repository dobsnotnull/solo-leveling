import "dotenv/config";
import { join } from "node:path";
import { createBot } from "./bot.js";
import { loadConfig, loadEnv } from "./config.js";
import { CloudFile } from "./cloudfile.js";
import { loadContent } from "./content.js";
import { openDb } from "./db.js";
import { forgiveOldTaps, hostedUrl, startHosted } from "./hosted.js";
import { Strokes } from "./strokes.js";
import { System } from "./system.js";

// No reminders: the System only answers when you message it.
const env = loadEnv();
const cfg = loadConfig();
const content = loadContent();
const cloud = process.env.DATABASE_URL ? new CloudFile(process.env.DATABASE_URL, env.DATABASE_PATH, "system.db") : null;
if (cloud) console.log((await cloud.restore()) ? "progress loaded from the cloud" : "no progress in the cloud yet");
const db = openDb(env.DATABASE_PATH);
cloud?.watch({
  changes: () => (db.prepare("SELECT total_changes() AS n").get() as { n: number }).n,
  snapshot: (to) => void db.prepare("VACUUM INTO ?").run(to),
});
const sys = new System(db, cfg, content, env.TZ_NAME);
const strokes = new Strokes(join(process.cwd(), "data/kanjivg"));
const { bot } = createBot(env, sys, strokes);
forgiveOldTaps(bot);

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
let hosted: Awaited<ReturnType<typeof startHosted>> | undefined;
const stop = async () => {
  if (hosted) { hosted.stop(); await hosted.idle(); } else await bot.stop().catch(() => {});
  await cloud?.close();
  db.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
if (hostedUrl()) hosted = await startHosted(bot, { token: env.BOT_TOKEN, sequential: true, notice: {} });
else await bot.start({ drop_pending_updates: true });
