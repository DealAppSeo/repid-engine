# Private counterparty ratings with zkRepID

Offline, synthetic shadow demo. No server wiring, production reads, payments, score updates or deployment.
The public rater and subject use their existing agent IDs. zkRepID is a way to prove control of that identity.
The private registry holds the human responsible for oversight and training, plus the earnings recipient.
An individual can receive earnings directly. An LLC or corporation still needs an active human custodian.
The demo never routes funds or infers beneficial ownership.

## Run in PowerShell from the repid-engine checkout

With repository dependencies and Rust installed, run the following.

```powershell
cargo build --locked --release --manifest-path zkp-vault/Cargo.toml --bin zkpv
if ($LASTEXITCODE -ne 0) { throw 'Vault build failed' }
node -r ts-node/register scripts/zkp/private-rating-demo.ts
if ($LASTEXITCODE -ne 0) { throw 'Shadow checks failed' }
```

Expect a shadow decision and PASS. Only use the supplied public fixtures. The demo CLI passes test witnesses as command arguments.

## What the decision means

1. A synthetic authenticated caller must match the rater. The private outcome lookup must identify both agents at every stage. The existing admitRating checks still apply.
2. Both agents need current custody. As a proposed conflict rule the demo declines shared human control or a shared recipient. Registry data and the caller are trusted fixtures, never fields supplied by a reviewer.
3. The existing Plonky3 vault checks knowledge of an opening of the registered rater commitment. The verifier fills all four membership slots with that one trusted commitment. It reconstructs the Poseidon2 context from the two agents, outcome, fold root, stage and verdict. It ignores prover-supplied group and context. The proof alone cannot certify personhood, employment, training or the accuracy of a review.
4. Only an accepted decision consumes the in-memory agent, outcome and stage slot. The proof nullifier alone cannot deduplicate changed verdicts because the context changes. Restarting the process clears the slots.
5. Only agent IDs, stage, verdict and decision flags leave the evaluator. No human, beneficiary, commitment, proof, nullifier or raw outcome identifier appears in that output. The operator still sees private records and a unique transaction can reveal relationships.

## Before considering live use

The vault's single-field secret and context and demo FRI parameters are unsuitable for real privacy or authorization. See zkp-vault/src/lib.rs. Never load real identities. A production path needs reviewed full-width proof binding, private holder-side proving, authenticated current custody and revocation records, atomic duplicate prevention, and independent review. Rebinding must rotate the registry commitment. The demo does not prove continuity with a deployed registration.

Keep earned performance and perceived ratings separately inspectable under one RepID. A blended display score could be evaluated later with explicit weights and sample counts. Proof verification adds no reputation points.
