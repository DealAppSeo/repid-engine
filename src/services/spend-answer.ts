import type { Request, Response } from 'express';

/**
 * The owner's Yes or No to "allow more spending today?". Reached only from the operator webhook, after its secret check
 * and its admin-chat check. The button carries the question's own one-time secret, and the database decides
 * (spend_guard_decide): it takes the first answer, for that day only.
 *
 * Always 200, so Telegram does not send the tap again.
 */
export async function handleSpendAnswer(req: Request, res: Response): Promise<void> {
  const cb = (req.body as any)?.callback_query ?? {};
  const m = /^sg:([yn]):([0-9a-f]{8}:[0-9a-f]{32})$/.exec(String(cb.data ?? ''));
  const chat = cb.message?.chat?.id;
  let message = 'That button is not one of mine. Nothing changed.';
  let decided = false;
  if (m) {
    try {
      const { db } = require('../db') as typeof import('../db'); // here, so loading the webhook does not need a database
      const { data, error } = await db.rpc('spend_guard_decide', { p_ask: m[2], p_approve: m[1] === 'y', p_by: `telegram:${chat}` });
      if (error) throw new Error(error.message);
      message = String(data?.message ?? 'No answer came back. Nothing is confirmed.');
      decided = data?.ok === true;
    } catch (e: any) {
      console.error('[spend-answer] not recorded:', e?.message ?? e);
      message = 'I could not save that, so the limit has not changed. Please tap again.';
    }
  }
  const call = (method: string, body: object) =>
    fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
    }).catch((e) => console.warn(`[spend-answer] ${method} failed:`, e?.message ?? e));
  await call('answerCallbackQuery', { callback_query_id: cb.id, text: message, show_alert: !decided });
  if (decided) {
    await call('editMessageReplyMarkup', { chat_id: chat, message_id: cb.message?.message_id, reply_markup: { inline_keyboard: [] } });
    await call('sendMessage', { chat_id: chat, text: message });
  }
  res.sendStatus(200);
}
