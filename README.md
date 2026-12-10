<p align="center">
  <img src="assets/logo.png" width="160" alt="字">
</p>

<h1 align="center">Solo Leveling: Japanese</h1>

<p align="center">
  A Telegram bot that turns learning to <b>read and write Japanese</b> into a Solo Leveling–style System.<br>
  Daily Quests, XP, levels, ranks, streaks, and a penalty when you skip a day.
</p>

---

The logo is **字** (*ji*): "character, letter". That's what you're here to learn.

## What it does

Every morning the System sends a **Daily Quest**:

| Quest | Default | What it means |
|---|---|---|
| 🆕 Learn | 5 | New characters, words or sentences, each with a stroke-order picture |
| 📖 Read | 25 | See Japanese, pick the sound or meaning |
| ✍️ Write | 10 | See the sound or meaning, write it on paper, reveal the stroke order, grade yourself (or type it with a Japanese keyboard and the bot checks it) |
| 📸 Bonus | 1 | Send a photo of your handwriting |

Clear all three before the day ends (04:00 by default, so late-night study still counts) for **+50 XP** plus a streak bonus.
If you miss it, you lose **30 XP** and your streak resets.

### The path

1. **Hiragana**: 46 basic, 25 with ゛/゜ marks, 33 combos like きゃ
2. **Katakana**: the same 104
3. **Kanji**: 102 JLPT N5 kanji, with meanings plus on/kun readings
4. **Words** (140) and **sentences** (22) unlock as soon as you know every character in them, so you start reading real Japanese within the first few days

Each item becomes two cards, **read** and **write**, which come back on a spaced-repetition schedule (10 min → 1 → 3 → 7 → 14 → 30 → 90 days).
Get one wrong and it starts over. A card that's survived 30+ days counts as ★ mastered.

### Stroke order

Every kana and kanji comes with a stroke-order strip: the full character with numbered strokes, then one panel per stroke with the new stroke in red.

<p align="center"><img src="docs/stroke-example.png" width="520" alt="Stroke order for 書"></p>

### Levels and ranks

XP to the next level is `100 + 25 × (level − 1)`.

| Level | Rank |
|---|---|
| 1 | E-Rank Hunter |
| 8 | D-Rank |
| 16 | C-Rank |
| 26 | B-Rank |
| 38 | A-Rank |
| 52 | S-Rank |
| 70 | National Level Hunter |

## Commands

| | |
|---|---|
| `/quest` | Today's Daily Quest |
| `/learn` | New characters with stroke order |
| `/read` | Reading drill |
| `/write` | Writing drill |
| `/review` | Mixed |
| `/status` | Level, rank, XP bar, streak, progress |
| `/chart` | Kana chart of what you know |
| `/stop` | End the current session |

Reminders (all times in your timezone, editable): 08:00 quest, 14:00 nudge if you haven't started, 20:00 check, 23:00 last warning, Sunday 21:00 weekly report.

## Run it

You need Node 20+ and a bot token from [@BotFather](https://t.me/BotFather).

```bash
git clone https://github.com/dobsnotnull/solo-leveling.git
cd solo-leveling
npm install
cp .env.example .env        # fill in BOT_TOKEN and OWNER_ID
npm run strokes:fetch       # optional: cache all stroke data up front
npm run build && npm start
```

The bot answers only `OWNER_ID`. Progress lives in a SQLite file (`data/system.db`).

To keep it running, use the systemd user service in [`deploy/`](deploy/solo-leveling.service).

## Make it yours

- **`config/system.yaml`**: quest sizes, XP values, penalty, reminder times, when the day ends
- **`content/kanji.yaml`**, **`content/words.yaml`**, **`content/sentences.yaml`**: add lines and they join the queue. A word or sentence only appears once you've learned every character it uses, and the bot refuses to start if one uses a character it never teaches.

```bash
npm test          # tests
npm run logo 字   # redraw the logo from any character
```

## Credits

Stroke data is from [KanjiVG](https://kanjivg.tagaini.net) by Ulrich Apel, used under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). The logo is drawn from it and shared under the same license. The code is MIT.

Inspired by *Solo Leveling*. This is an unofficial fan project for personal study.
