import { Injectable, inject } from '@angular/core';
import { DashboardRange } from '../models/dashboard-range';
import { fetchAllRows, withPage } from '../utils/fetch-all.util';
import { Observable, of, from, throwError, forkJoin } from 'rxjs';
import { map, switchMap, catchError } from 'rxjs/operators';
import { SupabaseService } from './supabase.service';
import { ProductService } from './product.service';
import { LineService } from './line.service';
import { ShiftService } from './shift.service';
import { MaterialService } from './material.service';
import { resolveDuplicateKeyError } from '../utils/supabase-error.util';
import { MaterialRecord, MaterialTransactionItem } from '../models/material-record.model';
import { ROW_PAGE_SIZE } from '../utils/fetch-all.util';
import { KeysetCursor, fetchKeysetRows, keysetFilter } from '../utils/keyset-paging.util';

@Injectable({
  providedIn: 'root'
})
export class MaterialsService {
  private supabaseService = inject(SupabaseService);
  private productService = inject(ProductService);
  private lineService    = inject(LineService);
  private shiftService   = inject(ShiftService);
  private materialService = inject(MaterialService);
  private tableName = 'material_records';

  // Helper to map DB snake_case to frontend camelCase
  private mapToModel(row: any): MaterialRecord {
    return {
      id: row.id,
      date: row.date,
      lineId: row.line_id,
      shiftId: row.shift_id !== null ? row.shift_id : undefined,
      productId: row.product_id !== null ? row.product_id : undefined,
      mixCount: row.mix_count,
      materials: row.materials || [],
      totalCost: row.total_cost,
      operator: row.operator !== null ? row.operator : undefined,
      notes: row.notes !== null ? row.notes : undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at !== null ? row.updated_at : undefined
    };
  }

  // Helper to map frontend camelCase to DB snake_case
  private mapToDb(record: MaterialRecord): any {
    return {
      id: record.id,
      date: record.date,
      line_id: record.lineId,
      shift_id: record.shiftId ?? null,
      product_id: record.productId ?? null,
      mix_count: record.mixCount,
      materials: record.materials, // JSONB structure stays the same
      total_cost: record.totalCost,
      operator: record.operator ?? null,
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

  getAll(range?: DashboardRange): Observable<MaterialRecord[]> {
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
        if (range) query = query.gte('date', range.startDate).lte('date', range.endDate);
        // Rows written after the read started are out of this snapshot, even when they
        // sort behind the cursor.
        if (bound) query = query.lte('created_at', bound);
        if (after) query = query.or(keysetFilter('date', after));
        return query
          .order('date', { ascending: false })
          .order('id', { ascending: true })
          .range(0, ROW_PAGE_SIZE - 1);
      };
      return fetchKeysetRows<any>(page, 'date', (row: any) => ({ date: String(row.date), id: String(row.id) }), watermark);
    })()).pipe(
      map((rows: any[]) => rows.map((row: any) => this.mapToModel(row))),
      catchError(err => throwError(() => err))
    );
  }

  getById(id: string): Observable<MaterialRecord | undefined> {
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

  create(record: MaterialRecord): Observable<MaterialRecord> {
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

  update(record: MaterialRecord): Observable<MaterialRecord> {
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

  createIdempotent(record: MaterialRecord): Observable<MaterialRecord> {
    if (!record.id) {
      return throwError(() => new Error('Submission id is required'));
    }

    return this.getById(record.id).pipe(
      switchMap(existing => {
        if (existing) {
          return of(existing);
        }

        const requiredError = this.validateRequiredFields(record);
        if (requiredError) {
          return throwError(() => requiredError);
        }

        return this.validateMasterReferences(record).pipe(
          switchMap(() => this.create(record)),
          // Unique violation (23505) means a concurrent submission won the race.
          catchError(err => resolveDuplicateKeyError(err, id => this.getById(id), record.id))
        );
      }),
      catchError(err => resolveDuplicateKeyError(err, id => this.getById(id), record.id))
    );
  }

  calculateDailyTotal(perMixActual: number, mixCount: number): number {
    return perMixActual * mixCount;
  }

  calculateTheoretical(perMixStandard: number, mixCount: number): number {
    return perMixStandard * mixCount;
  }

  calculateVariance(actual: number, theoretical: number): number {
    return actual - theoretical;
  }

  calculateTotalCost(materialCosts: number[]): number {
    return materialCosts.reduce((sum, cost) => sum + (cost || 0), 0);
  }

  calculateMaterialCost(actual: number, unitCost: number): number {
    return actual * unitCost;
  }

  private validateRequiredFields(record: MaterialRecord): Error | null {
    if (!record.date) {
      return new Error('Date is required');
    }
    if (!record.lineId) {
      return new Error('Line is required');
    }
    if (record.mixCount == null || !(record.mixCount > 0)) {
      return new Error('Mix count must be greater than zero');
    }
    if (!record.materials || record.materials.length === 0) {
      return new Error('At least one material item is required');
    }

    for (let i = 0; i < record.materials.length; i++) {
      const item = record.materials[i];
      if (!item.materialName || !item.materialName.trim()) {
        return new Error(`Material name is required on item ${i + 1}`);
      }
      // F3: an unentered quantity is a valid state, not a validation error. It is
      // stored as null and every reader treats it as "not recorded". A value that
      // is present must still be a real, non-negative number.
      if (item.perMixActual !== null && item.perMixActual !== undefined) {
        if (!Number.isFinite(item.perMixActual)) {
          return new Error(`Actual per mix is not a number for ${item.materialName || item.materialId}`);
        }
        if (item.perMixActual < 0) {
          return new Error(`Actual per mix cannot be negative for ${item.materialName || item.materialId}`);
        }
      }
    }
    return null;
  }

  private validateMasterReferences(record: MaterialRecord): Observable<void> {
    const checks: Observable<unknown>[] = [
      this.lineService.getById(record.lineId).pipe(map(l => {
        if (!l) throw new Error(`Line not found: ${record.lineId}`);
      }))
    ];

    if (record.shiftId) {
      checks.push(this.shiftService.getById(record.shiftId).pipe(map(s => {
        if (!s) throw new Error(`Shift not found: ${record.shiftId}`);
      })));
    }

    if (record.productId) {
      checks.push(this.productService.getById(record.productId).pipe(map(p => {
        if (!p) throw new Error(`Product not found: ${record.productId}`);
      })));
    }

    record.materials.forEach(item => {
      if (item.materialId) {
        checks.push(this.materialService.getById(item.materialId).pipe(map(m => {
          if (!m) throw new Error(`Material not found: ${item.materialId}`);
        })));
      }
    });

    return forkJoin(checks).pipe(map(() => void 0));
  }
}