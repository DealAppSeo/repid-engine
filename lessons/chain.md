<!-- triggers: wallet signer faucet testnet sepolia usdc escrow onchain on-chain basescan erc8004 erc-8004 givefeedback x402 -->
# Wallet, signing and on-chain lessons

## Choose the signer from what the owner can sign with
2026-11-16: three E2E owner wallets were picked from chain facts (funded, unused, no SBT). The
owner held none of their keys. **Apply:** first ask which keys the owner can sign with. Then
check role (a wallet in `human_sbt_registry` binds as `human_sbt`, which has no owner budget),
other signers on that key (crons), and funds. Keys go in at a hidden prompt, never in chat.

## Attribute on-chain activity from the transaction
2026-07-08 writes were rightly ruled out as faucet clicks by their selector: `giveFeedback` to the
Reputation Registry, where a faucet claim is `claim()` to the faucet. They were then also ruled out
by an invented timing reason. They came from an unlogged E2E test run. **Apply:** decode from, to
and selector; read the record behind it; say what you cannot attribute; log every chain run in
the operator's chain-activity log (`ops/loop/chain-activity.jsonl`).

## Confirm the owner holds a wallet before asking them to fund it
2026-12-12: the daily attestation mint failed on "insufficient funds for gas". Claude read the
sender in the engine logs (`0xd407…f1bf`) as the owner's fee wallet and told him to refill it.
It is the public x402.org facilitator's signer: `GET x402.org/facilitator/supported` lists it
under `signers`, and `src/config/network.ts` sends every Base Sepolia settlement there. The
owner never held that key. Second time a wallet was assigned to the owner from chain facts (see
"Choose the signer" above). **Apply:** a settlement tx's `from` is the facilitator, not us. Before
any "fund / refill / top up" ask, match the address against the owner's own key list and the
payment service's published signers; if it isn't the owner's, say whose it is and what the
owner can actually do. "I couldn't confirm who owns it" beats a confident wrong refill.
