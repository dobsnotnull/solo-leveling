import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { Bot } from 'grammy';
import type { Update } from 'grammy/types';

/**
 * Runs the bot on a host that sleeps when idle (Render free). Telegram calls /telegram, which also wakes it.
 * Off unless WEBHOOK_URL is set (or Render's own RENDER_EXTERNAL_URL).
 */
export const hostedUrl = () => process.env.WEBHOOK_URL || process.env.RENDER_EXTERNAL_URL || '';

export interface HostedOptions {
  token: string;
  allowedUpdates?: ('message' | 'callback_query' | 'my_chat_member' | 'chat_member' | 'chat_join_request')[];
  /** One update at a time, like long polling does. */
  sequential?: boolean;
  /** Tell recent chats just before the host stops the bot. Leave out to sleep silently. */
  notice?: { sleepAfterMin?: number; wakeSeconds?: number };
}

export const sleepNotice = (seconds: number) =>
  `😴 It’s quiet, so I’m going to sleep soon. Your next message or tap will wake me, but the reply can take up to ${seconds} seconds. Send it once and wait for me.`;

/** Register before anything that answers taps: one that woke the bot is too old to answer, which must not stop it from working. */
export function forgiveOldTaps(bot: Bot) {
  bot.api.config.use(async (prev, method, payload, signal) => {
    const r = await prev(method, payload, signal);
    if (!r.ok && method === 'answerCallbackQuery') return { ok: true, result: true } as unknown as typeof r;
    return r;
  });
}

export async function startHosted(bot: Bot, o: HostedOptions) {
  const secret = createHash('sha256').update(`webhook:${o.token}`).digest('hex');
  const goodSecret = (h: unknown) => typeof h === 'string' && h.length === secret.length && timingSafeEqual(Buffer.from(h), Buffer.from(secret));
  const wake = o.notice?.wakeSeconds ?? Number(process.env.WAKE_SECONDS || 60);
  const quietMs = ((o.notice?.sleepAfterMin ?? 15) - 2) * 60_000;
  const active = new Set<number>();
  let timer: NodeJS.Timeout | undefined;
  const touch = (chat?: number) => {
    if (!o.notice) return;
    if (chat) active.add(chat);
    clearTimeout(timer);
    timer = setTimeout(() => {
      const chats = [...active];
      active.clear();
      for (const c of chats) void bot.api.sendMessage(c, sleepNotice(wake), { disable_notification: true }).catch(() => {});
    }, quietMs);
  };

  if (!bot.isInited()) await bot.init();
  const seen = new Set<number>();
  let last: Promise<unknown> = Promise.resolve();
  const handle = (u: Update) => {
    // Telegram resends what it got no answer for while the bot was waking up.
    if (seen.has(u.update_id)) return;
    seen.add(u.update_id);
    if (seen.size > 1000) seen.delete(seen.values().next().value!);
    const chat = (u.message ?? u.callback_query?.message)?.chat;
    touch(chat?.type === 'private' ? chat.id : undefined);
    const run = () => bot.handleUpdate(u).catch((e) => console.error('[hosted] update failed:', e));
    if (o.sequential) last = last.then(run);
    else void run();
  };

  const server = createServer((req, res) => {
    const end = (code: number, text = '') => void res.writeHead(code).end(text);
    if (req.method === 'GET') return end(req.url === '/health' || req.url === '/' ? 200 : 404, 'ok');
    if (req.method !== 'POST' || req.url !== '/telegram') return end(404);
    if (!goodSecret(req.headers['x-telegram-bot-api-secret-token'])) return end(401);
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (b: Buffer) => {
      size += b.length;
      if (size > 1_000_000) return void req.destroy();
      parts.push(b);
    });
    req.on('end', () => {
      let u: Update;
      try {
        u = JSON.parse(Buffer.concat(parts).toString('utf8')) as Update;
      } catch {
        return end(400);
      }
      end(200); // answer right away; the work can outlast Telegram's patience
      handle(u);
    });
  });
  await new Promise<void>((ok) => server.listen(Number(process.env.PORT || 3000), ok));
  await bot.api.setWebhook(`${hostedUrl().replace(/\/$/, '')}/telegram`, {
    secret_token: secret,
    allowed_updates: o.allowedUpdates ?? ['message', 'callback_query'],
  });
  console.log(`[hosted] @${bot.botInfo.username} on webhook`);
  return { stop: () => { clearTimeout(timer); server.close(); }, idle: () => last };
}
