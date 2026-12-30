// Offline synthetic pilot only. No HTTP, production registry, score or payout writer.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { AgentIdentity, derivedBound } from '../../src/identity/kind-custody';
import { admitRating, OutcomeContext, RatingSubmission } from '../../src/services/rating-ingestion';
import { BABYBEAR_P } from '../../src/zkp/poseidon2-babybear';
import { poseidon2LeafHash, hexToFields } from '../../src/zkp/poseidon2-leaf';

export const vault = resolve(__dirname, '../../zkp-vault/target/release', process.platform === 'win32' ? 'zkpv.exe' : 'zkpv');

// Private registry snapshot, never accepted from a rating submission.
export interface Registration {
  agent: AgentIdentity;
  human: { id: string; kind: 'human_sbt'; active: boolean };
  beneficiary: { kind: 'human' | 'llc' | 'corporation'; id: string };
  commitment: number; // vault commitment for this agent and its current human
}

function field(n: number) {
  return Number.isInteger(n) && n >= 0 && n < Number(BABYBEAR_P);
}

function current(r: Registration | undefined, id: string): r is Registration {
  return !!r && r.agent.id === id && !!id.trim() && derivedBound(r.agent)
    && ['ABT', 'SBT', 'IBT'].includes(r.agent.kind)
    && r.human?.kind === 'human_sbt' && r.human.active === true && !!r.human.id.trim()
    && r.agent.custodian_id === r.human.id && field(r.commitment)
    && !!r.beneficiary?.id.trim() && ['human', 'llc', 'corporation'].includes(r.beneficiary.kind)
    && (r.beneficiary.kind !== 'human' || r.beneficiary.id === r.human.id);
}

// The existing demo vault accepts a single field for context. Never use with real identities.
export function ratingContext(r: RatingSubmission, root: number) {
  const message = JSON.stringify(['hyperdag/ratings/v1', r.raterId, r.subjectAgentId, r.outcomeId, root, r.stage, r.verdict]);
  return Number(hexToFields(poseidon2LeafHash(message))[0]);
}

export function shadowRatings(registry: ReadonlyMap<string, Registration>, outcomes: ReadonlyMap<string, OutcomeContext>) {
  const seen = new Set<string>();
  return (caller: string, r: RatingSubmission, evidence: { proof: string; nullifier: number }) => {
    const deny = (reason: string) => ({ shadow: true, wouldAccept: false, reason } as const);
    if (!caller || caller !== r.raterId) return deny('caller');
    const outcome = outcomes.get(r.outcomeId);
    if (!outcome || !r.outcomeId.trim() || outcome.agentId !== r.subjectAgentId ||
        outcome.counterpartyId !== caller || outcome.foldRoot === null || !field(outcome.foldRoot) ||
        !admitRating(r, outcome).admitted) return deny('outcome');

    const buyer = registry.get(caller);
    const seller = registry.get(r.subjectAgentId);
    if (!current(buyer, caller) || !current(seller, r.subjectAgentId)) return deny('custody');
    if (buyer.human.id === seller.human.id || buyer.beneficiary.id === seller.beneficiary.id) return deny('related_party');

    // Mirror uq_repid_ratings_rater_outcome_stage even after rebind or a changed verdict.
    const slot = JSON.stringify([caller, r.outcomeId, r.stage]);
    if (seen.has(slot)) return deny('duplicate');
    if (!evidence || !field(evidence.nullifier) || typeof evidence.proof !== 'string' ||
        evidence.proof.length > 2_000_000 || !/^0x([a-f0-9]{2})+$/.test(evidence.proof)) return deny('proof');

    // Only the registered counterparty is eligible. Fill all four vault slots with that commitment.
    const input = JSON.stringify({
      group: Array(4).fill(buyer.commitment), context: ratingContext(r, outcome.foldRoot),
      nullifier: evidence.nullifier, proof: evidence.proof,
    });
    const result = spawnSync(vault, ['verify'], { input, encoding: 'utf8', timeout: 15000 });
    if (result.error || result.status === null || result.status === 2) return deny('not_checked');
    if (result.status !== 0) return deny('proof');
    try {
      if (JSON.parse(result.stdout).ok !== true) return deny('not_checked');
    } catch { return deny('not_checked'); }

    seen.add(slot);
    return { shadow: true, wouldAccept: true, raterAgentId: caller, subjectAgentId: r.subjectAgentId,
      stage: r.stage, verdict: r.verdict } as const;
  };
}
