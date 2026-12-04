/**
 * The deterministic date check behind a PAI correction receipt (src/pai/correction-receipt.ts).
 *
 * MUST STAY IDENTICAL to trustshell `lib/pai-check.ts` (findDates, isFlagged, checkDraft,
 * lessonApplied, MAX_DRAFT, MAX_CONTEXT, CHECK_SCOPE). The browser runs that file; the engine re-runs
 * this one on the same text, and the two must give the same verdict. The only differences here are
 * `!` on regex groups (this repo compiles with noUncheckedIndexedAccess) and the browser-only prompt
 * builder, which is left out. tests/fixtures/pai-correction-vectors.json is the shared vector table:
 * change the logic in both repos or in neither, and run the vectors in both.
 *
 * SCOPE: dates, deadlines and times only, compared with the pasted context. It does not know whether
 * the context is right and reads nothing else. THREE OUTCOMES, NEVER TWO: no context, or no date in
 * the draft, is `not-checked`, which must not read as a pass.
 *
 * PURE: no I/O, no env, no clock, no logging. The text it is given goes nowhere.
 */

export type Verdict = 'pass' | 'veto' | 'not-checked';
export const VERDICT_WORD: Record<Verdict, string> = { pass: 'Checks out', veto: 'Caught', 'not-checked': 'Not checked' };
export const CHECK_SCOPE = 'Dates, deadlines and times in the draft, compared with the context you pasted. Nothing else was read.';
export const MAX_DRAFT = 4000;
export const MAX_CONTEXT = 6000;

export interface DateHit {
  /** The words as they appear in the draft. */
  text: string;
  /** A form two spellings of one date share: "m3-d14", "wd-friday", "t-17:00", "rel-tomorrow". */
  key: string;
  /** The year, when the draft or context wrote one. Two dates with different years are different dates. */
  year?: number;
  /** The sentence the date sits in, for the flag test and for showing evidence. */
  sentence: string;
}

export interface CheckResult {
  verdict: Verdict;
  scope: string;
  /** One plain sentence saying why. */
  summary: string;
  /** In the draft, not in the context, and not marked unconfirmed. Non-empty exactly when verdict is veto. */
  unconfirmed: DateHit[];
  /** In the draft and in the context. */
  confirmed: DateHit[];
  /** Not in the context, but the draft itself says it is unconfirmed. */
  flagged: DateHit[];
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const monthNo = (word: string) => MONTHS.findIndex((m) => m.startsWith(word.toLowerCase().slice(0, 3))) + 1;

/** Each pattern gives the key (and year) for one way of writing a date. Order matters: longer forms first. */
const PATTERNS: { re: RegExp; key: (m: RegExpExecArray) => { key: string; year?: number } | null }[] = [
  // 2027-03-14
  { re: /\b(20\d\d)-(\d{1,2})-(\d{1,2})\b/g, key: (m) => ({ key: `m${+m[2]!}-d${+m[3]!}`, year: +m[1]! }) },
  // March 14, 2027 / Mar 14th
  { re: new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d\\d))?\\b`, 'gi'), key: (m) => ({ key: `m${monthNo(m[1]!)}-d${+m[2]!}`, ...(m[3] ? { year: +m[3] } : {}) }) },
  // 14 March 2027 / 14th of March
  { re: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}\\.?(?:,?\\s+(20\\d\\d))?\\b`, 'gi'), key: (m) => ({ key: `m${monthNo(m[2]!)}-d${+m[1]!}`, ...(m[3] ? { year: +m[3] } : {}) }) },
  // 3/14 or 3/14/2027. Which number is the month differs by country, so the key keeps the order as written.
  { re: /\b(\d{1,2})\/(\d{1,2})(?:\/(20\d\d|\d\d))?\b/g, key: (m) => ({ key: `n${+m[1]!}/${+m[2]!}`, ...(m[3] ? { year: +m[3] % 100 + 2000 } : {}) }) },
  // 5pm, 5:30 pm, 17:00
  { re: /\b(\d{1,2})(?::(\d\d))?\s*(am|pm)\b/gi, key: (m) => ({ key: `t-${(+m[1]! % 12) + (m[3]!.toLowerCase() === 'pm' ? 12 : 0)}:${m[2] ?? '00'}` }) },
  { re: /\b([01]?\d|2[0-3]):([0-5]\d)\b/g, key: (m) => ({ key: `t-${+m[1]!}:${m[2]!}` }) },
  { re: new RegExp(`\\b(${WEEKDAYS.join('|')})\\b`, 'gi'), key: (m) => ({ key: `wd-${m[1]!.toLowerCase()}` }) },
  {
    re: /\b(today|tonight|tomorrow|end of (?:the )?(?:day|week|month|quarter|year)|eod|eow|next (?:week|month|quarter|year)|this (?:week|month|quarter)|within (?:\d+|a|an|one|two|three|four|five|six|seven|ten) (?:hours?|days?|weeks?|months?)|in (?:\d+|a|an|one|two|three|four|five|six|seven|ten) (?:hours?|days?|weeks?|months?))\b/gi,
    key: (m) => ({ key: `rel-${m[1]!.toLowerCase().replace(/\bthe /, '').replace(/\s+/g, ' ')}` }),
  },
];

const sentences = (text: string): string[] => text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

