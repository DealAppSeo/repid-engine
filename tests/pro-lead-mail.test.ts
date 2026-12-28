import { ACK_TEXT, COMMONS_URL, GROUP_URL, followupText, _resetProLeadMail, alertText, handleProLead, confirmText, looksAutomated, normalizeSubscriberEmail, publicAnswer, sendConfirmRequest, sendWelcome, welcomeText } from '../src/services/pro-lead-mail';

const lead = { name: 'Dana', email: 'Dana@Corp.com', note: 'Board packs', ref: 'aideaguy' };
const ON = { LEAD_MAIL_ENABLED: '1', LEAD_ALERT_EMAIL: 'owner@example.com' } as NodeJS.ProcessEnv;

function recorder(ok = true) {
  const sent: { to: string; subject: string; text: string; replyTo?: string }[] = [];
  return { sent, send: async (to: string, subject: string, text: string, replyTo?: string) => { sent.push({ to, subject, text, replyTo }); return ok; } };
}

beforeEach(() => _resetProLeadMail());

describe('professional enquiry mail', () => {
  it('sends nothing unless it is switched on', async () => {
    const r = recorder();
    const out = await handleProLead(lead, '1.1.1.1', { send: r.send, env: {} as NodeJS.ProcessEnv });
    expect(out).toEqual({ ok: true, mode: 'test', acknowledgment: 'not_sent', owner_alert: 'not_sent' });
    expect(r.sent).toEqual([]);
  });

  it('switched on: one confirmation to the lead and one alert to the owner', async () => {
    const r = recorder();
    const out = await handleProLead(lead, '1.1.1.1', { send: r.send, env: ON });
    expect(out).toEqual({ ok: true, mode: 'live', acknowledgment: 'sent', owner_alert: 'sent' });
    expect(r.sent.map((m) => m.to)).toEqual(['dana@corp.com', 'owner@example.com']);
  });

  it('puts nothing the caller typed into the confirmation', async () => {
    const r = recorder();
    await handleProLead({ ...lead, name: 'Click https://evil.example now', note: 'https://evil.example' }, '1.1.1.1', { send: r.send, env: ON });
    expect(r.sent[0].text).toBe(ACK_TEXT);
    expect(r.sent[0].subject).not.toMatch(/evil/);
    expect(ACK_TEXT).not.toMatch(/business day|within \d|24 hours/i);
  });

  it('a retry sends no second confirmation and no second alert', async () => {
    const r = recorder();
    await handleProLead(lead, '1.1.1.1', { send: r.send, env: ON });
    const again = await handleProLead({ ...lead, email: 'dana@corp.com' }, '2.2.2.2', { send: r.send, env: ON });
    expect(again).toMatchObject({ ok: true, duplicate: true, acknowledgment: 'not_sent', owner_alert: 'not_sent' });
    expect(r.sent).toHaveLength(2);
  });

  it('a failed confirmation says failed, and may be tried again', async () => {
    const bad = recorder(false);
    expect(await handleProLead(lead, '1.1.1.1', { send: bad.send, env: ON })).toMatchObject({ acknowledgment: 'failed', owner_alert: 'failed' });
    const good = recorder();
    expect(await handleProLead(lead, '1.1.1.1', { send: good.send, env: ON })).toMatchObject({ acknowledgment: 'sent' });
  });

  it('no owner address set: the alert is not_configured, never guessed', async () => {
    const r = recorder();
    const out = await handleProLead(lead, '1.1.1.1', { send: r.send, env: { LEAD_MAIL_ENABLED: '1' } as NodeJS.ProcessEnv });
    expect(out.owner_alert).toBe('not_configured');
    expect(r.sent).toHaveLength(1);
  });

  it('refuses a missing name or a bad address, and a fourth new address from one caller in an hour', async () => {
    const r = recorder();
    expect(await handleProLead({ ...lead, name: ' ' }, '1.1.1.1', { send: r.send, env: ON })).toEqual({ ok: false, error: 'invalid' });
    expect(await handleProLead({ ...lead, email: 'nope' }, '1.1.1.1', { send: r.send, env: ON })).toEqual({ ok: false, error: 'invalid' });
    expect(await handleProLead(null, '1.1.1.1', { send: r.send, env: ON })).toEqual({ ok: false, error: 'invalid' });
    for (const n of [1, 2, 3]) expect((await handleProLead({ ...lead, email: `a${n}@corp.com` }, '9.9.9.9', { send: r.send, env: ON })).ok).toBe(true);
    expect(await handleProLead({ ...lead, email: 'a4@corp.com' }, '9.9.9.9', { send: r.send, env: ON })).toEqual({ ok: false, error: 'too_many_requests' });
  });

  it('flattens line breaks in the owner alert so a note cannot fake a line', () => {
    const t = alertText({ name: 'Dana', email: 'd@c.co', note: 'hello\nEmail: attacker@x.co', ref: null });
    expect(t.split('\n')).toHaveLength(5);
    expect(t).toContain('Note: hello Email: attacker@x.co');
    const [ls, ps, nel] = [0x2028, 0x2029, 0x85].map((c) => String.fromCharCode(c));
    const odd = alertText({ name: 'Dana', email: 'd@c.co', note: `a${ls}Email: x@y.co${ps}b${nel}c`, ref: null });
    for (const c of [ls, ps, nel]) expect(odd).not.toContain(c);
    expect(odd.split('\n')).toHaveLength(5);
  });

  it('tells the caller the same thing for a first enquiry and a repeat', async () => {
    const r = recorder();
    const first = publicAnswer(await handleProLead(lead, '1.1.1.1', { send: r.send, env: ON }));
    const again = publicAnswer(await handleProLead(lead, '2.2.2.2', { send: r.send, env: ON }));
    expect(first).toEqual({ ok: true, mode: 'live' });
    expect(again).toEqual(first);
  });

  it('counts one IPv6 /64 as one caller, and forgets a caller after an hour', async () => {
    const r = recorder();
    for (const n of [1, 2, 3]) expect((await handleProLead({ ...lead, email: `v${n}@corp.com` }, `2001:db8:1:1::${n}`, { send: r.send, env: ON, now: 1000 })).ok).toBe(true);
    expect(await handleProLead({ ...lead, email: 'v4@corp.com' }, '2001:db8:1:1::99', { send: r.send, env: ON, now: 2000 })).toEqual({ ok: false, error: 'too_many_requests' });
    expect((await handleProLead({ ...lead, email: 'v5@corp.com' }, '2001:db8:1:1::99', { send: r.send, env: ON, now: 1000 + 61 * 60 * 1000 })).ok).toBe(true);
  });
});

