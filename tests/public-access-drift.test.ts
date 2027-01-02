/**
 * public-access-drift.test.ts — does PRODUCTION still match the access baseline?
 *
 * ════════════════════════════════════════════════════════════════════════════════
 * WHY THIS EXISTS, AND WHAT IT DOES *NOT* DUPLICATE
 * ════════════════════════════════════════════════════════════════════════════════
 * `tests/public-access-baseline.test.ts` already covers every shape of exposure we
 * have met — a table with row security off, a policy with no condition, an
 * owner-rights view, a materialized view, a grant to PUBLIC, an owner-rights
 * function — and it is the better test of the two. Read it first.
 *
 * It states its own limit plainly: CI does not build a database from this repo's
 * migrations, so it proves that the baseline, **run last, closes whatever they
 * opened**. It cannot prove that production is in that state, because it never
 * looks at production. And the baseline is still `_DRAFT`: there is no applied
 * counterpart under `supabase/migrations/`, so production matches it by curation,
 * not because that file put it there.
 *
 * This file is the missing half, and only that half: it reads the allowlists out
 * of the same two `_DRAFT` files and compares them to the live grants. It asserts
 * nothing about what the baseline *would* do.
 *
 * ════════════════════════════════════════════════════════════════════════════════
 * THE ONE PROPERTY WORTH MORE THAN ALL THREE LISTS
 * ════════════════════════════════════════════════════════════════════════════════
 * `anon` holds SELECT on 15 VIEWS and on NO BASE TABLE. Reads reach the public
 * only through a curated view, which is a column allowlist; the two public forms
 * get INSERT and nothing else.
 *
 * That invariant — not the lists — is what keeps a base table's every column out
 * of a browser. Dozens of base tables carry a policy whose condition is literally
 * `true`; the only thing between them and the public is the absence of a grant.
 * Some of those tables hold credential and address columns, so a row of one is
 * not a thing to hand out. They are unreachable today, and one `GRANT SELECT ON
 * ALL TABLES IN SCHEMA public TO anon` — a single statement, run routinely, that
 * looks safe *because* "there is RLS on it" — publishes all of them at once.
 *
 * The safety sits at a different layer from the one a reviewer checks, which is
 * why it is asserted first, on its own, as a rule rather than as a list of names.
 * Deliberately no table-by-table inventory here: this repo is PUBLIC, the rule is
 * what is actionable, and naming the richest target adds nothing to the fix.
 *
 * ════════════════════════════════════════════════════════════════════════════════
 * WHERE THIS RUNS — AND WHERE IT DOES NOT
 * ════════════════════════════════════════════════════════════════════════════════
 * The live arm needs `RUN_INTEGRATION=1` AND real, reachable credentials
 * (`tests/helpers/run-integration.ts`; presence of a localhost dummy is not
 * enough and is explicitly rejected). **Ordinary CI does not set those, so the
 * live arm SKIPS there.** Saying so is the point: a test that skips where you
 * think it runs is this repo's house defect, and a file claiming to guard
 * production while quietly skipping is worse than no file.
 *
 * So the comparison itself is a pure function, `diffSets`, exercised offline in
 * BOTH directions by the first describe block below — which does run in ordinary
 * CI. Break it and that block goes red. Without that, "this detects drift" would
 * be a claim with no instrument behind it.
 *
 * To run the live arm:
 *   RUN_INTEGRATION=1 SUPABASE_URL=... SUPABASE_SECRET_KEY=... \
 *     npx jest --config jest.config.js tests/public-access-drift.test.ts
 *
 * DO NOT add this file to the test list in `.github/workflows/t12-supervisor-synthetic.yml`
 * [MEASURED 2027-01-02]. That job names 16 files by hand — `public-access-baseline.test.ts`
 * among them — and gates on `numPendingTests === 0`, so ONE skipped test fails the whole
 * job. This file's live arm skips by design wherever `RUN_INTEGRATION=1` is absent, which is
 * everywhere in CI, so adding it next to its sibling would turn that job red immediately.
 * The note is here because the two filenames invite exactly that edit, and the failure would
 * look like a broken test rather than a misplaced one. (It would at least fail LOUDLY — the
 * safe direction — unlike the hand-maintained jest `roots` list this repo already learned
 * from. Same shape, one level over: prefer a discovery rule to a list.)
 *
 * ════════════════════════════════════════════════════════════════════════════════
 * RECORDED STATE [MEASURED 2027-01-02 against production]
 * ════════════════════════════════════════════════════════════════════════════════
 *   public_read   15 views              exact set match with the baseline, both directions
 *   per_user      28 base tables        exact set match, nothing missing
 *   signup_insert  3 base tables        all three exist; TWO carry anon INSERT
 *
 * The third, `waitlist`, does NOT carry anon INSERT, while `leads` and
 * `trustshell_v15_waitlist` do. Nothing in THIS repo references it — but that is a
 * negative finding about this repo, not about the system, and a sibling front end
 * may well post to it. So it is recorded as a divergence with its reason rather
 * than asserted away, and this test goes red if it CLOSES as well as if a fourth
 * one opens. A divergence that quietly heals is a record nobody updated.
 *
 * The allowlist names are read out of the files under test, never retyped here,
 * so this cannot drift from the baseline it is checking. That is the existing
 * test's idea; the ~10 lines of parsing are duplicated rather than shared because
 * exporting from a file that runs in a job where a skipped test fails the job is a
 * change to a working guard, and this is a new file in its own lane.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describeIfIntegration } from './helpers/run-integration';

const ROOT = join(__dirname, '..');

/** Reads `<name> text[] := ARRAY[...]` out of the baseline, so the names cannot be retyped wrong. */
export function namesIn(sql: string, name: string): string[] {
  const m = new RegExp(`${name} text\\[\\] := ARRAY\\[([\\s\\S]*?)\\]`).exec(sql);
  if (!m) throw new Error(`no array named ${name}`);
  return [...m[1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!);
}

/** The whole comparison, as a pure function so it can be driven red offline. */
export function diffSets(
  expected: readonly string[],
  live: readonly string[],
): { missing: string[]; unexpected: string[] } {
  const e = new Set(expected);
  const l = new Set(live);
  return {
    missing: [...e].filter((n) => !l.has(n)).sort(),
    unexpected: [...l].filter((n) => !e.has(n)).sort(),
  };
}

/** Sign-up tables recorded as carrying anon INSERT on 2027-01-02. See RECORDED STATE above. */
export const SIGNUP_WITH_ANON_INSERT: readonly string[] = Object.freeze([
  'leads',
  'trustshell_v15_waitlist',
]);

// ─── Offline: the instrument itself, shown capable of both answers ──────────────
// This block runs in ordinary CI. It is the reason the live arm's claim is not bare.
describe('the drift comparison can return both answers', () => {
  it('reports nothing when the sets match, in either order', () => {
    expect(diffSets(['a', 'b'], ['b', 'a'])).toEqual({ missing: [], unexpected: [] });
  });

  it('names what the baseline expects and production does not have', () => {
    expect(diffSets(['a', 'b'], ['a'])).toEqual({ missing: ['b'], unexpected: [] });
  });

  it('names what production has and the baseline does not list — the dangerous direction', () => {
    expect(diffSets(['a'], ['a', 'repid_agents'])).toEqual({
      missing: [],
      unexpected: ['repid_agents'],
    });
  });

  it('reads the real allowlists out of the real baseline, not a copy', () => {
    const sql = readFileSync(
      join(ROOT, 'migrations/2026-11-28_public_access_baseline_DRAFT.sql'),
      'utf8',
    );
    expect(namesIn(sql, 'public_read')).toHaveLength(15);
    expect(namesIn(sql, 'per_user')).toHaveLength(28);
    expect(namesIn(sql, 'signup_insert')).toEqual(
      expect.arrayContaining(['waitlist', 'leads', 'trustshell_v15_waitlist']),
    );
  });

  it('throws rather than silently passing when an array is absent', () => {
    expect(() => namesIn('nothing here', 'public_read')).toThrow('no array named public_read');
  });
});

// ─── Live: production's actual grants. SKIPS without RUN_INTEGRATION=1 + real creds ───
describeIfIntegration('production still matches the drafted access baseline', () => {
  const BASELINE = join(ROOT, 'migrations/2026-11-28_public_access_baseline_DRAFT.sql');
  let expected: { public_read: string[]; per_user: string[]; signup_insert: string[] };
  let grants: { grantee: string; name: string; kind: string; privilege: string }[];

  beforeAll(async () => {
    const sql = readFileSync(BASELINE, 'utf8');
    expected = {
      public_read: namesIn(sql, 'public_read'),
      per_user: namesIn(sql, 'per_user'),
      signup_insert: namesIn(sql, 'signup_insert'),
    };

    // `run_sql(sql text)` — the parameter is `sql`, confirmed against pg_proc
    // 2027-01-02: one signature, no overload. Two scripts under scripts/trust-loop/
    // pass `{ query: ... }` instead; both exit NOT_CHECKED rather than pass falsely,
    // and neither is wired into CI, so this note is a pointer, not a dependency.
    const { db } = (await import('../src/db')) as { db: { rpc: Function } };
    const { data, error } = await db.rpc('run_sql', {
      sql: `select g.grantee, c.relname as name, c.relkind::text as kind, g.privilege_type as privilege
              from information_schema.role_table_grants g
              join pg_class c on c.relname = g.table_name
              join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
             where g.grantee in ('anon','authenticated') and g.table_schema = 'public'`,
    });
    if (error) throw new Error(`NOT_CHECKED — run_sql failed: ${error.message ?? error}`);
    grants = (Array.isArray(data) ? data : [data]).flat().filter(Boolean) as typeof grants;
    if (grants.length === 0) throw new Error('NOT_CHECKED — run_sql returned no rows');
  });

  const pick = (grantee: string, privilege: string, kind: string) =>
    grants
      .filter((g) => g.grantee === grantee && g.privilege === privilege && g.kind === kind)
      .map((g) => g.name);

  it('THE INVARIANT: no base table in public grants SELECT to anon', () => {
    // Relies on nothing in the baseline. If this fails, every column of the named
    // table is readable with a key that ships in browser bundles.
    expect([...new Set(pick('anon', 'SELECT', 'r'))].sort()).toEqual([]);
  });

  it('the views anon can read are exactly the baseline public_read list', () => {
    const d = diffSets(expected.public_read, [...new Set(pick('anon', 'SELECT', 'v'))]);
    expect(d).toEqual({ missing: [], unexpected: [] });
  });

  it('the base tables authenticated can write are exactly per_user plus the sign-up tables', () => {
    const live = [...new Set(pick('authenticated', 'UPDATE', 'r'))];
    const d = diffSets([...expected.per_user, ...expected.signup_insert], live);
    expect(d).toEqual({ missing: [], unexpected: [] });
  });

  it('anon INSERT on the sign-up tables matches what was recorded, and nothing else takes it', () => {
    // Red if `waitlist` gains the grant (update the record) AND if a fourth table
    // takes one (investigate). Both directions on purpose.
    expect([...new Set(pick('anon', 'INSERT', 'r'))].sort()).toEqual([...SIGNUP_WITH_ANON_INSERT].sort());
  });

  it('anon holds no privilege beyond SELECT on views and INSERT on sign-up tables', () => {
    const stray = grants
      .filter((g) => g.grantee === 'anon')
      .filter((g) => !(g.privilege === 'SELECT' && g.kind === 'v'))
      .filter((g) => !(g.privilege === 'INSERT' && g.kind === 'r'))
      .map((g) => `${g.privilege} on ${g.name} (${g.kind})`);
    expect([...new Set(stray)].sort()).toEqual([]);
  });
});
