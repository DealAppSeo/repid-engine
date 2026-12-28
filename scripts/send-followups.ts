/**
 * Day-3 follow-up for email signups. DRY RUN by default: prints who would get it and sends nothing.
 *
 *   npx ts-node scripts/send-followups.ts            # dry run
 *   npx ts-node scripts/send-followups.ts --send     # sends, then stamps followup_sent_at
 *
 * Needs the column (Sean applies, once):
 *   alter table email_subscribers add column if not exists followup_sent_at timestamptz;
 * Without it the query fails loudly and nothing is sent.
 * ponytail: run by hand or a daily cron; one at a time, no batching, fine below a few hundred a day.
 */
import { db } from '../src/db';
import { resendSend, followupText, FOLLOWUP_SUBJECT } from '../src/services/pro-lead-mail';

async function main() {
  const send = process.argv.includes('--send');
  const cutoff = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db
    .from('email_subscribers')
    .select('id,email,confirmation_token')
    .eq('confirmed', true) // only people who pressed the button in the first email
    .is('unsubscribed_at', null)
    .is('followup_sent_at', null)
    .lt('subscribed_at', cutoff)
    .limit(200);
  if (error) throw new Error(`query failed: ${error.message}`);
  const base = (process.env.REPID_ENGINE_PUBLIC_URL || 'https://repid-engine-production.up.railway.app').replace(/\/+$/, '');
  const owner = process.env.LEAD_ALERT_EMAIL || undefined;
  console.log(`${data.length} due${send ? '' : ' (dry run, nothing sent)'}`);
  for (const row of data as any[]) {
    if (!send || !row.confirmation_token) { console.log(`  would send #${row.id}`); continue; }
    const ok = await resendSend(row.email, FOLLOWUP_SUBJECT, followupText(row.confirmation_token, base), owner);
    if (ok) await db.from('email_subscribers').update({ followup_sent_at: new Date().toISOString() }).eq('id', row.id);
    console.log(`  #${row.id} ${ok ? 'sent' : 'FAILED'}`);
  }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
