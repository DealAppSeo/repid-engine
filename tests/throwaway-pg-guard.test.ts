/** The destructive database tests must refuse any server that was not made for them. Nothing here connects. */
import { refuseRealServer, throwawayUrl } from './helpers/throwaway-pg';

it.each([
  'postgres://u@db.example.invalid:5432/postgres',
  'postgres://u@127.0.0.1.example.invalid/postgres',
  'postgres://u@127.0.0.1/postgres?host=db.example.invalid',
  'postgres://u@%2Fvar%2Frun/postgres',
  'http://127.0.0.1/postgres',
  'not a url',
])('refuses %s', (url) => { expect(() => throwawayUrl(url)).toThrow(/T12_LANES_PG_URL/); });

it.each(['postgres://postgres@127.0.0.1:5432/postgres', 'postgresql://postgres@localhost/postgres', undefined])('accepts %s', (url) => {
  expect(throwawayUrl(url)).toBe(url);
});

it.each([[{ hosted: true, many_tables: false }], [{ hosted: false, many_tables: true }]])('refuses a server that looks real: %j', async (row) => {
  await expect(refuseRealServer({ query: async () => ({ rows: [row] }) } as any)).rejects.toThrow(/refusing/);
});
