/**
 * The A2A Agent Card: valid against the A2A specification, honest about what it is, and off by
 * default.
 *
 * TWO SPEC FILES, BOTH VENDORED (tests/fixtures/a2a/README.md says where from and when):
 *   a2a-schema.json     the JSON Schema bundle the A2A site publishes. It checks field names and
 *                       types and rejects any field the spec does not define. It is generated from
 *                       the proto and carries no `required` lists at all.
 *   a2a-v1.0.1.proto    the normative definition. Its `field_behavior = REQUIRED` marks are the
 *                       only place the spec says which fields a card must have, so they are read
 *                       from it here.
 * A card passes only when it satisfies both.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

jest.mock('../src/db', () => ({
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  db: require('../scripts/a2a/memory-store').createMemoryDb(),
}));

import express from 'express';
import request from 'supertest';
import type { MemoryDb } from '../scripts/a2a/memory-store';
import { buildAgentCard, CONTRACTS_BINDING, EXTENSION_URI, type CardAgent, type CardListing } from '../src/services/a2a-agent-card';
import router from '../src/routes/a2a-agent-card';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const db: MemoryDb = require('../src/db').db;

const FIX = join(__dirname, 'fixtures', 'a2a');
const SCHEMA = JSON.parse(readFileSync(join(FIX, 'a2a-schema.json'), 'utf8')) as { $defs: Record<string, any> };
const PROTO = readFileSync(join(FIX, 'a2a-v1.0.1.proto'), 'utf8');

/** message name -> the JSON names of its REQUIRED fields, read from the proto. */
function requiredByMessage(proto: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  let current = '';
  for (const line of proto.split(/\r?\n/)) {
    const m = /^message (\w+) \{/.exec(line);
    if (m) current = m[1]!;
    const f = /^\s+(?:repeated |optional )?[\w.<>, ]+ (\w+) = \d+ \[\(google\.api\.field_behavior\) = REQUIRED\];/.exec(line);
    if (f && current) (out[current] ||= []).push(f[1]!.replace(/_(\w)/g, (_s, c: string) => c.toUpperCase()));
  }
  return out;
}
const REQUIRED = requiredByMessage(PROTO);

const KNOWN = new Set(['$ref', 'type', 'properties', 'patternProperties', 'additionalProperties', 'items', 'propertyNames', 'description', 'title', 'default']);

/** The subset of JSON Schema the bundle uses. An unknown keyword throws: it must not pass by being skipped. */
function validate(value: any, schema: any, path: string, errors: string[]): void {
  for (const k of Object.keys(schema)) if (!KNOWN.has(k)) throw new Error(`validator does not know the keyword '${k}' at ${path}`);
  if (schema.$ref) {
    const name = String(schema.$ref).replace('#/$defs/', '');
    const def = SCHEMA.$defs[name];
    if (!def) throw new Error(`no definition ${name}`);
    validate(value, def, path, errors);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const need of REQUIRED[name] ?? []) {
        if (value[need] === undefined || value[need] === null) errors.push(`${path}: ${name} requires '${need}'`);
      }
    }
    return;
  }
  const t = schema.type;
  const actual = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
  if (t && !(t === actual || (t === 'integer' && Number.isInteger(value)))) {
    errors.push(`${path}: expected ${t}, got ${actual}`);
    return;
  }
  if (actual === 'array' && schema.items) value.forEach((v: any, i: number) => validate(v, schema.items, `${path}[${i}]`, errors));
  if (actual === 'object') {
    for (const [k, v] of Object.entries(value)) {
      const pattern = Object.keys(schema.patternProperties ?? {}).find((p) => new RegExp(p).test(k));
      const sub = schema.properties?.[k] ?? (pattern ? schema.patternProperties[pattern] : undefined);
      if (sub) validate(v, sub, `${path}.${k}`, errors);
      else if (schema.additionalProperties === false) errors.push(`${path}: '${k}' is not a field the spec defines`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') validate(v, schema.additionalProperties, `${path}.${k}`, errors);
    }
  }
}
const check = (card: unknown) => {
  const errors: string[] = [];
  validate(card, { $ref: '#/$defs/AgentCard' }, 'card', errors);
  return errors;
};

const AGENT: CardAgent = { id: '00000000-0000-4000-8000-100000000001', agent_name: 'sim-seller', current_repid: 1640, tier: 'ESTABLISHED', erc8004_token_id: '6705', mint_chain_id: 84532 };
const LISTINGS: CardListing[] = [
  { id: '00000000-0000-4000-8000-200000000001', service_type: 'verification', service_name: 'Claim check', description: 'Checks one factual claim.', base_price_usdc_raw: 50_000, min_repid_to_purchase: 200 },
  { id: '00000000-0000-4000-8000-200000000002', service_type: 'cross_validation', service_name: null, description: null, base_price_usdc_raw: '80000', min_repid_to_purchase: null },
];
const BASE = 'https://engine.example';

