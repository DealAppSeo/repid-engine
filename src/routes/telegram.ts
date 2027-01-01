import express from 'express';
import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { handleHitlCallback } from '../services/hitl-callback-handler';
import { handleSpendAnswer } from '../services/spend-answer';
import { listAgentControls, setAgentEnabled } from '../services/agent-controls';
import { fetchVerticalLeaderboard } from '../services/vertical-leaderboard';
import { getMetricsSnapshot } from '../services/metrics-snapshot';
const router = express.Router();

const supabase = createClient(
  process.env.SUPABASE_URL || 'http://localhost:54321',
  process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || 'dummy-key'
);

export async function sendTelegramAlert(message: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: message, parse_mode: 'HTML' })
    });
  } catch(e) { console.error('Telegram alert failed:', e); }
}

// Like sendTelegramAlert but per-call chat_id + returns the Telegram message_id so
// callers can store it for later round-trip correlation (V1.6 approve/deny on the
// notification dispatcher path). Additive — does not affect sendTelegramAlert.
export interface TelegramInlineKeyboard {
  inline_keyboard: Array<Array<{ text: string; callback_data: string }>>;
}

export async function sendTelegramMessage(
  chatId: string,
  html: string,
  inlineKeyboard?: TelegramInlineKeyboard,
): Promise<{ ok: boolean; message_id?: number; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, error: 'TELEGRAM_BOT_TOKEN not configured' };
  const body: Record<string, any> = {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (inlineKeyboard) body.reply_markup = inlineKeyboard;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) {
      return { ok: false, error: `tg ${r.status}: ${JSON.stringify(j).slice(0, 200)}` };
    }
    return { ok: true, message_id: j.result?.message_id };
  } catch (e: any) {
    return { ok: false, error: `network: ${e.message ?? String(e)}` };
  }
}

// ─── Fail closed when unset (2026-10-14) ─────────────────────────────────────────────────────
// Both checks below used to pass when their variable was UNSET: the webhook skipped the
// X-Telegram-Bot-Api-Secret-Token check without TELEGRAM_WEBHOOK_SECRET, and every chat counted
// as the admin chat without TELEGRAM_ADMIN_CHAT_ID / TELEGRAM_CHAT_ID. An unconfigured service
// is the common case, so "unset" has to mean "refuse", not "allow".

export const WEBHOOK_SECRET_MISSING =
  '[telegram] TELEGRAM_WEBHOOK_SECRET is not set, so /api/v1/telegram/webhook refuses every update (401). '
  + 'To enable: set TELEGRAM_WEBHOOK_SECRET on this service, then POST /api/v1/telegram/set-webhook '
  + '(with that secret in X-Telegram-Bot-Api-Secret-Token) so Telegram sends it on every update.';
export const ADMIN_CHAT_MISSING =
  '⛔ Control commands are disabled: no admin chat is configured (set TELEGRAM_ADMIN_CHAT_ID).';

