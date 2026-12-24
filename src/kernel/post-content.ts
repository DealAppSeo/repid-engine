/**
 * kernel/post-content.ts — the words of a post, for HAL, on the HTTP path.
 *
 * WHY. The kernel request carries only `args_hash`, so over POST /decide HAL had nothing to read and
 * abstained: with KERNEL_HAL_ENABLED on, every remote post was still NOT_CHECKED. A caller that WANTS
 * its post checked may now send the arguments beside the request, as `post_args`.
 *
 * THE KERNEL STILL NEVER SEES THEM. takePostContent removes `post_args` before the request is parsed;
 * the kernel, the receipt and the ledger get the hash, as before. The text goes to the HAL quorum's
 * model providers and, only where HAL_RETRIEVAL_ENABLED is on, to HAL's web-search providers: it is not
 * stored, not logged, and never echoed in an answer. (HAL logs a short, redacted copy of a provider's
 * own error message, which could quote a word or two back.)
 *
 * WHAT WAS CHECKED IS WHAT WAS HASHED. `post_args` must hash to the request's own `args_hash`, or the
 * call is refused: otherwise a caller could have a harmless sentence checked and post another one. And
 * EVERY string, number and key in the arguments is put in front of HAL, not just a `text` field, so a
 * second field cannot carry the part nobody read.
 */
import { hashArgs } from './receipt';

/**
 * As much text as HAL's checkers are shown: fact-check.ts cuts a statement at HAL_JUDGED_CHARS (a test
 * pins the two together). A longer post is refused, never cut, or a true opening could carry an unread
 * ending to an ALLOW.
 */
export const MAX_POST_CONTENT_CHARS = 1_200;
/** Deeper than any real post. Bounds the walk where nesting adds no text (empty names). */
const MAX_DEPTH = 32;
const PLAIN_BODY_KEYS = new Set(['text', 'content', 'body', 'message']);

export class PostTooLargeError extends Error {}

/** One plain text field reads as itself; anything richer reads as `field: value` lines. Throws PostTooLargeError. */
export function renderPostArgs(args: unknown): string {
  const leaves: Array<[string, string]> = [];
  // THE BUDGET IS SPENT WHILE WALKING, not only measured afterwards: a long name is repeated in front of
  // every value under it, so a small request could otherwise be expanded into hundreds of megabytes first.
  // Twice the ceiling, because a lone body field's own name is counted here and then not shown; the exact
  // ceiling is applied below, to the very text the checkers get.
  let used = 0;
  const emit = (path: string, value: string): void => {
    used += path.length + value.length;
    if (used > 2 * MAX_POST_CONTENT_CHARS) throw new PostTooLargeError();
    leaves.push([path, value]);
  };
  const walk = (value: unknown, path: string, depth: number): void => {
    if (depth > MAX_DEPTH || path.length > MAX_POST_CONTENT_CHARS) throw new PostTooLargeError();
    // 1e999 parses to Infinity, which is hashed as null: HAL would read one thing and the hash name another.
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('not a JSON number');
    if (value === null || typeof value !== 'object') {
      emit(path, String(value));
      return;
    }
    const keys = Object.keys(value);
    // An empty {} or [] still has a name, and the name is text somebody will read.
    if (keys.length === 0) emit(path, '');
    for (const k of keys) walk((value as Record<string, unknown>)[k], path ? `${path}.${k}` : k, depth + 1);
  };
  walk(args, '', 0);
  const plain = leaves.length === 1 && (leaves[0]![0] === '' || PLAIN_BODY_KEYS.has(leaves[0]![0]));
  const text = plain ? leaves[0]![1] : leaves.map(([k, v]) => (k ? `${k}: ${v}` : v)).join('\n');
  if (text.length > MAX_POST_CONTENT_CHARS) throw new PostTooLargeError(); // the separators count too
  return text;
}

export type PostContent =
  /** No `post_args`: the body is passed on untouched. */
  | { state: 'absent'; body: unknown }
  | { state: 'refused'; detail: string }
  | { state: 'ok'; body: Record<string, unknown>; text: string };

export function takePostContent(raw: unknown): PostContent {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw) || !Object.prototype.hasOwnProperty.call(raw, 'post_args')) return { state: 'absent', body: raw };
  const { post_args: args, ...body } = raw as Record<string, unknown>;
  if ((body['tool'] as { class?: unknown } | null | undefined)?.class !== 'post') return { state: 'refused', detail: 'post_args is only for a post' };
  try {
    const text = renderPostArgs(args); // first: it is bounded, and it bounds what is then hashed
    if (typeof body['args_hash'] !== 'string' || hashArgs(args) !== body['args_hash'].toLowerCase()) return { state: 'refused', detail: 'post_args does not hash to args_hash' };
    return { state: 'ok', body, text };
  } catch (e) {
    return { state: 'refused', detail: e instanceof PostTooLargeError ? `post_args is over the ${MAX_POST_CONTENT_CHARS} characters HAL reads` : 'post_args could not be read' };
  }
}