describe('the spec files are the ones the test thinks they are', () => {
  it('the proto is A2A v1 and marks the card fields the spec requires', () => {
    expect(PROTO).toContain('package lf.a2a.v1;');
    expect(REQUIRED.AgentCard).toEqual(['name', 'description', 'supportedInterfaces', 'version', 'capabilities', 'defaultInputModes', 'defaultOutputModes', 'skills']);
    expect(REQUIRED.AgentSkill).toEqual(['id', 'name', 'description', 'tags']);
    expect(REQUIRED.AgentInterface).toEqual(['url', 'protocolBinding', 'protocolVersion']);
  });
  it('the schema bundle defines an AgentCard that refuses unknown fields', () => {
    expect(SCHEMA.$defs.AgentCard.additionalProperties).toBe(false);
  });
});

it('the extension the market exercise reads is the one this builder writes', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  expect(require('../scripts/a2a/market-exercise').CARD_EXTENSION_URI).toBe(EXTENSION_URI);
});

describe('buildAgentCard', () => {
  const card = buildAgentCard(AGENT, LISTINGS, BASE) as any;

  it('is a valid A2A Agent Card: every field is one the spec defines, typed as it says, with every required field present', () => {
    expect(check(card)).toEqual([]);
    expect(card.supportedInterfaces.length).toBeGreaterThan(0);
    expect(card.skills.length).toBe(2);
  });

  it('the validator can say no: an unknown field, a missing required field and a wrong type are each refused', () => {
    expect(check({ ...card, price: 5 })).toEqual(["card: 'price' is not a field the spec defines"]);
    const { name: _dropped, ...noName } = card;
    expect(check(noName)).toEqual(["card: AgentCard requires 'name'"]);
    expect(check({ ...card, skills: [{ id: 's', name: 'n', description: 'd' }] })).toEqual(["card.skills[0]: AgentSkill requires 'tags'"]);
    expect(check({ ...card, version: 1 })).toEqual(['card.version: expected string, got number']);
    expect(check({ ...card, skills: [{ ...card.skills[0], price_usdc: '0.05' }] })[0]).toContain("'price_usdc' is not a field the spec defines");
  });

  it('one skill per listing, named and tagged from the listing', () => {
    expect(card.skills).toEqual([
      { id: LISTINGS[0]!.id, name: 'Claim check', description: 'Checks one factual claim.', tags: ['verification'] },
      { id: LISTINGS[1]!.id, name: 'cross_validation', description: 'A cross validation service.', tags: ['cross_validation'] },
    ]);
  });

  it('carries the RepID, the tier, the ERC-8004 identity and each listing\'s terms in one optional extension', () => {
    const [ext] = card.capabilities.extensions;
    expect(ext.uri).toBe(EXTENSION_URI);
    expect(ext.required).toBe(false);
    expect(ext.params).toMatchObject({ agentId: AGENT.id, repid: 1640, tier: 'ESTABLISHED', network: 'base-sepolia' });
    expect(ext.params.erc8004).toEqual({ tokenId: '6705', agentRegistry: expect.stringMatching(/^eip155:84532:0x[0-9a-fA-F]{40}$/) });
    expect(ext.params.listings).toEqual({
      [LISTINGS[0]!.id]: { serviceType: 'verification', priceUsdcRaw: 50_000, minRepidToPurchase: 200 },
      [LISTINGS[1]!.id]: { serviceType: 'cross_validation', priceUsdcRaw: 80_000, minRepidToPurchase: 0 },
    });
  });

  it('an agent with no ERC-8004 token gets null for it, and the card is still valid', () => {
    const unminted = buildAgentCard({ ...AGENT, erc8004_token_id: null }, LISTINGS, BASE) as any;
    expect(unminted.capabilities.extensions[0].params.erc8004).toBeNull();
    expect(check(unminted)).toEqual([]);
  });

  it('does not claim to speak A2A: its one interface is the contract API under a custom binding, and it says so', () => {
    expect(card.supportedInterfaces).toEqual([{ url: `${BASE}/api/v1/contracts`, protocolBinding: CONTRACTS_BINDING, protocolVersion: '1.0' }]);
    expect(['JSONRPC', 'GRPC', 'HTTP+JSON']).not.toContain(CONTRACTS_BINDING);
    expect(card.description).toContain('It does not answer A2A messages.');
    expect(card.capabilities).toMatchObject({ streaming: false, pushNotifications: false, extendedAgentCard: false });
  });
});