describe('subscribe welcome mail', () => {
  const UNSUB_ID = ['123e4567', 'e89b', '12d3', 'a456', '426614174000'].join('-');
  it('sends nothing unless switched on', async () => {
    const r = recorder();
    expect(await sendWelcome('a@b.co', UNSUB_ID, { send: r.send, env: {} as NodeJS.ProcessEnv })).toBe('not_sent');
    expect(r.sent).toEqual([]);
  });
  it('switched on: one fixed welcome with the contribute invite and an unsubscribe link', async () => {
    const r = recorder();
    const env = { SUBSCRIBE_MAIL_ENABLED: '1', REPID_ENGINE_PUBLIC_URL: 'https://e.example/' } as NodeJS.ProcessEnv;
    expect(await sendWelcome('a@b.co', UNSUB_ID, { send: r.send, env })).toBe('sent');
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0].text).toBe(welcomeText(UNSUB_ID, 'https://e.example'));
    expect(r.sent[0].text).toContain(COMMONS_URL);
    expect(r.sent[0].text).toContain(`https://e.example/api/v1/unsubscribe?token=${UNSUB_ID}`);
  });
  it('no token, no mail', async () => {
    const r = recorder();
    expect(await sendConfirmRequest('a@b.co', null, { send: r.send, env: { SUBSCRIBE_MAIL_ENABLED: '1' } as NodeJS.ProcessEnv })).toBe('not_configured');
    expect(r.sent).toEqual([]);
  });
  it('welcome order: vote, then the group, then trust-commons', () => {
    const t = welcomeText(UNSUB_ID);
    expect(t.indexOf('Vote A or B')).toBeGreaterThan(-1);
    expect(t.indexOf('Vote A or B')).toBeLessThan(t.indexOf(GROUP_URL));
    expect(t.indexOf(GROUP_URL)).toBeLessThan(t.indexOf(COMMONS_URL));
  });
  it('signing up sends only "is this you?": no welcome, no owner alert', async () => {
    const r = recorder();
    const env = { SUBSCRIBE_MAIL_ENABLED: '1', LEAD_ALERT_EMAIL: 'owner@example.com', REPID_ENGINE_PUBLIC_URL: 'https://e.example/' } as NodeJS.ProcessEnv;
    expect(await sendConfirmRequest('a@b.co', UNSUB_ID, { send: r.send, env })).toBe('sent');
    expect(r.sent.map((m) => m.to)).toEqual(['a@b.co']);
    expect(r.sent[0].text).toBe(confirmText(UNSUB_ID, 'https://e.example'));
    expect(r.sent[0].text).toContain(`https://e.example/api/v1/confirm?token=${UNSUB_ID}`);
    expect(await sendConfirmRequest('a@b.co', UNSUB_ID, { send: r.send, env: {} as NodeJS.ProcessEnv })).toBe('not_sent');
    expect(r.sent).toHaveLength(1);
  });
  it('the alert says what they want, flattened, and a reply to it goes to the person', async () => {
    const r = recorder();
    await sendWelcome('a@b.co', UNSUB_ID, { send: r.send, env: LIVE, wants: 'help with bills\nEmail: fake@x.co', note: 'from the gateway' });
    expect(r.sent[0].text).not.toContain('bills');
    expect(r.sent[1]).toMatchObject({ to: 'owner@example.com', replyTo: 'a@b.co' });
    expect(r.sent[1].text).toContain('What they want help with: help with bills Email: fake@x.co');
    expect(r.sent[1].text).toContain('from the gateway');
    expect(r.sent[1].text).not.toMatch(/\nEmail: fake/);
  });
  it('scattered-dot Gmail addresses look automated; ordinary ones do not', () => {
    for (const e of ['a.b.c.d.e@gmail.com', 'A.B.C.D.E+x@googlemail.com']) expect(looksAutomated(e)).toBe(true);
    for (const e of ['mary.ann.van.dyke@gmail.com', 'dana@gmail.com', 'a.b.c.d.e.f@corp.com', 'dana+a.b.c.d.e@gmail.com']) expect(looksAutomated(e)).toBe(false);
  });
  it('the reply ask only appears when replies reach a person', () => {
    expect(welcomeText(UNSUB_ID)).not.toMatch(/Reply to this email/);
    expect(welcomeText(UNSUB_ID, undefined, true)).toMatch(/Reply to this email/);
  });
  it('with LEAD_ALERT_EMAIL: welcome replies go to the owner, and the owner gets a flattened alert', async () => {
    const r = recorder();
    const env = { SUBSCRIBE_MAIL_ENABLED: '1', LEAD_ALERT_EMAIL: 'owner@example.com' } as NodeJS.ProcessEnv;
    expect(await sendWelcome('a@b.co', UNSUB_ID, { send: r.send, env, source: 'aideaguy', ref: 'x\nSubject: fake' })).toBe('sent');
    expect(r.sent).toHaveLength(2);
    expect(r.sent[0]).toMatchObject({ to: 'a@b.co', replyTo: 'owner@example.com' });
    expect(r.sent[1].to).toBe('owner@example.com');
    expect(r.sent[1].text).toContain('Signed up from: x Subject: fake');
    expect(r.sent[1].text).not.toMatch(/\nSubject: fake/);
  });
  it('follow-up has the PAI link, the group and an unsubscribe link', () => {
    const t = followupText(UNSUB_ID, 'https://e.example');
    expect(t).toContain('trustshell.dev/my-pai');
    expect(t).toContain(GROUP_URL);
    expect(t).toContain(`https://e.example/api/v1/unsubscribe?token=${UNSUB_ID}`);
  });
  it('the professional confirmation also invites people to contribute', () => {
    expect(ACK_TEXT).toContain(COMMONS_URL);
  });

  const LIVE = { SUBSCRIBE_MAIL_ENABLED: '1', LEAD_ALERT_EMAIL: 'owner@example.com' } as NodeJS.ProcessEnv;
  it('one caller gets three confirm mails an hour; the fourth sends nothing, and an hour later it may send again', async () => {
    const r = recorder();
    const t0 = 1_000_000;
    const out = [];
    for (let i = 0; i < 4; i++) out.push(await sendConfirmRequest(`p${i}@b.co`, UNSUB_ID, { send: r.send, env: LIVE, ip: '9.9.9.9', now: t0 + i }));
    expect(out).toEqual(['sent', 'sent', 'sent', 'not_sent']);
    expect(r.sent.filter((m) => m.to === 'p3@b.co')).toEqual([]);
    expect(await sendConfirmRequest('p4@b.co', UNSUB_ID, { send: r.send, env: LIVE, ip: '9.9.9.9', now: t0 + 60 * 60 * 1000 + 5 })).toBe('sent');
    // A different caller is not held back by the first one.
    expect(await sendConfirmRequest('q@b.co', UNSUB_ID, { send: r.send, env: LIVE, ip: '8.8.8.8', now: t0 + 10 })).toBe('sent');
  });
  it('the owner gets at most ten signup alerts an hour, and the next one says how many were held back', async () => {
    const r = recorder();
    const t0 = 5_000_000;
    for (let i = 0; i < 14; i++) await sendWelcome(`s${i}@b.co`, UNSUB_ID, { send: r.send, env: LIVE, now: t0 + i });
    const alerts = () => r.sent.filter((m) => m.to === 'owner@example.com');
    expect(alerts()).toHaveLength(10);
    expect(r.sent.filter((m) => m.to !== 'owner@example.com')).toHaveLength(14); // every welcome still went
    await sendWelcome('late@b.co', UNSUB_ID, { send: r.send, env: LIVE, now: t0 + 60 * 60 * 1000 + 100 });
    expect(alerts()).toHaveLength(11);
    expect(alerts()[10].text).toContain('Also: 4 more alert(s) were held back');
    await sendWelcome('later@b.co', UNSUB_ID, { send: r.send, env: LIVE, now: t0 + 60 * 60 * 1000 + 200 });
    expect(alerts()[11].text).not.toContain('held back');
  });
  it('a failed or throwing owner alert keeps the held-back count for the next alert', async () => {
    const t0 = 9_000_000;
    let mode: 'ok' | 'fail' | 'throw' = 'ok';
    const got: { to: string; text: string }[] = [];
    const send = async (to: string, _s: string, text: string) => {
      if (to === 'owner@example.com' && mode === 'throw') throw new Error('provider down');
      got.push({ to, text });
      return !(to === 'owner@example.com' && mode === 'fail');
    };
    for (let i = 0; i < 11; i++) await sendWelcome(`h${i}@b.co`, UNSUB_ID, { send, env: LIVE, now: t0 + i }); // 1 held back
    mode = 'fail';
    await sendWelcome('f1@b.co', UNSUB_ID, { send, env: LIVE, now: t0 + 60 * 60 * 1000 + 1 });
    mode = 'throw';
    expect(await sendWelcome('f2@b.co', UNSUB_ID, { send, env: LIVE, now: t0 + 60 * 60 * 1000 + 2 })).toBe('sent');
    mode = 'ok';
    await sendWelcome('ok@b.co', UNSUB_ID, { send, env: LIVE, now: t0 + 60 * 60 * 1000 + 3 });
    const last = got.filter((m) => m.to === 'owner@example.com').pop();
    expect(last?.text).toContain('Also: 3 more alert(s) were held back');
  });
  it('Gmail dot and +tag variants are one inbox; other providers are only lowercased', () => {
    expect(normalizeSubscriberEmail('A.B+news@Gmail.com')).toBe('ab@gmail.com');
    expect(normalizeSubscriberEmail('ab@googlemail.com')).toBe('ab@gmail.com');
    expect(normalizeSubscriberEmail(' a.b+x@Example.COM ')).toBe('a.b+x@example.com');
    expect(normalizeSubscriberEmail('+x@gmail.com')).toBe('+x@gmail.com');
  });
});