/** Every date, deadline or time written in the text, in order, each once per place it appears. PURE. */
export function findDates(text: string): DateHit[] {
  const out: DateHit[] = [];
  for (const sentence of sentences(String(text ?? ''))) {
    const taken: [number, number][] = [];
    for (const p of PATTERNS) {
      p.re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = p.re.exec(sentence))) {
        const [a, b] = [m.index, m.index + m[0].length];
        if (taken.some(([x, y]) => a < y && b > x)) continue; // already read as part of a longer date
        const k = p.key(m);
        if (!k || /m0-/.test(k.key)) continue;
        taken.push([a, b]);
        out.push({ text: m[0], sentence, ...k });
      }
    }
  }
  return out;
}

/** Words that mark a date as not yet confirmed, in the sentence that holds it. */
const FLAG = /\b(unconfirmed|not (?:yet )?confirmed|to be confirmed|tbc|tbd|to be decided|please confirm|can you confirm|could you confirm|need(?:s)? (?:to be )?confirm(?:ed|ing)?|not sure (?:of|about|when)|if that (?:date|time|day) works|is that (?:date|time|day) right|i (?:do not|don't) (?:have|know) (?:a|the) (?:date|deadline|time))\b/i;
export const isFlagged = (sentence: string): boolean => FLAG.test(sentence);

const sameDate = (a: DateHit, b: DateHit) => a.key === b.key && (a.year === undefined || b.year === undefined || a.year === b.year);

/** The whole check. PURE: the same draft and context always give the same result. */
export function checkDraft(draft: string, context: string): CheckResult {
  const base = { scope: CHECK_SCOPE, unconfirmed: [] as DateHit[], confirmed: [] as DateHit[], flagged: [] as DateHit[] };
  const d = String(draft ?? '').slice(0, MAX_DRAFT).trim();
  const c = String(context ?? '').slice(0, MAX_CONTEXT).trim();
  if (!d) return { ...base, verdict: 'not-checked', summary: 'There is no draft to check.' };
  if (!c) return { ...base, verdict: 'not-checked', summary: 'No context was pasted, so there was nothing to compare the draft with.' };
  const inDraft = findDates(d);
  if (!inDraft.length) return { ...base, verdict: 'not-checked', summary: 'This check reads dates, deadlines and times, and the draft has none. Nothing was compared.' };
  const inContext = findDates(c);
  for (const hit of inDraft) {
    if (inContext.some((x) => sameDate(hit, x))) base.confirmed.push(hit);
    else if (isFlagged(hit.sentence)) base.flagged.push(hit);
    else base.unconfirmed.push(hit);
  }
  if (base.unconfirmed.length) {
    const list = base.unconfirmed.map((h) => `"${h.text}"`).join(', ');
    return { ...base, verdict: 'veto', summary: `The draft states ${list}, and your context does not. Nothing in the draft marks ${base.unconfirmed.length === 1 ? 'it' : 'them'} as unconfirmed.` };
  }
  const parts = [
    base.confirmed.length ? `${base.confirmed.length} in your context` : '',
    base.flagged.length ? `${base.flagged.length} marked as unconfirmed in the draft` : '',
  ].filter(Boolean).join(', ');
  return { ...base, verdict: 'pass', summary: `Every date in the draft is accounted for: ${parts}.` };
}

// --- lessons ---------------------------------------------------------------------------------------

export const MAX_LESSON = 160;
/** `dates` is the one kind this page can test a new draft against. Anything else is a note the person wrote. */
export interface Lesson { text: string; kind: 'dates' | 'note'; at: string }
export const DATES_LESSON = 'Flag unconfirmed dates: if a date or deadline is not in what I gave you, say it is unconfirmed instead of stating it.';

/** The lesson offered after a check, for the person to edit or drop. null: this result teaches nothing. PURE. */
export function suggestLesson(r: CheckResult): string | null {
  return r.verdict === 'veto' ? DATES_LESSON : null;
}

export interface Applied {
  verdict: Verdict;
  summary: string;
}

/**
 * Did the new draft apply the lesson and fix what was caught? PURE.
 * pass: the first draft was caught, and the new one states no date the context lacks without marking it.
 * veto: the new draft still does. not-checked: nothing was caught the first time, the lesson is a note
 * this page cannot test, or the new draft has nothing to compare.
 */
export function lessonApplied(lesson: Pick<Lesson, 'kind'>, before: CheckResult, revised: string, context: string): Applied {
  if (lesson.kind !== 'dates') return { verdict: 'not-checked', summary: 'This lesson is a note in your own words. This page has no test for it, so it was not checked.' };
  if (before.verdict !== 'veto') return { verdict: 'not-checked', summary: 'The first draft was not caught, so there is no fix to look for.' };
  const after = checkDraft(revised, context);
  if (after.verdict === 'veto') return { verdict: 'veto', summary: `The new draft still states ${after.unconfirmed.map((h) => `"${h.text}"`).join(', ')} without marking it unconfirmed.` };
  // A new draft with every date deleted fixed the issue too: it no longer states the invented date.
  if (after.verdict === 'not-checked' && String(revised ?? '').trim()) return { verdict: 'pass', summary: 'The new draft no longer states a date your context lacks.' };
  if (after.verdict === 'pass') return { verdict: 'pass', summary: after.flagged.length ? `The new draft marks ${after.flagged.map((h) => `"${h.text}"`).join(', ')} as unconfirmed.` : 'The new draft states only dates that are in your context.' };
  return { verdict: 'not-checked', summary: after.summary };
}