describe('the routes', () => {
  const app = express().use('/api/v1/a2a', router);
  const WALLET = '0x' + 'a'.repeat(40);
  const CUSTODIAN = '0x' + 'c'.repeat(40);
  const PERSON = '00000000-0000-4000-8000-100000000002';
  const IDLE = '00000000-0000-4000-8000-100000000003';
  const flag = process.env.A2A_AGENT_CARD_ENABLED;

  beforeEach(() => {
    for (const k of Object.keys(db.tables)) delete db.tables[k];
    db.tables.repid_agents = [
      { ...AGENT, wallet_address: WALLET, conservator_address: CUSTODIAN, constitution: {} },
      { id: PERSON, agent_name: 'a person', current_repid: 900, tier: 'EARNING', constitution: { type: 'HUMAN' } },
      { id: IDLE, agent_name: 'sim-idle', current_repid: 300, tier: 'PROBATIONARY', constitution: {} },
    ];
    db.tables.agent_services = [
      ...LISTINGS.map((l) => ({ ...l, provider_agent_id: AGENT.id, active: true })),
      { id: '00000000-0000-4000-8000-200000000003', provider_agent_id: AGENT.id, service_type: 'verification', service_name: 'retired', base_price_usdc_raw: 1, active: false },
      { id: '00000000-0000-4000-8000-200000000004', provider_agent_id: PERSON, service_type: 'verification', service_name: 'by a person', base_price_usdc_raw: 1, active: true },
    ];
  });
  afterEach(() => {
    if (flag === undefined) delete process.env.A2A_AGENT_CARD_ENABLED;
    else process.env.A2A_AGENT_CARD_ENABLED = flag;
  });

  it('OFF by default: both routes answer 404 and read nothing', async () => {
    delete process.env.A2A_AGENT_CARD_ENABLED;
    const from = jest.spyOn(db, 'from');
    expect((await request(app).get('/api/v1/a2a/agent-cards')).status).toBe(404);
    expect((await request(app).get(`/api/v1/a2a/agents/${AGENT.id}/agent-card.json`)).status).toBe(404);
    for (const v of ['1', 'TRUE', 'yes', '']) {
      process.env.A2A_AGENT_CARD_ENABLED = v;
      expect((await request(app).get('/api/v1/a2a/agent-cards')).status).toBe(404);
    }
    expect(from).not.toHaveBeenCalled();
    from.mockRestore();
  });

  describe('ON', () => {
    beforeEach(() => {
      process.env.A2A_AGENT_CARD_ENABLED = 'true';
    });

    it('serves a valid card built from the agent\'s active listings only', async () => {
      const res = await request(app).get(`/api/v1/a2a/agents/${AGENT.id}/agent-card.json`);
      expect(res.status).toBe(200);
      expect(check(res.body)).toEqual([]);
      expect(res.body.name).toBe('sim-seller');
      expect(res.body.skills.map((s: any) => s.id)).toEqual(LISTINGS.map((l) => l.id));
    });

    it('never puts a wallet or custodian address in a card', async () => {
      const res = await request(app).get(`/api/v1/a2a/agents/${AGENT.id}/agent-card.json`);
      expect(res.text).not.toContain(WALLET);
      expect(res.text).not.toContain(CUSTODIAN);
      expect(res.text.toLowerCase()).not.toMatch(/wallet_address|conservator/);
    });

    it('answers 404 for a person, for an agent with nothing listed, for an unknown id and for an id that is not a uuid', async () => {
      for (const id of [PERSON, IDLE, '00000000-0000-4000-8000-100000000099', 'trinity-nexus']) {
        expect((await request(app).get(`/api/v1/a2a/agents/${id}/agent-card.json`)).status).toBe(404);
      }
    });

    it('lists where each card is: agents with an active listing, and never a person', async () => {
      const res = await request(app).get('/api/v1/a2a/agent-cards');
      expect(res.status).toBe(200);
      expect(res.body.agentCards.map((c: any) => c.agentId)).toEqual([AGENT.id]);
      expect(res.body.agentCards[0].url).toMatch(new RegExp(`/api/v1/a2a/agents/${AGENT.id}/agent-card\\.json$`));
    });

    it('accepts no write: POST, PUT and DELETE reach nothing', async () => {
      const before = JSON.stringify(db.tables);
      for (const m of ['post', 'put', 'delete'] as const) {
        expect((await (request(app) as any)[m](`/api/v1/a2a/agents/${AGENT.id}/agent-card.json`)).status).toBe(404);
      }
      expect(JSON.stringify(db.tables)).toBe(before);
    });
  });
});
