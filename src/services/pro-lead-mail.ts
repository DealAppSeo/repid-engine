/**
 * Professional enquiry mail: one confirmation to the person who wrote in, one alert to the owner.
 *
 * The enquiry itself is saved by the site (trustshell.dev/professional writes the signup table).
 * This service only sends mail about it, and it is OFF by default:
 *
 *   LEAD_MAIL_ENABLED=1   switches sending on. Without it every call answers mode 'test' and
 *                         sends nothing, so the site can be wired and tested before any mail goes out.
 *   LEAD_ALERT_EMAIL      where the owner alert goes. Unset: the alert is 'not_configured', never guessed.
 *   RESEND_API_KEY / RESEND_FROM   the same sender the email code uses (services/email-otp.ts).
 *
 * This endpoint mails an address a stranger typed, so it is a way to make us send mail to a third
 * party. Three things bound that: the confirmation has FIXED text (nothing the caller typed is in
 * it, so it cannot carry a link or a message), one address gets one confirmation a day, and one
 * caller gets three an hour. The caller's name and note go only to the owner, as plain text.
 *
 * ponytail: the once-a-day and per-caller memory is in-process, like the email code's. A redeploy
 * forgets it. Move it to a table if a second instance ever runs.
 */

import { ipKeyGenerator } from 'express-rate-limit';

const EMAIL_RE =/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const PER_IP_PER_HOUR = 3;
const MAX_NAME = 80;
const MAX_NOTE = 300;
/** The optional box on the confirm page. */
export const MAX_WANTS = 1000;
const REF_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;

export type SendState = 'sent' | 'not_sent' | 'failed' | 'not_configured';
/** What handleProLead knows. `duplicate` and the send states are for tests and logs, never for the caller. */
export interface ProLeadResult {
  ok: boolean;
  error?: 'invalid' | 'too_many_requests';
  mode?: 'test' | 'live';
  duplicate?: boolean;
  acknowledgment?: SendState;
  owner_alert?: SendState;
}

/**
 * What the caller is told: ok and the mode, nothing else. Whether an address already wrote in, or
 * whether its mail went out, would tell any stranger about someone else's enquiry.
 */
export function publicAnswer(r: ProLeadResult): { ok: boolean; error?: string; mode?: string } {
  return r.ok ? { ok: true, mode: r.mode } : { ok: false, error: r.error };
}

/** Every character a mail reader may draw as a new line, not only CR and LF. */
const LINE_BREAKS = new RegExp('[' + [10, 11, 12, 13, 0x85, 0x2028, 0x2029].map((c) => String.fromCharCode(c)).join('') + ']+', 'g');

const seen = new Map<string, number>(); // email -> when its confirmation was handled
const byIp = new Map<string, number[]>();

/** Subscribe mail is bounded on its own, apart from the Professional enquiry counts above. */
const WELCOMES_PER_IP_PER_HOUR = 3;
const OWNER_ALERTS_PER_HOUR = 10;
const welcomesByIp = new Map<string, number[]>();
let ownerAlertTimes: number[] = [];
let alertsHeldBack = 0;

/**
 * One inbox, one subscriber row. Gmail ignores dots and anything after "+" in the local part, so
 * a.b+x@gmail.com and ab@gmail.com reach the same inbox; both store as ab@gmail.com. Other providers
 * are only lowercased: some treat "+" or "." as part of the name, and folding them could mail a stranger.
 */
export function normalizeSubscriberEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  const at = email.lastIndexOf('@');
  if (at < 1) return email;
  const domain = email.slice(at + 1);
  if (domain !== 'gmail.com' && domain !== 'googlemail.com') return email;
  const local = (email.slice(0, at).split('+')[0] ?? '').replace(/\./g, '');
  return local ? `${local}@gmail.com` : email;
}

/** Where people who sign up can help. Fixed text: nothing a caller typed ever reaches these mails. */
export const COMMONS_URL = 'https://github.com/DealAppSeo/trust-commons';
export const CONTRIBUTE_TEXT =
  'Builders: ideas, issues and pull requests are welcome in the open repo:\n' +
  `${COMMONS_URL}\n\n`;
/** First ask in the welcome: vote on the current episode. No stable URL yet, so no link is guessed. */
export const VOTE_TEXT =
  "Help decide what happens next: today's episode is the latest post on Sean Goodwin's LinkedIn. " +
  'Vote A or B in the comments, or write your own C.\n\n';

