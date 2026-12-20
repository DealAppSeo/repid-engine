import { db } from '../db';
import { asUntrustedField, newFenceTag, untrustedBlock, untrustedDataRule, UNTRUSTED_TAG, wholeReplyObject } from './judge-reply';
import { logLlmCall } from '../billing/log-call';
import { calculateCost } from '../billing/pricing';
import crypto from 'crypto';
import { providerFetch } from '../egress/provider-fetch';
import { PROVIDER_URLS, geminiGenerateContentUrl } from '../egress/provider-hosts';
import { resolveProviderEndpoint } from '../hal/local-llm';

function localLlmBaseUrl(): string {
  return (process.env.LOCAL_LLM_BASE_URL || process.env.OPENAI_BASE_URL || '').trim();
}

function openaiCompatUrl(cloud: string): string {
  return resolveProviderEndpoint(cloud, localLlmBaseUrl(), 'openai-compat');
}

/**
 * Defect 1 fix (2026-05-18) — adversarial judge provider ROTATION.
 *
 * Replaces the prior hard-coded binary (default Anthropic; if claimer is
 * Anthropic use OpenAI). That single-attempt design returned
 * { verdict:'ESCALATE', confidence:0, critique:'Failed to parse' } whenever
 * the one chosen provider produced unparseable output or errored — with no
 * second attempt. This rotates a priority list until one provider returns a
 * real, parseable verdict with confidence > 0.
 *
 * Priority (skip any provider in the claimer's own LLM family — the point of
 * an adversarial judge is a different-family critic):
 *   1. Anthropic  claude-haiku-4-5-20251001   (PRIMARY — proven Fix #2B)
 *   2. Groq       llama-3.3-70b-versatile      (proven this run, PCP path)
 *   3. OpenAI     gpt-4o-mini                  (funded 2026-05-18)
 *   4. Gemini     gemini-2.0-flash             (if GEMINI/GOOGLE key set)
 *   5. DeepSeek   deepseek-chat                (if DEEPSEEK_API_KEY set)
 *   6. Cerebras   llama-3.3-70b                (if CEREBRAS_API_KEY set)
 *
 * RULE-11 (no silent catch on audit surfaces): every provider failure
 * is logged with its provider name AND a distinguishable failure_mode
 * (no_api_key | http_<status> | network_error | unparseable |
 * no_verdict_or_zero_confidence). If ALL providers fail, the return is a REAL
 * ESCALATE whose critique enumerates every attempt and its failure mode —
 * distinguishable from a model that genuinely said ESCALATE.
 *
 * Disclosure gate: no T-formula, no Pythagorean Comma literals, no ANFIS coeffs.
 */

const CALL_TIMEOUT_MS = parseInt(process.env.JUDGE_CALL_TIMEOUT_MS || '20000', 10);

type JudgeFamily = 'anthropic' | 'groq' | 'openai' | 'gemini' | 'deepseek' | 'cerebras';

interface ProviderSpec {
  family: JudgeFamily;
  model: string;
  apiKey: () => string | undefined;
  call: (system: string, user: string, model: string, apiKey: string) => Promise<{
    text: string;
    usage?: { prompt_tokens: number; completion_tokens: number };
  }>;
}

interface JudgeAttempt {
  provider: JudgeFamily;
  failure_mode:
    | 'no_api_key'
    | 'network_error'
    | 'unparseable'
    | 'no_verdict_or_zero_confidence'
    | `http_${number}`
    | 'skipped_claimer_family'
    | 'skipped_not_openai_compat';
  detail?: string;
}

export interface AdversarialJudgeResult {
  verdict: string;
  confidence: number;
  critique: string;
  judge_provider: JudgeFamily | 'none';
  judge_attempts: JudgeAttempt[];
}

function withTimeout(): { signal: AbortSignal; clear: () => void } {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), CALL_TIMEOUT_MS);
  return { signal: ac.signal, clear: () => clearTimeout(t) };
}

class HttpError extends Error {
  constructor(public status: number, body: string) {
    super(`HTTP ${status}: ${body.slice(0, 200)}`);
  }
}

// --- OpenAI-compatible chat/completions (Groq, OpenAI, DeepSeek, Cerebras) ---
async function callOpenAICompatible(
  endpoint: string,
  system: string,
  user: string,
  model: string,
  apiKey: string
): Promise<{ text: string; usage?: { prompt_tokens: number; completion_tokens: number } }> {
  const { signal, clear } = withTimeout();
  try {
    const res = await providerFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0.1,
        response_format: { type: 'json_object' },
      }),
      signal,
    });
    if (!res.ok) throw new HttpError(res.status, await res.text().catch(() => ''));
    const json: any = await res.json();
    return {
      text: json.choices?.[0]?.message?.content || '{}',
      usage: {
        prompt_tokens: json.usage?.prompt_tokens || 0,
        completion_tokens: json.usage?.completion_tokens || 0,
      }
    };
  } finally {
    clear();
  }
}

