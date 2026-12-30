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

/**
 * How many rows to read so that `wanted` labeled ones are likely among them.
 * ponytail: the match RPC cannot filter on origin, so this over-reads and filters here. An agent with more
 * than ROWS_READ unlabeled matches above its labeled ones gets fewer results, never an unlabeled one.
 * Move the filter into the RPC if that happens.
 */
const ROWS_READ = 200;
export const rowsToRead = (wanted: number): number => Math.max(wanted, ROWS_READ);