/** The LinkedIn group the welcome points to (Sean, 2026-12-10). */
export const GROUP_URL = 'https://www.linkedin.com/groups/41401385/';
export const GROUP_TEXT =
  'Join the builders: Dreamers Into Doers, our LinkedIn group for people building with AI:\n' +
  `${GROUP_URL}\n\n`;
/** Only offered when replies reach a person (LEAD_ALERT_EMAIL is the Reply-To). */
export const REPLY_TEXT =
  'Building something, or have a startup idea? Reply to this email and tell us in a line or two. ' +
  'A person reads every reply.\n\n';

export const ACK_SUBJECT = 'We got your note about Professional AI';
export const ACK_TEXT =
  'Thank you for writing to TrustShell about Professional AI.\n\n' +
  'Your note is saved and a person will read it. We will write to you at this address.\n\n' +
  CONTRIBUTE_TEXT +
  'If you did not write to us, ignore this email. Nothing else will be sent.';

/** Plain text for the owner. Line breaks typed by the caller are flattened so a note cannot fake a header line. */
export function alertText(lead: { name: string; email: string; note: string; ref: string | null }): string {
  const flat = (s: string) => s.replace(LINE_BREAKS, ' ').trim();
  return [
    'New Professional AI enquiry from trustshell.dev/professional',
    `Name: ${flat(lead.name)}`,
    `Email: ${flat(lead.email)}`,
    `Note: ${flat(lead.note) || '(none)'}`,
    `Came from: ${lead.ref ?? '(no ref)'}`,
  ].join('\n');
}

type Sender = (to: string, subject: string, text: string, replyTo?: string) => Promise<boolean>;

export async function resendSend(to: string, subject: string, text: string, replyTo?: string): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return false;
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ from: process.env.RESEND_FROM || 'TrustShell <onboarding@resend.dev>', to: [to], subject, text, ...(replyTo ? { reply_to: replyTo } : {}) }),
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) console.error(`[pro-lead-mail] send failed ${resp.status}`);
    return resp.ok;
  } catch (err: any) {
    console.error(`[pro-lead-mail] send error: ${err?.message}`);
    return false;
  }
}

export async function handleProLead(
  body: unknown,
  ip: string,
  opts: { now?: number; send?: Sender; env?: NodeJS.ProcessEnv } = {}
): Promise<ProLeadResult> {
  const now = opts.now ?? Date.now();
  const send = opts.send ?? resendSend;
  const b = (body ?? {}) as Record<string, unknown>;
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, MAX_NAME) : '';
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, MAX_NOTE) : '';
  const ref = typeof b.ref === 'string' && REF_RE.test(b.ref) ? b.ref : null;
  if (!name || email.length > 320 || !EMAIL_RE.test(email)) return { ok: false, error: 'invalid' };

  for (const [k, t] of seen) if (now - t > DAY_MS) seen.delete(k);
  // Read by literal name so the env registry (scripts/generate-env-registry.mjs) lists both.
  const live = (opts.env ? opts.env.LEAD_MAIL_ENABLED : process.env.LEAD_MAIL_ENABLED) === '1';
  const mode = live ? 'live' : 'test';
  // A repeat is answered the same way whether or not mail is on, and sends nothing.
  if (seen.has(email)) return { ok: true, mode, duplicate: true, acknowledgment: 'not_sent', owner_alert: 'not_sent' };

  // One caller is one IPv4 address or one IPv6 /64, the grouping the route's limiter uses; a caller
  // rotating inside its own /64 is still one caller. Idle callers are dropped so the map cannot grow forever.
  for (const [k, ts] of byIp) if (!ts.some((t) => now - t < HOUR_MS)) byIp.delete(k);
  const caller = ipKeyGenerator(ip);
  const times = (byIp.get(caller) ?? []).filter((t) => now - t < HOUR_MS);
  if (times.length >= PER_IP_PER_HOUR) return { ok: false, error: 'too_many_requests' };
  byIp.set(caller, [...times, now]);

  if (!live) return { ok: true, mode, acknowledgment: 'not_sent', owner_alert: 'not_sent' };

  seen.set(email, now);
  const acknowledgment: SendState = (await send(email, ACK_SUBJECT, ACK_TEXT)) ? 'sent' : 'failed';
  const owner = opts.env ? opts.env.LEAD_ALERT_EMAIL : process.env.LEAD_ALERT_EMAIL;
  const owner_alert: SendState = !owner
    ? 'not_configured'
    : (await send(owner, `Professional AI enquiry: ${name.replace(LINE_BREAKS, ' ')}`, alertText({ name, email, note, ref })))
      ? 'sent'
      : 'failed';
  // A failed confirmation may be retried; a sent one may not.
  if (acknowledgment === 'failed') seen.delete(email);
  return { ok: true, mode, acknowledgment, owner_alert };
}

