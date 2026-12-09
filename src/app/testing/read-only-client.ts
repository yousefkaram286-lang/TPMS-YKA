/** Synthetic-only query client: no network transport and no mutable data API. */
export class ReadOnlyFixtureClient {
  constructor(private tables: Record<string, any[]>, private delayMs = 0, private failedTable = '') {}
  from(table: string): FixtureQuery {
    return new FixtureQuery(this.tables[table] ?? [], this.delayMs, table === this.failedTable);
  }
  rpc(): never { throw new Error('RPC is disabled in the isolated test application.'); }
}

class FixtureQuery {
  private rows: any[];
  constructor(rows: any[], private delayMs: number, private failed: boolean) {
    this.rows = structuredClone(rows);
  }
  select(): this { return this; }
  order(column: string, options?: { ascending?: boolean }): this {
    this.rows.sort((a, b) => String(a[column]).localeCompare(String(b[column])) * (options?.ascending === false ? -1 : 1));
    return this;
  }
  eq(column: string, value: unknown): this { this.rows = this.rows.filter(row => row[column] === value); return this; }
  single(): Promise<any> { return this.resolve(true); }
  insert(): never { throw new Error('Fixture client is read-only.'); }
  update(): never { throw new Error('Fixture client is read-only.'); }
  upsert(): never { throw new Error('Fixture client is read-only.'); }
  delete(): never { throw new Error('Fixture client is read-only.'); }
  then(resolve: (value: any) => void, reject: (error: unknown) => void): Promise<void> {
    return this.resolve().then(resolve, reject);
  }
  private async resolve(single = false): Promise<any> {
    if (this.delayMs) await new Promise(resolve => setTimeout(resolve, this.delayMs));
    return this.failed
      ? { data: null, error: { message: 'Synthetic permission failure', code: '42501' } }
      : { data: single ? this.rows[0] : this.rows, error: null };
  }
}
