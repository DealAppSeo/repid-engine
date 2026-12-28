/**
 * S-SPINE Phase 5 — email subscribe / unsubscribe (public, CAN-SPAM/GDPR-minimal).
 *
 * POST /subscribe   { email, source?, ref_code? } → 201 created / 409 already subscribed
 * GET  /confirm?token=<uuid>                      → "is this you?" page, changes nothing
 * POST /confirm?token=<uuid>  wants?              → marks confirmed, sends the welcome and the owner alert once
 * GET  /unsubscribe?token=<uuid>                  → confirm page, changes nothing
 * POST /unsubscribe?token=<uuid>                  → marks unsubscribed (button, or RFC 8058 one-click)
 *
 * Writes via the service-role db client (RLS: service_role only). Email format validated.
 * The route-level rate limiter (5/min/IP) is applied at mount in src/index.ts; the confirm mail and
 * owner alert have their own hourly caps in services/pro-lead-mail.ts.
 * Mounted BEFORE authMiddleware (public).
 */
import express, { Router, Request, Response } from 'express';
import { db } from '../db';
import { publicError } from './public-error';
import { looksAutomated, MAX_WANTS, normalizeSubscriberEmail, sendConfirmRequest, sendWelcome } from '../services/pro-lead-mail';
import { trustedClientIp } from '../middleware/client-ip';

const router = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SOURCES = new Set(['trustchat', 'hub', 'trustshell', 'founding', 'aideaguy', 'other']);

router.post('/subscribe', async (req: Request, res: Response) => {
  const typed = String(req.body?.email ?? '').trim().toLowerCase();
  const sourceRaw = String(req.body?.source ?? 'other').trim().toLowerCase();
  const source = SOURCES.has(sourceRaw) ? sourceRaw : 'other';
  const ref_code = req.body?.ref_code ? String(req.body.ref_code).slice(0, 200) : null;

  // Length FIRST: EMAIL_RE is polynomial on long input (CodeQL js/polynomial-redos; 80 KB blocked the
  // event loop ~15 s locally), and express.json accepts 1 MB. 254 is the RFC 5321 path limit.
  if (typed.length > 254 || !EMAIL_RE.test(typed)) {
    return res.status(400).json({ error: 'invalid_email' });
  }
  // One row per inbox: Gmail dot and "+tag" variants store as one address (normalizeSubscriberEmail).
  const email = normalizeSubscriberEmail(typed);
  try {
    // Detect existing first for a clean 409 (UNIQUE would also catch it).
    const { data: existing } = await db
      .from('email_subscribers').select('id, unsubscribed_at').eq('email', email).maybeSingle();
    if (existing) {
      // If previously unsubscribed, resubscribe; otherwise 409.
      if ((existing as any).unsubscribed_at) {
        const { error: upErr } = await db
          .from('email_subscribers')
          .update({ unsubscribed_at: null, subscribed_at: new Date().toISOString(), source, ref_code })
          .eq('id', (existing as any).id);
        if (upErr) return publicError(res, 500, 'resubscribe_failed', upErr, 'subscribe route');
        return res.status(200).json({ ok: true, resubscribed: true });
      }
      return res.status(409).json({ error: 'already_subscribed' });
    }
    const { data, error } = await db
      .from('email_subscribers')
      .insert({ email, source, ref_code })
      .select('id, confirmation_token')
      .maybeSingle();
    if (error) {
      if (/duplicate key|unique/i.test(error.message)) return res.status(409).json({ error: 'already_subscribed' });
      return publicError(res, 500, 'subscribe_failed', error, 'subscribe route');
    }
    // Mail is extra: the row is saved either way, and the answer never says whether mail went out.
    if (!looksAutomated(typed)) {
      await sendConfirmRequest(email, (data as any)?.confirmation_token ?? null, { ip: trustedClientIp(req) }).catch(() => 'failed');
    }
    return res.status(201).json({ ok: true, id: (data as any)?.id ?? null });
  } catch (e: any) {
    return publicError(res, 500, 'subscribe_failed', e, 'subscribe route');
  }
});

const TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A plain page for a person who clicked the link in an email. The token is checked by TOKEN_RE before it is placed here. */
export function unsubscribePage(title: string, body: string, token?: string): string {
  const form = token
    ? `<form method="post" action="?token=${token}"><button type="submit" style="font:inherit;padding:10px 18px;border-radius:8px;border:0;background:#0b7a6b;color:#fff;cursor:pointer">Unsubscribe</button></form>`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>` +
    `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;line-height:1.5"><h1 style="font-size:1.4rem">${title}</h1><p>${body}</p>${form}</body></html>`;
}

const wantsHtml = (req: Request): boolean => !String(req.headers.accept ?? '').includes('application/json');

