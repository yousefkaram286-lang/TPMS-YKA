import { Injectable, inject } from '@angular/core';
import { DashboardRange } from '../models/dashboard-range';
import { fetchAllRows, withPage } from '../utils/fetch-all.util';
import { Observable, of, from, throwError, forkJoin } from 'rxjs';
import { map, switchMap, catchError } from 'rxjs/operators';
import { SupabaseService } from './supabase.service';
import { ProductService } from './product.service';
import { LineService } from './line.service';
import { resolveDuplicateKeyError } from '../utils/supabase-error.util';
import { OutputRelease } from '../models/output-release.model';
import { ROW_PAGE_SIZE } from '../utils/fetch-all.util';
import { KeysetCursor, fetchKeysetRows, keysetFilter } from '../utils/keyset-paging.util';

export interface OutputReleaseInput {
  releaseDate: string;
  lineId: string;
  productId: string;
  releasedQuantity: number;
  notes?: string;
  transactionId: string;
}

@Injectable({
  providedIn: 'root'
})
export class OutputReleaseService {
  private supabaseService = inject(SupabaseService);
  private productService = inject(ProductService);
  private lineService    = inject(LineService);
  private tableName = 'output_releases';

  // Helper to map DB snake_case to frontend camelCase
  private mapToModel(row: any): OutputRelease {
    return {
      id: row.id,
      releaseDate: row.release_date,
      lineId: row.line_id !== null ? row.line_id : undefined,
      productId: row.product_id !== null ? row.product_id : undefined,
      releasedQuantity: row.released_quantity,
      dataSource: row.data_source,
      legacySessionId: row.legacy_session_id !== null ? row.legacy_session_id : undefined,
      notes: row.notes !== null ? row.notes : undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at !== null ? row.updated_at : undefined
    };
  }

  // Helper to map frontend camelCase to DB snake_case
  private mapToDb(record: OutputRelease): any {
    return {
      id: record.id,
      release_date: record.releaseDate,
      line_id: record.lineId ?? null,
      product_id: record.productId ?? null,
      released_quantity: record.releasedQuantity,
      data_source: record.dataSource,
      legacy_session_id: record.legacySessionId ?? null,
      notes: record.notes ?? null,
      created_at: record.createdAt,
      updated_at: record.updatedAt ?? null
    };
  }

  /** The newest created_at that exists right now: the bound a paged read is held to. */
  private async newestCreatedAt(): Promise<string | null> {
    const { data, error } = await this.supabaseService.client
      .from(this.tableName)
      .select('created_at')
      .order('created_at', { ascending: false })
      .limit(1);
    if (error) throw error;
    const rows = (data ?? []) as { created_at?: string }[];
    return rows[0]?.created_at ?? null;
  }

  getAll(range?: DashboardRange): Observable<OutputRelease[]> {
    // Range-filtered in the database and read by seeking, so a capped response can
    // never become a wrong total and an insert during the read cannot shift the
    // window (see keyset-paging.util.ts). The order is the date column descending,
    // then id ascending: unique, which is what makes the cursor exact.
    // The bound is the newest created_at that exists now, asked BEFORE the first page.
    // Taking it from the first page would be wrong: a correction entered recently against
    // an older operational date has a newer created_at than anything on page 1, and the
    // read would drop a row that existed when it started (see keyset-paging.util.ts).
    return from((async () => {
      const watermark = await this.newestCreatedAt();
      const page = (after: KeysetCursor | null, bound: string | null) => {
        let query = this.supabaseService.client.from(this.tableName).select('*');
        if (range) query = query.gte('release_date', range.startDate).lte('release_date', range.endDate);
        // Rows written after the read started are out of this snapshot, even when they
        // sort behind the cursor.
        if (bound) query = query.lte('created_at', bound);
        if (after) query = query.or(keysetFilter('release_date', after));
        return query
          .order('release_date', { ascending: false })
          .order('id', { ascending: true })
          .range(0, ROW_PAGE_SIZE - 1);
      };
      return fetchKeysetRows<any>(page, 'release_date', (row: any) => ({ date: String(row.release_date), id: String(row.id) }), watermark);
    })()).pipe(
      map((rows: any[]) => rows.map((row: any) => this.mapToModel(row))),
      catchError(err => throwError(() => err))
    );
  }

