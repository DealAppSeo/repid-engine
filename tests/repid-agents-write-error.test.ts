/**
 * repid-agents-write-error.test.ts — the `repid_agents` write in updateRepId() had its
 * error DISCARDED, and the same silence meant two different things.
 *
 * MEASURED 2027-01-02 against prod, which is why this file exists:
 *
 *   trg_apply_repid_score_event is a BEFORE INSERT ROW trigger on repid_score_events and
 *   is ENABLED. It takes `SELECT current_repid ... FOR UPDATE`, updates repid_agents and
 *   inserts agent_repid_history — all inside the audit insert's OWN statement transaction.
 *   It backs off only at `IF NEW.repid_delta_applied IS NOT NULL THEN RETURN NEW`, and the
 *   app sets that column only when ledgerColumns() is non-empty, i.e. ENGINE_LEDGER_RECONCILE_MODE
 *   is 'enforce' AND the score moved. The code default is 'off'.
 *
 * So there are TWO appliers and a flag choosing between them:
 *
 *   default  — the TRIGGER applies, atomically with the audit row. The app's write is then
 *              load-bearing only for activity_30d and last_updated. A failure loses a
 *              counter.
 *   enforce  — the trigger stands down and THE APP'S WRITE IS THE ONLY APPLIER. A failure
 *              leaves the committed audit row claiming repid_after = N while the agent
 *              still holds the old score, and nothing says so.
 *
 * One is a lost counter; the other is a ledger that contradicts the score it records. The
 * old code returned a successful result in BOTH. This pins that they are now distinguished:
 * throw where this write is the applier, shout where it is not, never silence.
 *
 * RED BEFORE THE FIX: with the error discarded, block A logs nothing (silent) and block B
 * resolves successfully instead of throwing — B is the one that matters, because that is a
 * success the database does not hold.
 *
 * It asserts activity_30d rather than the score: with no tuned scoring parameters in the
 * environment every event resolves to delta 0 here (probed), so a score assertion could not
 * fail. That is this repo's PUBLIC-repo discipline, not a defect.
 *
 * WHAT THIS DOES NOT PROVE. The trigger's behaviour above was read from prod
 * (pg_get_functiondef / pg_trigger) and is NOT re-verified here — this file models it, and a
 * model proves the model. It asserts only what the ENGINE does with a failed write. It also
 * says nothing about which mode production runs: that is NOT_CHECKED from this repo.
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
const AGENT = 'agent-err-1';

const st = {
  agent: { id: AGENT, agent_name: 'ERRAGENT', current_repid: 1000, activity_30d: 5 } as Row,
  events: [] as Row[],
  /** When set, the repid_agents UPDATE answers with this PostgREST-shaped error. */
  updateError: null as { message: string } | null,
  updatesAttempted: 0,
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
            eq: async () => {
              st.updatesAttempted++;
              if (st.updateError) return { error: st.updateError };
              Object.assign(st.agent, p);
              return { error: null };
            },
          }),
        };
      }
      if (table === 'repid_score_events') {
        return {
          insert: async (row: Row) => { st.events.push({ ...row }); return { error: null }; },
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
  st.agent = { id: AGENT, agent_name: 'ERRAGENT', current_repid: 1000, activity_30d: 5 };
  st.events = [];
  st.updateError = null;
  st.updatesAttempted = 0;
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k] as string;
  }
  jest.restoreAllMocks();
});

/**
 * REFERRAL is a FIXED_DELTAS positive, so the score moves without any challenge scorer.
 * NOT `STAKE`: that is gated to 0 by the #171 fix, so it exercises the write path while
 * moving nothing — block C caught exactly that when this file first asked for STAKE.
 * SELF_REPORT_EVIDENCE_MODE is pinned to 'off' rather than left ambient: REFERRAL is in
 * SELF_REPORTED_EVIDENCE_TYPES, so under 'enforce' an unproven delta is zeroed and block C
 * would silently stop measuring anything. No tuned magnitude is asserted here — only that
 * the score moved at all.
 */
const scoringEvent = () => updateRepId({ agentId: AGENT, eventType: 'REFERRAL' } as never);

describe('repid_agents write failure is never silent', () => {
  it('A. default mode (trigger is the applier): does NOT throw, but SHOUTS', async () => {
    delete process.env['ENGINE_LEDGER_RECONCILE_MODE']; // default 'off' -> trigger applies
    st.updateError = { message: 'PGRST-simulated: connection reset' };
    const errs: string[] = [];
    jest.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errs.push(a.join(' ')); });

    await expect(scoringEvent()).resolves.toBeDefined(); // the score DID land, via the trigger
    expect(st.updatesAttempted).toBe(1);

    const line = errs.find((e) => e.includes('repid_agents write FAILED'));
    expect(line).toBeDefined();
    // It must name the agent and say the score is NOT the thing that was lost.
    expect(line).toContain(AGENT);
    expect(line).toContain('trg_apply_repid_score_event');
    expect(line).toContain('activity_30d');
  });

  it('B. enforce mode (the app IS the only applier): THROWS rather than report success', async () => {
    process.env['ENGINE_LEDGER_RECONCILE_MODE'] = 'enforce';
    st.updateError = { message: 'PGRST-simulated: connection reset' };
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);

    // Before the fix this RESOLVED — a success the database did not hold.
    await expect(scoringEvent()).rejects.toThrow(/ONLY applier/);
    expect(st.updatesAttempted).toBe(1);
  });

  it('C. control: a write that succeeds neither throws nor shouts', async () => {
    delete process.env['ENGINE_LEDGER_RECONCILE_MODE'];
    st.updateError = null;
    const errs: string[] = [];
    jest.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errs.push(a.join(' ')); });

    await expect(scoringEvent()).resolves.toBeDefined();
    expect(st.updatesAttempted).toBe(1);
    expect(errs.filter((e) => e.includes('repid_agents write FAILED'))).toHaveLength(0);
    // activity_30d, not current_repid: with no tuned scoring parameters in the environment
    // every FIXED_DELTAS event resolves to delta 0 here, which is
    // tests/scoring-tuning-not-in-repo.test.ts's discipline working as designed — the tuned
    // magnitudes are deliberately absent from this PUBLIC repo. Probed 2027-01-02: REFERRAL,
    // CODE_CONTRIBUTION, PEACEMAKER and GENESIS all return delta 0 under jest, so an
    // assertion on the score could never hold and would have been a test that cannot fail.
    // activity_30d is also the RIGHT column to watch: in the default path the trigger owns
    // the score, so the increment is the only thing this write is load-bearing for.
    expect(st.agent['activity_30d']).toBe(6); // 5 + 1
  });
});
