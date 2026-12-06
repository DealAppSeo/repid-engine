/**
 * The engine's copy of the PAI date check against the shared vector table
 * (tests/fixtures/pai-correction-vectors.json). trustshell runs the same table against lib/pai-check.ts.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { MAX_CONTEXT, MAX_DRAFT, checkDraft, findDates, isFlagged, lessonApplied } from '../src/pai/correction-check';

interface CheckVector { name: string; draft: string; context: string; verdict: string; unconfirmed: string[]; confirmed: string[]; flagged: string[] }
interface LessonVector { name: string; original: string; revised: string; context: string; verdict: string }
const vectors = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'pai-correction-vectors.json'), 'utf8')) as { check: CheckVector[]; lesson: LessonVector[] };

const texts = (hits: { text: string }[]) => hits.map((h) => h.text);

describe('PAI date check: shared vectors', () => {
  it('has vectors to run', () => {
    expect(vectors.check.length).toBeGreaterThanOrEqual(5);
    expect(vectors.lesson.length).toBeGreaterThanOrEqual(3);
  });

  it.each(vectors.check)('check: $name', (v) => {
    const r = checkDraft(v.draft, v.context);
    expect({ verdict: r.verdict, unconfirmed: texts(r.unconfirmed), confirmed: texts(r.confirmed), flagged: texts(r.flagged) })
      .toEqual({ verdict: v.verdict, unconfirmed: v.unconfirmed, confirmed: v.confirmed, flagged: v.flagged });
  });

  it.each(vectors.lesson)('lesson: $name', (v) => {
    const before = checkDraft(v.original, v.context);
    expect(lessonApplied({ kind: 'dates' }, before, v.revised, v.context).verdict).toBe(v.verdict);
  });

  it('a lesson that is a note is never checked', () => {
    const v = vectors.lesson[0]!;
    expect(lessonApplied({ kind: 'note' }, checkDraft(v.original, v.context), v.revised, v.context).verdict).toBe('not-checked');
  });

  it('reads the same date once, and knows a flag when it sees one', () => {
    expect(findDates('Due March 14, 2027 at 5:30 pm.').map((h) => [h.key, h.year])).toEqual([['m3-d14', 2027], ['t-17:30', undefined]]);
    expect(isFlagged('The date is to be confirmed.')).toBe(true);
    expect(isFlagged('The date is firm.')).toBe(false);
  });

  it('keeps the size limits the browser uses', () => {
    expect([MAX_DRAFT, MAX_CONTEXT]).toEqual([4000, 6000]);
  });
});
