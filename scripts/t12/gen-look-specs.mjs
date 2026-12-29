#!/usr/bin/env node
/**
 * Turn the trustshell page-conversion backlog into T12 lane specs.
 *
 * WHY THIS EXISTS. Moving a page onto app/paper.css is mechanical and already has a machine
 * verdict (tests/look.test.ts), so it is fleet work, not frontier work. But it cannot be
 * dispatched as-is: t12-lane-git.ts reverts the maker's code and REQUIRES the verify target to
 * turn red ("vacuous: the test still passes with the code change reverted"). look.test.ts is
 * already green on main, so reverting a conversion leaves it green and every such spec would be
 * rejected. The lane is TDD-shaped; a conversion is not.
 *
 * So each spec here asks for a NEW per-page test that is red before the conversion and green
 * after. That satisfies the negative control honestly rather than working around it.
 *
 * It also asks for a RENDER assertion, because tests/look.test.ts reads PAGE FILES ONLY: a page
 * can pass it and still render a component full of dark classes. Without that, a free model can
 * produce a green, broken page -- the exact failure this harness exists to refuse.
 *
 *   node scripts/t12/gen-look-specs.mjs --trustshell ../trustshell [--exclude /pai,/run] [--limit 10]
 *
 * Prints JSONL on stdout. It does NOT append to ops/t12/specs.jsonl: which pages to dispatch,
 * and when, is a decision.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };
const ROOT = arg('--trustshell', '../trustshell');
const EXCLUDE = new Set((arg('--exclude', '') || '').split(',').map((s) => s.trim()).filter(Boolean));
const LIMIT = Number(arg('--limit', '0')) || 0;

/** The guard's own regex, copied from trustshell tests/look.test.ts. Must stay identical: a
 *  generator that counts a different string than the gate counts is measuring nothing. */
const OLD = /\b(?:bg|text|border|divide|ring)-(?:slate|zinc|neutral|gray|amber)-\d+|\btext-white\b|\bbg-black\b|\b(?:bg|text|border)-\[#/;

const lookPath = join(ROOT, 'lib/look.ts');
if (!existsSync(lookPath)) {
  console.error(`no lib/look.ts under ${ROOT} -- pass --trustshell <path to the trustshell checkout>`);
  process.exit(2);
}
const look = readFileSync(lookPath, 'utf8');
const block = look.match(/OLD_DARK_PAGES[^[]*\[([\s\S]*?)\n\];/);
if (!block) { console.error('could not find OLD_DARK_PAGES in lib/look.ts'); process.exit(2); }
const routes = [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

const file = (r) => `app${r}/page.tsx`;
// Lower-cased deliberately: /run/[agentId] would otherwise give look-run-agentId.test.ts, and a
// mixed-case filename collides with its own lower-case twin on Windows, which the operator runs.
const slug = (r) => r.replace(/^\//, '').replace(/\[|\]/g, '').replace(/\//g, '-').toLowerCase() || 'home';

const rows = [];
for (const r of routes) {
  if (EXCLUDE.has(r)) continue;
  const f = join(ROOT, file(r));
  if (!existsSync(f)) continue;               // dynamic or joined routes without their own file
  const offenders = readFileSync(f, 'utf8').split('\n').filter((l) => OLD.test(l)).length;
  rows.push({ route: r, offenders });
}
rows.sort((a, b) => a.offenders - b.offenders || a.route.localeCompare(b.route));

const out = [];
for (const { route, offenders } of (LIMIT ? rows.slice(0, LIMIT) : rows)) {
  const test = `tests/look-${slug(route)}.test.ts`;
  const page = file(route);
  // A page with no hand-written colour needs no page edit: the conversion is one deleted line.
  const paths = offenders > 0 ? [test, 'lib/look.ts', page] : [test, 'lib/look.ts'];
  const overwrites = paths.filter((p) => p !== test);

  out.push({
    id: `look-${slug(route)}`,
    repo: 'DealAppSeo/trustshell',
    title: `Move ${route} onto the site's style sheet`,
    prompt: [
      `Move the page ${route} off the old dark look and onto app/paper.css, the site's own style sheet.`,
      ``,
      `FIRST, write ${test}. It must fail on the code as it stands and pass once you have made the`,
      `change -- that is checked by reverting your other files and re-running it, so a test that`,
      `passes either way is rejected as vacuous. Assert exactly two things, with Jest:`,
      `  1. OLD_DARK_PAGES imported from '../lib/look' does NOT contain '${route}', and`,
      `     lookFor('${route}') returns 'paper'.`,
      `  2. Reading ${page} from disk, no line matches the old-dark pattern used by`,
      `     tests/look.test.ts. Copy that regex from tests/look.test.ts rather than inventing one.`,
      ``,
      `THEN make it pass: delete the '${route}' entry from OLD_DARK_PAGES in lib/look.ts`,
      offenders > 0
        ? `, and in ${page} replace each hand-written colour with a shared one. ${offenders} line(s) need this.`
        : `. ${page} already has no hand-written colour, so it needs no edit.`,
      ``,
      `Use only these utilities, which are the ones @theme actually defines: bg-background,`,
      `text-foreground, text-muted, text-accent, bg-card, text-card-foreground, border-border.`,
      `There is NO text-white, no slate/zinc/gray/amber utility, and no text-state-measured or`,
      `text-button-ink -- for a verdict colour or button ink write text-[var(--state-measured)] or`,
      `text-[var(--button-ink)], which are real CSS variables. Inventing a Tailwind class renders`,
      `nothing and fails silently, so check app/globals.css before you write one.`,
      ``,
      `Do NOT edit tests/look.test.ts, lib/theme.ts, app/globals.css or app/paper.css. Do not touch`,
      `any page other than ${page}. Keep the page's copy, structure and behaviour exactly as they are:`,
      `this is a colour change, not a rewrite.`,
    ].join('\n'),
    paths,
    overwrites,
    verify: { runner: 'jest', target: test },
    risk: 'LOW',
    priority: 100 + offenders,
    context: ['lib/look.ts', 'app/paper.css', 'tests/look.test.ts', page],
    belt: 'engineering',
  });
}

for (const s of out) console.log(JSON.stringify(s));
console.error(`${out.length} spec(s) from ${rows.length} unconverted route(s) with a page file; ${routes.length} listed in OLD_DARK_PAGES.`);