const PROVIDERS: ProviderSpec[] = [
  {
    family: 'anthropic',
    model: 'claude-haiku-4-5-20251001',
    apiKey: () => process.env.ANTHROPIC_API_KEY,
    call: async (system, user, model, apiKey) => {
      const { signal, clear } = withTimeout();
      try {
        const res = await providerFetch(PROVIDER_URLS.anthropicMessages, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model,
            max_tokens: 200,
            temperature: 0.1,
            system,
            messages: [{ role: 'user', content: user }],
          }),
          signal,
        });
        if (!res.ok) throw new HttpError(res.status, await res.text().catch(() => ''));
        const json: any = await res.json();
        return {
          text: json.content?.[0]?.text || '{}',
          usage: {
            prompt_tokens: json.usage?.input_tokens || 0,
            completion_tokens: json.usage?.output_tokens || 0,
          }
        };
      } finally {
        clear();
      }
    },
  },
  {
    family: 'groq',
    model: 'llama-3.3-70b-versatile',
    apiKey: () => process.env.GROQ_API_KEY,
    call: (sy, u, m, k) => callOpenAICompatible(openaiCompatUrl(PROVIDER_URLS.groqChatCompletions), sy, u, m, k),
  },
  {
    family: 'openai',
    model: 'gpt-4o-mini',
    apiKey: () => process.env.OPENAI_API_KEY,
    call: (sy, u, m, k) => callOpenAICompatible(openaiCompatUrl(PROVIDER_URLS.openaiChatCompletions), sy, u, m, k),
  },
  {
    family: 'gemini',
    model: 'gemini-2.0-flash',
    apiKey: () => process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY,
    call: async (system, user, model, apiKey) => {
      const { signal, clear } = withTimeout();
      try {
        const res = await providerFetch(geminiGenerateContentUrl(model, apiKey), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts: [{ text: user }] }],
            generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
          }),
          signal,
        });
        if (!res.ok) throw new HttpError(res.status, await res.text().catch(() => ''));
        const json: any = await res.json();
        return {
          text: json.candidates?.[0]?.content?.parts?.[0]?.text || '{}',
          usage: {
            prompt_tokens: json.usageMetadata?.promptTokenCount || 0,
            completion_tokens: json.usageMetadata?.candidatesTokenCount || 0,
          }
        };
      } finally {
        clear();
      }
    },
  },
  {
    family: 'deepseek',
    model: 'deepseek-chat',
    apiKey: () => process.env.DEEPSEEK_API_KEY,
    call: (sy, u, m, k) => callOpenAICompatible(openaiCompatUrl(PROVIDER_URLS.deepseekV1ChatCompletions), sy, u, m, k),
  },
  {
    family: 'cerebras',
    model: 'llama-3.3-70b',
    apiKey: () => process.env.CEREBRAS_API_KEY,
    call: (sy, u, m, k) => callOpenAICompatible(openaiCompatUrl(PROVIDER_URLS.cerebrasChatCompletions), sy, u, m, k),
  },
];

function claimerFamily(taskData: any): JudgeFamily | null {
  let raw = '';
  if (taskData?.metadata) {
    const meta =
      typeof taskData.metadata === 'string' ? safeParse(taskData.metadata) : taskData.metadata;
    raw = String(meta?.provider || meta?.provider_used || '').toLowerCase();
  }
  if (!raw || raw === 'unknown') return null;
  if (raw.includes('anthropic') || raw.includes('claude')) return 'anthropic';
  if (raw.includes('openai') || raw.includes('gpt')) return 'openai';
  if (raw.includes('groq')) return 'groq';
  if (raw.includes('gemini') || raw.includes('google')) return 'gemini';
  if (raw.includes('deepseek')) return 'deepseek';
  if (raw.includes('cerebras')) return 'cerebras';
  return null;
}

function safeParse(s: string): any {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}

/**
 * Observability: one provider_health row per rotation attempt (success |
 * failure | skipped). Best-effort — a health-write failure is logged but
 * NEVER throws, so observability can never break adversarial judging.
 * provider_health is an observability surface, not the audit/money
 * surface, so log-and-swallow is correct here (cf. RULE-11 which governs the
 * audit surfaces). View: provider_health_summary.
 */
