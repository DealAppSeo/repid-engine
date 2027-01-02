/**
 * SPEND GUARD, engine side. No paid AI call leaves this process until the shared daily limit has room for it
 * and the owner has been texted about it.
 *
 * It wraps globalThis.fetch, because that is the one thing every provider call here goes through: a list of
 * call sites to guard goes stale the day someone adds one. Requests to hosts that are not in AI_HOSTS pass untouched.
 *
 *   free model               goes straight out, no database call
 *   paid model               reserve its highest possible price -> text -> call -> record the real price
 *   no price for it          refused
 *   limit or texts unreachable   refused (free models keep working)
 *
 * The limit, the prices, the wording and the Pacific-time day live in the database, shared with the LiteLLM gateway and
 * the T12 agents: trinity-ecosystem supabase/migrations/20270101120000_spend_guard.sql. Calls to the gateway are not
 * counted here. The gateway reserves for the model it picks.
 *
 * SPEND_GUARD=on installs it. Unset (the default): nothing is wrapped. Whether it refuses or only watches is one
 * setting in the database, so one change switches every service at once.
 *
 * Same behaviour as trinity-symphony-shared lib/spend-guard.js; change both. Two additions: this process works for many
 * agents, so a caller names the one it is working for with spendAs(). Unnamed calls are booked to the service.
 * And a call on a key the caller sent is the caller's money, so the one route that takes one says so.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { AI_HOSTS } from './provider-hosts';

const spender = new AsyncLocalStorage<{ agent: string; callersKey: boolean }>();

/** Book every paid AI call made inside fn to this agent (a name, or a repid_agents id).
 *  callersKey: fn calls with a key the caller sent, so it is the caller's money and is not counted. */
export function spendAs<T>(agent: string | null | undefined, fn: () => T, callersKey = false): T {
  return agent || callersKey ? spender.run({ agent: agent || '', callersKey }, fn) : fn();
}

type Measure = { model: string; inTokens: number | null; outTokens: number | null; tooMany: boolean };
type Text = { day: string; key: string; body: string; ask: string | null };
type Options = { service: string; realFetch?: typeof fetch; env?: NodeJS.ProcessEnv; log?: (line: string) => void };

const TIMEOUT_MS = 4000;
const PRICES_FOR_MS = 5 * 60 * 1000;

export class SpendGuardError extends Error {
  constructor(message: string) { super(message); this.name = 'SpendGuardError'; }
}

/** Always free, whatever the price list says: OpenRouter bills nothing for these ids. */
const freeByName = (provider: string, model: string) => provider === 'openrouter' && (/:free$/.test(model) || model === 'openrouter/free');

/** What a request could cost at most, read from the request itself. */
export function measure(url: string, init: RequestInit): Measure {
  const u = new URL(url);
  const raw = typeof init.body === 'string' ? init.body : '';
  let body: any = null;
  try { body = JSON.parse(raw); } catch { /* not JSON text: unmeasurable below */ }
  const model = String((body && body.model) || u.pathname.match(/\/models\/([^/:]+)/)?.[1] || '');
  // A token is never shorter than one byte, so the body's bytes are a ceiling on its text tokens. That does not hold
  // for images, audio, files or tools the provider runs itself, so a request with one has no known ceiling.
  const plain = body && !/"type"\s*:\s*"(image|image_url|input_audio|input_image|file|input_file|document|web_search)|"(inline_data|inlineData|file_data|fileData|plugins|web_search_options)"\s*:/.test(raw);
  const limit = body && (body.max_completion_tokens ?? body.max_tokens ?? (body.generationConfig || {}).maxOutputTokens);
  const answers = Number.isInteger(body && body.n) && body.n > 1 ? body.n : 1;
  return {
    model,
    inTokens: plain ? Buffer.byteLength(raw) : null,
    outTokens: Number.isInteger(limit) && limit > 0 && answers === 1 ? limit : null,
    tooMany: answers > 1,
  };
}

/** The provider's own figure if it gives one, else its token counts, else nothing. */
export function usageOf(data: any): { usd: number | null; inTokens: number | null; outTokens: number | null } {
  const u = (data && (data.usage || data.usageMetadata)) || {};
  const num = (...v: unknown[]) => (v.find((x) => Number.isFinite(x)) as number | undefined) ?? null;
  return {
    usd: num(u.cost),
    inTokens: num(u.prompt_tokens, u.input_tokens, u.promptTokenCount),
    outTokens: num(u.completion_tokens, u.output_tokens, u.candidatesTokenCount === undefined ? undefined
      : u.candidatesTokenCount + (u.thoughtsTokenCount || 0)),
  };
}

