/**
 * Synthetic-only query client: no network transport.
 *
 * Read-only by default. With `writable` the same client accepts insert, update,
 * upsert and delete against its in-memory tables, so a browser run-through can
 * exercise a real save, a real edit and a real delete guard without a database.
 * Nothing persists past a page reload unless the flow reloads and re-reads the
 * same in-memory store, which is why the writable store lives on window for the
 * lifetime of the page only.
 */
export class ReadOnlyFixtureClient {
  private tables: Record<string, any[]>;
  constructor(tables: Record<string, any[]>, private delayMs = 0, private failedTable = '', private writable = false) {
    // A writable store survives a page reload in sessionStorage, so a run-through
    // can prove the app reads a saved record back from its backend after reload.
    // It is still synthetic: nothing leaves the browser tab.
    const key = 'tpms.fixture.store';
    if (writable && typeof sessionStorage !== 'undefined' && sessionStorage.getItem(key)) {
      this.tables = JSON.parse(sessionStorage.getItem(key)!);
    } else {
      this.tables = tables;
      if (writable && typeof sessionStorage !== 'undefined') sessionStorage.setItem(key, JSON.stringify(tables));
    }
  }
  private persist(): void {
    if (this.writable && typeof sessionStorage !== 'undefined') sessionStorage.setItem('tpms.fixture.store', JSON.stringify(this.tables));
  }
  from(table: string): FixtureQuery {
    return new FixtureQuery(this.tables, table, this.delayMs, table === this.failedTable, this.writable, () => this.persist());
  }
  rpc(): never { throw new Error('RPC is disabled in the isolated test application.'); }
}

/**
 * A write result that is both awaitable and chainable: the application calls
 * .insert(row).select().single(), so the returned object has to answer select,
 * single, maybeSingle, eq, order and limit as well as being a promise.
 */
class FixtureQuery {
  private rows: any[];
  private applied: Record<string, unknown> = {};
  private readonly sorts: { column: string; direction: number }[] = [];
  private page: [number, number] | undefined;
  private limitCount: number | null = null;
  constructor(private tables: Record<string, any[]>, private table: string, private delayMs: number, private failed: boolean, private writable: boolean, private persist: () => void = () => undefined) {
    this.rows = structuredClone(tables[table] ?? []);
  }
  select(): this { return this; }
  order(column: string, options?: { ascending?: boolean }): this {
    this.sorts.push({ column, direction: options?.ascending === false ? -1 : 1 });
    return this;
  }
  limit(count: number): this { this.limitCount = count; return this; }
  /** PostgREST-style page: the app reads every row in pages, so the fixture must slice too. */
  range(from: number, to: number): this { this.page = [from, to + 1]; return this; }
  eq(column: string, value: unknown): this { this.applied[column] = value; this.rows = this.rows.filter(row => row[column] === value); return this; }

