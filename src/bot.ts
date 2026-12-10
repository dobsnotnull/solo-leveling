import { Bot, InlineKeyboard, InputFile, type Context } from "grammy";
import type { Env } from "./config.js";
import { isCharacter, kindLabel, type Item, type Skill } from "./content.js";
import { buildRead, buildWrite, describe, normalize, type Question } from "./quiz.js";
import type { Strokes } from "./strokes.js";
import { levelOf, rankOf, type Card, type System, type XpEvent } from "./system.js";

type Mode = Skill | "mix";

interface Session {
  token: string;
  mode: Mode;
  queue: Card[];
  current?: Question;
  answered: boolean;
  retried: Set<string>;
  right: number;
  wrong: number;
  xp: number;
}

const bar = (n: number, of: number, width = 10) => {
  const f = of <= 0 ? width : Math.min(width, Math.round((n / of) * width));
  return "█".repeat(f) + "░".repeat(width - f);
};
const tick = (n: number, of: number) => (n >= of ? "✅" : "▫️");

export function createBot(env: Env, sys: System, strokes: Strokes) {
  const bot = new Bot(env.BOT_TOKEN);
  let session: Session | null = null;
  let lastBatch: Item[] = [];
  const owner = env.OWNER_ID;

  bot.use(async (ctx, next) => {
    if (ctx.from?.id !== owner) return;
    await next();
  });

  const send = (text: string, kb?: InlineKeyboard) =>
    bot.api.sendMessage(owner, text, { parse_mode: "HTML", reply_markup: kb });

  // ---- Rewards ---------------------------------------------------------------

  async function announce(evs: (XpEvent | null | undefined)[]) {
    for (const e of evs) {
      if (!e) continue;
      if (e.levelUp) await send(`⚔️ <b>LEVEL UP!</b>\n\nYou are now <b>Level ${e.levelUp}</b>.`);
      if (e.rankUp) await send(`👑 <b>RANK UP</b>\n\nThe System recognises you as an <b>${e.rankUp}</b>.`);
      if (e.levelDown) await send(`⬇️ You dropped to <b>Level ${e.levelDown}</b>.`);
    }
    const q = sys.checkQuest();
    if (q) {
      await send(
        `🏆 <b>DAILY QUEST COMPLETE</b>\n\n+${q.xp.amount} XP` +
        (q.streak > 1 ? ` (streak bonus included)\n🔥 Streak: <b>${q.streak} days</b>` : "") +
        `\n\nThe penalty has been lifted for today. Anything more is extra XP.`,
      );
      await announce([{ ...q.xp, amount: 0 }]);
    }
  }

  // ---- Quest window ----------------------------------------------------------------

  function questText(title = "DAILY QUEST") {
    const d = sys.dayRow();
    const q = sys.cfg.quest;
    const due = sys.dueCount();
    return (
      `📜 <b>${title}: Japanese Training</b>\n\n` +
      `${tick(d.learn, q.learn)} Learn new: ${Math.min(d.learn, q.learn)}/${q.learn}\n` +
      `${tick(d.read, q.read)} Read: ${Math.min(d.read, q.read)}/${q.read}\n` +
      `${tick(d.write, q.write)} Write: ${Math.min(d.write, q.write)}/${q.write}\n` +
      (d.photo ? `✅ Handwriting photo (bonus)\n` : `▫️ Handwriting photo (bonus +${sys.cfg.xp.photo} XP)\n`) +
      `\n${due ? `🗂 ${due} card${due === 1 ? "" : "s"} due for review.` : "🗂 Nothing due: reviews will use extra practice."}\n` +
      (d.done
        ? `\n<b>Complete.</b> 🔥 Streak: ${sys.streak()}`
        : `\n⚠️ Not finished by ${String(sys.cfg.day_ends_at).padStart(2, "0")}:00 → <b>−${sys.cfg.xp.penalty} XP</b> and the streak resets.`)
    );
  }
  const questKb = () =>
    new InlineKeyboard().text("🆕 Learn", "go:learn").text("📖 Read", "go:read").row().text("✍️ Write", "go:write").text("🔀 Mixed", "go:mix");

  // ---- Learning -----------------------------------------------------------------------

  async function teach(items: Item[]) {
    if (!items.length) {
      await send("🎌 You've learned everything in the System's content. Add more to <code>content/</code>, or keep reviewing.");
      return;
    }
    for (const i of items) {
      if (i.note) await send(`💡 ${i.note}`);
      const caption = `🆕 <b>NEW</b> · ${kindLabel[i.kind]}\n\n${describe(i)}` +
        (isCharacter(i) ? `\n\nTrace it 3× on paper, following the numbers.` : "");
      let sent = false;
      if (isCharacter(i)) {
        try {
          const png = await strokes.orderPng(i.jp);
          await bot.api.sendPhoto(owner, new InputFile(png, "strokes.png"), { caption, parse_mode: "HTML" });
          sent = true;
        } catch { /* offline or not in KanjiVG: text only */ }
      }
      if (!sent) await send(caption);
    }
    const evs = sys.learn(items);
    lastBatch = items;
    const xp = evs.reduce((s, e) => s + e.amount, 0);
    await send(
      `+${xp} XP for ${items.length} new.\n\nLock them in now?`,
      new InlineKeyboard().text("⚡ Quiz me on these", "lq").row().text("📜 Quest", "go:quest"),
    );
    await announce(evs);
  }

  async function learn(force = false) {
    const d = sys.dayRow();
    const left = sys.cfg.quest.learn - d.learn;
    if (left <= 0 && !force) {
      await send(
        `Today's ${sys.cfg.quest.learn} new are done. Going too fast makes reviews pile up, but you can.`,
        new InlineKeyboard().text(`➕ Learn ${sys.cfg.quest.learn} more`, "more").text("📖 Review instead", "go:mix"),
      );
      return;
    }
    await teach(sys.nextItems(left > 0 ? left : sys.cfg.quest.learn));
  }

  // ---- Sessions -----------------------------------------------------------------------

  async function start(mode: Mode, cards?: Card[]) {
    if (!sys.learnedIds().size) {
      await send("You haven't learned anything yet. Start here:", new InlineKeyboard().text("🆕 Learn", "go:learn"));
      return;
    }
    const picked = cards ?? sys.pickCards(sys.cfg.session_size, mode === "mix" ? undefined : mode);
    session = {
      token: Math.random().toString(36).slice(2, 8), mode, queue: picked, answered: true,
      retried: new Set(), right: 0, wrong: 0, xp: 0,
    };
    await next();
  }

  async function next() {
    const s = session;
    if (!s) return;
    const card = s.queue.shift();
    if (!card) return finish();
    s.answered = false;
    const q: Question = card.skill === "read" ? buildRead(card, sys.content, sys.learnedIds()) : buildWrite(card);
    s.current = q;
    const left = s.queue.length;
    const footer = `\n\n<i>${left} left · /stop to end</i>`;
    if (q.type === "read") {
      const long = q.options.some((o) => [...o].length > 22);
      const kb = new InlineKeyboard();
      let text = q.prompt;
      if (long) {
        text += "\n\n" + q.options.map((o, i) => `${i + 1}. ${o}`).join("\n");
        q.options.forEach((_, i) => kb.text(String(i + 1), `r:${s.token}:${i}`));
      } else {
        q.options.forEach((o, i) => { kb.text(o, `r:${s.token}:${i}`); if (i % 2) kb.row(); });
      }
      await send(text + footer, kb);
    } else {
      await send(q.prompt + footer, new InlineKeyboard().text("👁 Reveal", `v:${s.token}`));
    }
  }

  async function finish() {
    const s = session;
    session = null;
    if (!s) return;
    const total = s.right + s.wrong;
    await send(
      `🗡 <b>Session cleared</b>\n\n${s.right}/${total} right · +${s.xp} XP\n\n` + questText("QUEST"),
      questKb(),
    );
  }

  async function record(card: Card, correct: boolean) {
    const s = session!;
    s.answered = true;
    const ev = sys.grade(card, correct);
    if (correct) { s.right++; s.xp += ev?.amount ?? 0; }
    else {
      s.wrong++;
      // See it once more at the end of this session.
      if (!s.retried.has(card.item.id + card.skill)) { s.retried.add(card.item.id + card.skill); s.queue.push(card); }
    }
    await announce([ev]);
    return ev;
  }

  async function revealWrite(q: Extract<Question, { type: "write" }>, verdict?: string) {
    const caption = `${verdict ?? "Did you write it right?"}\n\n${describe(q.card.item)}`;
    const kb = verdict ? undefined : new InlineKeyboard().text("✅ Got it", `g:${session!.token}:1`).text("❌ Missed", `g:${session!.token}:0`);
    if (isCharacter(q.card.item)) {
      try {
        const png = await strokes.orderPng(q.expected);
        await bot.api.sendPhoto(owner, new InputFile(png, "strokes.png"), { caption, parse_mode: "HTML", reply_markup: kb });
        return;
      } catch { /* fall through to text */ }
    }
    await send(caption, kb);
  }

  // ---- Commands -----------------------------------------------------------------------

  bot.command("start", async () => {
    await bot.api.sendPhoto(owner, new InputFile("assets/logo.png"), {
      caption:
        `<b>[ SYSTEM ]</b>\n\nPlayer <b>${env.PLAYER_NAME}</b>, you have been chosen.\n\n` +
        `Every day the System gives you a quest: learn new characters, read, and write Japanese. ` +
        `Clear it for XP. Fail it and pay the penalty.\n\n` +
        `Path: hiragana → katakana → kanji, with words and sentences unlocking as you go.`,
      parse_mode: "HTML",
    });
    await send(questText(), questKb());
  });
  bot.command("help", (ctx) => ctx.reply(HELP, { parse_mode: "HTML" }));
  bot.command("quest", () => send(questText(), questKb()));
  bot.command("learn", () => learn());
  bot.command("review", () => start("mix"));
  bot.command("read", () => start("read"));
  bot.command("write", () => start("write"));
  bot.command("status", () => send(statusText()));
  bot.command("chart", () => send(chartText()));
  bot.command("stop", async () => {
    if (!session) return void (await send("No session running."));
    await finish();
  });

  // ---- Buttons ------------------------------------------------------------------------

  bot.callbackQuery(/^go:(\w+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const what = ctx.match[1];
    if (what === "learn") await learn();
    else if (what === "quest") await send(questText(), questKb());
    else await start(what as Mode);
  });
  bot.callbackQuery("more", async (ctx) => { await ctx.answerCallbackQuery(); await learn(true); });
  bot.callbackQuery("lq", async (ctx) => {
    await ctx.answerCallbackQuery();
    const ids = new Set(lastBatch.map((i) => i.id));
    const cards = sys.pickCards(10_000).filter((c) => ids.has(c.item.id));
    await start("mix", cards.sort((a, b) => (a.skill === b.skill ? 0 : a.skill === "read" ? -1 : 1)));
  });

  bot.callbackQuery(/^r:(\w+):(\d)$/, async (ctx) => {
    const s = session;
    if (!s || s.token !== ctx.match[1] || s.answered || s.current?.type !== "read") return void (await ctx.answerCallbackQuery("That question has expired."));
    const q = s.current;
    const ok = Number(ctx.match[2]) === q.correct;
    await ctx.answerCallbackQuery(ok ? "✅" : "❌");
    const ev = await record(q.card, ok);
    const verdict = ok ? `✅ <b>Correct</b> · +${ev?.amount ?? 0} XP` : `❌ <b>Wrong</b>, you picked ${q.options[Number(ctx.match[2])]}`;
    await ctx.editMessageText(`${q.prompt}\n\n${verdict}\n${q.explain}`, { parse_mode: "HTML" }).catch(() => {});
    await next();
  });

  bot.callbackQuery(/^v:(\w+)$/, async (ctx) => {
    const s = session;
    await ctx.answerCallbackQuery();
    if (!s || s.token !== ctx.match[1] || s.answered || s.current?.type !== "write") return;
    await ctx.editMessageReplyMarkup().catch(() => {});
    await revealWrite(s.current);
  });

  bot.callbackQuery(/^g:(\w+):([01])$/, async (ctx) => {
    const s = session;
    if (!s || s.token !== ctx.match[1] || s.answered || s.current?.type !== "write") return void (await ctx.answerCallbackQuery("Already graded."));
    const ok = ctx.match[2] === "1";
    await ctx.answerCallbackQuery(ok ? "✅" : "❌");
    await ctx.editMessageReplyMarkup().catch(() => {});
    const ev = await record(s.current.card, ok);
    await send(ok ? `✅ +${ev?.amount ?? 0} XP` : "❌ It comes back soon.");
    await next();
  });

  // ---- Typed answers and photos --------------------------------------------------------

  bot.on("message:text", async (ctx) => {
    const s = session;
    if (!s?.current || s.answered) {
      return void (await ctx.reply("Tap a button, or use /quest, /learn, /review, /read, /write, /status."));
    }
    const typed = normalize(ctx.message.text);
    if (s.current.type === "write") {
      const q = s.current;
      const ok = q.accept.some((a) => normalize(a) === typed);
      if (!ok && q.card.item.kana && q.card.item.kana !== q.card.item.jp && typed === normalize(q.card.item.kana)) {
        return void (await ctx.reply("That's the reading. Now write it with the kanji (or tap Reveal)."));
      }
      const ev = await record(q.card, ok);
      await revealWrite(q, ok ? `✅ <b>Correct</b> · +${ev?.amount ?? 0} XP` : `❌ You wrote ${ctx.message.text}`);
      return next();
    }
    // Reading question: typing the answer works too.
    const q = s.current;
    const pick = q.options.findIndex((o) => normalize(o.toLowerCase()) === typed.toLowerCase());
    if (pick === -1) return void (await ctx.reply("Pick one of the buttons (or type the answer exactly)."));
    const ok = pick === q.correct;
    const ev = await record(q.card, ok);
    await ctx.reply(`${ok ? `✅ <b>Correct</b> · +${ev?.amount ?? 0} XP` : "❌ <b>Wrong</b>"}\n${q.explain}`, { parse_mode: "HTML" });
    await next();
  });

  bot.on("message:photo", async (ctx) => {
    const ev = sys.photo();
    if (!ev) return void (await ctx.reply("📸 Nice. Today's photo bonus is already claimed. Keep writing."));
    await ctx.reply(`📸 Handwriting logged. +${ev.amount} XP`);
    await announce([ev]);
  });

  bot.catch((err) => console.error("bot error:", err.error));

  // ---- Windows ------------------------------------------------------------------------

  function statusText() {
    const xp = sys.totalXp();
    const lv = levelOf(xp);
    const rank = rankOf(lv.level);
    const p = sys.progressByKind();
    const line = (k: keyof typeof kindLabel) => {
      const o = p[k] ?? { total: 0, learned: 0, mastered: 0 };
      return `${kindLabel[k].padEnd(9)} ${String(o.learned).padStart(3)}/${String(o.total).padEnd(3)} ★${o.mastered}`;
    };
    return (
      `<b>━━━ STATUS ━━━</b>\n\n` +
      `Name: <b>${env.PLAYER_NAME}</b>\nLevel: <b>${lv.level}</b>\nRank: <b>${rank.title}</b>\n` +
      `XP: ${bar(lv.into, lv.need)} ${lv.into}/${lv.need}  (total ${xp})\n` +
      `🔥 Streak: ${sys.streak()} · best ${sys.bestStreak()}\n\n` +
      `<pre>${(["hiragana", "katakana", "kanji", "word", "sentence"] as const).map(line).join("\n")}</pre>\n` +
      `<i>learned / total · ★ mastered (a month+ in memory)</i>`
    );
  }

  function chartText() {
    const learned = sys.learnedIds();
    const rows = ["あいうえお", "かきくけこ", "さしすせそ", "たちつてと", "なにぬねの", "はひふへほ", "まみむめも", "や　ゆ　よ", "らりるれろ", "わ　　　を", "ん　　　　"];
    const grid = (kata: boolean) =>
      rows.map((r) => [...r].map((c) => {
        if (c === "　") return "　";
        const ch = kata ? String.fromCodePoint(c.codePointAt(0)! + 0x60) : c;
        return learned.has(`${kata ? "k" : "h"}:${ch}`) ? ch : "・";
      }).join(" ")).join("\n");
    return `<b>Hiragana</b>\n<pre>${grid(false)}</pre>\n<b>Katakana</b>\n<pre>${grid(true)}</pre>\n<i>・ = not learned yet</i>`;
  }

  return { bot, send, questText, questKb, statusText, announce, isBusy: () => !!session };
}

const HELP = `<b>[ SYSTEM ] commands</b>

/quest — today's Daily Quest
/learn — new characters (with stroke order)
/read — reading drill
/write — writing drill: write on paper, reveal, grade yourself
/review — both, mixed
/status — level, rank, streak, progress
/chart — kana chart of what you know
/stop — end the current session

📸 Send a photo of your handwriting once a day for bonus XP.
⌨️ In writing drills you can also type the answer with a Japanese keyboard.`;
