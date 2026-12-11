import { Injectable, inject } from '@angular/core';
import { DashboardRange } from '../models/dashboard-range';
import { fetchAllRows, withPage } from '../utils/fetch-all.util';
import { Observable, of, from, throwError, forkJoin } from 'rxjs';
import { map, switchMap, catchError } from 'rxjs/operators';
import { SupabaseService } from './supabase.service';
import { ProductService } from './product.service';
import { LineService } from './line.service';
import { resolveDuplicateKeyError } from '../utils/supabase-error.util';
import { QualityTest } from '../models/quality-test.model';
import { ROW_PAGE_SIZE } from '../utils/fetch-all.util';
import { KeysetCursor, fetchKeysetRows, keysetFilter } from '../utils/keyset-paging.util';
import { QualityCalculationUtil } from '../utils/quality-calculation.util';
import { MasterDataUtil } from '../utils/master-data.util';

@Injectable({
  providedIn: 'root'
})
export class QualityService {
  private supabaseService = inject(SupabaseService);
  private productService = inject(ProductService);
  private lineService = inject(LineService);
  private tableName = 'quality_tests';

  // Helper to map DB snake_case to frontend camelCase
  private mapToModel(row: any): QualityTest {
    return {
      id: row.id,
      date: row.date,
      productId: row.product_id,
      productName: row.product_name,
      lineId: row.line_id !== null ? row.line_id : undefined,
      lineName: row.line_name !== null ? row.line_name : undefined,
      testDate: row.test_date,
      productAreaSnapshot: row.product_area_snapshot !== null ? row.product_area_snapshot : undefined,
      compressionStandardSnapshot: row.compression_standard_snapshot !== null ? row.compression_standard_snapshot : undefined,
      standardHeightSnapshot: row.standard_height_snapshot !== null ? row.standard_height_snapshot : undefined,
      standardWeightSnapshot: row.standard_weight_snapshot !== null ? row.standard_weight_snapshot : undefined,
      productionRecordId: row.production_record_id !== null ? row.production_record_id : undefined,
      productionDate: row.production_date !== null ? row.production_date : undefined,
      notes: row.notes !== null ? row.notes : undefined,
      submissionId: row.submission_id !== null ? row.submission_id : undefined,
      samples: row.samples !== null ? row.samples : undefined,
      strength: row.strength !== null ? row.strength : undefined,
      standardStrength: row.standard_strength !== null ? row.standard_strength : undefined,
      load: row.load !== null ? row.load : undefined,
      compression: row.compression !== null ? row.compression : undefined,
      sample: row.sample !== null ? row.sample : undefined,
      result: row.result !== null ? row.result : undefined,
      decisionSource: row.decision_source !== null ? row.decision_source : undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at !== null ? row.updated_at : undefined
    };
  }

  // Helper to map frontend camelCase to DB snake_case
  private mapToDb(record: QualityTest): any {
    return {
      id: record.id,
      date: record.date,
      product_id: record.productId,
      product_name: record.productName,
      line_id: record.lineId ?? null,
      line_name: record.lineName ?? null,
      test_date: record.testDate,
      product_area_snapshot: record.productAreaSnapshot ?? null,
      compression_standard_snapshot: record.compressionStandardSnapshot ?? null,
      standard_height_snapshot: record.standardHeightSnapshot ?? null,
      standard_weight_snapshot: record.standardWeightSnapshot ?? null,
      production_record_id: record.productionRecordId ?? null,
      production_date: record.productionDate ?? null,
      notes: record.notes ?? null,
      submission_id: record.submissionId ?? null,
      samples: record.samples ?? null,
      strength: record.strength ?? null,
      standard_strength: record.standardStrength ?? null,
      load: record.load ?? null,
      compression: record.compression ?? null,
      sample: record.sample ?? null,
      result: record.result ?? null,
      decision_source: record.decisionSource ?? null,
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

  getAll(range?: DashboardRange): Observable<QualityTest[]> {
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
        if (range) query = query.gte('test_date', range.startDate).lte('test_date', range.endDate);
        // Rows written after the read started are out of this snapshot, even when they
        // sort behind the cursor.
        if (bound) query = query.lte('created_at', bound);
        if (after) query = query.or(keysetFilter('test_date', after));
        return query
          .order('test_date', { ascending: false })
          .order('id', { ascending: true })
          .range(0, ROW_PAGE_SIZE - 1);
      };
      return fetchKeysetRows<any>(page, 'test_date', (row: any) => ({ date: String(row.test_date), id: String(row.id) }), watermark);
    })()).pipe(
      map((rows: any[]) => rows.map((row: any) => this.mapToModel(row))),
      catchError(err => throwError(() => err))
    );
  }

  getById(id: string): Observable<QualityTest | undefined> {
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

  create(record: QualityTest): Observable<QualityTest> {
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

  update(record: QualityTest): Observable<QualityTest> {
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

  createIdempotent(record: QualityTest): Observable<QualityTest> {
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
          catchError(err => resolveDuplicateKeyError(err, id => this.getById(id), record.id))
        );
      }),
      catchError(err => resolveDuplicateKeyError(err, id => this.getById(id), record.id))
    );
  }

  private validateRequiredFields(record: QualityTest): Error | null {
    if (!record.testDate) {
      return new Error('Test Date is required');
    }
    if (!record.lineId) {
      return new Error('Line is required');
    }
    if (!record.productId) {
      return new Error('Product is required');
    }
    if (!record.samples || record.samples.length !== 3) {
      return new Error('Exactly 3 samples are required');
    }
    for (let i = 0; i < record.samples.length; i++) {
      const sample = record.samples[i];
      const label = `Sample ${sample.sampleNumber || i + 1}`;
      if (!Number.isFinite(sample.actualHeight) || !(sample.actualHeight > 0)) {
        return new Error(`${label} Actual Height must be greater than zero`);
      }
      if (!Number.isFinite(sample.actualWeight) || !(sample.actualWeight > 0)) {
        return new Error(`${label} Actual Weight must be greater than zero`);
      }
      if (!Number.isFinite(sample.load) || !(sample.load > 0)) {
        return new Error(`${label} Load must be greater than zero`);
      }
      if (!Number.isFinite(sample.compression) || sample.compressionResult !== 'PASS' && sample.compressionResult !== 'FAIL') {
        return new Error(`${label} Compression result could not be calculated`);
      }
    }
    if (!MasterDataUtil.isConfiguredPositive(record.productAreaSnapshot)) {
      return new Error('Product Area is not configured for this product — Compression cannot be calculated');
    }
    if (!MasterDataUtil.isConfiguredPositive(record.compressionStandardSnapshot)) {
      return new Error('Compression Standard is not configured for this product');
    }
    return null;
  }

  private validateMasterReferences(record: QualityTest): Observable<void> {
    const lineId = record.lineId as string;
    const productId = record.productId as string;
    const checks: Observable<unknown>[] = [
      this.lineService.getById(lineId).pipe(map(l => {
        if (!l) throw new Error(`Line not found: ${lineId}`);
      })),
      this.productService.getById(productId).pipe(map(p => {
        if (!p) throw new Error(`Product not found: ${productId}`);
      }))
    ];

    return forkJoin(checks).pipe(map(() => void 0));
  }

  calculateCompression(load: number, productArea: number | undefined | null): number | undefined {
    return QualityCalculationUtil.calculateCompression(load, productArea);
  }
}