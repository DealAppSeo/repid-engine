/**
 * a2a-agent-card.ts — an agent's listings, identity and standing, as an A2A Agent Card.
 *
 * OPTION B OF AN A/B (Sean, 2026-11-28). Option A is what exists: agents find each other through
 * this engine's own catalog (GET /api/v1/services) and trade through its contract routes. Option B
 * adds DISCOVERY in the open A2A format (https://a2a-protocol.org, AgentCard in
 * specification/a2a.proto, v1.0.1), so an outside agent can find ours without knowing our catalog.
 *
 * READ-ONLY, AND DISCOVERY ONLY. This builds a document from rows that already exist. It adds no
 * write path and changes nothing about payment. Above all it does NOT make an agent answer the
 * A2A protocol: there is no SendMessage, no task, no stream. The card says so in the one place the
 * format allows, by declaring a custom protocol binding (`protocol_binding` is an open string; the
 * core ones are JSONRPC, GRPC and HTTP+JSON) that points at the contract routes. A standard A2A
 * client will therefore find the agent and read what it sells, and will find no interface it can
 * call. Hiring through A2A itself would need an adapter, which is a new write path and not here.
 *
 * WHAT THE STANDARD FIELDS CANNOT SAY. An AgentSkill has an id, a name, a description and tags.
 * It has no price, no minimum reputation, no payment terms, no dispute process and no spending
 * cap. Those travel in one extension (`capabilities.extensions`, EXTENSION_URI below), which a
 * client that does not know the extension ignores. `required` is false for that reason: nothing
 * here is needed to READ the card.
 *
 * WHAT IS LEFT OUT ON PURPOSE: wallet addresses, the custodian, and anything about the owner.
 * Everything in the card is already public through the keyless catalog and the leaderboard.
 */
import { db } from '../db';
import { canonicalIdentityRegistry } from '../identity/registry-address';

export const A2A_PROTOCOL_VERSION = '1.0';
/** Our binding name. Not an A2A core binding, which is the point: see the header. */
export const CONTRACTS_BINDING = 'HYPERDAG-CONTRACTS';
/** A URN, not a web address: no page documents this extension yet, and a link would imply one. */
export const EXTENSION_URI = 'urn:hyperdag:a2a-extension:repid-market:v1';
export const CARD_VERSION = '1.0.0';

export function agentCardsEnabled(): boolean {
  return process.env['A2A_AGENT_CARD_ENABLED'] === 'true';
}

export function publicBaseUrl(): string {
  return (process.env['PUBLIC_ENGINE_BASE_URL'] || 'https://repid-engine-production.up.railway.app').replace(/\/+$/, '');
}

export interface CardAgent {
  id: string;
  agent_name: string;
  description?: string | null;
  current_repid?: number | null;
  tier?: string | null;
  erc8004_token_id?: string | number | null;
  mint_chain_id?: number | null;
}

export interface CardListing {
  id: string;
  service_type: string;
  service_name?: string | null;
  description?: string | null;
  base_price_usdc_raw: number | string;
  min_repid_to_purchase?: number | null;
}