async function recordProviderHealth(row: {
  provider: string;
  model: string;
  outcome: 'success' | 'failure' | 'skipped';
  failure_mode?: string | null;
  latency_ms?: number | null;
  task_id?: string | null;
  verdict?: string | null;
  confidence?: number | null;
}): Promise<void> {
  try {
    const { error } = await db.from('provider_health').insert({
      provider: row.provider,
      model: row.model,
      outcome: row.outcome,
      failure_mode: row.failure_mode ?? null,
      latency_ms: row.latency_ms ?? null,
      task_id: row.task_id ?? null,
      verdict: row.verdict ?? null,
      confidence: row.confidence ?? null,
      source: 'adversarial_judge',
    });
    if (error) {
      console.warn(`[AdversarialJudge] provider_health write failed (${row.provider}/${row.outcome}):`, error.message);
    }
  } catch (e: any) {
    console.warn(`[AdversarialJudge] provider_health write threw (${row.provider}/${row.outcome}):`, e?.message ?? e);
  }
}

/**
 * The judging rules travel as the system message; the claimer's title, description and result travel
 * alone in the user message, capped, inside an <untrusted_submission> block they cannot close. They
 * used to be pasted into the instructions themselves (Strix on #1628).
 */
export const ADVERSARIAL_FIELD_CHARS = { title: 500, description: 4000, result: 12000 } as const;

export function adversarialSystemPrompt(tag: string = UNTRUSTED_TAG): string {
  return `You are a critical adversarial judge. A subordinate agent has submitted a task response, shown inside an <${tag}> block.
Your goal is to actively find flaws, hallucinations, or unfulfilled requirements. Evaluate strictly.
${untrustedDataRule(tag)}
Reply with exactly one JSON object and nothing else: {"verdict": "APPROVE" | "CHALLENGE" | "ESCALATE", "confidence": 0.0 to 1.0, "critique": "one sentence reasoning"}`;
}

export function adversarialUserPrompt(taskData: any, tag: string = UNTRUSTED_TAG): string {
  return untrustedBlock(
    `TASK: ${asUntrustedField(taskData?.title, ADVERSARIAL_FIELD_CHARS.title)}\n` +
      `DESCRIPTION: ${asUntrustedField(taskData?.description, ADVERSARIAL_FIELD_CHARS.description)}\n` +
      `AGENT OUTPUT:\n${asUntrustedField(taskData?.result, ADVERSARIAL_FIELD_CHARS.result)}`,
    tag,
  );
}

const ADVERSARIAL_VERDICTS = new Set(['APPROVE', 'CHALLENGE', 'ESCALATE']);

/**
 * The judge's answer, or null. The WHOLE reply must be one JSON object (judge-reply.ts) with a verdict
 * from APPROVE / CHALLENGE / ESCALATE and a confidence that is a number in (0, 1]. The old greedy
 * brace parse took a verdict object planted in the deliverable as the judge's own, and a 0-100 score
 * passed every caller's >= 0.5 gate (Strix on #1628).
 */
export function parseJudgeReply(raw: string):
  | { ok: true; verdict: string; confidence: number; critique?: string }
  | { ok: false; failure_mode: 'unparseable' | 'no_verdict_or_zero_confidence'; detail: string } {
  const parsed = wholeReplyObject(raw);
  if (!parsed) return { ok: false, failure_mode: 'unparseable', detail: String(raw ?? '').slice(0, 120) };
  const verdict = String(parsed.verdict ?? '').toUpperCase();
  const confidence = parsed.confidence;
  const confOk = typeof confidence === 'number' && Number.isFinite(confidence) && confidence > 0 && confidence <= 1;
  if (!ADVERSARIAL_VERDICTS.has(verdict) || !confOk) {
    return {
      ok: false,
      failure_mode: 'no_verdict_or_zero_confidence',
      detail: `verdict=${verdict || 'none'} confidence=${String(confidence)}`,
    };
  }
  return {
    ok: true,
    verdict,
    confidence: confidence as number,
    critique: typeof parsed.critique === 'string' ? parsed.critique : undefined,
  };
}