const ENGINE_URL = 'https://repid-engine-production.up.railway.app';
const baseUrl = (pub?: string): string => (pub || ENGINE_URL).replace(/\/+$/, '');

/**
 * Two messages. The first asks "is this you?" and goes to any new address. The second, the welcome,
 * goes only to someone who pressed the button, and the owner hears about that person at the same time.
 * Fixed text: nothing a caller typed is ever in a mail to a subscriber.
 */
export const CONFIRM_SUBJECT = 'Is this you? One click and you are in';
export function confirmText(token: string, base = ENGINE_URL): string {
  const t = encodeURIComponent(token);
  return (
    'Hi,\n\n' +
    'This address was typed into one of our sign-up forms. If that was you, welcome! Please confirm here:\n' +
    `${base}/api/v1/confirm?token=${t}\n\n` +
    'The page also has a box where you can tell us what you would like help with. It is optional.\n\n' +
    'If it was not you, ignore this email and we will not write again.\n\n' +
    `Take this address off our list: ${base}/api/v1/unsubscribe?token=${t}\n`
  );
}

export const WELCOME_SUBJECT = 'Welcome, we are glad you are here';
export function welcomeText(token: string, base = ENGINE_URL, canReply = false): string {
  return (
    'Hi,\n\n' +
    'Thank you for joining us. You are early, so what you tell us shapes what we build next.\n\n' +
    (canReply ? REPLY_TEXT : '') +
    VOTE_TEXT +
    GROUP_TEXT +
    CONTRIBUTE_TEXT +
    `Unsubscribe any time: ${base}/api/v1/unsubscribe?token=${encodeURIComponent(token)}\n`
  );
}

/**
 * The scattered-dot Gmail trick: a bot signs up a real person's inbox as a.b.c.d.e@gmail.com. Measured
 * 2026-12-28 on email_subscribers: 8 of 12 Gmail signups had 4 to 10 dots, and none was ever confirmed.
 * Such a row is saved but gets no mail. Checked on the address as typed, before the dots are folded.
 */
const MAX_GMAIL_DOTS = 3;
export function looksAutomated(typed: string): boolean {
  const [local = '', domain = ''] = typed.trim().toLowerCase().split('@');
  if (domain !== 'gmail.com' && domain !== 'googlemail.com') return false;
  return (local.split('+')[0] ?? '').split('.').length - 1 > MAX_GMAIL_DOTS;
}

/**
 * "Is this you?" for POST /subscribe, only when a NEW row was created (one row per Gmail inbox).
 * OFF unless SUBSCRIBE_MAIL_ENABLED=1. Anyone can post there, so one caller (IPv4 address or IPv6 /64)
 * gets WELCOMES_PER_IP_PER_HOUR of these an hour; past that the row is saved and no mail goes out.
 * ponytail: in-process memory, like handleProLead; a redeploy forgets it.
 */
export async function sendConfirmRequest(
  email: string,
  token: string | null,
  opts: { send?: Sender; env?: NodeJS.ProcessEnv; ip?: string; now?: number } = {}
): Promise<SendState> {
  // Read by literal name so the env registry (scripts/generate-env-registry.mjs) lists both.
  const on = opts.env ? opts.env.SUBSCRIBE_MAIL_ENABLED : process.env.SUBSCRIBE_MAIL_ENABLED;
  const pub = opts.env ? opts.env.REPID_ENGINE_PUBLIC_URL : process.env.REPID_ENGINE_PUBLIC_URL;
  if (on !== '1') return 'not_sent';
  if (!token) return 'not_configured';
  const now = opts.now ?? Date.now();
  // Per-caller cap. Idle callers are dropped so the map cannot grow forever.
  for (const [k, ts] of welcomesByIp) if (!ts.some((t) => now - t < HOUR_MS)) welcomesByIp.delete(k);
  const caller = ipKeyGenerator(opts.ip || 'unknown');
  const times = (welcomesByIp.get(caller) ?? []).filter((t) => now - t < HOUR_MS);
  if (times.length >= WELCOMES_PER_IP_PER_HOUR) return 'not_sent';
  welcomesByIp.set(caller, [...times, now]);
  return (await (opts.send ?? resendSend)(email, CONFIRM_SUBJECT, confirmText(token, baseUrl(pub)))) ? 'sent' : 'failed';
}