  gte(column: string, value: string): this { this.rows = this.rows.filter(row => row[column] >= value); return this; }
  lte(column: string, value: string): this { this.rows = this.rows.filter(row => row[column] <= value); return this; }
  /** The period readers seek by date descending, then id ascending. */
  or(expression: string): this {
    const cursor = /^([a-z_]+)\.lt\.([^,]+),and\(\1\.eq\.\2,id\.gt\.([^)]+)\)$/.exec(expression);
    if (!cursor) throw new Error('Unsupported synthetic query expression');
    const [, column, date, id] = cursor;
    this.rows = this.rows.filter(row => row[column] < date || (row[column] === date && row.id > id));
    return this;
  }
  is(column: string, value: unknown): this { this.rows = this.rows.filter(row => row[column] === value); return this; }
  single(): Promise<any> { return this.resolve(true); }
  maybeSingle(): Promise<any> { return this.resolve(true); }
  insert(payload: any): any { this.refuseIfReadOnly(); return this.deferredWrite('insert', payload); }
  update(payload: any): any { this.refuseIfReadOnly(); return this.deferredWrite('update', payload); }
  upsert(payload: any): any { this.refuseIfReadOnly(); return this.deferredWrite('upsert', payload); }
  delete(): any { this.refuseIfReadOnly(); return this.deferredWrite('delete', null); }
  /**
   * A write runs only once the caller awaits it, so the filters it chains
   * afterwards (`.update(row).eq('id', id)`) are known when it runs.
   *
   * Writing eagerly lost those filters: an update ran against every row in the
   * table, which is how one edited release record rewrote all 29 rows and gave
   * them the same id. A real PostgREST update or delete without a filter is
   * refused, and so is this one.
   */
  private deferredWrite(kind: 'insert' | 'update' | 'upsert' | 'delete', payload: any): any {
    const filters: Record<string, unknown> = {};
    let started: Promise<any> | null = null;
    const run = (): Promise<any> => (started ??= this.write(kind, payload, filters));
    const first = (result: any) => ({ data: Array.isArray(result.data) ? (result.data[0] ?? null) : result.data, error: result.error });
    const wrap: any = {
      select: () => wrap,
      eq: (column: string, value: unknown) => { filters[column] = value; return wrap; },
      order: () => wrap,
      limit: () => wrap,
      range: () => wrap,
      single: () => run().then(first),
      maybeSingle: () => run().then(first),
      then: (resolve: any, reject: any) => run().then(resolve, reject),
      catch: (reject: any) => run().catch(reject)
    };
    return wrap;
  }
  /** Read-only refusal is thrown synchronously, so a caller cannot mistake a rejection for a no-op. */
  private refuseIfReadOnly(): void { if (!this.writable) throw new Error('Fixture client is read-only.'); }
  then(resolve: (value: any) => void, reject: (error: unknown) => void): Promise<void> {
    return this.resolve().then(resolve, reject);
  }
  private store(): any[] { return (this.tables[this.table] ??= []); }
  private async write(kind: 'insert' | 'update' | 'upsert' | 'delete', payload: any, filters: Record<string, unknown> = {}): Promise<any> {
    if (this.delayMs) await new Promise(resolve => setTimeout(resolve, this.delayMs));
    if (this.failed) return { data: null, error: { message: 'Synthetic permission failure', code: '42501' } };
    const store = this.store();
    const rows = Array.isArray(payload) ? payload : payload ? [payload] : [];
    if ((kind === 'update' || kind === 'delete') && Object.keys(filters).length === 0) {
      return { data: null, error: { message: 'A filtered update or delete is required', code: 'FIXTURE_UNFILTERED_WRITE' } };
    }
    if (kind === 'insert' || kind === 'upsert') {
      for (const row of rows) store.push(structuredClone(row));
      this.persist();
      return { data: structuredClone(rows), error: null };
    }
    const matches = (row: any) => Object.entries(filters).every(([column, value]) => row[column] === value);
    if (kind === 'update') {
      const updated: any[] = [];
      for (const row of store) if (matches(row)) { Object.assign(row, structuredClone(payload)); updated.push(structuredClone(row)); }
      this.persist();
      return { data: updated, error: null };
    }
    const kept = store.filter(row => !matches(row));
    const removed = store.length - kept.length;
    store.length = 0;
    store.push(...kept);
    this.persist();
    return { data: null, error: null, count: removed };
  }
  private async resolve(single = false): Promise<any> {
    if (this.delayMs) await new Promise(resolve => setTimeout(resolve, this.delayMs));
    if (this.failed) return { data: null, error: { message: 'Synthetic permission failure', code: '42501' } };
    let rows = this.rows.slice().sort((a, b) => {
      for (const { column, direction } of this.sorts) {
        const left = a[column], right = b[column];
        if (left != null && right != null && left !== right) return (left < right ? -1 : 1) * direction;
        if (left == null && right != null) return 1;
        if (left != null && right == null) return -1;
      }
      return 0;
    });
    if (this.page) rows = rows.slice(...this.page);
    if (this.limitCount !== null) rows = rows.slice(0, this.limitCount);
    return { data: single ? rows[0] : rows, error: null };
  }
}
