/**
 * kernel/post-content.ts — the words of a post, for HAL, on the HTTP path.
 *
 * WHY. The kernel request carries only `args_hash`, so over POST /decide HAL had nothing to read and
 * abstained: with KERNEL_HAL_ENABLED on, every remote post was still NOT_CHECKED. A caller that WANTS
 * its post checked may now send the arguments beside the request, as `post_args`.
 *
 * THE KERNEL STILL NEVER SEES THEM. takePostContent removes `post_args` before the request is parsed;
 * the kernel, the receipt and the ledger get the hash, as before. The text goes to the HAL quorum's
 * model providers and nowhere else: it is not stored, not logged, and never echoed in an answer. (HAL
 * logs a short, redacted copy of a provider's own error message, which could quote a word or two back.)
 *
 * WHAT WAS CHECKED IS WHAT WAS HASHED. `post_args` must hash to the request's own `args_hash`, or the
 * call is refused: otherwise a caller could have a harmless sentence checked and post another one. And
 * EVERY string, number and key in the arguments is put in front of HAL, not just a `text` field, so a
 * second field cannot carry the part nobody read.
 */
import { hashArgs } from './receipt';

/** The same ceiling /hal/evaluate puts on a text. Longer is refused, never cut: HAL must read all of it. */
export const MAX_POST_CONTENT_CHARS = 8_000;
const PLAIN_BODY_KEYS = new Set(['text', 'content', 'body', 'message']);

function collect(value: unknown, path: string, out: Array<[string, string]>): void {
  if (value === null || value === undefined || typeof value === 'boolean') {
    if (path) out.push([path, String(value)]);
  } else if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) collect(v, path ? `${path}.${k}` : k, out);
  } else out.push([path, String(value)]);
}

/** One plain text field reads as itself; anything richer reads as `field: value` lines. */
export function renderPostArgs(args: unknown): string {
  const leaves: Array<[string, string]> = [];
  collect(args, '', leaves);
  if (leaves.length === 1 && (leaves[0]![0] === '' || PLAIN_BODY_KEYS.has(leaves[0]![0]))) return leaves[0]![1];
  return leaves.map(([k, v]) => (k ? `${k}: ${v}` : v)).join('\n');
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
    if (typeof body['args_hash'] !== 'string' || hashArgs(args) !== body['args_hash'].toLowerCase()) return { state: 'refused', detail: 'post_args does not hash to args_hash' };
    const text = renderPostArgs(args);
    if (text.length > MAX_POST_CONTENT_CHARS) return { state: 'refused', detail: `post_args is over ${MAX_POST_CONTENT_CHARS} characters of text` };
    return { state: 'ok', body, text };
  } catch {
    return { state: 'refused', detail: 'post_args could not be read' }; // e.g. nested past the stack
  }
}