export function createSpendGuard({ service, realFetch = globalThis.fetch, env = process.env, log = console.warn }: Options) {
  let free: Set<string> | null = null;            // Set of 'provider/model' priced at zero
  let freeAt = 0;
  let mode: string | null = null;            // last mode the database named; unknown counts as enforce
  const sending = new Map<string, Promise<void>>();  // one delivery per text, however many calls wait on it

  const serviceKey = () => env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_KEY;
  async function db(path: string, body?: object): Promise<any> {
    const key = serviceKey();
    if (!env.SUPABASE_URL || !key) throw new Error('SUPABASE_URL or the service key is not set');
    const res = await realFetch(`${env.SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`database answered ${res.status}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  async function isFree(provider: string, model: string): Promise<boolean> {
    if (freeByName(provider, model)) return true;
    if (!free || Date.now() - freeAt > PRICES_FOR_MS) {
      try {
        const rows = await db('spend_guard_prices?select=provider,model&usd_in_per_m=eq.0&usd_out_per_m=eq.0');
        free = new Set(rows.map((r: any) => `${r.provider}/${r.model}`));
        freeAt = Date.now();
      } catch (e: any) { log(`[spend-guard] price list not read: ${e.message}`); } // an old list still holds; with none, nothing is free
    }
    return !!free && (free.has(`${provider}/*`) || free.has(`${provider}/${model}`));
  }

  async function sendText(t: Text): Promise<boolean> {
    const token = env.TELEGRAM_BOT_TOKEN;
    const chat = env.TELEGRAM_OWNER_CHAT_ID || env.TELEGRAM_CHAT_ID;
    if (!token || !chat) throw new Error('TELEGRAM_BOT_TOKEN or TELEGRAM_OWNER_CHAT_ID is not set');
    const res = await realFetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chat, text: t.body,
        ...(t.ask ? { reply_markup: { inline_keyboard: [[
          { text: 'Yes, allow it', callback_data: `sg:y:${t.ask}` }, { text: 'No, stay stopped', callback_data: `sg:n:${t.ask}` },
        ]] } } : {}),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Telegram answered ${res.status}`);
    return db('rpc/spend_guard_text_sent', { p_day: t.day, p_key: t.key }).then(() => true, (e: any) => { log(`[spend-guard] text not marked sent: ${e.message}`); return false; });
  }

  function deliver(texts: Text[]): Promise<unknown> {
    return Promise.all(texts.map((t) => {
      const k = `${t.day}|${t.key}`;
      if (!sending.has(k)) {
        // Forgotten once the database knows it went. If it could not be told, remembered here so the text is not repeated.
        sending.set(k, sendText(t).then((known) => { if (known) sending.delete(k); }, (e: any) => { sending.delete(k); throw e; }));
      }
      return sending.get(k);
    }));
  }

  /** Resolves to { id } when the call may go out; throws SpendGuardError when it may not. */
  async function reserve(provider: string, m: Measure): Promise<{ id: string | null }> {
    const id = randomUUID();
    let r: any;
    try {
      r = await db('rpc/spend_guard_reserve', {
        p_id: id, p_service: service, p_agent: spender.getStore()?.agent || service, p_provider: provider, p_model: m.model,
        p_in_tokens: m.tooMany ? null : m.inTokens, p_out_tokens: m.outTokens,
      });
      mode = r.mode;
    } catch (e: any) {
      if (mode === 'watch') { log(`[spend-guard] WATCH: not recorded, ${e.message}`); return { id: null }; }
      throw new SpendGuardError(`SPEND_GUARD_UNREACHABLE: the daily limit could not be checked (${e.message}), so this paid call was not sent`);
    }
    if (!r.allowed) {
      await deliver(r.texts).catch((e: any) => log(`[spend-guard] text not delivered: ${e.message}`)); // refused either way
      throw new SpendGuardError(r.reason === 'over_limit'
        ? 'SPEND_LIMIT_REACHED: today\'s shared spending limit is used up. The owner has been asked'
        : `SPEND_PRICE_UNKNOWN: no price is held for ${provider} ${m.model}, so it was not called`);
    }
    try { await deliver(r.texts); } catch (e: any) {
      if (r.mode === 'watch') { log(`[spend-guard] WATCH: text not delivered, ${e.message}`); return { id }; }
      await db('rpc/spend_guard_release', { p_id: id, p_reason: 'text_not_delivered' }).catch(() => {});
      throw new SpendGuardError(`SPEND_TEXT_FAILED: the owner could not be texted first (${e.message}), so this paid call was not sent`);
    }
    return { id };
  }

  /** Books the real price. Nothing here can fail the call: a missed booking leaves the higher reservation counting. */
  async function close(id: string | null, res: Response): Promise<void> {
    if (!id) return;
    try {
      // 4xx: turned away (bad key, no credit, too many requests), so not billed. Any other failure may have been.
      if (res.status >= 400 && res.status < 500) return void await db('rpc/spend_guard_release', { p_id: id, p_reason: `http_${res.status}` });
      const u = res.ok && /json/.test(res.headers.get('content-type') || '') ? usageOf(await res.json()) : usageOf(null);
      await db('rpc/spend_guard_settle', { p_id: id, p_in_tokens: u.inTokens ?? null, p_out_tokens: u.outTokens ?? null, p_usd: u.usd ?? null });
    } catch (e: any) { log(`[spend-guard] real price not booked, the reservation stands: ${e.message}`); }
  }

  async function guardedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    let host = '';
    try { host = new URL(url).hostname; } catch { /* let fetch report it */ }
    const provider = Object.hasOwn(AI_HOSTS, host) ? AI_HOSTS[host] : null;
    const method = String((init && init.method) || (input as Request).method || 'GET').toUpperCase();
    if (!provider || method === 'GET' || method === 'HEAD') return realFetch(input, init); // not an AI, or only a listing

    if (spender.getStore()?.callersKey) return realFetch(input, init);
    const m = measure(url, init || {});
    if (await isFree(provider, m.model)) return realFetch(input, init);
    const { id } = await reserve(provider, m);
    const res = await realFetch(input, init); // a throw (cut off, timed out) leaves the reservation: it may be billed
    if (id) void close(id, res.clone ? res.clone() : res);
    return res;
  }
  return { fetch: guardedFetch, close, reserve };
}

/** Wrap this process's fetch. Off unless SPEND_GUARD=on. Returns true when installed. */
export function installSpendGuard(opts: Options): boolean {
  if (String(process.env.SPEND_GUARD || '').trim().toLowerCase() !== 'on') return false;
  globalThis.fetch = createSpendGuard(opts).fetch as typeof fetch;
  console.log(`[spend-guard] on for ${opts.service}`);
  return true;
}
