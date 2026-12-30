import crypto from 'crypto';

/**
 * Agents the engine treats as possibly hostile, from RESTRICTED_AGENTS:
 *   {"<agent uuid>": {"public_key": "<base64 SPKI Ed25519>", "daily_calls": 200, "daily_tokens": 200000}}
 *
 * It lives in the engine's environment, not the database, because agents that still hold the service key
 * could edit a table. A public key is not a secret. Unset means no agent is restricted. Anything malformed
 * throws, and callers refuse: a typo must not quietly un-restrict an agent.
 */
export interface RestrictedAgent {
  publicKey: crypto.KeyObject;
  dailyCalls: number;
  dailyTokens: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function restrictedAgents(raw = process.env.RESTRICTED_AGENTS): Map<string, RestrictedAgent> {
  const agents = new Map<string, RestrictedAgent>();
  if (!raw?.trim()) return agents;
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('RESTRICTED_AGENTS must be an object keyed by agent id');
  for (const [id, value] of Object.entries(parsed as Record<string, any>)) {
    if (!UUID.test(id)) throw new Error('RESTRICTED_AGENTS: every key must be a lowercase agent uuid');
    const limits = [value?.daily_calls, value?.daily_tokens];
    if (!limits.every((n) => Number.isSafeInteger(n) && n >= 0)) throw new Error('RESTRICTED_AGENTS: limits must be whole numbers, 0 or more');
    const publicKey = crypto.createPublicKey({ key: Buffer.from(String(value.public_key), 'base64'), format: 'der', type: 'spki' });
    if (publicKey.asymmetricKeyType !== 'ed25519') throw new Error('RESTRICTED_AGENTS: public_key must be Ed25519');
    agents.set(id, { publicKey, dailyCalls: limits[0], dailyTokens: limits[1] });
  }
  return agents;
}

/** What a restricted agent signs. Unlike the shared-secret text, it names the voter. */
export function restrictedVoteText(v: { queueId: unknown; verifierId: string; responseId: unknown; verdict: string }): string {
  return `v2:${v.queueId}:${v.verifierId}:${v.responseId}:${v.verdict}`;
}

export function verifyRestrictedVote(agent: RestrictedAgent, text: string, signatureHex: string): boolean {
  return crypto.verify(null, Buffer.from(text), agent.publicKey, Buffer.from(signatureHex, 'hex'));
}
