import "dotenv/config";
import { join } from "node:path";
import cron from "node-cron";
import { InlineKeyboard } from "grammy";
import { createBot } from "./bot.js";
import { loadConfig, loadEnv } from "./config.js";
import { loadContent } from "./content.js";
import { openDb } from "./db.js";
import { Strokes } from "./strokes.js";
import { System } from "./system.js";

const env = loadEnv();
const cfg = loadConfig();
const content = loadContent();
const db = openDb(env.DATABASE_PATH);
const sys = new System(db, cfg, content, env.TZ_NAME);
const strokes = new Strokes(join(process.cwd(), "data/kanjivg"));
const app = createBot(env, sys, strokes);
const { send } = app;

const at = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return `${m} ${h}`; };
const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const job = (expr: string, fn: () => Promise<unknown>) =>
  cron.schedule(expr, () => { fn().catch((e) => console.error("job failed:", e)); }, { timezone: env.TZ_NAME });

async function judge() {
  for (const r of sys.judge()) {
    if (!r.failed) continue;
    await send(
      `☠️ <b>PENALTY</b>\n\nThe Daily Quest for ${r.day} was not completed ` +
      `(learn ${r.d.learn}/${cfg.quest.learn}, read ${r.d.read}/${cfg.quest.read}, write ${r.d.write}/${cfg.quest.write}).\n\n` +
      `<b>−${-(r.xp?.amount ?? 0)} XP</b>. Streak reset.`,
    );
    await app.announce([r.xp]);
  }
}

const r = cfg.reminders;
job(`${at(r.morning)} * * *`, async () => {
  await judge();
  await send(app.questText(), app.questKb());
});
job(`${at(r.afternoon)} * * *`, async () => {
  const d = sys.dayRow();
  if (d.done || d.learn + d.read + d.write > 0) return;
  await send("⏳ Half the day is gone and the quest hasn't started. Ten minutes is enough to begin.", app.questKb());
});
job(`${at(r.evening)} * * *`, async () => {
  if (sys.dayRow().done) return;
  await send(app.questText("QUEST CHECK"), app.questKb());
});
job(`${at(r.warning)} * * *`, async () => {
  if (sys.dayRow().done) return;
  await send(`⚠️ <b>WARNING</b>\n\nThe quest is still open. Penalty at ${String(cfg.day_ends_at).padStart(2, "0")}:00.\n\n` + app.questText("QUEST"), app.questKb());
});
const [wd, wt] = r.weekly.split(" ") as [string, string];
job(`${at(wt)} * * ${DOW[wd]}`, async () => {
  const w = sys.week();
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
  await send(
    `📊 <b>WEEKLY REPORT</b> (${w.from} → ${w.to})\n\n` +
    `Quests cleared: <b>${w.done}/7</b>\nXP earned: <b>${w.xp}</b>\nNew learned: ${w.learn}\n` +
    `Reading: ${w.read_ok}/${w.read} (${pct(w.read_ok, w.read)})\nWriting: ${w.write_ok}/${w.write} (${pct(w.write_ok, w.write)})\n` +
    `🔥 Streak: ${sys.streak()}\n\n` + app.statusText(),
    new InlineKeyboard().text("📜 Quest", "go:quest"),
  );
});
// Judge right after the day ends, and every hour in case the laptop was asleep.
job(`1 ${cfg.day_ends_at} * * *`, judge);
job(`17 * * * *`, judge);

await app.bot.api.setMyCommands([
  { command: "quest", description: "Today's Daily Quest" },
  { command: "learn", description: "Learn new characters" },
  { command: "read", description: "Reading drill" },
  { command: "write", description: "Writing drill" },
  { command: "review", description: "Mixed review" },
  { command: "status", description: "Level, rank, streak, progress" },
  { command: "chart", description: "Kana chart" },
  { command: "stop", description: "End the session" },
  { command: "help", description: "How it works" },
]);
sys.dayRow(); // today counts from the moment the System is running
await judge();
console.log(`System online · ${content.items.length} items · day ${sys.today()}`);
const stop = () => { app.bot.stop(); db.close(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
await app.bot.start({ drop_pending_updates: true });
