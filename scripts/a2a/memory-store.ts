/**
 * memory-store — a supabase-js-SHAPED store held in memory, for the market exercise and its tests.
 *
 * It implements the query shapes the contract routes and the score writer use, and nothing else:
 * select / insert / update / upsert / delete, eq / in / ilike / gte / lte / limit, single /
 * maybeSingle, and awaiting the builder. Other filters are accepted and ignored, as in
 * tests/e2e/bind-stake-a2a-repid.test.ts, which this grew out of.
 *
 * WHAT IT MODELS, AND WHAT IT DOES NOT. Production enforces two things in the database that the
 * routes rely on, so a store without them would let a test pass on a path production refuses:
 *   1. the order of contract steps (trigger enforce_service_contract_status_transition), and
 *   2. the work-statement hash being set by the server at bind, and required before `fulfilled`
 *      (trigger enforce_work_statement_bind, parts 1 and 4).
 * Both are modelled below, copied from the production definitions read on 2026-11-28. Nothing else
 * from the database is modelled: no foreign keys, no unique indexes, no row security, no other
 * trigger. A green run here says the routes agree with each other. It does not say production
 * accepts the same calls.
 */
import { randomUUID } from 'crypto';
import { specWorkStatementHash, type CanonicalWorkStatement } from '../../src/services/work-statement-spec';

export type Row = Record<string, any>;
export type Tables = Record<string, Row[]>;

/** Copied from enforce_service_contract_status_transition. A status maps to what may follow it. */
export const CONTRACT_TRANSITIONS: Record<string, readonly string[]> = {
  pending: ['pending', 'escrowed', 'expired', 'cancelled'],
  escrowed: ['escrowed', 'fulfilled', 'disputed', 'expired'],
  fulfilled: ['fulfilled', 'satisfied', 'disputed'],
  satisfied: ['satisfied', 'settled'],
  disputed: ['disputed', 'resolved'],
  settled: [],
  resolved: [],
  expired: [],
  cancelled: [],
};

/** Returns an error message when the write must be refused, else null. May change `next` in place. */
function contractRule(prev: Row | null, next: Row): string | null {
  if (!prev) {
    if (next.status !== 'pending' && next.status !== 'cancelled') {
      return `service_contracts INSERT must be status=pending or cancelled, got ${next.status}`;
    }
  } else if (next.status !== prev.status) {
    const allowed = CONTRACT_TRANSITIONS[String(prev.status)] ?? [];
    if (!allowed.includes(String(next.status))) {
      return `Invalid service_contracts status transition: ${prev.status} → ${next.status}`;
    }
  }
  if (prev?.work_statement && JSON.stringify(prev.work_statement) !== JSON.stringify(next.work_statement)) {
    return 'WORK_STATEMENT_IMMUTABLE: work_statement cannot be altered after it is bound';
  }
  if (next.work_statement && !prev?.work_statement) {
    next.work_statement_hash = specWorkStatementHash(next.work_statement as CanonicalWorkStatement);
  }
  if (next.status === 'fulfilled' && prev?.status !== 'fulfilled' && !prev?.work_statement_hash) {
    return 'WORK_STATEMENT_REQUIRED: cannot move to fulfilled with a NULL work_statement_hash';
  }
  return null;
}

const RULES: Record<string, (prev: Row | null, next: Row) => string | null> = {
  service_contracts: contractRule,
};

class Query {
  private filters: Array<(r: Row) => boolean> = [];
  private op: 'select' | 'insert' | 'update' | 'delete' = 'select';
  private payload: any = null;
  private max: number | null = null;
  private one: 'single' | 'maybe' | null = null;
  private head = false;

  constructor(private readonly tables: Tables, private readonly table: string) {}

  private rows(): Row[] {
    return (this.tables[this.table] ||= []);
  }

  select(_cols?: string, opts?: { count?: string; head?: boolean }) {
    if (opts?.head) this.head = true;
    return this;
  }
  eq(col: string, val: any) {
    this.filters.push((r) => r[col] === val);
    return this;
  }
  in(col: string, vals: any[]) {
    this.filters.push((r) => vals.includes(r[col]));
    return this;
  }
  ilike(col: string, val: any) {
    const v = String(val).toLowerCase();
    this.filters.push((r) => String(r[col] ?? '').toLowerCase() === v);
    return this;
  }
  gte(col: string, val: any) {
    this.filters.push((r) => r[col] != null && r[col] >= val);
    return this;
  }
  lte(col: string, val: any) {
    this.filters.push((r) => r[col] != null && r[col] <= val);
    return this;
  }
  limit(n: number) {
    this.max = n;
    return this;
  }
  // Accepted and ignored: nothing the exercise depends on reads through these.
  order() { return this; }
  range() { return this; }
  not() { return this; }
  is() { return this; }
  gt() { return this; }
  lt() { return this; }
  or() { return this; }
  neq() { return this; }
  contains() { return this; }
  single() {
    this.one = 'single';
    return this;
  }
  maybeSingle() {
    this.one = 'maybe';
    return this;
  }
  insert(payload: Row | Row[]) {
    this.op = 'insert';
    this.payload = payload;
    return this;
  }
  upsert(payload: Row | Row[]) {
    return this.insert(payload);
  }
  update(payload: Row) {
    this.op = 'update';
    this.payload = payload;
    return this;
  }
  delete() {
    this.op = 'delete';
    return this;
  }

  private shape(rows: Row[]): { data: any; error: any; count?: number } {
    if (this.one === 'single') {
      return rows.length
        ? { data: rows[0], error: null }
        : { data: null, error: { message: 'no rows', code: 'PGRST116' } };
    }
    if (this.one === 'maybe') return { data: rows[0] ?? null, error: null };
    return { data: this.head ? null : rows, error: null, count: rows.length };
  }

  private run(): { data: any; error: any; count?: number } {
    const all = this.rows();
    const rule = RULES[this.table];

    if (this.op === 'insert') {
      const incoming: Row[] = Array.isArray(this.payload) ? this.payload : [this.payload];
      const made: Row[] = [];
      for (const r of incoming) {
        const row: Row = { ...r };
        if (row.id === undefined) row.id = randomUUID();
        if (row.created_at === undefined) row.created_at = new Date().toISOString();
        const refused = rule?.(null, row);
        if (refused) return { data: null, error: { message: refused, code: 'P0001' } };
        all.push(row);
        made.push(row);
      }
      return this.shape(made);
    }

    let hit = all.filter((r) => this.filters.every((f) => f(r)));

    if (this.op === 'update') {
      for (const r of hit) {
        const next = { ...r, ...this.payload };
        const refused = rule?.(r, next);
        if (refused) return { data: null, error: { message: refused, code: 'P0001' } };
        Object.assign(r, next);
      }
      return this.shape(hit);
    }
    if (this.op === 'delete') {
      for (const r of hit) all.splice(all.indexOf(r), 1);
      return { data: null, error: null };
    }
    if (this.max != null) hit = hit.slice(0, this.max);
    return this.shape(hit);
  }

  then(onF?: (v: any) => any, onR?: (e: any) => any) {
    return Promise.resolve(this.run()).then(onF, onR);
  }
}

export interface MemoryDb {
  from(table: string): any;
  rpc(name: string, args?: unknown): Promise<{ data: null; error: null }>;
  /** The rows themselves, for assertions and for reports. */
  tables: Tables;
}

export function createMemoryDb(): MemoryDb {
  const tables: Tables = {};
  return {
    tables,
    from: (table: string) => new Query(tables, table),
    rpc: async () => ({ data: null, error: null }),
  };
}