/**
 * The welcome and the owner's alert, for someone who just confirmed. The route calls this once per
 * row (the update that sets confirmed is what gates it). Replying to the alert writes to the person.
 * The owner gets OWNER_ALERTS_PER_HOUR an hour; the next alert says how many were held back.
 */
export async function sendWelcome(
  email: string,
  token: string,
  opts: { send?: Sender; env?: NodeJS.ProcessEnv; source?: string | null; ref?: string | null; wants?: string; note?: string; now?: number } = {}
): Promise<SendState> {
  const on = opts.env ? opts.env.SUBSCRIBE_MAIL_ENABLED : process.env.SUBSCRIBE_MAIL_ENABLED;
  const pub = opts.env ? opts.env.REPID_ENGINE_PUBLIC_URL : process.env.REPID_ENGINE_PUBLIC_URL;
  if (on !== '1') return 'not_sent';
  const now = opts.now ?? Date.now();
  const send = opts.send ?? resendSend;
  const owner = opts.env ? opts.env.LEAD_ALERT_EMAIL : process.env.LEAD_ALERT_EMAIL;
  const state: SendState = (await send(email, WELCOME_SUBJECT, welcomeText(token, baseUrl(pub), !!owner), owner || undefined).catch(() => false)) ? 'sent' : 'failed';
  if (!owner) return state;

  ownerAlertTimes = ownerAlertTimes.filter((t) => now - t < HOUR_MS);
  if (ownerAlertTimes.length >= OWNER_ALERTS_PER_HOUR) {
    alertsHeldBack += 1;
    return state;
  }
  // The slot counts the attempt, not the success: a failing mail provider must not be retried
  // without limit. The held-back count is cleared only once an alert carrying it went out.
  ownerAlertTimes.push(now);
  // Typed values are flattened so they cannot fake a line.
  const flat = (v: unknown, max = 200) => String(v ?? '').replace(LINE_BREAKS, ' ').trim().slice(0, max);
  const lines = [
    'A real person just joined: they confirmed their email address.',
    `Email: ${flat(email)}`,
    `What they want help with: ${flat(opts.wants, MAX_WANTS) || '(they left it blank)'}`,
    ...(opts.note ? [`Note they left when signing up: ${flat(opts.note, MAX_WANTS)}`] : []),
    `Signed up from: ${flat(opts.ref) || flat(opts.source) || 'unknown'}`,
    `Welcome email: ${state}`,
    'Reply to this email to write to them.',
  ];
  if (alertsHeldBack > 0) lines.push(`Also: ${alertsHeldBack} more alert(s) were held back by the hourly limit. They are saved in email_subscribers.`);
  const alerted = await send(owner, `New person to welcome: ${flat(email)}`, lines.join('\n'), email).catch(() => false);
  // A failed alert is itself an unmentioned person, so it joins the count for the next one.
  alertsHeldBack = alerted ? 0 : alertsHeldBack + 1;
  return state;
}

/** Day-3 follow-up (scripts/send-followups.ts). Fixed text plus our own unsubscribe link. */
export const FOLLOWUP_SUBJECT = 'What are you building?';
export function followupText(token: string, base = ENGINE_URL): string {
  return (
    'A few days ago you joined the list. One question: what are you building, or what idea keeps coming back to you?\n\n' +
    REPLY_TEXT +
    'If you want an AI agent of your own that earns trust and keeps your data private, start here (free, about two minutes):\n' +
    'https://www.trustshell.dev/my-pai\n\n' +
    GROUP_TEXT +
    `Unsubscribe any time: ${base}/api/v1/unsubscribe?token=${encodeURIComponent(token)}\n`
  );
}

/** Test hook: forget every address and caller. */
export function _resetProLeadMail(): void {
  seen.clear(); byIp.clear(); welcomesByIp.clear(); ownerAlertTimes = []; alertsHeldBack = 0;
}
