/**
 * Does this memory say where it came from?
 *
 * Recall returns a memory only when it does. A row nobody can trace may be old test data or something an
 * attacker had an agent store, and recall would put it in front of a model like any other memory.
 * `source` is what current writers set; `backfill_tag` is what the 2026-08-11 score-event backfill set.
 *
 * This is a label, not proof: a writer can claim any origin. It keeps untraceable rows out of recall;
 * it does not make a labeled row trustworthy. Nothing is deleted: left-out rows stay in the table.
 */
export function namesItsOrigin(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object') return false;
  const m = metadata as Record<string, unknown>;
  if (m.synthetic === true) return false;
  return [m.source, m.backfill_tag].some((v) => typeof v === 'string' && v.trim() !== '');
}

/** What POST /lessons stamps on a row. The older stamp is listed because rows may still carry it. */
export const LESSON_SUBMISSION = 'lesson_submission';
const SUBMITTED_SOURCES = [LESSON_SUBMISSION, 'dispatch_lesson_harvester'];

/**
 * May this row be recalled? It must name its origin, and a lesson that a caller submitted must also have
 * been approved. Any authenticated caller can submit a lesson and shared recall is public, so without
 * approval one caller could steer every reader. Approval is `metadata.review = 'approved'`, which the
 * submission route never writes.
 */
export function mayBeRecalled(metadata: unknown): boolean {
  if (!namesItsOrigin(metadata)) return false;
  const m = metadata as Record<string, unknown>;
  return !SUBMITTED_SOURCES.includes(String(m.source).trim()) || m.review === 'approved';
}

/**
 * Read until `wanted` recallable rows are found, the rows run out, or the last step is reached.
 * ponytail: the match RPC cannot filter on origin, so this over-reads and filters here. 1000 is the most
 * rows PostgREST returns by default. An agent with more unrecallable matches than that above its good ones
 * gets fewer results, never a bad one. Move the filter into the SQL function if that happens.
 */
const READ_STEPS = [200, 1000];
export async function readRecallable<T extends { metadata?: unknown }>(
  wanted: number,
  read: (count: number) => Promise<T[]>,
): Promise<{ rows: T[]; unlabeled: number }> {
  let all: T[] = [];
  let good: T[] = [];
  for (const count of READ_STEPS) {
    all = await read(count);
    good = all.filter((r) => mayBeRecalled(r.metadata));
    if (good.length >= wanted || all.length < count) break;
  }
  // Counts rows with no origin only. A submitted lesson awaiting approval is left out but has one.
  return { rows: good.slice(0, wanted), unlabeled: all.filter((r) => !namesItsOrigin(r.metadata)).length };
}