function webhookSecret(): string {
  return (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
}

/**
 * True only when a secret is configured AND the header matches it. Both sides are hashed first,
 * so timingSafeEqual always compares two 32-byte digests: no early return on a length mismatch,
 * and the comparison time says nothing about the secret's length.
 */
export function webhookSecretMatches(provided: unknown): boolean {
  const expected = webhookSecret();
  if (!expected || typeof provided !== 'string') return false;
  const a = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

/** True only when an admin chat is configured AND this chat is it. Unset never matches. */
export function isAdminChat(chatId: unknown): boolean {
  const admin = (process.env.TELEGRAM_ADMIN_CHAT_ID || process.env.TELEGRAM_CHAT_ID || '').trim();
  return admin !== '' && String(chatId) === admin;
}

let missingSecretLogged = false;
function logMissingSecretOnce(): void {
  if (missingSecretLogged) return;
  missingSecretLogged = true;
  console.error(WEBHOOK_SECRET_MISSING);
}
// Loud at boot, not only on the first update.
if (!webhookSecret()) logMissingSecretOnce();

router.post('/webhook', async (req, res) => {
  // Applies to ALL update types, including callback_query. No secret configured = refuse.
  if (!webhookSecret()) {
    logMissingSecretOnce();
    return res.sendStatus(401);
  }
  if (!webhookSecretMatches(req.headers['x-telegram-bot-api-secret-token'])) {
    return res.sendStatus(401);
  }

  // V1.6: callback_query branch (additive) — handles HITL approve/deny button taps.
  // Behind the secret check above AND the admin-chat check: only the operator chat can decide.
  // handleHitlCallback adds its own HMAC check and expected_chat_id binding on top.
  if ((req.body as any)?.callback_query) {
    const cbChatId = (req.body as any).callback_query?.message?.chat?.id;
    if (!isAdminChat(cbChatId)) {
      console.warn('[telegram] callback_query refused: not the admin chat, or no admin chat is configured');
      return res.sendStatus(200); // 200 so Telegram does not retry; nothing was decided
    }
    if (String((req.body as any).callback_query?.data ?? '').startsWith('sg:')) return handleSpendAnswer(req, res);
    return handleHitlCallback(req, res);
  }

  const { message } = req.body;
  if (!message?.text) return res.sendStatus(200);
  const chatId = message.chat.id;
  const text = message.text.toLowerCase().trim();
  const rawText = message.text.trim();
  let reply = '';

  const adminConfigured = (process.env.TELEGRAM_ADMIN_CHAT_ID || process.env.TELEGRAM_CHAT_ID || '').trim() !== '';

  try {
    const sleepMatch = rawText.match(/^\/sleep\s+(\S+)/i);
    const wakeMatch = rawText.match(/^\/wake\s+(\S+)/i);

    if (sleepMatch || wakeMatch) {
      if (!adminConfigured) {
        reply = ADMIN_CHAT_MISSING;
      } else if (!isAdminChat(chatId)) {
        reply = '⛔ Control commands restricted to admin chat.';
      } else {
        const agentArg = (sleepMatch?.[1] || wakeMatch?.[1])!;
        const enabled = !!wakeMatch;
        const row = await setAgentEnabled(agentArg, enabled, 'telegram', enabled ? 'telegram /wake' : 'telegram /sleep');
        reply = `${enabled ? '🟢' : '💤'} <b>${row.agent_name}</b> → ${enabled ? 'AWAKE' : 'SLEEPING'}\n`
          + `agent_controls.enabled=${row.enabled}\n`
          + `updated: ${row.updated_at}`;
      }
    }
    else if (text === '/status' || text === '/s') {
      const controls = await listAgentControls();
      const { data: hb } = await supabase
        .from('agent_heartbeat')
        .select('agent_name,status,last_ping');
      const hbByName = new Map((hb || []).map((h: any) => [h.agent_name, h]));

      const controlLines = controls.map((c) => {
        const fullName = c.agent_name.startsWith('trinity-') ? c.agent_name : `trinity-${c.agent_name}`;
        const ping = hbByName.get(fullName);
        const live = ping?.last_ping
          ? (Date.now() - new Date(ping.last_ping).getTime()) < 5 * 60 * 1000
          : false;
        return `${c.enabled ? '🟢' : '💤'} ${c.agent_name}: ${c.enabled ? 'work' : 'heartbeat-only'}`
          + `${live ? ' (live)' : ''}`;
      });

      const lb = await fetchVerticalLeaderboard();
      const topOverall = lb.overall.slice(0, 6);
      const topVerticals = Object.entries(lb.by_vertical)
        .filter(([, entries]) => entries.length > 0)
        .slice(0, 3)
        .map(([v, entries]) => `  ${v}: ${entries[0]!.agent_name} (${entries[0]!.domain_pct ?? entries[0]!.current_repid}%)`);

      reply = `🤖 <b>TRINITY SYMPHONY</b>\n`
        + `<b>Controls</b>\n${controlLines.join('\n') || '(none)'}\n\n`
        + `<b>Leaderboard (Trinity 12)</b>\n`
        + topOverall.map((a, i) =>
          `${i + 1}. ${a.agent_name}: ${a.current_repid} RepID (${a.tier})`
        ).join('\n')
        + (topVerticals.length ? `\n\n<b>Top verticals</b>\n${topVerticals.join('\n')}` : '');
    }
    else if (text === '/health' || text === '/h') {
      const health = await supabase.rpc('daily_system_health_check');
      const alerts = (health.data||[]).filter((r:any)=>r.action_required);
      reply = alerts.length === 0
        ? '✅ <b>ALL SYSTEMS OK</b>\nHAL thresholds intact\nNo stalled tasks\nVDR consistent'
        : '⚠️ <b>ALERTS</b>\n'
          + alerts.map((a:any)=>`❌ ${a.check_name}: ${a.detail}`).join('\n');
    }
    else if (text === '/hal') {
      const { data } = await supabase
        .from('repid_score_events')
        .select('hal_score,hallucination_caught,task_domain,created_at')
        .order('created_at', { ascending: false })
        .limit(5);
      const caught = (await supabase.from('repid_score_events')
        .select('id',{count:'exact'}).eq('hallucination_caught',true)).count||0;
      reply = `🛡️ <b>HAL STATUS</b>\nTotal caught: ${caught}\n\n`
        + (data||[]).map(e=>
          `${e.hallucination_caught?'🚨':'✅'} [${e.task_domain}] `
          +`score: ${(e.hal_score||0).toFixed(3)}`
        ).join('\n');
    }
    else if (text === '/tasks' || text === '/t') {
      const { data } = await supabase
        .from('trinity_tasks')
        .select('title,agent_assigned,status')
        .eq('status','pending')
        .order('priority', { ascending: true })
        .limit(8);
      reply = data?.length
        ? `📋 <b>PENDING TASKS (${data.length})</b>\n`
          + data.map(t=>`• ${t.agent_assigned||'unassigned'}: `
            +`${t.title.substring(0,45)}`).join('\n')
        : '📋 No pending tasks — agents need new work';
    }
    else if (text === '/chain') {
      const { data } = await supabase
        .from('repid_agents')
        .select('agent_name,current_repid,erc8004_address')
        .in('agent_name',['SOPHIA','GUARDIAN','TORCH','GCM']);
      reply = `⛓️ <b>ON-CHAIN AGENTS (Base Sepolia)</b>\n`
        + (data||[]).map(a=>
          `${a.agent_name} (${a.current_repid})\n`
          +`<code>${a.erc8004_address?.substring(0,20)}...</code>`
        ).join('\n');
    }
    else if (text === '/vdr') {
      const { data } = await supabase
        .from('repid_agents')
        .select('agent_name,vdr_count,current_repid')
        .order('vdr_count', { ascending: false })
        .limit(8);
      reply = `📊 <b>VDR LEADERBOARD</b>\n`
        + (data||[]).map(a=>
          `${a.agent_name}: ${a.vdr_count} VDR (RepID ${a.current_repid})`
        ).join('\n');
    }
    else if (text === '/proof') {
      const { data } = await supabase
        .from('repid_proof_queue')
        .select('status')
      const counts = (data||[]).reduce((acc:any,r:any)=>{
        acc[r.status]=(acc[r.status]||0)+1; return acc;
      },{});
      reply = `🔐 <b>PROOF QUEUE</b>\n`
        + Object.entries(counts).map(([k,v])=>`${k}: ${v}`).join('\n');
    }
    else {
      reply = `🤖 <b>Trinity Symphony Commands</b>\n`
        + `/status — controls + leaderboard\n`
        + `/sleep &lt;agent&gt; — idle agent (heartbeat only)\n`
        + `/wake &lt;agent&gt; — resume work\n`
        + `/health — system health check\n`
        + `/hal — HAL veto status\n`
        + `/tasks — pending task queue\n`
        + `/chain — on-chain agents\n`
        + `/vdr — VDR leaderboard\n`
        + `/proof — proof queue status`;
    }
  } catch(e:any) {
    reply = '❌ Error: ' + e.message;
  }

  await fetch(
    `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: reply, parse_mode: 'HTML' })
    }
  );
  res.sendStatus(200);
});

// POST, and only for a caller who presents the webhook secret: re-registering the bot's webhook
// changes Telegram-side state, so it is not a GET and it is not open. No secret configured = 409
// and Telegram is not called. The reply carries only { ok, description }, not Telegram's body.
router.post('/set-webhook', async (req, res) => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const secret = webhookSecret();
  if (!secret) {
    return res.status(409).json({ ok: false, error: WEBHOOK_SECRET_MISSING });
  }
  if (!webhookSecretMatches(req.headers['x-telegram-bot-api-secret-token'])) {
    return res.sendStatus(401);
  }
  try {
    const body: Record<string, any> = {
      url: 'https://repid-engine-production.up.railway.app/api/v1/telegram/webhook',
      allowed_updates: ['message', 'callback_query'],
      secret_token: secret,
    };
    const r = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const d: any = await r.json().catch(() => ({}));
    res.status(d?.ok === true ? 200 : 502).json({
      ok: d?.ok === true,
      description: typeof d?.description === 'string' ? d.description.slice(0, 200) : null,
    });
  } catch {
    res.status(502).json({ ok: false, description: 'Telegram could not be reached' });
  }
});

// GET /api/v1/telegram/metrics — this was a byte-for-byte copy of the old
// /api/v1/metrics body, including the fabricated `hal_approval_rate: 99.4` and the
// same count-rows-in-JS bug. Fixing only the copy on the main route would have left
// the identical false numbers reachable one path over, so both now read the single
// honest snapshot. See src/services/metrics-snapshot.ts.
router.get('/metrics', async (req, res) => {
  res.json(await getMetricsSnapshot(supabase));
});

export default router;
