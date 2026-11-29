# A2A specification files (vendored, unmodified)

Used by `tests/a2a-agent-card.test.ts` to check that the Agent Card the engine builds is valid.
Both come from the Agent2Agent (A2A) project, a Linux Foundation project, licensed Apache-2.0.

| File | Source | Fetched |
|---|---|---|
| `a2a-v1.0.1.proto` | `https://raw.githubusercontent.com/a2aproject/A2A/v1.0.1/specification/a2a.proto` (release tag v1.0.1, published 2026-05-28). The normative definition. | 2026-11-29 |
| `a2a-schema.json` | `https://a2a-protocol.org/latest/spec/a2a.json`. The JSON Schema bundle the project's site publishes. It says of itself that it is non-normative and generated from the proto. It is served under "latest", so it is not pinned to a release by its address. | 2026-11-29 |

To update: fetch both again, replace the files, and run the test. The test reads the required
fields from the proto and the field names and types from the schema, so a spec change that
affects the card shows up as a failing test.