/** The page a new subscriber lands on. The token is checked by TOKEN_RE before it is placed here. */
export function confirmPage(token: string): string {
  return unsubscribePage('Is this you?', 'Press the button and you are in. We will send you one welcome email and tell Sean, who runs this, that you joined.')
    .replace('</body>', () =>
      `<form method="post" action="?token=${token}"><label for="wants">What would you like help with? (optional)</label>` +
      `<textarea id="wants" name="wants" rows="4" maxlength="${MAX_WANTS}" style="font:inherit;display:block;width:100%;box-sizing:border-box;margin:8px 0 4px;padding:8px"></textarea>` +
      '<p style="font-size:.85rem;margin:0 0 16px">What you write here is emailed to Sean and is not saved in our database. Leave out anything private.</p>' +
      '<button type="submit" style="font:inherit;padding:10px 18px;border-radius:8px;border:0;background:#0b7a6b;color:#fff;cursor:pointer">Yes, it is me</button></form></body>');
}

/** The note someone left on /gateway, if any. Extra: any failure means no note, never a failed confirm. */
async function gatewayNote(email: string): Promise<string | undefined> {
  try {
    const { data } = await db.from('trustshell_v15_waitlist').select('email, metadata').order('created_at', { ascending: false }).limit(200);
    const row = ((data as any[]) ?? []).find((r) => r?.metadata?.note && normalizeSubscriberEmail(String(r.email ?? '')) === email);
    return row ? String(row.metadata.note) : undefined;
  } catch {
    return undefined;
  }
}

/** GET changes nothing, for the reason given at /unsubscribe: scanners open links, and a scanner is not a person. */
router.get('/confirm', (req: Request, res: Response) => {
  const token = String(req.query?.token ?? '').trim();
  if (!TOKEN_RE.test(token)) {
    return res.status(400).type('html').send(unsubscribePage('Link not recognised', 'This link is incomplete. Copy the whole link from the email and try again.'));
  }
  return res.type('html').send(confirmPage(token));
});

router.post('/confirm', express.urlencoded({ extended: false, limit: '20kb' }), async (req: Request, res: Response) => {
  const token = String(req.query?.token ?? '').trim();
  if (!TOKEN_RE.test(token)) {
    return res.status(400).type('html').send(unsubscribePage('Link not recognised', 'This link is incomplete. Copy the whole link from the email and try again.'));
  }
  try {
    // One statement decides who is newly confirmed, so a double press sends one welcome and one alert.
    const { data, error } = await db
      .from('email_subscribers')
      .update({ confirmed: true })
      .eq('confirmation_token', token)
      .not('confirmed', 'is', true)
      .is('unsubscribed_at', null)
      .select('email, source, ref_code')
      .maybeSingle();
    if (error) return publicError(res, 500, 'confirm_failed', error, 'subscribe route');
    if (!data) {
      return res.type('html').send(unsubscribePage('Nothing more to do', 'This link was already used, or this address is no longer on our list.'));
    }
    const row = data as any;
    const wants = typeof req.body?.wants === 'string' ? req.body.wants.slice(0, MAX_WANTS) : '';
    await sendWelcome(row.email, token, { source: row.source, ref: row.ref_code, wants, note: await gatewayNote(row.email) }).catch(() => 'failed');
    return res.type('html').send(unsubscribePage('Welcome!', 'Thank you, you are in. We are glad you are here.'));
  } catch (e: any) {
    return publicError(res, 500, 'confirm_failed', e, 'subscribe route');
  }
});

/**
 * GET shows a confirm button and changes nothing: mail scanners (Outlook Safe Links, Gmail prefetch)
 * open every link in a message, and a GET that unsubscribed would drop people who never clicked.
 * POST does it. Mail clients' one-click unsubscribe (RFC 8058) also POSTs to this same URL.
 */
router.get('/unsubscribe', (req: Request, res: Response) => {
  const token = String(req.query?.token ?? '').trim();
  if (!TOKEN_RE.test(token)) {
    if (!wantsHtml(req)) return res.status(400).json({ error: 'invalid_token' });
    return res.status(400).type('html').send(unsubscribePage('Link not recognised', 'This unsubscribe link is incomplete. Copy the whole link from the email and try again.'));
  }
  return res.type('html').send(unsubscribePage('Unsubscribe?', 'Press the button to stop these emails. Nothing else changes.', token));
});

router.post('/unsubscribe', async (req: Request, res: Response) => {
  const token = String(req.query?.token ?? '').trim();
  const html = wantsHtml(req);
  if (!TOKEN_RE.test(token)) {
    return html
      ? res.status(400).type('html').send(unsubscribePage('Link not recognised', 'This unsubscribe link is incomplete. Copy the whole link from the email and try again.'))
      : res.status(400).json({ error: 'invalid_token' });
  }
  try {
    const { data, error } = await db
      .from('email_subscribers')
      .update({ unsubscribed_at: new Date().toISOString() })
      .eq('confirmation_token', token)
      .select('id')
      .maybeSingle();
    if (error) return publicError(res, 500, 'unsubscribe_failed', error, 'subscribe route');
    if (!data) {
      return html
        ? res.status(404).type('html').send(unsubscribePage('Link not found', 'We could not find this subscription. It may already be removed.'))
        : res.status(404).json({ error: 'token_not_found' });
    }
    return html
      ? res.type('html').send(unsubscribePage("You're unsubscribed", 'You will not get these emails again.'))
      : res.json({ ok: true, unsubscribed: true });
  } catch (e: any) {
    return publicError(res, 500, 'unsubscribe_failed', e, 'subscribe route');
  }
});

export default router;
