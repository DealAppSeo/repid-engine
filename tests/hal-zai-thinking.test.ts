/**
 * HAL sends Z.AI GLM `thinking: disabled`, as the classify voters already do (free-votes.ts).
 * With thinking on (the vendor default) glm-4.5-flash was the slowest member of the quorum and
 * often hit the per-provider timeout.
 */
import { providerBody, FactCheckProviderCfg } from '../src/hal/fact-check';

const body = (name: string, model: string) =>
  JSON.parse(providerBody({ name, model, endpoint: 'https://example.invalid', apiKey: 'k' } as FactCheckProviderCfg, 'claim', 512));

describe('HAL providerBody: Z.AI thinking', () => {
  it.each(['glm-4.5-flash', 'glm-4.7'])('turns thinking off for zai %s', (model) => {
    expect(body('zai', model).thinking).toEqual({ type: 'disabled' });
  });

  it('sends nothing to a zai model that rejects the setting', () => {
    expect(body('zai', 'glm-5.3-flash')).not.toHaveProperty('thinking');
  });

  it('sends nothing to other hosts, GLM included', () => {
    expect(body('cerebras', 'zai-glm-4.7')).not.toHaveProperty('thinking');
    expect(body('deepseek', 'deepseek-flash')).not.toHaveProperty('thinking');
  });
});
