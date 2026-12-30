// Fixed, public test fixtures only. zkpv takes its demo witness on the command line.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { RatingStage, RatingVerdict, OutcomeContext } from '../../src/services/rating-ingestion';
import { poseidon2Hash2u32 } from '../../src/zkp/poseidon2-hash2';
import { ratingContext, Registration, shadowRatings, vault } from './private-rating-shadow';

function registration(id: string, witness: number, kind: Registration['beneficiary']['kind']): Registration {
  const human = 'private-human-' + id;
  return {
    agent: { id, kind: 'ABT', custodian_id: human },
    human: { kind: 'human_sbt', id: human, active: true },
    beneficiary: { kind, id: kind === 'human' ? human : 'private-entity-' + id },
    commitment: poseidon2Hash2u32(witness, Number(id)),
  };
}

const buyer = registration('101', 12345, 'llc');
const seller = registration('202', 67890, 'human');
const registry = new Map([['101', buyer], ['202', seller]]);
const outcome: OutcomeContext = { exists: true, gateDecision: 'ALLOW', agentId: '202', counterpartyId: '101', foldRoot: 17 };
const outcomes = new Map([['order', outcome]]);
const check = shadowRatings(registry, outcomes);
const rating = { raterId: '101', subjectAgentId: '202', outcomeId: 'order', stage: RatingStage.SETTLED, verdict: RatingVerdict.GOOD };

function prove(stage: RatingStage, witness = 12345, id = 101) {
  const context = ratingContext({ ...rating, stage }, 17);
  const group = Array(4).fill(poseidon2Hash2u32(witness, id)).join(',');
  return JSON.parse(execFileSync(vault, ['prove', String(witness), String(id), String(context), group],
    { encoding: 'utf8', timeout: 30000, maxBuffer: 3_000_000 }));
}

const proof = prove(rating.stage);
function denied(result: ReturnType<typeof check>, reason: string) {
  assert.deepEqual(result, { shadow: true, wouldAccept: false, reason });
}

denied(check('202', rating, proof), 'caller');
denied(check('101', rating, prove(rating.stage, 67890, 202)), 'proof');
denied(check('101', { ...rating, verdict: RatingVerdict.BAD }, proof), 'proof');
denied(check('101', rating, { ...proof, proof: '0x00' }), 'proof');
for (const change of [{ counterpartyId: null }, { counterpartyId: 'other' }, { agentId: null },
                      { gateDecision: 'REFUSE' as const }, { exists: false }, { foldRoot: null }]) {
  outcomes.set('order', { ...outcome, ...change });
  denied(check('101', rating, proof), 'outcome');
}
outcomes.set('order', { ...outcome, foldRoot: 18 });
denied(check('101', rating, proof), 'proof');
outcomes.set('order', outcome);
for (const change of [{ human: { ...buyer.human, active: false } },
                      { agent: { ...buyer.agent, custodian_id: buyer.beneficiary.id } },
                      { agent: { ...buyer.agent, kind: 'DBT' as const } }]) {
  registry.set('101', { ...buyer, ...change });
  denied(check('101', rating, proof), 'custody');
}
const successor = registration('101', 45678, 'llc');
registry.set('101', { ...successor, agent: { ...successor.agent, custodian_id: 'new-human' },
  human: { ...successor.human, id: 'new-human' } });
denied(check('101', rating, proof), 'proof');
registry.delete('202');
denied(check('101', rating, proof), 'custody');
registry.set('202', seller);
registry.set('101', { ...buyer, beneficiary: { kind: 'corporation', id: 'private-corp' } });
registry.set('202', { ...seller, beneficiary: registry.get('101')!.beneficiary });
denied(check('101', rating, proof), 'related_party');
registry.set('202', { ...seller, agent: { ...seller.agent, custodian_id: buyer.human.id }, human: buyer.human, beneficiary: buyer.beneficiary });
denied(check('101', rating, proof), 'related_party');
registry.set('202', seller);
const accepted = check('101', rating, proof);
assert.deepEqual(accepted, { shadow: true, wouldAccept: true, raterAgentId: '101', subjectAgentId: '202',
  stage: 'settled', verdict: 'good' });
denied(check('101', rating, proof), 'duplicate');
denied(check('101', { ...rating, verdict: RatingVerdict.BAD }, proof), 'duplicate');
registry.set('101', buyer);
const later = { ...rating, stage: RatingStage.TO_SPEC };
denied(check('101', later, proof), 'proof');
assert.equal(check('101', later, prove(later.stage)).wouldAccept, true);
console.log(JSON.stringify(accepted));
console.log('PASS - synthetic vault proofs, custody, counterparty, tamper, duplicate and stage checks');
