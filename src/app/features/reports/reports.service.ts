// ============================================================
// TPMS — Reports Center service
// Loads the operational data once and aggregates it per report
// kind. Missing prices and missing quantities are reported as
// missing, never as zero.
// ============================================================

import { Injectable, inject } from '@angular/core';
import { DashboardRange } from '../../core/models/dashboard-range';
import { Observable, forkJoin, map } from 'rxjs';
import { ProductionService } from '../../core/services/production.service';
import { ProductionSessionService } from '../../core/services/production-session.service';
import { MaterialsService } from '../../core/services/materials.service';
import { QualityService } from '../../core/services/quality.service';
import { OutputReleaseService } from '../../core/services/output-release.service';
import { LineService } from '../../core/services/line.service';
import { ProductService } from '../../core/services/product.service';
import { UnitCostService } from '../../core/services/unit-cost.service';
import { EfficiencyUtil } from '../../core/utils/efficiency.util';
import { MaterialPresentationUtil } from '../../core/utils/material-presentation.util';
import { Production } from '../../core/models/production.model';
import { ProductionSession } from '../../core/models/production-session.model';
import { MaterialRecord } from '../../core/models/material-record.model';
import { QualityTest } from '../../core/models/quality-test.model';
import { OutputRelease } from '../../core/models/output-release.model';
import { Line } from '../../core/models/line.model';
import { Product } from '../../core/models/product.model';
import { UnitCost } from '../../core/models/unit-cost.model';
import { ReportFilters, ReportKind, ReportResult, ReportRow } from './reports.model';

export interface ReportSourceData {
  productions: Production[];
  sessions: ProductionSession[];
  materials: MaterialRecord[];
  tests: QualityTest[];
  releases: OutputRelease[];
  lines: Line[];
  products: Product[];
  costs: UnitCost[];
}

@Injectable({ providedIn: 'root' })
export class ReportsService {
  private productionService = inject(ProductionService);
  private sessionService = inject(ProductionSessionService);
  private materialsService = inject(MaterialsService);
  private qualityService = inject(QualityService);
  private releaseService = inject(OutputReleaseService);
  private lineService = inject(LineService);
  private productService = inject(ProductService);
  private unitCostService = inject(UnitCostService);

  /**
   * Everything the reports need, for ONE period.
   *
   * The five period tables are filtered in the database and read in pages, so a
   * report no longer pulls the factory's whole history to print one month of it,
   * and a capped response cannot quietly shorten the totals. The report's own
   * range filter is unchanged and still applied to these rows, so every figure is
   * computed from the same rows by the same code as before.
   */
  loadSource(range?: DashboardRange): Observable<ReportSourceData> {
    return forkJoin({
      productions: this.productionService.getAll(range),
      sessions: this.sessionService.getAll(range),
      materials: this.materialsService.getAll(range),
      tests: this.qualityService.getAll(range),
      releases: this.releaseService.getAll(range),
      lines: this.lineService.getAll(),
      products: this.productService.getAll(),
      costs: this.unitCostService.getAll(),
    });
  }

  build(kind: ReportKind, filters: ReportFilters): Observable<ReportResult> {
    const range: DashboardRange = { startDate: filters.from, endDate: filters.to };
    return this.loadSource(range).pipe(map((data) => buildReport(kind, filters, data)));
  }
}

function inRange(date: string | undefined, filters: ReportFilters): boolean {
  if (!date) return false;
  return date >= filters.from && date <= filters.to;
}

function lineMatches(lineId: string | undefined, filters: ReportFilters): boolean {
  return !filters.lineId || lineId === filters.lineId;
}

function productMatches(productId: string | undefined, filters: ReportFilters): boolean {
  return !filters.productId || productId === filters.productId;
}

