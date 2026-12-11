import { Injectable, inject } from '@angular/core';
import { DashboardRange } from '../models/dashboard-range';
import { fetchAllRows, withPage } from '../utils/fetch-all.util';
import { Observable, from, throwError } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { SupabaseService } from './supabase.service';
import { ProductionSession, DailyLineTimeEntry } from '../models/production-session.model';
import { ROW_PAGE_SIZE } from '../utils/fetch-all.util';
import { KeysetCursor, fetchKeysetRows, keysetFilter } from '../utils/keyset-paging.util';

@Injectable({
  providedIn: 'root'
})
export class ProductionSessionService {
  private supabaseService = inject(SupabaseService);
  private tableName = 'production_sessions';

  // Helper to map DB snake_case to frontend camelCase
  private mapToModel(row: any): ProductionSession {
    return {
      id: row.id,
      date: row.date,
      shiftId: row.shift_id,
      lineId: row.line_id,
      supervisor: row.supervisor,
      releasedOutput: row.released_output !== null ? row.released_output : undefined,
      overtime: row.overtime,
      overtimeHours: row.overtime_hours,
      dailyLineTime: (row.daily_line_time || []).map((lt: any) => ({
        lineId: lt.lineId,
        lineName: lt.lineName,
        overtimeHours: lt.overtimeHours,
        downtimeMinutes: lt.downtimeMinutes,
        downtimeReason: lt.downtimeReason,
        notes: lt.notes
      })),
      downtimeEvents: (row.downtime_events || []).map((ev: any) => ({
        durationMinutes: ev.durationMinutes,
        reason: ev.reason,
        notes: ev.notes
      })),
      notes: row.notes || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at !== null ? row.updated_at : undefined
    };
  }

  // Helper to map frontend camelCase to DB snake_case
  private mapToDb(session: ProductionSession): any {
    return {
      id: session.id,
      date: session.date,
      shift_id: session.shiftId,
      line_id: session.lineId,
      supervisor: session.supervisor,
      released_output: session.releasedOutput ?? null,
      overtime: session.overtime,
      overtime_hours: session.overtimeHours,
      daily_line_time: session.dailyLineTime, // JSONB structure stays the same for easy parsing
      downtime_events: session.downtimeEvents && session.downtimeEvents.length > 0 ? session.downtimeEvents : null,
      notes: session.notes,
      created_at: session.createdAt,
      updated_at: session.updatedAt ?? null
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

  getAll(range?: DashboardRange): Observable<ProductionSession[]> {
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

  getById(id: string): Observable<ProductionSession | undefined> {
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

  create(session: ProductionSession): Observable<ProductionSession> {
    const dbRecord = this.mapToDb(session);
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

  update(session: ProductionSession): Observable<ProductionSession> {
    const dbRecord = this.mapToDb(session);
    return from(
      this.supabaseService.client
        .from(this.tableName)
        .update(dbRecord)
        .eq('id', session.id)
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
}