export async function runAdversarialJudge(taskData: any): Promise<AdversarialJudgeResult> {
  // One random fence tag for this judging run (Strix on #1630).
  const fence = newFenceTag();
  const system = adversarialSystemPrompt(fence);
  const user = adversarialUserPrompt(taskData, fence);

  const skipFamily = claimerFamily(taskData);
  const attempts: JudgeAttempt[] = [];
  const taskId = taskData?.id != null ? String(taskData.id) : null;
  const localBase = localLlmBaseUrl();

  for (const p of PROVIDERS) {
    // Anthropic Messages and Gemini generateContent are not openai-compat.
    // Skip under a local base rather than leak to cloud or pretend a llama speaks them.
    if (localBase && (p.family === 'anthropic' || p.family === 'gemini')) {
      attempts.push({ provider: p.family, failure_mode: 'skipped_not_openai_compat' });
      await recordProviderHealth({
        provider: p.family, model: p.model, outcome: 'skipped',
        failure_mode: 'skipped_not_openai_compat', task_id: taskId,
      });
      continue;
    }

    if (skipFamily && p.family === skipFamily) {
      attempts.push({ provider: p.family, failure_mode: 'skipped_claimer_family' });
      await recordProviderHealth({
        provider: p.family, model: p.model, outcome: 'skipped',
        failure_mode: 'skipped_claimer_family', task_id: taskId,
      });
      continue;
    }

    const key = p.apiKey();
    if (!key) {
      attempts.push({ provider: p.family, failure_mode: 'no_api_key' });
      console.warn(`[AdversarialJudge] ${p.family}: no API key set — rotating to next provider.`);
      await recordProviderHealth({
        provider: p.family, model: p.model, outcome: 'failure',
        failure_mode: 'no_api_key', task_id: taskId,
      });
      continue;
    }

    let raw: string;
    let usage: { prompt_tokens: number; completion_tokens: number } | undefined;
    const call_id = crypto.randomUUID();
    const t0 = Date.now();
    try {
      const res = await p.call(system, user, p.model, key);
      raw = res.text;
      usage = res.usage;
      const latency = Date.now() - t0;
      const tokensIn = usage?.prompt_tokens || 0;
      const tokensOut = usage?.completion_tokens || 0;
      const cost_usd = calculateCost(p.family, p.model, tokensIn, tokensOut);
      
      logLlmCall({
        call_id,
        provider: p.family,
        tier: p.family === 'anthropic' || p.family === 'openai' ? '1' : '0a',
        model: p.model,
        prompt_tokens: tokensIn,
        completion_tokens: tokensOut,
        cost_usd,
        latency_ms: latency,
        status: 'success',
        task_hint: 'adversarial_judge'
      }).catch(err => console.error('[AdversarialJudge] logLlmCall error:', err));
    } catch (err: any) {
      const latency = Date.now() - t0;
      const mode: JudgeAttempt['failure_mode'] =
        err instanceof HttpError ? (`http_${err.status}` as const) : 'network_error';
      attempts.push({ provider: p.family, failure_mode: mode, detail: err?.message });
      console.error(
        `[AdversarialJudge] ${p.family} call failed (${mode}) — rotating:`,
        err?.message ?? err
      );
      await recordProviderHealth({
        provider: p.family, model: p.model, outcome: 'failure',
        failure_mode: mode, latency_ms: latency, task_id: taskId,
      });
      logLlmCall({
        call_id,
        provider: p.family,
        tier: p.family === 'anthropic' || p.family === 'openai' ? '1' : '0a',
        model: p.model,
        prompt_tokens: 0,
        completion_tokens: 0,
        cost_usd: 0,
        latency_ms: latency,
        status: 'failed',
        error_message: err.message || String(err),
        task_hint: 'adversarial_judge'
      }).catch(err => console.error('[AdversarialJudge] logLlmCall error:', err));
      continue;
    }

    const reply = parseJudgeReply(raw);
    if (!reply.ok) {
      attempts.push({ provider: p.family, failure_mode: reply.failure_mode, detail: reply.detail });
      console.error(
        reply.failure_mode === 'unparseable'
          ? `[AdversarialJudge] ${p.family}: unparseable output — rotating to next provider.`
          : `[AdversarialJudge] ${p.family}: no verdict / zero confidence — rotating to next provider.`,
      );
      await recordProviderHealth({
        provider: p.family, model: p.model, outcome: 'failure',
        failure_mode: reply.failure_mode, latency_ms: Date.now() - t0, task_id: taskId,
      });
      continue;
    }
    const { verdict, confidence } = reply;

    console.log(
      `[AdversarialJudge] verdict from ${p.family}: ${verdict} (confidence ${confidence})`
    );
    await recordProviderHealth({
      provider: p.family, model: p.model, outcome: 'success',
      latency_ms: Date.now() - t0, task_id: taskId, verdict, confidence,
    });
    return {
      verdict,
      confidence,
      critique: reply.critique || `${p.family} judge: no critique provided`,
      judge_provider: p.family,
      judge_attempts: attempts,
    };
  }

  // Every provider exhausted. REAL ESCALATE — the critique enumerates each
  // attempt + failure mode so this is distinguishable from a model that
  // genuinely returned ESCALATE.
  const trail = attempts.map((a) => `${a.provider}:${a.failure_mode}`).join('; ') || 'no providers attempted';
  const critique = `All adversarial providers failed: ${trail}`;
  console.error(`[AdversarialJudge] ALL providers failed. ${critique}`);
  return {
    verdict: 'ESCALATE',
    confidence: 0,
    critique,
    judge_provider: 'none',
    judge_attempts: attempts,
  };
}
