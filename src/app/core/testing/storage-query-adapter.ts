
import { firstValueFrom } from 'rxjs';
import { StorageService } from '../services/storage.service';
import { STORE_NAMES } from '../constants/storage.constants';
const rename: Record<string,string> = {
  production_sessions: STORE_NAMES.PRODUCTION_SESSIONS,
  material_records: STORE_NAMES.MATERIAL_RECORDS,
  output_releases: STORE_NAMES.OUTPUT_RELEASES,
  productions: STORE_NAMES.PRODUCTIONS
};
const toDb = (row: any): any => row == null ? row : Object.fromEntries(Object.entries(row).map(([key,value]) =>
  [key.replace(/[A-Z]/g, c => '_' + c.toLowerCase()), value]));
const fromDb = (row: any): any => Object.fromEntries(Object.entries(row).map(([key,value]) =>
  [key.replace(/_([a-z])/g, (_match, c) => c.toUpperCase()), value]));

type RowPredicate = (row: any) => boolean;
type SortSpec = { column: string; ascending: boolean };

/** Split a PostgREST filter expression on commas that are not inside parentheses. */
function splitTopLevel(expression: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of expression) {
    if (char === '(') depth++;
    if (char === ')') depth--;
    if (char === ',' && depth === 0) { parts.push(current); current = ''; continue; }
    current += char;
  }
  if (current) parts.push(current);
  return parts;
}

/**
 * Turn one PostgREST filter term into a predicate over a db-shaped row.
 * Supports `col.op.value` and the nested `and(...)` / `or(...)` groups, which is
 * what the keyset filter uses (`date.lt.X,and(date.eq.X,id.gt.Y)`).
 * An unparseable term matches every row, so the fixture never silently hides data.
 */
export function parseFilterTerm(term: string): RowPredicate {
  const text = term.trim();
  if (text.startsWith('and(') && text.endsWith(')')) {
    const preds = splitTopLevel(text.slice(4, -1)).map(parseFilterTerm);
    return (row) => preds.every(p => p(row));
  }
  if (text.startsWith('or(') && text.endsWith(')')) {
    const preds = splitTopLevel(text.slice(3, -1)).map(parseFilterTerm);
    return (row) => preds.some(p => p(row));
  }
  const match = text.match(/^([A-Za-z0-9_]+)\.(eq|neq|lt|lte|gt|gte)\.(.*)$/s);
  if (!match) return () => true;
  const [, column, op, rawValue] = match;
  const expected = rawValue.replace(/^"(.*)"$/s, '$1');
  return (row) => {
    const actual = toDb(row)[column];
    // Fixtures only carry the columns their service maps. A bound on a column the
    // fixture does not carry (the snapshot's created_at, on a seed written before it)
    // must not empty the fixture, so the row is kept.
    if (actual == null) return true;
    // Fixtures are date/id strings and numbers; string comparison is exact for
    // ISO dates and stable for numeric ids.
    const a = String(actual);
    switch (op) {
      case 'eq': return a === expected;
      case 'neq': return a !== expected;
      case 'lt': return a < expected;
      case 'lte': return a <= expected;
      case 'gt': return a > expected;
      case 'gte': return a >= expected;
      default: return true;
    }
  };
}

export function storageQueryAdapter(storage: StorageService): any {
  return { from: (table: string) => {
    const store = rename[table] ?? table;
    let mode = 'select', payload: any, id: any, column = 'id';
    const predicates: RowPredicate[] = [];
    const sorts: SortSpec[] = [];
    let window: { from: number; to: number } | null = null;

    const query: any = {
      select: () => query,
      eq: (field: string, value: any) => { column = field; id = value; predicates.push(parseFilterTerm(`${field}.eq.${value}`)); return query; },
      neq: (field: string, value: any) => { predicates.push(parseFilterTerm(`${field}.neq.${value}`)); return query; },
      lt: (field: string, value: any) => { predicates.push(parseFilterTerm(`${field}.lt.${value}`)); return query; },
      lte: (field: string, value: any) => { predicates.push(parseFilterTerm(`${field}.lte.${value}`)); return query; },
      gt: (field: string, value: any) => { predicates.push(parseFilterTerm(`${field}.gt.${value}`)); return query; },
      gte: (field: string, value: any) => { predicates.push(parseFilterTerm(`${field}.gte.${value}`)); return query; },
      // The keyset paging asks for "rows after the cursor" with .or(); honour it,
      // otherwise the read loop never sees an empty page and never terminates.
      or: (expression: string) => { predicates.push(parseFilterTerm(`or(${expression})`)); return query; },
      insert: (value: any) => { mode = 'add'; payload = value; return query; },
      update: (value: any) => { mode = 'update'; payload = value; return query; },
      delete: () => { mode = 'delete'; return query; },
      // Chainable like the real PostgREST builder: services order by a date and then
      // by id, and page with .range(). The fixture applies both so a keyset read
      // terminates on the empty page the same way the real database does.
      order: (field: string, options?: { ascending?: boolean }) => {
        sorts.push({ column: field, ascending: options?.ascending !== false });
        return query;
      },
      range: (from: number, to: number) => { window = { from, to }; return query; },
      limit: (count: number) => { window = { from: 0, to: count - 1 }; return query; },
      single: () => execute(true),
      then: (resolve: any, reject: any) => execute(false).then(resolve, reject)
    };

    function shape(rows: any[]): any[] {
      let data = rows.filter(row => predicates.every(p => p(row)));
      if (sorts.length) {
        data = [...data].sort((left, right) => {
          for (const sort of sorts) {
            const a = String(toDb(left)[sort.column] ?? '');
            const b = String(toDb(right)[sort.column] ?? '');
            if (a !== b) return sort.ascending ? (a < b ? -1 : 1) : (a > b ? -1 : 1);
          }
          return 0;
        });
      }
      if (window) data = data.slice(window.from, window.to + 1);
      return data;
    }

    async function execute(single: boolean): Promise<any> {
      try {
        let data: any;
        if (mode === 'add') data = await firstValueFrom(storage.add(store, fromDb(payload)));
        else if (mode === 'update') data = await firstValueFrom(storage.update(store, fromDb(payload)));
        else if (mode === 'delete') data = await firstValueFrom(storage.delete(store, id));
        else if (id != null && column === 'id' && predicates.length === 1) data = await firstValueFrom(storage.getById(store, id));
        else {
          data = shape(await firstValueFrom(storage.getAll(store)));
          if (single) data = data[0];
        }
        if (mode === 'select' && single && data == null) return {data:null,error:{code:'PGRST116'}};
        return {data: Array.isArray(data) ? data.map(toDb) : toDb(data), error:null};
      } catch (error) {
        // Match PostgreSQL's unique-violation contract for the legacy in-memory collision fixture.
        if ((error as any)?.message?.includes('Key already exists')) {
          return {data:null,error:{code:'23505',message:'duplicate key value (synthetic fixture)'}};
        }
        return {data:null,error};
      }
    }
    return query;
  }};
}