  getById(id: string): Observable<OutputRelease | undefined> {
    return from(
      this.supabaseService.client
        .from(this.tableName)
        .select('*')
        .eq('id', id)
        .single()
    ).pipe(
      map(({ data, error }) => {
        if (error) {
          if (error.code === 'PGRST116') return undefined; // Record not found
          throw error;
        }
        return data ? this.mapToModel(data) : undefined;
      }),
      catchError(err => throwError(() => err))
    );
  }

  create(record: OutputRelease): Observable<OutputRelease> {
    const dbRecord = this.mapToDb(record);
    return from(
      this.supabaseService.client
        .from(this.tableName)
        .insert(dbRecord)
        .select()
        .single()
    ).pipe(
      map(({ data, error }) => {
        if (error) throw error;
        return this.mapToModel(data);
      }),
      catchError(err => throwError(() => err))
    );
  }

  update(record: OutputRelease): Observable<OutputRelease> {
    const dbRecord = this.mapToDb(record);
    return from(
      this.supabaseService.client
        .from(this.tableName)
        .update(dbRecord)
        .eq('id', record.id)
        .select()
        .single()
    ).pipe(
      map(({ data, error }) => {
        if (error) throw error;
        return this.mapToModel(data);
      }),
      catchError(err => throwError(() => err))
    );
  }

  delete(id: string): Observable<void> {
    return from(
      this.supabaseService.client
        .from(this.tableName)
        .delete()
        .eq('id', id)
    ).pipe(
      map(({ error }) => {
        if (error) throw error;
      }),
      catchError(err => throwError(() => err))
    );
  }

  createIdempotent(input: OutputReleaseInput): Observable<OutputRelease> {
    if (!input.transactionId) {
      return throwError(() => new Error('Submission id is required'));
    }

    const deterministicId = `output_sub_${input.transactionId}`;

    return this.getById(deterministicId).pipe(
      switchMap(existing => {
        if (existing) {
          return of(existing);
        }

        const requiredError = this.validateRequiredFields(input);
        if (requiredError) {
          return throwError(() => requiredError);
        }

        return forkJoin({
          line: this.lineService.getById(input.lineId),
          product: this.productService.getById(input.productId)
        }).pipe(
          switchMap(({ line, product }) => {
            if (!product) {
              return throwError(() => new Error(`Product not found: ${input.productId}`));
            }
            if (!line) {
              return throwError(() => new Error(`Line not found: ${input.lineId}`));
            }

            const record: OutputRelease = {
              id: deterministicId,
              releaseDate: input.releaseDate,
              lineId: input.lineId,
              productId: input.productId,
              releasedQuantity: input.releasedQuantity,
              notes: input.notes,
              dataSource: 'MANUAL_ENTRY',
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            };

            // Using create to insert the mapped DB record via Supabase
            return this.create(record);
          })
        );
      }),
      catchError(err => {
        // Unique violation (23505) means a concurrent submission won the race.
        // The winner already persisted this submission; fetch and return it.
        return resolveDuplicateKeyError(err, id => this.getById(id), deterministicId);
      })
    );
  }

  private validateRequiredFields(input: OutputReleaseInput): Error | null {
    if (!input.releaseDate) {
      return new Error('Release date is required');
    }
    if (input.releasedQuantity == null || !(input.releasedQuantity > 0)) {
      return new Error('Released quantity must be greater than zero');
    }
    if (!input.lineId) {
      return new Error('Line is required for a manual output release');
    }
    if (!input.productId) {
      return new Error('Product is required for a manual output release');
    }
    return null;
  }
}