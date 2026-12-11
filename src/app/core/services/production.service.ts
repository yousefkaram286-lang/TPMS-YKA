import { Injectable, inject } from '@angular/core';
import { DashboardRange } from '../models/dashboard-range';
import { ROW_PAGE_SIZE } from '../utils/fetch-all.util';
import { KeysetCursor, fetchKeysetRows, keysetFilter } from '../utils/keyset-paging.util';
import { Observable, from, throwError } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { SupabaseService } from './supabase.service';
import { Production } from '../models/production.model';
import { ProductionUtil } from '../utils/production.util';
import { TrolleyUtil, PRESSES_PER_TROLLEY, TROLLEY_STEP } from '../utils/trolley.util';

export interface ProductionRecordInput {
  id: string;
  sessionId?: string;
  date: string;
  shiftId?: string;
  lineId: string;
  productId: string;
  supervisor?: string;
  piecesPerPress: number | undefined;
  presses: number;
  /**
   * Trolley input (Line 1 / Line 2 only). When supplied, Presses is
   * DERIVED as trolleyCount x 14 and the caller-supplied `presses` is
   * ignored. Accepts decimals (30.5) and is never rounded.
   * Omit for every line that still receives direct Presses input.
   */
  trolleyCount?: number | null;
  machineId?: string;
  createdAt: string;
}

@Injectable({
  providedIn: 'root'
})
export class ProductionService {
  private supabaseService = inject(SupabaseService);
  private tableName = 'productions';

  // Helper to map DB snake_case to frontend camelCase
  private mapToModel(row: any): Production {
    return {
      id: row.id,
      sessionId: row.session_id !== null ? row.session_id : undefined,
      date: row.date,
      shiftId: row.shift_id,
      lineId: row.line_id,
      machineId: row.machine_id !== null ? row.machine_id : undefined,
      supervisor: row.supervisor,
      productId: row.product_id,
      piecesPerPress: row.pieces_per_press,
      presses: row.presses,
      produced: row.produced,
      // Historical integrity: a missing trolley count stays missing.
      // It is NEVER back-derived from presses.
      trolleyCount: row.trolley_count !== null && row.trolley_count !== undefined
        ? Number(row.trolley_count)
        : undefined,
      pressesPerTrolley: row.presses_per_trolley !== null && row.presses_per_trolley !== undefined
        ? Number(row.presses_per_trolley)
        : undefined,
      releasedOutput: row.released_output !== null ? row.released_output : undefined,
      output: row.output !== null ? row.output : undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at !== null ? row.updated_at : undefined
    };
  }

