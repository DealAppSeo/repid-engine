import crypto from 'crypto';

/**
 * Agents that vote with their own key, from AGENT_VOTE_KEYS:
 *   {"<agent uuid>": "<base64 SPKI Ed25519 public key>"}
 *
 * An agent on the list is refused the secret the fleet shares, so nobody else can vote as it. One that is not
 * on the list still uses the shared secret, which is how agents move over a few at a time.
 *
 * The list lives in the engine's environment, not the database, because agents can still write to the
 * database as its owner. Public keys are not secret. Anything malformed throws and the caller refuses: a typo
 * must not quietly put an agent back on the shared secret. Errors never repeat the configured value.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function agentVoteKeys(raw = process.env.AGENT_VOTE_KEYS): Map<string, crypto.KeyObject> {
  const keys = new Map<string, crypto.KeyObject>();
  if (!raw?.trim()) return keys;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('AGENT_VOTE_KEYS is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('AGENT_VOTE_KEYS must be an object keyed by agent id');
  const seen = new Set<string>();
  for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!UUID.test(id)) throw new Error('AGENT_VOTE_KEYS: every key must be a lowercase agent uuid');
    let key: crypto.KeyObject;
    try {
      key = crypto.createPublicKey({ key: Buffer.from(String(value), 'base64'), format: 'der', type: 'spki' });
    } catch {
      throw new Error(`AGENT_VOTE_KEYS: the entry for ${id} is not a public key`);
    }
    if (key.asymmetricKeyType !== 'ed25519') throw new Error(`AGENT_VOTE_KEYS: the entry for ${id} is not Ed25519`);
    const canonical = key.export({ format: 'der', type: 'spki' }).toString('base64');
    if (seen.has(canonical)) throw new Error(`AGENT_VOTE_KEYS: ${id} has the same key as another agent`);
    seen.add(canonical);
    keys.set(id, key);
  }
  return keys;
}

/** What an agent signs. Unlike the shared-secret text, it names the voter. */
export function voteText(v: { queueId: unknown; verifierId: string; responseId: unknown; verdict: string }): string {
  return `v2:${v.queueId}:${v.verifierId}:${v.responseId}:${v.verdict}`;
}
