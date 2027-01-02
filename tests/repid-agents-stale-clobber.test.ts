/**
 * repid-agents-stale-clobber.test.ts — the app's `repid_agents` write used to erase a
 * concurrent event's score.
 *
 * THE DEFECT [reasoned from code 2027-01-02, fixed the same day]. `updateRepId` wrote
 * `current_repid` as an ABSOLUTE value computed from a read taken BEFORE the audit insert,
 * with no optimistic guard (`.eq('id', …)` alone), and nothing serializes scoring events per
 * agent. In the default path `trg_apply_repid_score_event` has already applied the score by
 * then — under `SELECT … FOR UPDATE`, correctly — so the app's write was redundant for the
 * score and destructive under concurrency:
 *
 *     A reads 100. B reads 100.
 *     A's audit insert -> trigger applies 100 -> 105. A's app write sets 105.  (agrees)
 *     B's audit insert -> trigger applies 105 -> 110.                         (correct)
 *     B's app write sets its own stale 105 -> A's event is ERASED.
 *
 * THE FIX: when the trigger is the applier, the score columns are not sent at all, so the
 * clobber is structurally impossible rather than merely unlikely. In 'enforce' the trigger
 * stands down and the app IS the applier, so it must still send them — that path keeps the
 * race, which an app-side absolute write cannot avoid without a lock, and block C pins that
 * it still sends them rather than pretending otherwise.
 *
 * WHAT THIS PROVES, AND WHAT IT DOES NOT. Block A is structural: it reads the UPDATE payload
 * the engine actually builds, so "no score column is sent" is a fact about this code, not a
 * simulation. Block B models only one thing — that SOMETHING ELSE moved the score between the
 * app's read and its write — which is precisely the race, and asserts the app does not pull it
 * back. It does NOT model the trigger's internals, and it is not a measurement under live
 * concurrency: no test here drives two real requests at a real Postgres. The trigger's
 * behaviour was read from prod (pg_get_functiondef, pg_trigger) and is not re-verified here.
 *
 * Deliberately NOT fixed, and block D pins it so the gap cannot be mistaken for closed:
 * `activity_30d` is still a stale read-modify-write, so concurrent events undercount it.
 * applyDecay() reads it, so an undercount decays future scores harder. The real fix is an
 * atomic increment, which needs a Postgres function — DDL on a shared database, a separate
 * decision. A lost counter is a far smaller defect than an erased score.
 */

jest.mock('../src/layers/ecosystem-need', () => ({
  getEcosystemNeedWeight: async () => 1.0,
  updateSupplyRate: async () => undefined,
}));
jest.mock('../src/layers/challenge-scoring', () => ({ scoreChallengeOutcome: () => 0 }));
jest.mock('../src/layers/prediction-scoring', () => ({ scorePrediction: () => 0 }));
jest.mock('../src/layers/decay', () => ({
  applyDecay: (repid: number) => repid,
  computeRedemptionModifier: async () => 1.0,
}));
jest.mock('../src/layers/constitutional-audit', () => ({
  auditConstitutionalCompliance: async () => ({
    enabled: false, passed: null, complianceScore: null, rulesChecked: [],
    halMode: 0, easAttestationId: 'eas-stub', easSchema: 'v1', processingMs: 0,
    mirrorTestPassed: true,
  }),
}));
jest.mock('../src/engine/badges', () => ({ checkAndAwardBadges: async () => [] }));

type Row = Record<string, unknown>;
const AGENT = 'agent-clobber-1';

const st = {
  agent: { id: AGENT, agent_name: 'CLOBBER', current_repid: 1000, activity_30d: 5 } as Row,
  /** Every payload handed to repid_agents.update(), in order. */
  patches: [] as Row[],
  /**
   * Models ONLY "another writer moved the score between this request's read and its write" —
   * the race itself. Applied when the audit row is inserted, which is where the real trigger
   * runs. It does not model the trigger's logic, just that the score moved.
   */
  concurrentMove: 0,
};

