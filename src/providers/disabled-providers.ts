/**
 * Providers explicitly disabled by config, e.g.
 *   LLM_DISABLED_PROVIDERS=llama-3-2-1b,gemma-3-2b
 *
 * WHY THIS EXISTS AND NOT A HARDCODED LIST: a key can be PRESENT and DEAD. On
 * 2026-08-01 `HUGGINGFACE_API_TOKEN` was set both in the reference file and on
 * the deployed engine, so every presence-based check said "fine" — while
 * HuggingFace answered 400 "not supported by any provider you have enabled".
 * The cheapest tier routed there first, so real requests burned attempts on a
 * provider that could never succeed.
 *
 * Liveness is not knowable from config, so the operator states it. Config-driven
 * rather than hardcoded because which providers are entitled changes with the
 * account, not with the code, and this must be reversible in one env change.
 */
export function disabledProviders(): string[] {
  return (process.env['LLM_DISABLED_PROVIDERS'] ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
}

/** The one check every caller shares: the router, the fact-check panel, and the xAI key lookup. */
export function isProviderDisabled(name: string): boolean {
  return disabledProviders().includes(name.toLowerCase());
}