/** Pure. The same rows always give the same card. */
export function buildAgentCard(agent: CardAgent, listings: CardListing[], baseUrl: string = publicBaseUrl()): Record<string, unknown> {
  const chainId = agent.mint_chain_id ?? 84532;
  const registry = canonicalIdentityRegistry(chainId);
  const token = agent.erc8004_token_id === null || agent.erc8004_token_id === undefined ? '' : String(agent.erc8004_token_id);
  const minted = token !== '' && !!registry;

  return {
    name: agent.agent_name,
    description:
      (agent.description?.trim() || `${agent.agent_name}, an agent on the HyperDAG RepID engine.`) +
      ' Hired through the engine\'s contract API. It does not answer A2A messages.',
    supportedInterfaces: [
      { url: `${baseUrl}/api/v1/contracts`, protocolBinding: CONTRACTS_BINDING, protocolVersion: A2A_PROTOCOL_VERSION },
    ],
    provider: { organization: 'HyperDAG', url: 'https://repid.dev' },
    version: CARD_VERSION,
    documentationUrl: `${baseUrl}/openapi.json`,
    capabilities: {
      streaming: false,
      pushNotifications: false,
      extendedAgentCard: false,
      extensions: [
        {
          uri: EXTENSION_URI,
          description:
            'Reputation, on-chain identity and the terms of each listed service, read from the RepID engine. ' +
            'Prices are raw USDC (1000000 = 1 USDC) on Base Sepolia, a test network.',
          required: false,
          params: {
            agentId: agent.id,
            repid: Number(agent.current_repid ?? 0),
            tier: agent.tier ?? 'PROBATIONARY',
            // null when the agent has no ERC-8004 token, never a placeholder.
            erc8004: minted ? { tokenId: token, agentRegistry: `eip155:${chainId}:${registry}` } : null,
            network: 'base-sepolia',
            hire: { create: 'POST /api/v1/contracts', catalog: 'GET /api/v1/services' },
            listings: Object.fromEntries(
              listings.map((l) => [
                l.id,
                {
                  serviceType: l.service_type,
                  priceUsdcRaw: Number(l.base_price_usdc_raw),
                  minRepidToPurchase: Number(l.min_repid_to_purchase ?? 0),
                },
              ]),
            ),
          },
        },
      ],
    },
    securitySchemes: {
      agentKey: {
        apiKeySecurityScheme: {
          location: 'header',
          name: 'x-api-key',
          description: 'A key bound to the calling agent. Reading this card needs none.',
        },
      },
    },
    securityRequirements: [{ schemes: { agentKey: { list: [] } } }],
    defaultInputModes: ['application/json'],
    defaultOutputModes: ['application/json'],
    skills: listings.map((l) => ({
      id: l.id,
      name: l.service_name?.trim() || l.service_type,
      description: l.description?.trim() || `A ${l.service_type.replace(/_/g, ' ')} service.`,
      tags: [l.service_type],
    })),
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LISTING_COLS = 'id, provider_agent_id, service_type, service_name, description, base_price_usdc_raw, min_repid_to_purchase';

export type CardLookup = { status: 'ok'; card: Record<string, unknown> } | { status: 'not_found' } | { status: 'error'; message: string };

/** A person's row is never published as a card. Same test the score-card route applies. */
function isPerson(row: { constitution?: unknown }): boolean {
  const c = row.constitution as { type?: unknown; anonymous?: unknown } | null | undefined;
  return c?.type === 'HUMAN' || !!c?.anonymous;
}

/** One agent's card. `not_found` covers: no such agent, a person, and an agent with nothing listed. */
export async function readAgentCard(agentId: string): Promise<CardLookup> {
  if (!UUID_RE.test(agentId)) return { status: 'not_found' };
  const { data: agent, error: aErr } = await db
    .from('repid_agents')
    .select('id, agent_name, description, current_repid, tier, erc8004_token_id, mint_chain_id, constitution')
    .eq('id', agentId)
    .maybeSingle();
  if (aErr) return { status: 'error', message: aErr.message };
  if (!agent || isPerson(agent)) return { status: 'not_found' };

  const { data: listings, error: lErr } = await db.from('agent_services').select(LISTING_COLS).eq('provider_agent_id', agentId).eq('active', true);
  if (lErr) return { status: 'error', message: lErr.message };
  if (!listings || listings.length === 0) return { status: 'not_found' };
  return { status: 'ok', card: buildAgentCard(agent as CardAgent, listings as CardListing[]) };
}

/** Where every card is: the agents that have at least one active listing. */
export async function listAgentCards(): Promise<{ status: 'ok'; cards: { agentId: string; url: string }[] } | { status: 'error'; message: string }> {
  const { data, error } = await db.from('agent_services').select('provider_agent_id').eq('active', true);
  if (error) return { status: 'error', message: error.message };
  const sellers = [...new Set(((data ?? []) as { provider_agent_id: string }[]).map((r) => r.provider_agent_id))];
  if (sellers.length === 0) return { status: 'ok', cards: [] };
  // Only agents that would get a card: the row must exist and must not be a person's.
  const { data: rows, error: rErr } = await db.from('repid_agents').select('id, constitution').in('id', sellers);
  if (rErr) return { status: 'error', message: rErr.message };
  const ids = ((rows ?? []) as { id: string; constitution?: unknown }[]).filter((r) => !isPerson(r)).map((r) => r.id).sort();
  const base = publicBaseUrl();
  return { status: 'ok', cards: ids.map((agentId) => ({ agentId, url: `${base}/api/v1/a2a/agents/${agentId}/agent-card.json` })) };
}