jest.mock('../src/db', () => ({
  db: {
    rpc: async () => ({ data: null, error: null }),
    from: (table: string) => {
      if (table === 'repid_agents') {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({ data: { ...st.agent }, error: null }),
              maybeSingle: async () => ({ data: { ...st.agent }, error: null }),
            }),
          }),
          update: (p: Row) => ({
            eq: async () => { st.patches.push({ ...p }); Object.assign(st.agent, p); return { error: null }; },
          }),
        };
      }
      if (table === 'repid_score_events') {
        return {
          insert: async () => {
            if (st.concurrentMove) {
              st.agent['current_repid'] = Number(st.agent['current_repid']) + st.concurrentMove;
            }
            return { error: null };
          },
          select: () => {
            const chain: Record<string, unknown> = {};
            const self = () => chain;
            Object.assign(chain, {
              eq: self, gte: self, gt: self,
              then: (ok: (x: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok),
            });
            return chain;
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  },
}));

import { updateRepId } from '../src/engine/repid-update';

const ENV_KEYS = ['ENGINE_LEDGER_RECONCILE_MODE', 'WRITER_DIRECT_APPLY', 'SELF_REPORT_EVIDENCE_MODE'] as const;
let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env['SELF_REPORT_EVIDENCE_MODE'] = 'off';
  st.agent = { id: AGENT, agent_name: 'CLOBBER', current_repid: 1000, activity_30d: 5 };
  st.patches = [];
  st.concurrentMove = 0;
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k] as string;
  }
  jest.restoreAllMocks();
});

/** REFERRAL, not STAKE: STAKE is gated to 0 by the #171 fix. No tuned magnitude is asserted. */
const scoringEvent = () => updateRepId({ agentId: AGENT, eventType: 'REFERRAL' } as never);

describe('the app write cannot erase a concurrently applied score', () => {
  it('A. default mode: the UPDATE payload sends NO score columns', async () => {
    delete process.env['ENGINE_LEDGER_RECONCILE_MODE']; // 'off' -> the trigger applies
    await scoringEvent();

    expect(st.patches).toHaveLength(1);
    const patch = st.patches[0] as Row;
    // Structural: a column that is never sent cannot overwrite anything.
    expect(Object.keys(patch)).not.toContain('current_repid');
    expect(Object.keys(patch)).not.toContain('tier');
    // ...and the write still does the job it is actually load-bearing for.
    expect(Object.keys(patch)).toContain('activity_30d');
    expect(Object.keys(patch)).toContain('last_updated');
  });

  it('B. THE RACE: a score moved by another writer survives this request', async () => {
    delete process.env['ENGINE_LEDGER_RECONCILE_MODE'];
    st.concurrentMove = 100; // something else lands +100 between this request's read and write

    await scoringEvent();

    // Before the fix the app wrote its own pre-read absolute value and pulled this back to
    // 1000, erasing the other event. The 100 must still be there.
    expect(st.agent['current_repid']).toBe(1100);
  });

  it('C. enforce mode: the score columns ARE still sent (the app is the applier there)', async () => {
    process.env['ENGINE_LEDGER_RECONCILE_MODE'] = 'enforce';
    await scoringEvent();

    expect(st.patches).toHaveLength(1);
    const patch = st.patches[0] as Row;
    expect(Object.keys(patch)).toContain('current_repid');
    expect(Object.keys(patch)).toContain('tier');
  });

  it('D. activity_30d is STILL a stale read-modify-write — pinned, not fixed', async () => {
    delete process.env['ENGINE_LEDGER_RECONCILE_MODE'];
    st.agent['activity_30d'] = 5;
    await scoringEvent();

    // An absolute 6, not an atomic increment: two concurrent events both send 6 and one
    // increment is lost. When this becomes a relational increment or moves into the trigger,
    // this assertion SHOULD go red — that is the signal to update the header and CLAUDE.md,
    // not to loosen the test.
    expect((st.patches[0] as Row)['activity_30d']).toBe(6);
  });
});
