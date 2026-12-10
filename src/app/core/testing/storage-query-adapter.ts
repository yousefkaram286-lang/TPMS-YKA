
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
export function storageQueryAdapter(storage: StorageService): any {
  return { from: (table: string) => {
    const store = rename[table] ?? table;
    let mode = 'select', payload: any, id: any, column = 'id';
    const query: any = {
      select: () => query,
      eq: (field: string, value: any) => { column = field; id = value; return query; },
      insert: (value: any) => { mode = 'add'; payload = value; return query; },
      update: (value: any) => { mode = 'update'; payload = value; return query; },
      delete: () => { mode = 'delete'; return query; },
      // Chainable like the real PostgREST builder: the services now order by a
      // date and then by id, so a second .order() must work. Pagination is
      // accepted and ignored here; these fixtures hold a handful of rows.
      order: () => chainable(),
      range: () => chainable(),
      limit: () => chainable(),
      single: () => execute(true),
      then: (resolve: any, reject: any) => execute(false).then(resolve, reject)
    };
    const chainable = (): any => ({
      order: () => chainable(),
      range: () => chainable(),
      limit: () => chainable(),
      single: () => execute(true),
      then: (resolve: any, reject: any) => execute(false).then(resolve, reject)
    });
    async function execute(single: boolean): Promise<any> {
      try {
        let data: any;
        if (mode === 'add') data = await firstValueFrom(storage.add(store, fromDb(payload)));
        else if (mode === 'update') data = await firstValueFrom(storage.update(store, fromDb(payload)));
        else if (mode === 'delete') data = await firstValueFrom(storage.delete(store, id));
        else if (id != null && column === 'id') data = await firstValueFrom(storage.getById(store, id));
        else {
          data = await firstValueFrom(storage.getAll(store));
          if (id != null) data = data.filter((row: any) => toDb(row)[column] === id);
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
