/**
 * In-memory model of public.apply_repid_score_event(), the BEFORE INSERT ROW trigger on
 * repid_score_events — for the suites that drive the real updateRepId and then assert that
 * the agent's score MOVED.
 *
 * WHY THIS EXISTS [2027-01-02]. Those suites' fakes modelled PostgREST faithfully and the
 * trigger not at all: `repid_score_events.insert` pushed a row and nothing applied a delta.
 * The score movement they asserted therefore came entirely from the application's own
 * `repid_agents` write — which in production's DEFAULT ledger mode is redundant, because the
 * trigger has already applied the score inside the audit insert, under SELECT … FOR UPDATE.
 * So those verdicts were identical whether or not the trigger existed, and they went red the
 * moment the application stopped sending the score columns on the path where the trigger owns
 * them. The assertions were right; the model was short one writer.
 *
 * It models the SQL step for step, as read from prod on 2027-01-02
 * (`select pg_get_functiondef('public.apply_repid_score_event()'::regprocedure)`):
 *
 *   is_shadow            → record before/after unchanged, repid_delta_applied := 0, no move
 *   repid_delta_applied  → already set by the caller ('enforce'): STAND DOWN, move nothing
 *   agent missing        → notice, move nothing
 *   delta 0              → record before = after, applied 0
 *   otherwise            → clamp [10, 10000], UPDATE repid_agents, record what LANDED
 *
 * The clamp bounds are the published RepID range (CLAUDE.md: 10 floor / 10,000 cap), not a
 * tuned magnitude.
 *
 * WHAT IT PROVES. That the engine agrees with this model of the trigger — NOT that the
 * function runs on Postgres. Two things it deliberately does NOT model, because no test here
 * needs them and a half-model invites false confidence: the row lock (nothing interleaves in
 * a single-threaded test), and the agent_repid_history insert the real function also performs.
 */
export type Row = Record<string, any>;

const FLOOR = 10;
const CAP = 10000;

/**
 * Apply one audit row the way the trigger would, mutating `agent` in place and stamping the
 * row. Call it from a fake `repid_score_events.insert`, before the row is stored, which is
 * where a BEFORE INSERT trigger runs.
 */
export function fakeApplyRepidScoreEvent(row: Row, agent: Row | undefined): Row {
  const before = Number(agent?.['current_repid'] ?? 0);

  if (row['is_shadow']) {
    row['repid_before'] = before;
    row['repid_after'] = before;
    if (row['repid_delta_calculated'] == null) row['repid_delta_calculated'] = Number(row['delta'] ?? 0);
    row['repid_delta_applied'] = 0;
    return row;
  }

  // The caller already applied it ('enforce' sets this column, which is exactly how the real
  // trigger knows to stand down). Note `!= null`: 0 is a real applied delta, not an absence.
  if (row['repid_delta_applied'] != null) return row;

  if (!agent) return row; // RAISE NOTICE 'no agent for uuid %'

  let delta = Number(row['repid_delta_calculated'] ?? row['delta'] ?? 0);
  if (delta === 0) {
    row['repid_before'] = before;
    row['repid_after'] = before;
    row['repid_delta_applied'] = 0;
    return row;
  }

  const after = Math.max(FLOOR, Math.min(CAP, before + delta));
  delta = after - before;
  if (delta === 0) {
    row['repid_before'] = before;
    row['repid_after'] = before;
    row['repid_delta_applied'] = 0;
    return row;
  }

  agent['current_repid'] = after;
  agent['last_updated'] = new Date().toISOString();
  row['repid_before'] = before;
  row['repid_after'] = after;
  row['repid_delta_applied'] = delta;
  return row;
}