  // Helper to map frontend camelCase to DB snake_case
  private mapToDb(production: Production): any {
    return {
      id: production.id,
      session_id: production.sessionId ?? null,
      date: production.date,
      shift_id: production.shiftId,
      line_id: production.lineId,
      machine_id: production.machineId ?? null,
      supervisor: production.supervisor,
      product_id: production.productId,
      pieces_per_press: production.piecesPerPress,
      presses: production.presses,
      produced: production.produced,
      // null (not 0) when absent, so a record that was never entered in
      // trolleys is never re-written as "0 trolleys" on a later save.
      trolley_count: production.trolleyCount ?? null,
      presses_per_trolley: production.pressesPerTrolley ?? null,
      released_output: production.releasedOutput ?? null,
      output: production.output ?? null,
      created_at: production.createdAt,
      updated_at: production.updatedAt ?? null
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

  getAll(range?: DashboardRange): Observable<Production[]> {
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

  getById(id: string): Observable<Production | undefined> {
    return from(
      this.supabaseService.client
        .from(this.tableName)
        .select('*')
        .eq('id', id)
        .single()
    ).pipe(
      map(({ data, error }) => {
        if (error) {
          if (error.code === 'PGRST116') return undefined;
          throw error;
        }
        return data ? this.mapToModel(data) : undefined;
      }),
      catchError(err => throwError(() => err))
    );
  }

  create(production: Production): Observable<Production> {
    const dbRecord = this.mapToDb(production);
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

  update(production: Production): Observable<Production> {
    const dbRecord = this.mapToDb(production);
    return from(
      this.supabaseService.client
        .from(this.tableName)
        .update(dbRecord)
        .eq('id', production.id)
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

  getBySessionId(sessionId: string): Observable<Production[]> {
    return from(
      this.supabaseService.client
        .from(this.tableName)
        .select('*')
        .eq('session_id', sessionId)
    ).pipe(
      map(({ data, error }) => {
        if (error) throw error;
        return (data || []).map(row => this.mapToModel(row));
      }),
      catchError(err => throwError(() => err))
    );
  }

  /**
   * Calculates the total produced items.
   * Formula: Produced = Pieces Per Press × Presses
   */
  calculateProduced(piecesPerPress: number, presses: number): number {
    return ProductionUtil.calculateProduced(piecesPerPress, presses);
  }

  /**
   * Builds a Production record with a PiecesPerPress snapshot taken at entry time.
   * ProducedQuantity is ALWAYS system-calculated from NumberOfPresses × PiecesPerPress;
   * any manually supplied produced value is ignored.
   *
   * TROLLEY INPUT (Line 1 / Line 2): when `trolleyCount` is a multiple of
   * 0.5 Trolley and >= 0, Presses is derived as trolleyCount × 14 and the fixed
   * 14 is snapshotted into `pressesPerTrolley`. The 0.5 increment is what
   * guarantees a whole number of Presses (0.5 × 14 = 7). Any caller-supplied
   * `presses` is then ignored. A trolley count of 0 is a legitimate
   * zero-production session and is accepted. When no trolley count is given,
   * the record is built exactly as before from direct Presses input.
   *
   * Produced stays unconstrained: PiecesPerPress may be fractional.
   *
   * @throws Error when the trolley count is negative/non-numeric, is not a
   *         multiple of 0.5, presses is negative, or PiecesPerPress is not
   *         configured.
   */
  createProductionRecord(input: ProductionRecordInput): Production {
    const usesTrolleys = input.trolleyCount !== null && input.trolleyCount !== undefined;

    if (usesTrolleys && !TrolleyUtil.isTrolleyLine(input.lineId)) {
      throw new Error('Trolley input is only valid for Line 1 and Line 2.');
    }

    // Trolley Count may be zero (a line stopped for the whole operational day
    // is a valid, savable zero-production session) but must sit on a 0.5
    // increment, which is what guarantees whole Presses. A value off the step
    // is rejected outright — never floored, ceiled, rounded, or snapped to the
    // nearest increment.
    if (usesTrolleys
        && TrolleyUtil.isNumericTrolleyCount(input.trolleyCount)
        && !TrolleyUtil.isOnStep(input.trolleyCount)) {
      throw new Error(
        `Trolley count ${input.trolleyCount} is not a multiple of ${TROLLEY_STEP}. `
        + `Enter the trolley count in increments of ${TROLLEY_STEP} (for example 30 or 30.5).`
      );
    }

    if (usesTrolleys && !TrolleyUtil.isValidTrolleyCount(input.trolleyCount)) {
      throw new Error('Trolley count must be a number greater than or equal to zero.');
    }

    // Trolley-derived Presses are always whole here (validated above), e.g.
    // 30.5 trolleys = 427 presses. isValidPressCount accepts any finite >= 0.
    const presses = usesTrolleys
      ? TrolleyUtil.calculatePresses(input.trolleyCount)
      : input.presses;

    if (!ProductionUtil.isValidPressCount(presses)) {
      throw new Error('Negative press count is not allowed.');
    }

    if (!ProductionUtil.isConfigured(input.piecesPerPress)) {
      throw new Error('PiecesPerPress is not configured for this product.');
    }

    const piecesPerPress = input.piecesPerPress as number;
    // The trolley path preserves the full fractional product. The existing
    // manual-Presses calculation stays unchanged for all other records.
    const produced = usesTrolleys
      ? presses * piecesPerPress
      : this.calculateProduced(piecesPerPress, presses);

    const record: Production = {
      id: input.id,
      sessionId: input.sessionId,
      date: input.date,
      shiftId: input.shiftId ?? '',
      lineId: input.lineId,
      productId: input.productId,
      supervisor: input.supervisor ?? '',
      piecesPerPress,
      presses,
      produced,
      createdAt: input.createdAt,
    };

    if (usesTrolleys) {
      record.trolleyCount = input.trolleyCount as number;
      record.pressesPerTrolley = PRESSES_PER_TROLLEY;
    }

    if (input.machineId) record.machineId = input.machineId;

    return record;
  }
}