function num(value: number): string {
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function byLabel(rows: Map<string, ReportRow>, label: string): ReportRow {
  let row = rows.get(label);
  if (!row) {
    row = { label, cells: {} };
    rows.set(label, row);
  }
  return row;
}

function addTo(row: ReportRow, key: string, value: number): void {
  const current = row.cells[key];
  row.cells[key] = (typeof current === 'number' ? current : 0) + value;
}

function sortedRows(rows: Map<string, ReportRow>): ReportRow[] {
  return [...rows.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/** Aggregates the source data into the requested report. Pure, so it can be tested. */
export function buildReport(
  kind: ReportKind,
  filters: ReportFilters,
  data: ReportSourceData
): ReportResult {
  const missing: string[] = [];
  const productions = data.productions.filter(
    (p) => inRange(p.date, filters) && lineMatches(p.lineId, filters) && productMatches(p.productId, filters)
  );
  const sessions = data.sessions.filter(
    (s) => inRange(s.date, filters) && lineMatches(s.lineId, filters)
  );
  const materials = data.materials.filter(
    (m) => inRange(m.date, filters) && lineMatches(m.lineId, filters) && productMatches(m.productId, filters)
  );
  const tests = data.tests.filter(
    (t) => inRange(t.testDate || t.date, filters) && lineMatches(t.lineId, filters) && productMatches(t.productId, filters)
  );
  const releases = data.releases.filter(
    (r) => inRange(r.releaseDate, filters) && lineMatches(r.lineId, filters) && productMatches(r.productId, filters)
  );

  const lineName = (id: string | undefined): string =>
    data.lines.find((l) => l.id === id)?.name ?? '—';
  const productName = (id: string | undefined): string =>
    data.products.find((p) => p.id === id)?.name ?? '—';

  switch (kind) {
    case 'production': {
      const rows = new Map<string, ReportRow>();
      for (const p of productions) {
        const row = byLabel(rows, p.date);
        addTo(row, 'produced', p.produced || 0);
        addTo(row, 'records', 1);
      }
      const totalProduced = productions.reduce((sum, p) => sum + (p.produced || 0), 0);
      return {
        kind,
        kpis: [
          { labelKey: 'reports.kpi.total', value: num(totalProduced) },
          { labelKey: 'reports.kpi.records', value: num(productions.length) },
        ],
        columns: [
          { key: 'label', labelKey: 'reports.col.date' },
          { key: 'produced', labelKey: 'reports.col.quantity', numeric: true },
          { key: 'records', labelKey: 'reports.col.records', numeric: true },
        ],
        rows: sortedRows(rows),
        empty: productions.length === 0,
        missing,
      };
    }

    case 'materials': {
      const rows = new Map<string, ReportRow>();
      let unrecorded = 0;
      let noTheoretical = 0;
      for (const record of materials) {
        for (const item of record.materials ?? []) {
          const row = byLabel(rows, item.materialName || item.materialId);
          if (item.actualQuantity === null || item.actualQuantity === undefined) {
            unrecorded += 1;
            row.cells['missing'] = 'reports.note.missingQuantity';
            continue;
          }
          addTo(row, 'actual', item.actualQuantity);
          // A missing recipe leaves no theoretical quantity. `|| 0` used to turn that
          // into a zero, which reads as "the standard says nothing is needed" instead
          // of "there is no standard on this record".
          if (typeof item.theoreticalQuantity === 'number' && Number.isFinite(item.theoreticalQuantity)) {
            addTo(row, 'theoretical', item.theoreticalQuantity);
          } else {
            noTheoretical += 1;
            row.cells['theoretical'] = 'reports.note.missingRecipe';
          }
        }
      }
      if (unrecorded > 0) missing.push('reports.note.missingQuantity');
      if (noTheoretical > 0) missing.push('reports.note.missingRecipe');
      return {
        kind,
        kpis: [
          { labelKey: 'reports.kpi.records', value: num(materials.length) },
          { labelKey: 'reports.kpi.missing', value: num(unrecorded) },
        ],
        columns: [
          { key: 'label', labelKey: 'reports.col.material' },
          { key: 'actual', labelKey: 'reports.col.quantity', numeric: true },
          { key: 'theoretical', labelKey: 'reports.col.theoretical', numeric: true },
        ],
        rows: sortedRows(rows),
        empty: materials.length === 0,
        missing,
      };
    }

    case 'quality': {
      const rows = new Map<string, ReportRow>();
      let passed = 0;
      let failed = 0;
      let unconfigured = 0;
      for (const test of tests) {
        const row = byLabel(rows, test.productName || productName(test.productId));
        const samples = test.samples ?? [];
        if (samples.length) {
          for (const sample of samples) {
            addTo(row, 'tests', 1);
            if (sample.compressionResult === 'PASS') {
              addTo(row, 'passed', 1);
              passed += 1;
            } else if (sample.compressionResult === 'FAIL') {
              addTo(row, 'failed', 1);
              failed += 1;
            } else {
              unconfigured += 1;
            }
          }
          continue;
        }
        // Records from before three-sample entry carry no samples array. Their
        // verdict was decided when they were recorded and is stored on the record;
        // it is counted as it stands. It is never re-judged against today's
        // compression standard, which would rewrite history with a different rule.
        const legacy = test.result;
        if (legacy === 'PASS' || legacy === 'FAIL') {
          addTo(row, 'tests', 1);
          addTo(row, legacy === 'PASS' ? 'passed' : 'failed', 1);
          if (legacy === 'PASS') passed += 1; else failed += 1;
          continue;
        }
        // PENDING, CONFIGURATION_REQUIRED or nothing recorded: counted, not judged.
        addTo(row, 'tests', 1);
        unconfigured += 1;
      }
      if (unconfigured > 0) missing.push('reports.note.missingStandard');
      const judged = passed + failed;
      return {
        kind,
        kpis: [
          { labelKey: 'reports.kpi.tests', value: num(tests.length) },
          { labelKey: 'reports.kpi.passed', value: num(passed) },
          { labelKey: 'reports.kpi.failed', value: num(failed) },
          {
            labelKey: 'reports.kpi.rate',
            value: judged === 0 ? '—' : `${num((passed / judged) * 100)}%`,
          },
        ],
        columns: [
          { key: 'label', labelKey: 'reports.col.product' },
          { key: 'tests', labelKey: 'reports.col.tests', numeric: true },
          { key: 'passed', labelKey: 'reports.col.passed', numeric: true },
          { key: 'failed', labelKey: 'reports.col.failed', numeric: true },
        ],
        rows: sortedRows(rows),
        empty: tests.length === 0,
        missing,
      };
    }

    case 'downtime': {
      const rows = new Map<string, ReportRow>();
      let totalMinutes = 0;
      for (const session of sessions) {
        const events = session.downtimeEvents?.length
          ? session.downtimeEvents.map((e) => ({ minutes: e.durationMinutes, reason: e.reason }))
          : (session.dailyLineTime ?? []).map((d) => ({ minutes: d.downtimeMinutes, reason: d.downtimeReason }));
        for (const event of events) {
          if (!event.minutes) continue;
          const row = byLabel(rows, event.reason || '—');
          addTo(row, 'minutes', event.minutes);
          addTo(row, 'events', 1);
          totalMinutes += event.minutes;
        }
      }
      return {
        kind,
        kpis: [
          { labelKey: 'reports.kpi.minutes', value: num(totalMinutes) },
          { labelKey: 'reports.kpi.records', value: num(sessions.length) },
        ],
        columns: [
          { key: 'label', labelKey: 'reports.col.reason' },
          { key: 'minutes', labelKey: 'reports.col.minutes', numeric: true },
          { key: 'events', labelKey: 'reports.col.events', numeric: true },
        ],
        rows: sortedRows(rows),
        empty: rows.size === 0,
        missing,
      };
    }

    case 'lines': {
      const rows = new Map<string, ReportRow>();
      for (const p of productions) {
        const row = byLabel(rows, lineName(p.lineId));
        addTo(row, 'produced', p.produced || 0);
        addTo(row, 'records', 1);
      }
      return {
        kind,
        kpis: [
          { labelKey: 'reports.kpi.total', value: num(productions.reduce((s, p) => s + (p.produced || 0), 0)) },
          { labelKey: 'reports.kpi.records', value: num(productions.length) },
        ],
        columns: [
          { key: 'label', labelKey: 'reports.col.line' },
          { key: 'produced', labelKey: 'reports.col.quantity', numeric: true },
          { key: 'records', labelKey: 'reports.col.records', numeric: true },
        ],
        rows: sortedRows(rows),
        empty: productions.length === 0,
        missing,
      };
    }

    case 'output': {
      const rows = new Map<string, ReportRow>();
      for (const release of releases) {
        const row = byLabel(rows, productName(release.productId));
        addTo(row, 'released', release.releasedQuantity || 0);
        addTo(row, 'records', 1);
      }
      return {
        kind,
        kpis: [
          { labelKey: 'reports.kpi.total', value: num(releases.reduce((s, r) => s + (r.releasedQuantity || 0), 0)) },
          { labelKey: 'reports.kpi.records', value: num(releases.length) },
        ],
        columns: [
          { key: 'label', labelKey: 'reports.col.product' },
          { key: 'released', labelKey: 'reports.col.released', numeric: true },
          { key: 'records', labelKey: 'reports.col.records', numeric: true },
        ],
        rows: sortedRows(rows),
        empty: releases.length === 0,
        missing,
      };
    }

    case 'costs': {
      // The cost of a record was fixed when it was recorded: the item carries the
      // unit price and the total of that day. Re-pricing it with today's unit cost
      // would silently rewrite history - a record priced at 2 that now reads 9
      // would report 900 for a stored 200 - and it is also why this report used to
      // disagree with the Dashboard, which reads the snapshot. Demo prices are not
      // operating prices, and a record without a snapshot is unknown, never zero.
      const rows = new Map<string, ReportRow>();
      let total = 0;
      let unpriced = 0;
      let undetailed = 0;
      for (const record of materials) {
        const items = record.materials ?? [];
        if (!items.length) {
          // Legacy record with no item breakdown: its own stored total is the only
          // figure that belongs to that day. Never re-price it from the master.
          if (typeof record.totalCost === 'number' && Number.isFinite(record.totalCost) && record.totalCost > 0) {
            const row = byLabel(rows, productName(record.productId));
            addTo(row, 'cost', record.totalCost);
            total += record.totalCost;
          } else {
            undetailed += 1;
          }
          continue;
        }
        for (const item of items) {
          const row = byLabel(rows, item.materialName || item.materialId);
          const quantity = item.actualQuantity;
          if (quantity === null || quantity === undefined) {
            row.cells['cost'] = 'reports.note.missingQuantity';
            continue;
          }
          addTo(row, 'quantity', quantity);
          const cost = MaterialPresentationUtil.itemCost(item);
          if (cost === null) {
            unpriced += 1;
            row.cells['cost'] = 'reports.note.missingPrice';
            continue;
          }
          addTo(row, 'cost', cost);
          total += cost;
        }
      }
      if (unpriced > 0) missing.push('reports.note.missingPrice');
      if (undetailed > 0) missing.push('reports.note.missingCost');
      return {
        kind,
        kpis: [
          { labelKey: 'reports.kpi.cost', value: num(total) },
          { labelKey: 'reports.kpi.missing', value: num(unpriced + undetailed) },
        ],
        columns: [
          { key: 'label', labelKey: 'reports.col.material' },
          { key: 'quantity', labelKey: 'reports.col.quantity', numeric: true },
          { key: 'cost', labelKey: 'reports.col.cost', numeric: true },
        ],
        rows: sortedRows(rows),
        empty: materials.length === 0,
        missing,
      };
    }

    case 'efficiency': {
      const byLine = new Map<string, { overtimeHours: number; downtimeMinutes: number }[]>();
      for (const session of sessions) {
        const key = lineName(session.lineId);
        const list = byLine.get(key) ?? [];
        list.push({
          overtimeHours: session.overtimeHours || 0,
          downtimeMinutes: (session.dailyLineTime ?? []).reduce((s, d) => s + (d.downtimeMinutes || 0), 0),
        });
        byLine.set(key, list);
      }
      const rows = new Map<string, ReportRow>();
      let totalAvailable = 0;
      let totalActual = 0;
      for (const [label, list] of byLine) {
        const aggregate = EfficiencyUtil.calculateAggregateEfficiency(list);
        const row = byLabel(rows, label);
        row.cells['available'] = aggregate.totalAvailableMinutes;
        row.cells['actual'] = aggregate.totalActualRunMinutes;
        row.cells['efficiency'] = `${num(aggregate.timeEfficiency)}%`;
        totalAvailable += aggregate.totalAvailableMinutes;
        totalActual += aggregate.totalActualRunMinutes;
      }
      const overall = totalAvailable === 0 ? '—' : `${num((totalActual / totalAvailable) * 100)}%`;
      return {
        kind,
        kpis: [
          { labelKey: 'reports.kpi.efficiency', value: overall },
          { labelKey: 'reports.kpi.minutes', value: num(totalAvailable) },
        ],
        columns: [
          { key: 'label', labelKey: 'reports.col.line' },
          { key: 'available', labelKey: 'reports.col.available', numeric: true },
          { key: 'actual', labelKey: 'reports.col.actual', numeric: true },
          { key: 'efficiency', labelKey: 'reports.col.efficiency' },
        ],
        rows: sortedRows(rows),
        empty: byLine.size === 0,
        missing,
      };
    }
  }
}
