/**
 * A2A Agent Cards — read-only, DEFAULT OFF (A2A_AGENT_CARD_ENABLED).
 *
 *   GET /api/v1/a2a/agent-cards                    where each card is
 *   GET /api/v1/a2a/agents/:id/agent-card.json     one agent's card
 *
 * Off, both answer 404 and read nothing. On, they are public and keyless, because a discovery
 * document behind a key is not discoverable. What a card holds and what it leaves out:
 * src/services/a2a-agent-card.ts. The engine's own older document at /.well-known/agent.json is a
 * different shape, describes the engine and not an agent, and is not touched by this.
 */
import { Router, Request, Response } from 'express';
import { agentCardsEnabled, listAgentCards, readAgentCard } from '../services/a2a-agent-card';

const router = Router();

router.use((_req: Request, res: Response, next) => {
  if (!agentCardsEnabled()) return res.status(404).json({ error: 'not_enabled' });
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=60');
  next();
});

router.get('/agent-cards', async (_req: Request, res: Response) => {
  const out = await listAgentCards();
  if (out.status === 'error') return res.status(503).json({ error: 'not_checked', message: 'The catalog could not be read.' });
  res.json({ protocolVersion: '1.0', agentCards: out.cards });
});

router.get('/agents/:id/agent-card.json', async (req: Request, res: Response) => {
  const out = await readAgentCard(String(req.params.id));
  if (out.status === 'error') return res.status(503).json({ error: 'not_checked', message: 'The agent could not be read.' });
  if (out.status === 'not_found') return res.status(404).json({ error: 'not_found' });
  res.json(out.card);
});

export default router;
