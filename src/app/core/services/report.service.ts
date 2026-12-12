import { MaterialPresentationUtil } from '../utils/material-presentation.util';
import { TranslationService } from './translation.service';
import { PDF_LABEL_KEYS } from '../i18n/pdf-labels';
import { formatPdfDate, formatPdfDuration, localizePdfText } from '../utils/pdf-locale.util';
import { Injectable, inject } from '@angular/core';
import type { jsPDF } from 'jspdf';
import {
  MAINTENANCE_REPORT_SOURCE, MaintenanceReportData, hasMaintenanceReport,
  maintenanceReportFilter, readyMaintenanceReport, maintenanceCoverage
} from '../../features/maintenance/maintenance-report';
import { MaintenanceFilter } from '../../features/maintenance/maintenance.model';
import { errorKeys, partNames, repairerNames } from '../../features/maintenance/maintenance-ui';

import { Production } from '../models/production.model';
import { ProductionSession } from '../models/production-session.model';
import { MaterialRecord } from '../models/material-record.model';
import { QualityTest } from '../models/quality-test.model';
import { QualitySample } from '../models/quality-test.model';
import { Product } from '../models/product.model';
import { Shift } from '../models/shift.model';
import { Line } from '../models/line.model';
import { Material } from '../models/material.model';
import { OutputRelease } from '../models/output-release.model';
import { UnitCost } from '../models/unit-cost.model';
import { DateRange } from './dashboard.service';
import { EfficiencyUtil } from '../utils/efficiency.util';
import { MaterialConversionUtil, OK, CONFIGURATION_REQUIRED } from '../utils/material-conversion.util';
import { QualityCalculationUtil } from '../utils/quality-calculation.util';
import { reportCellText } from '../utils/report-cell.util';

export type ReportType =
  | 'production' | 'materials' | 'quality' | 'complete' | 'daily' | 'monthly'
  // The five Reports-screen kinds that had no layout of their own and were printed
  // as a Complete Report instead (IV-03).
  | 'downtime' | 'lines' | 'output' | 'costs' | 'efficiency';

/** A computed report, exactly as the Reports screen shows it (see buildReport). */
export interface ComputedReport {
  kpis: { labelKey: string; value: string }[];
  columns: { key: string; labelKey: string; numeric?: boolean }[];
  rows: { label: string; cells: Record<string, string | number> }[];
  empty: boolean;
  missing: string[];
}
export interface ReportParams {
  /** Appendix scope only; the original report uses its own production filters. */
  maintenanceScope?: MaintenanceFilter;
  maintenance?: MaintenanceReportData;
  type: ReportType;
  range: DateRange;
  productions: Production[];
  sessions: ProductionSession[];
  materials: MaterialRecord[];
  qualityTests: QualityTest[];
  /** Output Release transactions — INDEPENDENT of Production; used by daily/monthly reports. */
  releases: OutputRelease[];
  products: Product[];
  shifts: Shift[];
  lines: Line[];
  /** Material master — the ONLY source for kg → m³ report conversions. */
  materialsMaster: Material[];
  /**
   * Unit cost master — demo-priced (business-unverified) items are kept out of
   * operational reports: their price cells render as '—' and their cost is
   * excluded from every total. Config data is never modified.
   */
  unitCostsMaster?: UnitCost[];
  /**
   * The report the user is looking at, already aggregated by the Reports screen.
   *
   * The PDF prints this and nothing else for the five kinds that have a layout of
   * their own, so the document cannot disagree with the preview: the rows, the
   * figures and the missing-data notes are the same objects.
   */
  report?: ComputedReport;
}

/** One product aggregated within a line-level view of the daily/monthly report. */
export interface ReportLineProductRow {
  productName: string;
  presses: number;
  produced: number;
  releasedOutput: number;
}

/** One production line row of the daily/monthly operational report. */
export interface ReportLineOpsRow {
  lineId: string;
  lineName: string;
  products: ReportLineProductRow[];
  productLabel: string;
  /** Products with produced > 0 (pressed) — kept separate from released. */
  pressedProductsLabel: string;
  /** Products with releasedOutput > 0 — kept separate from pressed. */
  releasedProductsLabel: string;
  shiftsLabel: string;
  presses: number;
  produced: number;
  releasedOutput: number;
  mixCount: number;
  cementKg: number | null;
  sandKg: number | null;
  sandM3: number | typeof CONFIGURATION_REQUIRED | null;
  aggregateKg: number | null;
  aggregateM3: number | typeof CONFIGURATION_REQUIRED | null;
  waterL: number | null;
  downtimeMinutes: number;
  overtimeHours: number;
  availableMinutes: number;
  actualRunMinutes: number;
  timeEfficiency: number;
  samples: number;
  passed: number;
  failed: number;
}

/** Product-level Production vs Released Output (independent transactions). */
export interface ReportProductBreakdownRow {
  productName: string;
  presses: number;
  produced: number;
  releasedOutput: number;
}

/** Rows of the Production + Output comparison table (per day / line / product). */
export interface ReportProductionOutputRow {
  date: string;
  lineName: string;
  productName: string;
  presses: number;
  produced: number;
  releasedOutput: number;
}

/** Materials usage per MaterialRecord (per line / day) with kg retained for audit. */
export interface ReportMaterialUsageRow {
  date: string;
  lineId: string;
  lineName: string;
  mixCount: number;
  cementKg: number | null;
  sandKg: number | null;
  sandM3: number | typeof CONFIGURATION_REQUIRED | null;
  aggregateKg: number | null;
  aggregateM3: number | typeof CONFIGURATION_REQUIRED | null;
  waterL: number | null;
}

/** Materials usage aggregated per line across the report period. */
export interface ReportLineMaterialRow {
  lineId: string;
  lineName: string;
  mixCount: number;
  cementKg: number | null;
  sandKg: number | null;
  sandM3: number | typeof CONFIGURATION_REQUIRED | null;
  aggregateKg: number | null;
  aggregateM3: number | typeof CONFIGURATION_REQUIRED | null;
  waterL: number | null;
}

/** Factory-wide aggregates for the daily/monthly report header KPIs. */
export interface ReportOperationKpis {
  presses: number;
  produced: number;
  released: number;
  mixes: number;
  cementKg: number | null;
  sandKg: number | null;
  sandM3: number | typeof CONFIGURATION_REQUIRED | null;
  aggregateKg: number | null;
  aggregateM3: number | typeof CONFIGURATION_REQUIRED | null;
  waterL: number | null;
  downtime: number;
  timeEfficiency: number;
  qualityRecorded: number;
  qualityAssessed: number;
  qualityPassed: number;
  qualityFailed: number;
  qualityRate: string;
}

/**
 * One Line + Product row of the Complete report Management Quality Summary.
 * Averages use only ACTUAL measurements; compression averages follow
 * QualityCalculationUtil.averageCompression (all samples must be valid, else
 * the value is undefined and renders as '—'). PASS/FAIL stay compression-only.
 */
export interface ReportQualityManagementRow {
  lineName: string;
  productName: string;
  recorded: number;
  assessed: number;
  passed: number;
  failed: number;
  passRate: string;
  avgHeight: number | undefined;
  avgWeight: number | undefined;
  avgLoad: number | undefined;
  avgCompression: number | undefined;
}

/**
 * Optional presentation overrides for {@link ReportService.drawTable}. The
 * DEFAULT (all fields undefined) reproduces the existing dark print style so
 * non-daily reports keep their current look; the Daily Operational Report
 * passes light, black-and-white friendly values.
 */
export interface PdfTableVisuals {
  fontSize?: number;
  headerFontSize?: number;
  headerFillColor?: [number, number, number];
  headerTextColor?: [number, number, number];
  textColor?: [number, number, number];
  lineColor?: [number, number, number];
  lineWidth?: number;
  cellPadding?: number;
  theme?: 'striped' | 'grid' | 'plain';
  /** When true, zebra rows are suppressed (white rows only). */
  disableAlternateRows?: boolean;
  /**
   * When false, the autoTable per-page footer ("Generated by TPMS / Page n")
   * is NOT drawn; the caller is then responsible for footers (e.g. the daily
   * report's page-independent "Page X of Y" footer).
   */
  footer?: boolean;
}

@Injectable({ providedIn: 'root' })
export class ReportService {
  private readonly translation = inject(TranslationService);
  private readonly maintenanceSource = inject(MAINTENANCE_REPORT_SOURCE, { optional: true });
  private pdf?: typeof import('jspdf')['default'];
  private pdfTable?: typeof import('jspdf-autotable')['default'];
  private exportInProgress = false;

  private async loadPdfLibraries(): Promise<void> {
    if (this.pdf && this.pdfTable) return;
    const [pdf, table] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
    this.pdf = pdf.default;
    this.pdfTable = table.default;
  }

  private readonly BRAND_DARK: [number, number, number] = [43, 33, 24];
  private readonly BRAND_GOLD: [number, number, number] = [176, 141, 87];
  private readonly TEXT_DARK: [number, number, number] = [30, 30, 30];
  private readonly TEXT_MED: [number, number, number] = [100, 100, 100];
  private readonly TEXT_LIGHT: [number, number, number] = [150, 150, 150];
  private readonly WHITE: [number, number, number] = [255, 255, 255];
  private readonly TABLE_HEADER_BG: [number, number, number] = [43, 33, 24];
  private readonly TABLE_ALT_ROW: [number, number, number] = [250, 248, 245];
  private readonly TABLE_BORDER: [number, number, number] = [220, 220, 220];
  private readonly SUCCESS: [number, number, number] = [34, 139, 34];
  private readonly ERROR: [number, number, number] = [185, 74, 72];
  private readonly LIGHT_BG: [number, number, number] = [248, 246, 243];

  // ── Black & white / low-ink palette for the Daily Operational Report ──────
  // Near-black ink, very light gray fills/rules only — no heavy toner areas.
  private readonly BW_TEXT: [number, number, number] = [35, 35, 35];
  private readonly BW_MUTED: [number, number, number] = [90, 90, 90];
  private readonly BW_RULE: [number, number, number] = [205, 205, 205];
  private readonly BW_HEADER_FILL: [number, number, number] = [240, 240, 240];
  private readonly BW_SECTION_LINE: [number, number, number] = [150, 150, 150];

  // Embedded Arabic-capable PDF font family. The full TTF base64 payload is
  // lazy-loaded (pdf-arabic-font.ts) only on first PDF generation so it does
  // not bloat the initial bundle; the family name itself is just a string.
  private readonly ARABIC_FONT = 'Amiri';
  /** The Arabic table header size: small enough for twelve columns, still legible. */
  private readonly ARABIC_HEADER_FONT = 6.5;
  /** Widths and header size chosen for the table currently being drawn (Arabic only). */
  private arabicWidths: Record<number, object> = {};
  private arabicHeaderFontSize = 6.2;

  // ─── Public Entry Point ──────────────────────────────────────────────────

  async generate(params: ReportParams): Promise<boolean> {
    if (this.exportInProgress) return false;
    this.exportInProgress = true;
    try {
      await this.generatePdf(await this.prepareMaintenance(params));
      return true;
    } finally {
      this.exportInProgress = false;
    }
  }
  // ═══════════════════════════════════════════════════════════════════════════
  // PDF GENERATION
  // ═══════════════════════════════════════════════════════════════════════════

  private async prepareMaintenance(params: ReportParams): Promise<ReportParams> {
    if (!hasMaintenanceReport(params.type) || !this.maintenanceSource) return params;
    const filter = maintenanceReportFilter(params.range, params.maintenanceScope);
    try {
      const rows = await this.maintenanceSource.load(filter);
      return { ...params, maintenance: readyMaintenanceReport(rows, filter) };
    } catch (error) {
      return { ...params, maintenance: { state: 'unavailable', reason: errorKeys(error)[0], filter } };
    }
  }

  private async generatePdf(p: ReportParams): Promise<void> {
    const [fonts] = await Promise.all([
      import('../utils/pdf-arabic-font'),
      this.loadPdfLibraries()
    ]);
    const doc = this.buildPdfDoc(p, fonts);
    const filename = this.buildFilename(p, 'pdf');
    doc.save(filename);
  }

  private buildPdfDoc(
    p: ReportParams,
    fonts: typeof import('../utils/pdf-arabic-font')
  ): jsPDF {
    this.footerPages.clear();
    const landscape = p.type === 'daily' || p.type === 'monthly' || p.type === 'quality';
    const Pdf = this.pdf!;
    const doc = new Pdf({ orientation: landscape ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });

    // Embed the Arabic-capable font family so report cells render Arabic
    // (helvetica is a base-14 standard font with no Arabic glyphs). jsPDF
    // auto-shapes Arabic strings to presentation forms inside doc.text() /
    // autoTable cells; Amiri supplies both those forms and full Basic Latin,
    // so English + numbers render unchanged and Arabic renders correctly.
    this.registerPdfFonts(doc, fonts);
    this.localizeDocText(doc);

    switch (p.type) {
      case 'production': this.buildPdfProduction(doc, p); break;
      case 'materials':  this.buildPdfMaterials(doc, p); break;
      case 'quality':    this.buildPdfQuality(doc, p); break;
      case 'complete':   this.buildPdfComplete(doc, p); break;
      case 'daily':      this.buildPdfDaily(doc, p); break;
      case 'monthly':    this.buildPdfMonthly(doc, p); break;
      case 'downtime':
      case 'lines':
      case 'output':
      case 'costs':
      case 'efficiency': this.buildPdfComputed(doc, p); break;
    }

    if (p.maintenance) {
      this.appendMaintenance(doc, p);
      if (p.type === 'daily') {
        this.drawDailyFooters(doc, this.translation.t('reports.pdf.Daily_Operational_Report'));
        for (let page = 1; page <= doc.getNumberOfPages(); page++) this.footerPages.add(page);
      }
    }

    // A page without a table (an empty report, or a section that ended on a page
    // of its own) never reached the table layer's footer hook, so it had no
    // footer or page number. Stamp every page that does not have one.
    for (let page = 1; page <= doc.getNumberOfPages(); page++) {
      if (this.footerPages.has(page)) continue;
      doc.setPage(page);
      this.addPageFooter(doc, page);
    }
    this.footerPages.clear();

    return doc;
  }

  /**
   * Every string the report prints goes through the language's spelling of
   * dates, numbers and units. The table layer draws its cells with doc.text, so
   * this covers table cells too. Presentation only; the data is not touched.
   */
  private localizeDocText(doc: jsPDF): void {
    const lang = this.translation.isArabic() ? 'ar' : 'en';
    const original = doc.text.bind(doc) as (...args: any[]) => jsPDF;
    (doc as any).text = (text: string | string[], ...rest: unknown[]) => {
      const localized = Array.isArray(text) ? text.map(t => localizePdfText(t, lang)) : localizePdfText(text, lang);
      return original(localized, ...rest);
    };
  }

  /** Registers the embedded Amiri font family (regular + bold) on a jsPDF doc. */
  private registerPdfFonts(
    doc: jsPDF,
    fonts: typeof import('../utils/pdf-arabic-font')
  ): void {
    doc.addFileToVFS(fonts.PDF_FONT_AMIRI_REGULAR_VFS, fonts.PDF_FONT_AMIRI_REGULAR_BASE64);
    doc.addFont(fonts.PDF_FONT_AMIRI_REGULAR_VFS, this.ARABIC_FONT, 'normal');
    doc.addFileToVFS(fonts.PDF_FONT_AMIRI_BOLD_VFS, fonts.PDF_FONT_AMIRI_BOLD_BASE64);
    doc.addFont(fonts.PDF_FONT_AMIRI_BOLD_VFS, this.ARABIC_FONT, 'bold');
  }

  private appendMaintenance(doc:jsPDF,p:ReportParams):void {
    const data=p.maintenance!;const t=(key:string)=>this.translation.t('maintenance.'+key);
    doc.addPage('a4','landscape');this.drawHeader(doc,t('title'));
    const scope=data.filter;
    const line=p.lines.find(l=>l.id===scope.lineId)?.name||scope.lineId||t('all');
    const shift=p.shifts.find(s=>s.id===scope.shiftId)?.name||scope.shiftId||t('all');
    let y=this.drawTable(doc,[[t('reportScope')]],[[scope.from+' - '+scope.to+' | '+t('line')+': '+line+' | '+t('shift')+': '+shift+' | '+t('session')+': '+(scope.sessionId||t('all'))],[t('separate')]],40,undefined,false,{fontSize:8,footer:false});
    if(data.state==='unavailable'){
      this.drawTable(doc,[[t('reportTitle')]],[[t('reportUnavailable')],[t(data.reason)]],y+5,undefined,false,{footer:false});return;
    }
    if(!data.rows.length){this.drawTable(doc,[[t('reportTitle')]],[[t('reportEmpty')]],y+5,undefined,false,{footer:false});return;}
    const coverage=maintenanceCoverage(data.rows);
    y=this.drawTable(doc,[[t('coverage')]],[[coverage.knownMinutes===null?t('unknown'):this.fmtNum(coverage.knownMinutes)],[this.translation.t('maintenance.incomplete',{count:coverage.incomplete})]],y+4,undefined,false,{footer:false});
    const time=(value:string|null)=>value?new Date(value).toLocaleString(this.translation.isArabic()?'ar-EG':'en-GB',{timeZoneName:'short'}):t('unknown');
    this.drawTable(doc,[[t('line')+' / '+t('productionDate')+' / '+t('shift')+' / '+t('session'),t('faultDescription')+' / '+t('faultCategory'),t('startedAt')+' / '+t('endedAt'),t('duration'),t('repairers'),t('parts'),t('status')]],
      data.rows.map(r=>[r.lineName+'\n'+r.productionDate+'\n'+r.shiftName+'\n'+(r.sessionId||t('none')),r.faultDescription+'\n'+r.faultCategory,
        time(r.startedAt)+'\n'+time(r.endedAt),r.repairDurationMinutes===null?t('unknown'):this.fmtNum(r.repairDurationMinutes),
        repairerNames(r)||t('none'),partNames(r)||t('none'),t(r.status)]),y+4,undefined,false,{fontSize:7,headerFontSize:7,cellPadding:2,footer:false});
  }

  // ─── PDF Header ────────────────────────────────────────────────────────────

  private drawHeader(doc: jsPDF, title: string): void {
    const pageW = doc.internal.pageSize.getWidth();

    doc.setFillColor(...this.BRAND_DARK);
    doc.rect(0, 0, pageW, 32, 'F');

    doc.setFillColor(...this.BRAND_GOLD);
    doc.rect(0, 32, pageW, 1.5, 'F');

    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'bold');
    doc.setFontSize(22);
    doc.setTextColor(...this.WHITE);
    doc.text('TPMS', 14, 16);

    doc.setFontSize(8);
    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'normal');
    doc.setTextColor(180, 170, 155);
    doc.text(this.translation.t('reports.pdf.Production_Management_System'), 14, 23);

    doc.setFontSize(12);
    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'bold');
    doc.setTextColor(...this.WHITE);
    doc.text(title.toUpperCase(), pageW - 14, 16, { align: 'right' });

    const refNo = `RPT-${Date.now().toString(36).toUpperCase().slice(-6)}`;
    doc.setFontSize(7);
    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'normal');
    doc.setTextColor(180, 170, 155);
    doc.text(this.translation.t('reports.pdf.ref', { ref: refNo }), pageW - 14, 23, { align: 'right' });
  }

  // ─── PDF Metadata ──────────────────────────────────────────────────────────

  private drawMetadata(doc: jsPDF, p: ReportParams, title: string, startY: number): number {
    const pageW = doc.internal.pageSize.getWidth();
    const x = 14;
    let y = startY;

    doc.setFillColor(...this.LIGHT_BG);
    doc.roundedRect(x, y, pageW - 28, 18, 2, 2, 'F');
    doc.setDrawColor(...this.TABLE_BORDER);
    doc.roundedRect(x, y, pageW - 28, 18, 2, 2, 'S');

    y += 6;
    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...this.TEXT_MED);
    const rtl = this.translation.isArabic();
    const right = pageW - x;
    // In Arabic each label sits to the right of its value, and the block is mirrored.
    doc.text(this.translation.t('reports.pdf.Report_Period_'), rtl ? right - 4 : x + 4, y, rtl ? { align: 'right' } : undefined);
    doc.setTextColor(...this.TEXT_DARK);
    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'bold');
    doc.text(`${this.fmtDate(p.range.startDate)} – ${this.fmtDate(p.range.endDate)}`, rtl ? right - 30 : x + 30, y, rtl ? { align: 'right' } : undefined);

    y += 7;
    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'normal');
    doc.setTextColor(...this.TEXT_MED);
    doc.text(this.translation.t('reports.pdf.Generated_'), rtl ? right - 4 : x + 4, y, rtl ? { align: 'right' } : undefined);
    doc.setTextColor(...this.TEXT_DARK);
    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'bold');
    doc.text(this.fmtDate(new Date().toISOString().substring(0, 10)), rtl ? right - 30 : x + 30, y, rtl ? { align: 'right' } : undefined);

    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'normal');
    doc.setTextColor(...this.TEXT_MED);
    doc.text(this.translation.t('reports.pdf.Report_Type_'), rtl ? pageW / 2 - 5 : pageW / 2 + 5, y - 7, rtl ? { align: 'right' } : undefined);
    doc.setTextColor(...this.BRAND_DARK);
    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'bold');
    doc.text(title, rtl ? pageW / 2 - 28 : pageW / 2 + 28, y - 7, rtl ? { align: 'right' } : undefined);

    return y + 10;
  }

  // ─── PDF Summary Cards ─────────────────────────────────────────────────────

  /**
   * One printed cell. A value that is missing must read as a dash, never as the word
   * "undefined": a report is a document that leaves the building, and a row with an
   * absent column used to print `String(undefined)` into the table.
   */
  private cell(value: unknown): string {
    if (value === null || value === undefined) return '–';
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '–';
    const text = String(value).trim();
    return text === '' || text === 'undefined' || text === 'null' || text === 'NaN' ? '–' : text;
  }

  private drawSummaryCards(doc: jsPDF, cards: { label: string; value: string; color: [number, number, number] }[], startY: number): number {
    const pageW = doc.internal.pageSize.getWidth();
    const x = 14;
    const availableW = pageW - 28;
    const cols = cards.length <= 3 ? cards.length : Math.min(cards.length, 3);
    const gap = 4;
    const cardW = (availableW - (cols - 1) * gap) / cols;
    const cardH = 22;
    // The grid follows the page direction: in Arabic the first card is the rightmost one
    // and its accent bar sits on the right, because that is where the eye starts. Laid out
    // left to right on an RTL page, the KPIs read in reverse - the Production report showed
    // "products, presses, produced" instead of "produced, presses, products".
    const rtl = this.translation.isArabic();

    let y = startY;
    cards.forEach((card, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const cx = rtl ? pageW - x - cardW - col * (cardW + gap) : x + col * (cardW + gap);
      const cy = y + row * (cardH + gap);

      doc.setFillColor(...this.WHITE);
      doc.setDrawColor(...this.TABLE_BORDER);
      doc.roundedRect(cx, cy, cardW, cardH, 2, 2, 'FD');

      doc.setFillColor(...card.color);
      doc.rect(rtl ? cx + cardW - 3 : cx, cy, 3, cardH, 'F');

      const textX = rtl ? cx + cardW - 8 : cx + 8;
      const textOptions = rtl ? { align: 'right' as const } : undefined;

      doc.setFont(rtl ? this.ARABIC_FONT : 'helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(...this.TEXT_DARK);
      doc.text(card.value, textX, cy + 10, textOptions);

      doc.setFont(rtl ? this.ARABIC_FONT : 'helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(...this.TEXT_MED);
      doc.text(card.label, textX, cy + 16, textOptions);
    });

    const totalRows = Math.ceil(cards.length / cols);
    return y + totalRows * (cardH + gap) + 4;
  }

  // ─── PDF Table Helper ──────────────────────────────────────────────────────

  private drawTable(doc: jsPDF, head: string[][], body: string[][], startY: number, columnStylesOverride?: Record<number, object>, avoidRowSplit = false, visuals: PdfTableVisuals = {}): number {
    const v = visuals;
    // Arabic widths and the header size that makes those widths fit, decided once
    // per table so the header style and the column styles agree.
    const displayHead = head.map(row => row.map(label => this.translation.t(PDF_LABEL_KEYS[label] ?? label)));
    const lang = this.translation.isArabic() ? 'ar' : 'en';
    // Dates, numbers and units are respelled for the report language before the
    // columns are measured, so the widths match what is actually printed.
    const displayBody = this.pdfDisplayRows(displayHead, body).map(row => row.map(cell => localizePdfText(this.cell(cell), lang)));
    const arabic = this.translation.isArabic()
      ? this.arabicColumnWidths(doc, displayHead, displayBody)
      : undefined;
    this.arabicWidths = arabic?.columnStyles ?? {};
    this.arabicHeaderFontSize = arabic?.headerFontSize ?? 6.2;
    // Explicit per-column widths are normalised to the printable width here: the
    // table layer hands any leftover width back to the columns and then reports
    // that exactly that leftover could not fit the page, so the sum has to land
    // on the usable width before the table is drawn.
    const columnStyles: Record<number, object> = {
      ...(this.translation.isArabic() ? this.arabicWidths : this.buildColumnStyles(head[0]?.length ?? 0)),
      ...(columnStylesOverride ?? {})
    };
    // Dates sit on the same edge as the numbers. In an Arabic table the text runs from the
    // right, so a date column left-aligned among right-aligned figures reads as a mistake -
    // the header is on the right, the numbers are on the right, the dates were not. The
    // column is recognised by its own header, before translation, so every layout that
    // prints a date gets it without listing them one by one.
    if (this.translation.isArabic()) {
      (head[0] ?? []).forEach((label, index) => {
        if (!/\bdate\b|تاريخ/i.test(String(label))) return;
        columnStyles[index] = { ...(columnStyles[index] as object ?? {}), halign: 'right' };
      });
    }
    const widthKeys = Object.keys(columnStyles).map(Number);
    const hasExplicitWidths = widthKeys.length > 0
      && widthKeys.every(key => (columnStyles as any)[key]?.cellWidth != null);
    if (hasExplicitWidths && !this.translation.isArabic()) {
      // An English column narrower than its longest header word breaks that
      // header mid-word ("Standar / d Height"). Widen such a column to the word
      // it has to hold and take the difference from the columns with the most
      // slack, so the header reads as words instead of fragments.
      const headerSize = v.headerFontSize ?? 7.5;
      const headerPadding = (v.cellPadding ?? 3) * 2;
      const bodySize = v.fontSize ?? 7.5;
      const bodyPadding = (v.cellPadding ?? 2.5) * 2;
      const boldFactor = 1.06;
      // Words, and dates, are never broken: "2026-08-29" and "Height" stay whole.
      // The table layer also breaks at a hyphen, so a date counts as one word
      // here; a long free-text cell is capped so one note cannot own the page.
      const tokens = (text: unknown): string[] => String(text ?? '').split(/[ \t\n]+/).filter(Boolean);
      const FLOOR_CAP = 40;
      const measure = (text: string, size: number): number =>
        doc.getStringUnitWidth(text) * size / doc.internal.scaleFactor;
      const floors = (displayHead[0] ?? []).map((label, column) => {
        const headWord = tokens(label).reduce((widest, token) => Math.max(widest, measure(token, headerSize)), 0);
        let floor = headWord * boldFactor + headerPadding + 1;
        for (const row of displayBody) {
          const bodyWord = tokens(row[column]).reduce((widest, token) => Math.max(widest, measure(token, bodySize)), 0);
          floor = Math.max(floor, Math.min(bodyWord, FLOOR_CAP) + bodyPadding + 1);
        }
        return floor;
      });
      const deficit = widthKeys.reduce((total, key) =>
        total + Math.max(0, (floors[key] ?? 0) - (columnStyles as any)[key].cellWidth), 0);
      if (deficit > 0) {
        const slack = widthKeys
          .map(key => ({ key, room: (columnStyles as any)[key].cellWidth - (floors[key] ?? 0) }))
          .filter(item => item.room > 0)
          .sort((a, b) => b.room - a.room);
        const totalSlack = slack.reduce((total, item) => total + item.room, 0);
        for (const key of widthKeys) {
          const short = Math.max(0, (floors[key] ?? 0) - (columnStyles as any)[key].cellWidth);
          if (short > 0) {
            (columnStyles as any)[key] = { ...(columnStyles as any)[key], cellWidth: floors[key] };
          }
        }
        if (totalSlack > 0) {
          const take = Math.min(deficit, totalSlack);
          for (const item of slack) {
            const share = take * (item.room / totalSlack);
            (columnStyles as any)[item.key] = {
              ...(columnStyles as any)[item.key],
              cellWidth: (columnStyles as any)[item.key].cellWidth - share
            };
          }
        }
      }
    }
    if (hasExplicitWidths) {
      const usable = doc.internal.pageSize.getWidth() - 28;
      const sum = widthKeys.reduce((total, key) => total + (columnStyles as any)[key].cellWidth, 0);
      if (sum > 0 && Math.abs(sum - usable) > 0.001) {
        const factor = usable / sum;
        for (const key of widthKeys) {
          (columnStyles as any)[key] = { ...(columnStyles as any)[key], cellWidth: (columnStyles as any)[key].cellWidth * factor };
        }
        // Absorb the rounding of the last column so the widths add up to the
        // usable width exactly; any leftover is what the table layer reports.
        const last = widthKeys[widthKeys.length - 1];
        const others = widthKeys
          .filter(key => key !== last)
          .reduce((total, key) => total + (columnStyles as any)[key].cellWidth, 0);
        (columnStyles as any)[last] = { ...(columnStyles as any)[last], cellWidth: usable - others };
      }
    }
    // Arabic reads right to left: the first column sits at the right edge. The
    // table layer lays columns out left to right, so the columns (heads, rows
    // and width styles together) are mirrored here, once, for every table.
    const rtl = this.translation.isArabic();
    const columnCount = displayHead[0]?.length ?? 0;
    const mirror = <T,>(row: T[]): T[] => rtl ? [...row].reverse() : row;
    const mirroredStyles: Record<number, object> = {};
    for (const key of Object.keys(columnStyles).map(Number)) {
      mirroredStyles[rtl ? columnCount - 1 - key : key] = (columnStyles as any)[key];
    }
    this.pdfTable!(doc, {
      head: displayHead.map(mirror),
      body: displayBody.map(mirror),
      startY,
      margin: { left: 14, right: 14 },
      theme: v.theme ?? 'striped',
      styles: {
        // A twelve-column Arabic table needs a slightly smaller body size for the
        // date and line-name cells to stay on one line; narrow tables keep 7.5.
        fontSize: v.fontSize ?? (this.translation.isArabic() && (head[0]?.length ?? 0) > 8 ? 6.8 : 7.5),
        cellPadding: v.cellPadding ?? (this.translation.isArabic() ? 1.5 : 2.5),
        textColor: v.textColor ?? this.TEXT_DARK,
        lineColor: v.lineColor ?? this.TABLE_BORDER,
        lineWidth: v.lineWidth ?? 0.2,
        font: this.ARABIC_FONT
      },
      headStyles: {
        fillColor: v.headerFillColor ?? this.TABLE_HEADER_BG,
        textColor: v.headerTextColor ?? this.WHITE,
        font: this.ARABIC_FONT,
        fontStyle: 'bold',
        // A wide Arabic table has to fit twelve single-word headers across the
        // page, so the header is set a size smaller than the body text; the body
        // keeps its size and the columns keep their padding.
        fontSize: this.translation.isArabic() ? this.ARABIC_HEADER_FONT : (v.headerFontSize ?? 7.5),
        cellPadding: this.translation.isArabic() ? 1.5 : 3,
        halign: 'center'
      },
      alternateRowStyles: v.disableAlternateRows ? { fillColor: this.WHITE } : { fillColor: this.TABLE_ALT_ROW },
      bodyStyles: {
        halign: rtl ? 'right' : 'left',
        valign: 'middle'
      },
      // A header repeated on every page: a long table that breaks must not leave
      // the next page's columns unlabelled.
      showHead: 'everyPage' as const,
      // Arabic wraps inside a word when a column is narrower than the word, which
      // stacks letters vertically. Widths measured from the content keep every
      // header word whole; English keeps its automatic layout.
      columnStyles: mirroredStyles,
      ...(avoidRowSplit ? { rowPageBreak: 'avoid' as const } : {}),
      // The page number on the footer is the DOCUMENT page, not the table's own
      // counter: a table that starts on page 2 was being stamped "page 1".
      ...(v.footer === false ? {} : { didDrawPage: () => this.addPageFooter(doc, doc.getCurrentPageInfo().pageNumber) })
    });

    return (doc as any).lastAutoTable?.finalY ?? startY;
  }

  /** Convert only known status cells in the PDF copy of a table. Internal rows stay unchanged. */
  private pdfDisplayRows(head: string[][], body: string[][]): string[][] {
    const headers = head[0] ?? [];
    const result = headers.indexOf(this.translation.t('reports.pdf.Result'));
    const theoretical = headers.indexOf(this.translation.t('reports.pdf.Theoretical'));
    const sample = headers.indexOf(this.translation.t('reports.pdf.Sample'));
    const volumeLabels = ['Sand_m_', 'Agg_m_', 'Sand_m_compact', 'Agg_m_compact']
      .map(key => this.translation.t('reports.pdf.' + key));
    const volumes = new Set(headers.map((header, index) => volumeLabels.includes(header) ? index : -1).filter(index => index >= 0));
    const status = (value: string, key: string): string => this.translation.isArabic() ? this.translation.t('reports.status.' + key) : value;
    return body.map(row => row.map((value, column) => {
      if (result >= 0 && column === result) {
        if (value === 'PASS') return status(value, 'pass');
        if (value === 'FAIL') return status(value, 'fail');
        if (value === 'CONFIGURATION_REQUIRED' || value === 'Configuration Required') return status(value, 'configRequired');
        if (value === 'N/A') return status(value, 'notApplicable');
      }
      if (column === theoretical && value === 'Not Configured') return status(value, 'notConfigured');
      if (volumes.has(column) && (value === 'CONFIGURATION_REQUIRED' || value === 'Configuration Required')) return status(value, 'configRequired');
      if (result >= 0 && column === 0 && value === 'AVERAGE') return status(value, 'average');
      if (sample >= 0 && column === sample) {
        const number = value.match(/^Sample (\d+)$/);
        if (number && this.translation.isArabic()) return this.translation.t('reports.status.sampleNumber', { number: number[1] });
        const count = value.match(/^(\d+) samples$/);
        if (count && this.translation.isArabic()) return this.translation.t('reports.status.samplesCount', { count: count[1] });
      }
      return value;
    }));
  }

  /**
   * Column widths for the Arabic tables, measured from the actual content.
   *
   * The Arabic font shapes letters into ligatures, so a column sized by the
   * automatic layout can end up narrower than a single word ("المنتج") and the
   * table layer then breaks that word between letters. Measuring the widest
   * header and the widest cell per column, then scaling the result to the page
   * width, keeps words whole and gives the notes column the room it needs.
   */
  private arabicColumnWidths(doc: jsPDF, head: string[][], body: string[][]): { columnStyles: Record<number, object>; headerFontSize: number } {
    const headers = head[0] ?? [];
    const colCount = headers.length;
    if (colCount === 0) return { columnStyles: {}, headerFontSize: this.ARABIC_HEADER_FONT };

    const HEADER_PADDING = 1.5;   // must match headStyles.cellPadding for Arabic
    const BODY_PADDING = 1.5;     // must match styles.cellPadding for Arabic
    const BODY_FONT = colCount > 8 ? 6.8 : 7.5;
    // The embedded font shapes letters into ligatures when it is drawn, so a
    // measured width is narrower than what reaches the page.
    const HEADROOM = 1.25;
    // A header label needs more room than a body value: it is bold and it must
    // not lose an edge letter to the cell border.
    const HEADER_HEADROOM = 1.7;

    const measure = (text: string, fontSize: number): number => {
      const value = String(text ?? '');
      if (!value) return 0;
      doc.setFont(this.ARABIC_FONT, 'normal');
      doc.setFontSize(fontSize);
      return doc.getStringUnitWidth(value) * fontSize / doc.internal.scaleFactor;
    };

    /**
     * The widest single word in a cell. The table may wrap a label at its spaces
     * ("إضافي" then "(س)"), which is readable; it may never wrap inside a word,
     * which is what stacked "المنتج" letter by letter and cut "2026-08-29" in two.
     */
    const widestToken = (text: string, fontSize: number): number =>
      String(text ?? '').split(/[ \t\n]+/).reduce((widest, token) => Math.max(widest, measure(token, fontSize)), 0);

    // Left + right margin. The table is drawn with tableWidth 'wrap' (see
    // drawTable), so these widths are the table's width and nothing is stretched
    // on top of them; the safety strip only absorbs sub-point rounding.
    const available = doc.internal.pageSize.getWidth() - 28;

    // Floor: the widest word in the header or in any body cell of that column.
    const floor = headers.map((header, column) => {
      let width = (widestToken(header, this.ARABIC_HEADER_FONT) + HEADER_PADDING * 2 + 1) * HEADER_HEADROOM;
      for (const row of body) {
        width = Math.max(width, widestToken(row[column], BODY_FONT) + BODY_PADDING * 2 + 1);
      }
      return width * HEADROOM;
    });

    // Wanted: the whole label or cell on one line, where the page allows it.
    const wanted = headers.map((header, column) => {
      let width = (measure(header, this.ARABIC_HEADER_FONT) + HEADER_PADDING * 2 + 1) * HEADER_HEADROOM;
      for (const row of body) {
        width = Math.max(width, measure(row[column], BODY_FONT) + BODY_PADDING * 2 + 1);
      }
      return Math.max(width * HEADROOM, floor[column]);
    });

    let widths = wanted.slice();
    const total = widths.reduce((sum, w) => sum + w, 0);
    if (total > available) {
      // Take the difference from the columns that have room above their floor,
      // largest excess first, so no word is ever cut to make the table fit.
      let overflow = total - available;
      const order = widths
        .map((w, i) => ({ i, excess: Math.max(0, w - floor[i]) }))
        .sort((a, b) => b.excess - a.excess);
      for (const { i, excess } of order) {
        if (overflow <= 0) break;
        const take = Math.min(excess, overflow);
        widths[i] -= take;
        overflow -= take;
      }
    } else if (total < available) {
      const factor = available / total;
      widths = widths.map(w => w * factor);
    }

    const finalTotal = widths.reduce((sum, w) => sum + w, 0);
    const scale = finalTotal > 0 ? available / finalTotal : 1;
    const styles: Record<number, object> = {};
    for (let i = 0; i < colCount; i++) {
      styles[i] = { cellWidth: widths[i] * scale };
    }
    return { columnStyles: styles, headerFontSize: this.ARABIC_HEADER_FONT };
  }

  private buildColumnStyles(colCount: number): Record<number, object> {
    const styles: Record<number, object> = {};
    const numericCols = new Set([4, 5, 6, 7, 8]);
    for (let i = 0; i < colCount; i++) {
      if (numericCols.has(i)) {
        styles[i] = { halign: 'right' as const };
      }
    }
    return styles;
  }

  /**
   * Quality table header — the confirmed 16 Quality columns. Long labels are kept
   * verbatim so landscape headers read clearly instead of compressed abbreviations.
   */
  private buildQualityHead(): string[][] {
    return [['Date', 'Product', 'Line', 'Test Date', 'Sample',
      'Actual Height', 'Standard Height', 'Height Difference',
      'Actual Weight (kg)', 'Standard Weight (kg)', 'Weight Difference (kg)',
      'Load (kN)', 'Area (cm²)', 'Compression', 'Compression Standard', 'Result']];
  }

  /**
   * Landscape A4 = 297mm wide; 14mm margins each side leave 269mm usable.
   * Explicit widths keep date/number columns single-line, products/lines readable,
   * and PASS / FAIL visible as text; numeric columns are right-aligned.
   */
  private buildQualityColumnStyles(): Record<number, object> {
    const widths: number[] = [
      22, // Date
      24, // Product
      17, // Line
      24, // Test Date
      15, // Sample
      15, // Actual Height
      15, // Standard Height
      15, // Height Difference
      17, // Actual Weight (kg)
      17, // Standard Weight (kg)
      17, // Weight Difference (kg)
      12, // Load (kN)
      11, // Area (m²)
      15, // Compression
      17, // Compression Standard
      14  // Result
    ];
    const styles: Record<number, object> = {};
    widths.forEach((cellWidth, i) => {
      const style: { cellWidth: number; halign?: 'left' | 'right' } = { cellWidth };
      if (i >= 5 && i <= 14) {
        style.halign = 'right';
      }
      styles[i] = style;
    });
    return styles;
  }

  // ─── PDF Section Title ─────────────────────────────────────────────────────

  private drawSectionTitle(doc: jsPDF, title: string, y: number): number {
    doc.setFillColor(...this.BRAND_GOLD);
    doc.rect(14, y, 3, 8, 'F');

    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...this.BRAND_DARK);
    doc.text(title, 21, y + 5.5);

    return y + 13;
  }

  // ─── PDF Footer ────────────────────────────────────────────────────────────

  private footerPages = new Set<number>();

  private addPageFooter(doc: jsPDF, pageNumber: number): void {
    this.footerPages.add(pageNumber);
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();

    doc.setDrawColor(...this.TABLE_BORDER);
    doc.line(14, pageH - 14, pageW - 14, pageH - 14);

    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...this.TEXT_LIGHT);
    doc.text(this.translation.t('reports.pdf.Generated_by_TPMS'), 14, pageH - 8);
    doc.text(this.translation.t('reports.pdf.page', { page: pageNumber }), pageW - 14, pageH - 8, { align: 'right' });

    doc.setFillColor(...this.BRAND_GOLD);
    doc.rect(0, pageH - 3, pageW, 3, 'F');
  }

  // ─── Check Page Space ──────────────────────────────────────────────────────

  private checkPageBreak(doc: jsPDF, currentY: number, neededHeight: number, p: ReportParams): number {
    const pageH = doc.internal.pageSize.getHeight();
    if (currentY + neededHeight > pageH - 25) {
      doc.addPage();
      return 25;
    }
    return currentY;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PDF: PRODUCTION
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Prints a report the Reports screen computed: its title, its KPI cards, its table
   * and its missing-data notes, in the report language.
   *
   * Nothing is recomputed here. The rows and totals come from the same object the
   * screen rendered, which is what makes preview and PDF agree (IV-03) - a second
   * aggregation in the PDF layer is exactly how the two drift apart.
   */
  private buildPdfComputed(doc: jsPDF, p: ReportParams): void {
    const report = p.report;
    const title = this.translation.t('reports.kind.' + p.type);
    this.drawHeader(doc, title);
    let y = this.drawMetadata(doc, p, title, 40);

    if (!report) {
      y = this.drawNoData(doc, y);
      return;
    }

    const colors: [number, number, number][] = [this.BRAND_DARK, this.BRAND_GOLD, [63, 125, 90], [70, 130, 180], [180, 130, 50], [160, 82, 45]];
    y = this.drawSummaryCards(doc, report.kpis.map((kpi, index) => ({
      label: this.translation.t(kpi.labelKey),
      value: kpi.value,
      color: colors[index % colors.length]
    })), y);

    if (report.empty || report.rows.length === 0) {
      y = this.drawNoData(doc, y);
    } else {
      y = this.drawSectionTitle(doc, title, y);
      const head = [report.columns.map(column => this.translation.t(column.labelKey))];
      const body = report.rows.map(row => report.columns.map(column => this.reportCell(row, column.key)));
      y = this.drawTable(doc, head, body, y);
    }

    if (report.missing.length) {
      y += 3;
      y = this.checkPageBreak(doc, y, 16, p);
      y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Notes'), y);
      for (const note of report.missing) {
        doc.setFontSize(9);
        doc.text(this.translation.t(note), 14, y + 4);
        y += 5;
      }
    }
  }

  /** One cell of a computed report: a note key is translated, a number is formatted. */
  private reportCell(row: { label: string; cells: Record<string, string | number> }, key: string): string {
    const value = key === 'label' ? row.label : row.cells[key];
    return reportCellText(value, key2 => this.translation.t(key2), number => this.fmtNum(number));
  }

  private buildPdfProduction(doc: jsPDF, p: ReportParams): void {
    this.drawHeader(doc, this.translation.t('reports.pdf.Production_Report'));
    let y = this.drawMetadata(doc, p, this.translation.t('reports.pdf.Production'), 40);

    const stats = this.computeStats(p);

    y = this.drawSummaryCards(doc, [
      { label: this.translation.t('reports.pdf.Total_Production'), value: this.fmtNum(stats.totalProduced), color: this.BRAND_DARK },
      { label: this.translation.t('reports.pdf.Total_Presses'), value: this.fmtNum(stats.totalPresses), color: this.BRAND_GOLD },
      { label: this.translation.t('reports.pdf.Total_Products'), value: String(this.countUnique(p.productions, 'productId')), color: [63, 125, 90] },
      { label: this.translation.t('reports.pdf.Total_Lines'), value: String(this.countUnique(p.productions, 'lineId')), color: [70, 130, 180] },
      { label: this.translation.t('reports.pdf.Total_Overtime'), value: this.duration(stats.totalOvertime, 'h'), color: [180, 130, 50] },
      { label: this.translation.t('reports.pdf.Total_Downtime'), value: this.duration(stats.totalDowntime, 'min'), color: [160, 82, 45] }
    ], y);

    if (p.productions.length === 0) {
      y = this.drawNoData(doc, y);
    } else {
      y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Production_Details'), y);
      const head = [[this.translation.t('reports.pdf.Date'), this.translation.t('reports.pdf.Line'), this.translation.t('reports.pdf.Product'), this.translation.t('reports.pdf.Shift'), this.translation.t('reports.pdf.Supervisor'), this.translation.t('reports.pdf.PP'), this.translation.t('reports.pdf.Press'), this.translation.t('reports.pdf.Produced'), this.translation.t('reports.pdf.OT_h_'), this.translation.t('reports.pdf.DT_m_'), this.translation.t('reports.pdf.DT_Reason'), this.translation.t('reports.pdf.Notes')]];
      const body = this.buildProductionBody(p);
      y = this.drawTable(doc, head, body, y);

      y += 3;
      y = this.checkPageBreak(doc, y, 20, p);
      y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Production_Totals'), y);
      y = this.drawTable(doc, [[this.translation.t('reports.pdf.Metric'), this.translation.t('reports.pdf.Value')]], [
        [this.translation.t('reports.pdf.Total_Presses'), this.fmtNum(stats.totalPresses)],
        [this.translation.t('reports.pdf.Total_Produced'), this.fmtNum(stats.totalProduced)],
        [this.translation.t('reports.pdf.Total_Overtime'), this.duration(stats.totalOvertime, 'h')],
        [this.translation.t('reports.pdf.Total_Downtime'), this.duration(stats.totalDowntime, 'min')]
      ], y);
    }
  }

  private buildProductionBody(p: ReportParams): string[][] {
    const productMap = this.buildMap(p.products);
    const shiftMap = this.buildMap(p.shifts);
    const lineMap = this.buildMap(p.lines);
    const sessionMap = this.buildSessionMap(p.sessions);

    return p.productions.map(prod => {
      const session = this.findSession(prod, sessionMap);
      const lineEntry = session?.dailyLineTime?.find(d => d.lineId === prod.lineId);
      return [
        prod.date,
        lineMap.get(prod.lineId) ?? prod.lineId,
        productMap.get(prod.productId) ?? prod.productId,
        shiftMap.get(prod.shiftId) ?? prod.shiftId,
        prod.supervisor ?? '',
        String(prod.piecesPerPress ?? ''),
        String(prod.presses ?? ''),
        String(prod.produced ?? 0),
        lineEntry ? String(lineEntry.overtimeHours || 0) : '',
        lineEntry ? String(lineEntry.downtimeMinutes || 0) : '',
        lineEntry?.downtimeReason ?? '',
        session?.notes ?? ''
      ];
    });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PDF: MATERIALS
  // ═══════════════════════════════════════════════════════════════════════════

  private buildPdfMaterials(doc: jsPDF, p: ReportParams): void {
    this.drawHeader(doc, this.translation.t('reports.pdf.Materials_Report'));
    let y = this.drawMetadata(doc, p, this.translation.t('reports.pdf.Materials'), 40);

    const totalMixes = p.materials.reduce((s, m) => s + (m.mixCount || 0), 0);
    const totalCost = MaterialPresentationUtil.sum(p.materials.map(m => this.effectiveRecordCost(p, m)));
    const materialTypes = new Set<string>();
    p.materials.forEach(m => m.materials?.forEach(mi => materialTypes.add(mi.materialName)));
    const lineSummary = this.buildLineMaterialRows(p);

    y = this.drawSummaryCards(doc, [
      { label: this.translation.t('reports.pdf.Total_Mixes'), value: this.fmtNum(totalMixes), color: this.BRAND_DARK },
      { label: this.translation.t('reports.pdf.Total_Cost'), value: this.fmtCurrency(totalCost), color: this.BRAND_GOLD },
      { label: this.translation.t('reports.pdf.Material_Types'), value: String(materialTypes.size), color: [63, 125, 90] },
      { label: this.translation.t('reports.pdf.Batch_Records'), value: String(p.materials.length), color: [70, 130, 180] }
    ], y);

    if (p.materials.length === 0) {
      y = this.drawNoData(doc, y);
    } else {
      y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Materials_by_Line'), y);
      y = this.drawTable(doc, [[this.translation.t('reports.pdf.Line'), this.translation.t('reports.pdf.Mixes'), this.translation.t('reports.pdf.Cement_kg_'), this.translation.t('reports.pdf.Sand_kg_'), this.translation.t('reports.pdf.Sand_m_'), this.translation.t('reports.pdf.Agg_kg_'), this.translation.t('reports.pdf.Agg_m_'), this.translation.t('reports.pdf.Water_L_')]],
        lineSummary.map(l => [
          l.lineName, this.fmtNum(l.mixCount), this.fmtNum(l.cementKg),
          this.fmtNum(l.sandKg), this.fmtM3(l.sandM3),
          this.fmtNum(l.aggregateKg), this.fmtM3(l.aggregateM3), this.fmtNum(l.waterL)
        ]), y);

      y += 3;
      y = this.checkPageBreak(doc, y, 16, p);
      y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Materials_Details'), y);
      const head = [[this.translation.t('reports.pdf.Date'), this.translation.t('reports.pdf.Line'), this.translation.t('reports.pdf.Product'), this.translation.t('reports.pdf.Mixes'), this.translation.t('reports.pdf.Material'), this.translation.t('reports.pdf.Unit'), this.translation.t('reports.pdf.Theoretical'), this.translation.t('reports.pdf.Actual'), this.translation.t('reports.pdf.Variance'), this.translation.t('reports.pdf.Unit_Cost'), this.translation.t('reports.pdf.Total_Cost')]];
      const body = this.buildMaterialsBody(p);
      y = this.drawTable(doc, head, body, y);

      y += 3;
      y = this.checkPageBreak(doc, y, 16, p);
      y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Materials_Totals'), y);
      y = this.drawTable(doc, [[this.translation.t('reports.pdf.Metric'), this.translation.t('reports.pdf.Value')]], [
        [this.translation.t('reports.pdf.Total_Records'), String(p.materials.length)],
        [this.translation.t('reports.pdf.Total_Mixes'), this.fmtNum(totalMixes)],
        [this.translation.t('reports.pdf.Grand_Total_Cost'), this.fmtCurrency(totalCost)]
      ], y);
    }
  }

  private buildMaterialsBody(p: ReportParams): string[][] {
    const productMap = this.buildMap(p.products);
    const lineMap = this.buildMap(p.lines);
    const rows: string[][] = [];

    p.materials.forEach(rec => {
      const product = rec.productId ? (productMap.get(rec.productId) ?? rec.productId) : '—';
      const lineName = lineMap.get(rec.lineId) ?? `Line ${rec.lineId.substring(0, 8)}`;
      if (rec.materials?.length) {
        rec.materials.forEach(item => {
          const eff = this.effectiveItemCost(p, item);
          const standardOk = this.materialStandardConfigured(item.perMixStandard);
          rows.push([
            rec.date, lineName, product, String(rec.mixCount), item.materialName, item.unit,
            standardOk ? this.fmtNum(item.theoreticalQuantity) : this.translation.t('reports.status.notConfigured'),
            this.fmtNum(item.actualQuantity),
            standardOk ? this.fmtNum(item.variance) : '—',
            eff.unitCost === null ? '—' : this.fmtCurrency(eff.unitCost),
            eff.totalCost === null ? '—' : this.fmtCurrency(eff.totalCost)
          ]);
        });
      } else {
        const cost = rec.totalCost || 0;
        rows.push([
          rec.date, lineName, product, String(rec.mixCount), '–', '–', '–', '–', '–',
          cost ? this.fmtCurrency(cost) : '—',
          cost ? this.fmtCurrency(cost) : '—'
        ]);
      }
    });

    return rows;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PDF: QUALITY
  // ═══════════════════════════════════════════════════════════════════════════

  private buildPdfQuality(doc: jsPDF, p: ReportParams): void {
    this.drawHeader(doc, this.translation.t('reports.pdf.Quality_Report'));
    let y = this.drawMetadata(doc, p, this.translation.t('reports.pdf.Quality'), 40);

    const stats = this.qualityStats(p.qualityTests);

    y = this.drawSummaryCards(doc, [
      { label: this.translation.t('reports.pdf.Samples_Recorded'), value: String(stats.recorded), color: this.BRAND_DARK },
      { label: this.translation.t('reports.pdf.Samples_Passed'), value: String(stats.passed), color: this.SUCCESS },
      { label: this.translation.t('reports.pdf.Samples_Failed'), value: String(stats.failed), color: this.ERROR },
      { label: this.translation.t('reports.pdf.Sample_Pass_Rate'), value: `${stats.passRate}%`, color: this.BRAND_GOLD }
    ], y);

    if (p.qualityTests.length === 0) {
      y = this.drawNoData(doc, y);
    } else {
      y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Quality_Test_Results'), y);
      const head = this.buildQualityHead();
      const body = this.buildQualityBody(p);
      y = this.drawTable(doc, head, body, y, this.buildQualityColumnStyles(), true);

      y += 3;
      // The summary is a six-row table: short enough to keep whole, so the break is checked
      // against the title AND the table. Checking only the title let the table start at the
      // foot of a page and split after two rows.
      y = this.checkPageBreak(doc, y, ReportService.QUALITY_SUMMARY_BLOCK_HEIGHT, p);
      y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Quality_Summary'), y);
      y = this.drawQualityMetricsTable(doc, {
        recorded: stats.recorded, assessed: stats.assessed,
        passed: stats.passed, failed: stats.failed, passRate: stats.passRate
      }, y);
    }
  }

  /**
   * Sample-level Quality summary with EXPLICIT denominators:
   *   recorded  — every physically recorded sample (three-sample events count
   *               every stored sample; legacy single-measurement events count one)
   *   assessed  — samples that received a PASS or FAIL verdict
   *   passed    — compressionResult === 'PASS'
   *   failed    — compressionResult === 'FAIL'
   *   passRate  — passed / assessed × 100 (CONFIGURATION_REQUIRED is never a fail)
   */
  private qualityStats(tests: QualityTest[]): { recorded: number; assessed: number; passed: number; failed: number; passRate: string } {
    let recorded = 0;
    let passed = 0;
    let failed = 0;
    tests.forEach(q => {
      const samples = (q.samples || []).filter(s => !!s);
      if (samples.length > 0) {
        recorded += samples.length;
        samples.forEach(s => {
          if (s.compressionResult === 'PASS')      passed++;
          else if (s.compressionResult === 'FAIL') failed++;
        });
      } else {
        recorded += 1;
        if (q.result === 'PASS')      passed++;
        else if (q.result === 'FAIL') failed++;
      }
    });
    const assessed = passed + failed;
    const passRate = assessed > 0 ? ((passed / assessed) * 100).toFixed(1) : '0.0';
    return { recorded, assessed, passed, failed, passRate };
  }

  /**
   * Management Quality Summary rows for the Complete report: one row per
   * Line + Product across the range. Recorded / Assessed / Passed / Failed use
   * the SAME explicit denominators as qualityStats; averages are computed from
   * ACTUAL measurements only (QualityCalculationUtil). Compression averages
   * require a valid stored Compression on every sample (all-or-nothing), so a
   * missing Area / config shows '—' — never a fabricated number. PASS/FAIL are
   * compression-only; CONFIGURATION_REQUIRED is never treated as failed.
   */
  private buildQualityManagementRows(p: ReportParams): ReportQualityManagementRow[] {
    const lineMap = this.buildMap(p.lines);
    interface Acc {
      lineName: string;
      productName: string;
      recorded: number;
      assessed: number;
      passed: number;
      failed: number;
      heights: number[];
      weights: number[];
      loads: number[];
      compressions: number[];
    }
    const map = new Map<string, Acc>();
    const keyOf = (q: QualityTest): string => `${q.lineId ?? ''}|${q.productId ?? q.productName ?? ''}`;

    p.qualityTests.forEach(q => {
      const key = keyOf(q);
      const acc = map.get(key) ?? {
        lineName: q.lineName ?? lineMap.get(q.lineId ?? '') ?? 'Not specified',
        productName: q.productName ?? 'Unattributed',
        recorded: 0, assessed: 0, passed: 0, failed: 0,
        heights: [], weights: [], loads: [], compressions: []
      };
      const samples = (q.samples || []).filter(s => !!s);
      if (samples.length > 0) {
        acc.recorded += samples.length;
        samples.forEach(s => {
          if (s.compressionResult === 'PASS')      { acc.assessed++; acc.passed++; }
          else if (s.compressionResult === 'FAIL') { acc.assessed++; acc.failed++; }
          if (Number.isFinite(s.actualHeight)) acc.heights.push(s.actualHeight);
          if (Number.isFinite(s.actualWeight)) acc.weights.push(s.actualWeight);
          if (Number.isFinite(s.load)) acc.loads.push(s.load);
          if (Number.isFinite(s.compression)) acc.compressions.push(s.compression);
        });
      } else {
        acc.recorded += 1;
        if (q.result === 'PASS')      { acc.assessed++; acc.passed++; }
        else if (q.result === 'FAIL') { acc.assessed++; acc.failed++; }
      }
      map.set(key, acc);
    });

    return Array.from(map.values())
      .map(acc => ({
        lineName: acc.lineName,
        productName: acc.productName,
        recorded: acc.recorded,
        assessed: acc.assessed,
        passed: acc.passed,
        failed: acc.failed,
        passRate: acc.assessed > 0 ? ((acc.passed / acc.assessed) * 100).toFixed(1) : '0.0',
        avgHeight: QualityCalculationUtil.average(acc.heights),
        avgWeight: QualityCalculationUtil.average(acc.weights),
        avgLoad: QualityCalculationUtil.average(acc.loads),
        avgCompression: QualityCalculationUtil.averageCompression(acc.compressions)
      }))
      .sort((a, b) => a.lineName.localeCompare(b.lineName) || a.productName.localeCompare(b.productName));
  }

  private buildQualityBody(p: ReportParams): string[][] {
    const lineMap = this.buildMap(p.lines);
    const rows: string[][] = [];

    p.qualityTests.forEach(q => {
      const lineName = q.lineName ?? lineMap.get(q.lineId ?? '') ?? 'Not specified';
      const samples = (q.samples && q.samples.length > 0) ? q.samples : [null];
      samples.forEach(s => {
        rows.push([
          q.date,
          q.productName ?? '',
          lineName,
          q.testDate,
          s ? `Sample ${s.sampleNumber}` : '–',
          s ? String(s.actualHeight) : '–',
          s ? (q.standardHeightSnapshot != null ? String(q.standardHeightSnapshot) : '–') : '–',
          s ? (s.heightDifference != null ? String(s.heightDifference) : '–') : '–',
          s ? String(s.actualWeight) : '–',
          s ? (q.standardWeightSnapshot != null ? String(q.standardWeightSnapshot) : '–') : '–',
          s ? (s.weightDifference != null ? String(s.weightDifference) : '–') : '–',
          s ? String(s.load) : (q.load != null ? String(q.load) : '–'),
          q.productAreaSnapshot != null ? String(q.productAreaSnapshot) : '–',
          s ? String(s.compression) : (q.compression != null ? String(q.compression) : (q.strength != null ? String(q.strength) : '–')),
          q.compressionStandardSnapshot != null ? String(q.compressionStandardSnapshot) : (q.standardStrength != null ? String(q.standardStrength) : '–'),
          s ? (s.compressionResult === 'PASS' ? 'PASS' : s.compressionResult === 'FAIL' ? 'FAIL' : s.compressionResult)
             : (q.result === 'PASS' ? 'PASS' : q.result === 'FAIL' ? 'FAIL' : (q.result || '–'))
        ]);
      });
      const avg = this.qualityAverageRow(q, lineName);
      if (avg) rows.push(avg);
    });

    return rows;
  }

  /**
   * Inline AVERAGE row for a three-sample event — averages the ACTUAL
   * height / weight / load / compression of the stored samples. AVERAGE rows
   * never carry PASS / FAIL verdicts (Result is blank) and are omitted when
   * any of the four values is missing/invalid.
   */
  private qualityAverageRow(q: QualityTest, lineName: string): string[] | null {
    const samples = (q.samples || []).filter(s => !!s);
    if (samples.length < 3) return null;
    const valid = (pick: (s: QualitySample) => number | undefined | null): number | null => {
      const all = samples.map(s => pick(s));
      if (all.some(v => typeof v !== 'number' || !Number.isFinite(v))) return null;
      return QualityCalculationUtil.average(all as number[]) ?? null;
    };
    const fmtAvg = (v: number | null | undefined): string => v === null || v === undefined ? '—' : String(Number(v.toFixed(2)));
    const avgHeight = valid(s => s.actualHeight);
    const avgWeight = valid(s => s.actualWeight);
    const avgLoad = valid(s => s.load);
    if (avgHeight === null || avgWeight === null || avgLoad === null) return null;
    const avgCompression = QualityCalculationUtil.averageCompression(samples.map(s => s.compression));
    return [
      'AVERAGE', q.productName ?? '', lineName, q.testDate, '3 samples',
      fmtAvg(avgHeight), '—', '—',
      fmtAvg(avgWeight), '—', '—',
      fmtAvg(avgLoad),
      q.productAreaSnapshot != null ? String(q.productAreaSnapshot) : '—',
      fmtAvg(avgCompression),
      '—', '—'
    ];
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PDF: COMPLETE REPORT
  // ═══════════════════════════════════════════════════════════════════════════

  private buildPdfComplete(doc: jsPDF, p: ReportParams): void {
    this.drawHeader(doc, this.translation.t('reports.pdf.Complete_Report'));
    let y = this.drawMetadata(doc, p, this.translation.t('reports.pdf.Complete'), 40);

    const stats = this.computeStats(p);

    y = this.drawSummaryCards(doc, [
      { label: this.translation.t('reports.pdf.Total_Production'), value: this.fmtNum(stats.totalProduced), color: this.BRAND_DARK },
      { label: this.translation.t('reports.pdf.Total_Mixes'), value: this.fmtNum(stats.totalMixes), color: this.BRAND_GOLD },
      { label: this.translation.t('reports.pdf.Samples_Recorded'), value: String(stats.recorded), color: [63, 125, 90] },
      { label: this.translation.t('reports.pdf.Sample_Pass_Rate'), value: `${stats.passRate}%`, color: [70, 130, 180] },
      { label: this.translation.t('reports.pdf.Total_Cost'), value: this.fmtCurrency(stats.totalCost), color: [180, 130, 50] },
      { label: this.translation.t('reports.pdf.Total_Overtime'), value: this.duration(stats.totalOvertime, 'h'), color: [160, 82, 45] }
    ], y);

    // ── Section 1: Executive Summary ─────────────────────────────────────────
    y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Executive_Summary'), y);
    const summaryBody = [
      [this.translation.t('reports.pdf.Total_Production'), this.fmtNum(stats.totalProduced), this.translation.t('reports.pdf.pieces')],
      [this.translation.t('reports.pdf.Total_Presses'), this.fmtNum(stats.totalPresses), this.translation.t('reports.pdf.presses')],
      [this.translation.t('reports.pdf.Total_Mixes'), this.fmtNum(stats.totalMixes), this.translation.t('reports.pdf.mixes')],
      [this.translation.t('reports.pdf.Total_Material_Cost'), this.fmtCurrency(stats.totalCost), ''],
      [this.translation.t('reports.pdf.Samples_Recorded'), String(stats.recorded), this.translation.t('reports.pdf.samples')],
      [this.translation.t('reports.pdf.Samples_Assessed'), String(stats.assessed), this.translation.t('reports.pdf.samples')],
      [this.translation.t('reports.pdf.Sample_Pass_Rate'), `${stats.passRate}%`, ''],
      [this.translation.t('reports.pdf.Total_Released_Output'), this.fmtNum(stats.totalReleased), this.translation.t('reports.pdf.pieces')],
      [this.translation.t('reports.pdf.Total_Overtime'), `${stats.totalOvertime}`, this.translation.t('reports.pdf.hours')],
      [this.translation.t('reports.pdf.Total_Downtime'), `${stats.totalDowntime}`, this.translation.t('reports.pdf.minutes')],
      [this.translation.t('reports.pdf.Time_Efficiency'), `${stats.timeEfficiency}`, '']
    ];
    y = this.drawTable(doc, [[this.translation.t('reports.pdf.Metric'), this.translation.t('reports.pdf.Value'), this.translation.t('reports.pdf.Unit')]], summaryBody, y);

    // ── Section 2: Production ────────────────────────────────────────────────
    doc.addPage();
    y = 25;
    y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Production'), y);

    if (p.productions.length === 0) {
      y = this.drawNoData(doc, y);
    } else {
      const head = [[this.translation.t('reports.pdf.Date'), this.translation.t('reports.pdf.Line'), this.translation.t('reports.pdf.Product'), this.translation.t('reports.pdf.Shift'), this.translation.t('reports.pdf.Supervisor'), this.translation.t('reports.pdf.PP'), this.translation.t('reports.pdf.Press'), this.translation.t('reports.pdf.Produced'), this.translation.t('reports.pdf.OT_h_'), this.translation.t('reports.pdf.DT_m_'), this.translation.t('reports.pdf.DT_Reason'), this.translation.t('reports.pdf.Notes')]];
      const body = this.buildProductionBody(p);
      y = this.drawTable(doc, head, body, y);

      y += 3;
      y = this.checkPageBreak(doc, y, 20, p);
      y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Released_Output'), y);
      const prodOutput = this.buildProductionOutput(p);
      y = this.drawTable(doc, [[this.translation.t('reports.pdf.Date'), this.translation.t('reports.pdf.Line'), this.translation.t('reports.pdf.Product'), this.translation.t('reports.pdf.Presses'), this.translation.t('reports.pdf.Press_Production'), this.translation.t('reports.pdf.Released_Output')]],
        prodOutput.map(po => [po.date, po.lineName, po.productName, this.fmtNum(po.presses), this.fmtNum(po.produced), this.fmtNum(po.releasedOutput)]), y);

      y += 3;
      y = this.checkPageBreak(doc, y, 20, p);
      y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Production_Totals'), y);
      y = this.drawTable(doc, [[this.translation.t('reports.pdf.Metric'), this.translation.t('reports.pdf.Value')]], [
        [this.translation.t('reports.pdf.Total_Presses'), this.fmtNum(stats.totalPresses)],
        [this.translation.t('reports.pdf.Total_Produced'), this.fmtNum(stats.totalProduced)],
        [this.translation.t('reports.pdf.Total_Released_Output'), this.fmtNum(stats.totalReleased)],
        [this.translation.t('reports.pdf.Total_Overtime'), this.duration(stats.totalOvertime, 'h')],
        [this.translation.t('reports.pdf.Total_Downtime'), this.duration(stats.totalDowntime, 'min')]
      ], y);
    }

    // ── Section 3: Materials ─────────────────────────────────────────────────
    doc.addPage();
    y = 25;
    y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Materials'), y);

    if (p.materials.length === 0) {
      y = this.drawNoData(doc, y);
    } else {
      const head = [[this.translation.t('reports.pdf.Date'), this.translation.t('reports.pdf.Line'), this.translation.t('reports.pdf.Product'), this.translation.t('reports.pdf.Mixes'), this.translation.t('reports.pdf.Material'), this.translation.t('reports.pdf.Unit'), this.translation.t('reports.pdf.Theoretical'), this.translation.t('reports.pdf.Actual'), this.translation.t('reports.pdf.Variance'), this.translation.t('reports.pdf.Unit_Cost'), this.translation.t('reports.pdf.Total_Cost')]];
      const body = this.buildMaterialsBody(p);
      y = this.drawTable(doc, head, body, y);

      y += 3;
      y = this.checkPageBreak(doc, y, 16, p);
      y = this.drawTable(doc, [[this.translation.t('reports.pdf.Metric'), this.translation.t('reports.pdf.Value')]], [
        [this.translation.t('reports.pdf.Total_Records'), String(p.materials.length)],
        [this.translation.t('reports.pdf.Total_Mixes'), this.fmtNum(stats.totalMixes)],
        [this.translation.t('reports.pdf.Grand_Total_Cost'), this.fmtCurrency(stats.totalCost)]
      ], y);
    }

    // ── Section 4: Quality (Management Summary) ───────────────────────────────
    // The Complete report presents a concise management view (portrait) instead
    // of repeating the detailed 16-col quality table — the dedicated Quality
    // report keeps the full detail on its landscape pages.
    doc.addPage('a4', 'portrait');
    y = 25;
    y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Quality'), y);

    if (p.qualityTests.length === 0) {
      y = this.drawNoData(doc, y);
    } else {
      const mgmt = this.buildQualityManagementRows(p);
      y = this.drawTable(doc,
        [[this.translation.t('reports.pdf.Line'), this.translation.t('reports.pdf.Product'), this.translation.t('reports.pdf.Recorded'), this.translation.t('reports.pdf.Assessed'), this.translation.t('reports.pdf.Avg_Height'), this.translation.t('reports.pdf.Avg_Weight_kg_'), this.translation.t('reports.pdf.Avg_Load_kN_'), this.translation.t('reports.pdf.Avg_Compression'), this.translation.t('reports.pdf.Passed'), this.translation.t('reports.pdf.Failed'), this.translation.t('reports.pdf.Pass_Rate')]],
        mgmt.map(m => [
          m.lineName, m.productName,
          String(m.recorded), String(m.assessed),
          m.avgHeight != null ? String(m.avgHeight) : '—',
          m.avgWeight != null ? String(m.avgWeight) : '—',
          m.avgLoad != null ? String(m.avgLoad) : '—',
          m.avgCompression != null ? String(m.avgCompression) : '—',
          String(m.passed), String(m.failed),
          `${m.passRate}%`
        ]), y);

      y += 3;
      // The summary is a six-row table: short enough to keep whole, so the break is checked
      // against the title AND the table. Checking only the title let the table start at the
      // foot of a page and split after two rows.
      y = this.checkPageBreak(doc, y, ReportService.QUALITY_SUMMARY_BLOCK_HEIGHT, p);
      y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Quality_Summary'), y);
      y = this.drawQualityMetricsTable(doc, {
        recorded: stats.recorded, assessed: stats.assessed,
        passed: stats.passed, failed: stats.failed, passRate: stats.passRate
      }, y);
    }

    // ── Section 5: Performance Summary ───────────────────────────────────────
    doc.addPage('a4', 'portrait');
    y = 25;
    y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Performance_Summary'), y);

    const breakdown = this.buildProductBreakdown(p);
    if (breakdown.length > 0) {
      y = this.drawTable(doc, [[this.translation.t('reports.pdf.Product'), this.translation.t('reports.pdf.Presses'), this.translation.t('reports.pdf.Press_Production'), this.translation.t('reports.pdf.Released_Output')]],
        breakdown.map(b => [b.productName, this.fmtNum(b.presses), this.fmtNum(b.produced), this.fmtNum(b.releasedOutput)]), y);
    } else {
      y = this.drawNoData(doc, y);
    }

    y += 5;
    y = this.checkPageBreak(doc, y, 20, p);
    y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Overall_KPIs'), y);
    y = this.drawTable(doc, [[this.translation.t('reports.pdf.KPI'), this.translation.t('reports.pdf.Value')]], this.buildOverallKpiRows(stats), y);
  }

  /**
   * Complete report Overall KPIs. Press output is explicitly labeled as Output
   * per Press (pieces / presses) — it is operational throughput, NOT an
   * operational efficiency figure. Time Efficiency lives in the Executive
   * Summary as a weighted SUM(run)/SUM(available) ratio.
   */
  private buildOverallKpiRows(stats: {
    totalPresses: number; totalProduced: number; totalCost: number | null;
    totalOvertime: number; totalDowntime: number;
    passRate: string; passed: number; assessed: number;
  }): string[][] {
    return [
      [this.translation.t('reports.pdf.Output_per_Press'), stats.totalPresses > 0 ? this.translation.t('reports.pdf.outputRatio', { pieces: this.fmtNum(stats.totalProduced), presses: this.fmtNum(stats.totalPresses) }) : this.translation.t('reports.pdf.No_data')],
      [this.translation.t('reports.pdf.Quality_Performance'), this.translation.t('reports.pdf.qualityRatio', { rate: stats.passRate, passed: stats.passed, assessed: stats.assessed })],
      [this.translation.t('reports.pdf.Material_Cost'), this.fmtCurrency(stats.totalCost)],
      [this.translation.t('reports.pdf.Operational_Time'), this.translation.t('reports.pdf.operationalTime', { overtime: stats.totalOvertime, downtime: stats.totalDowntime })]
    ];
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PDF: DAILY / MONTHLY OPERATIONAL REPORTS (landscape)
  // ═══════════════════════════════════════════════════════════════════════════

  private fmtM3(v: number | typeof CONFIGURATION_REQUIRED | null): string {
    if (v === null) return '—';
    return typeof v === 'number' ? v.toFixed(2) : v;
  }

  private hasOperationalData(p: ReportParams): boolean {
    return p.productions.length > 0 || p.releases.length > 0 || p.materials.length > 0 || p.qualityTests.length > 0;
  }

  // ─── Daily Operational Report: light black-and-white presentation ─────────

  /** Light, low-ink table visuals used by every Daily table. Omitted params keep the existing dark style for other report types. */
  private dailyVisuals(fontSize = 7, compact = false): PdfTableVisuals {
    return {
      fontSize,
      headerFontSize: fontSize,
      headerFillColor: this.BW_HEADER_FILL,
      headerTextColor: this.BW_TEXT,
      textColor: this.BW_TEXT,
      lineColor: this.BW_RULE,
      lineWidth: 0.18,
      cellPadding: compact ? 1.4 : 1.8,
      theme: 'grid',
      disableAlternateRows: true,
      footer: false
    };
  }

  /** Explicit per-column widths (sum = 269 mm usable) + right alignment for numeric columns. */
  private dailyColStyles(widths: number[], rightAligned: number[]): Record<number, object> {
    const styles: Record<number, object> = {};
    widths.forEach((w, i) => {
      const style: { cellWidth: number; halign: 'left' | 'right' } = { cellWidth: w, halign: 'left' };
      if (rightAligned.includes(i)) {
        style.halign = 'right';
      }
      styles[i] = style;
    });
    return styles;
  }

  /** Compact B/W letterhead: TPMS / system name left, report title + ref right, period + generated, thin rule. */
  private drawDailyHeader(doc: jsPDF, p: ReportParams, title: string): number {
    const pageW = doc.internal.pageSize.getWidth();
    const m = 14;

    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(...this.BW_TEXT);
    doc.text('TPMS', m, 14);
    doc.text(title.toUpperCase(), pageW - m, 14, { align: 'right' });

    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...this.BW_MUTED);
    doc.text(this.translation.t('reports.pdf.Production_Management_System'), m, 18.5);
    doc.text(this.translation.t('reports.pdf.ref', { ref: `RPT-${Date.now().toString(36).toUpperCase().slice(-6)}` }), pageW - m, 18.5, { align: 'right' });

    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...this.BW_MUTED);
    doc.text(this.translation.t('reports.pdf.Report_Period_'), m, 24.5);
    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'bold');
    doc.setTextColor(...this.BW_TEXT);
    doc.text(`${this.fmtDate(p.range.startDate)} – ${this.fmtDate(p.range.endDate)}`, m + 22, 24.5, { maxWidth: 115 });

    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'normal');
    doc.setTextColor(...this.BW_MUTED);
    doc.text(this.translation.t('reports.pdf.Generated_'), pageW - m - 125, 24.5);
    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'bold');
    doc.setTextColor(...this.BW_TEXT);
    doc.text(this.fmtDate(new Date().toISOString().substring(0, 10)), pageW - m - 125 + 16, 24.5, { maxWidth: 100 });

    doc.setDrawColor(...this.BW_SECTION_LINE);
    doc.setLineWidth(0.3);
    doc.line(m, 27, pageW - m, 27);

    return 30;
  }

  /** Light-bordered KPI/metric cells: bold value + small muted label, used for the KPI ribbon and Quality summary. */
  private drawDailyCells(doc: jsPDF, items: { label: string; value: string }[], startY: number, colsPerRow: number, rowHeight: number, valueSize: number): number {
    const pageW = doc.internal.pageSize.getWidth();
    const margin = 14;
    const gap = 2;
    const cellW = (pageW - margin * 2 - (colsPerRow - 1) * gap) / colsPerRow;

    doc.setDrawColor(...this.BW_RULE);
    doc.setLineWidth(0.2);

    items.forEach((item, i) => {
      const col = i % colsPerRow;
      const row = Math.floor(i / colsPerRow);
      const cx = margin + col * (cellW + gap);
      const cy = startY + row * (rowHeight + gap);

      doc.roundedRect(cx, cy, cellW, rowHeight, 1, 1, 'S');

      doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'bold');
      doc.setFontSize(valueSize);
      doc.setTextColor(...this.BW_TEXT);
      doc.text(item.value, cx + 3, cy + rowHeight / 2, { maxWidth: cellW - 6 });

      doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'normal');
      doc.setFontSize(5.5);
      doc.setTextColor(...this.BW_MUTED);
      doc.text(item.label, cx + 3, cy + rowHeight - 3, { maxWidth: cellW - 6 });
    });

    const rows = Math.ceil(items.length / colsPerRow);
    return startY + rows * (rowHeight + gap) + 2;
  }

  /** Uppercase bold heading + thin rule. */
  private drawDailySectionTitle(doc: jsPDF, title: string, y: number): number {
    const pageW = doc.internal.pageSize.getWidth();
    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...this.BW_TEXT);
    doc.text(title.toUpperCase(), 14, y);
    doc.setDrawColor(...this.BW_RULE);
    doc.setLineWidth(0.2);
    doc.line(14, y + 1.6, pageW - 14, y + 1.6);
    return y + 6.5;
  }

  /** Real page numbers: redrawn on every page so each shows "Page X of Y". */
  private drawDailyFooters(doc: jsPDF, label: string): void {
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const total = doc.getNumberOfPages();
    for (let i = 1; i <= total; i++) {
      doc.setPage(i);
      doc.setFillColor(255, 255, 255);
      doc.rect(0, pageH - 7, pageW, 7, 'F');
      doc.setDrawColor(...this.BW_RULE);
      doc.setLineWidth(0.2);
      doc.line(14, pageH - 13.5, pageW - 14, pageH - 13.5);
      doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(...this.BW_MUTED);
      doc.text(`TPMS - ${label}`, 14, pageH - 8);
      doc.text(this.translation.t('reports.pdf.pageOf', { page: i, total }), pageW - 14, pageH - 8, { align: 'right' });
    }
    doc.setPage(total);
  }

  private drawLineOpsTable(doc: jsPDF, lines: ReportLineOpsRow[], y: number, columnStyles?: Record<number, object>, visuals?: PdfTableVisuals): number {
    return this.drawTable(doc, [[this.translation.t('reports.pdf.Line'), this.translation.t('reports.pdf.Pressed_Product_s_'), this.translation.t('reports.pdf.Released_Product_s_'), this.translation.t('reports.pdf.Shift'), this.translation.t('reports.pdf.Presses'), this.translation.t('reports.pdf.Produced'), this.translation.t('reports.pdf.Released'), this.translation.t('reports.pdf.Mix'), this.translation.t('reports.pdf.Cement_kg_compact'), this.translation.t('reports.pdf.Sand_m_compact'), this.translation.t('reports.pdf.Agg_m_compact'), this.translation.t('reports.pdf.Water_L_compact'), this.translation.t('reports.pdf.DT_min_'), this.translation.t('reports.pdf.Avail_min_'), this.translation.t('reports.pdf.Run_min_'), this.translation.t('reports.pdf.Time_Eff_'), this.translation.t('reports.pdf.Samples'), this.translation.t('reports.pdf.Passed'), this.translation.t('reports.pdf.Failed')]],
      lines.map(l => [
        l.lineName, l.pressedProductsLabel, l.releasedProductsLabel, l.shiftsLabel,
        this.fmtNum(l.presses), this.fmtNum(l.produced), this.fmtNum(l.releasedOutput), this.fmtNum(l.mixCount),
        this.fmtNum(l.cementKg), this.fmtM3(l.sandM3), this.fmtM3(l.aggregateM3), this.fmtNum(l.waterL),
        this.fmtNum(l.downtimeMinutes), this.fmtNum(l.availableMinutes), this.fmtNum(l.actualRunMinutes),
        `${l.timeEfficiency.toFixed(1)}%`, String(l.samples), String(l.passed), String(l.failed)
      ]), y, columnStyles, false, visuals);
  }

  /** Height reserved for the Quality summary block (title + header + six metric rows). */
  private static readonly QUALITY_SUMMARY_BLOCK_HEIGHT = 84;

  private drawQualityMetricsTable(doc: jsPDF, q: { recorded: number; assessed: number; passed: number; failed: number; passRate: string }, y: number, columnStyles?: Record<number, object>, visuals?: PdfTableVisuals): number {
    return this.drawTable(doc, [[this.translation.t('reports.pdf.Metric'), this.translation.t('reports.pdf.Value')]], [
      [this.translation.t('reports.pdf.Samples_Recorded'), String(q.recorded)],
      [this.translation.t('reports.pdf.Samples_Assessed'), String(q.assessed)],
      [this.translation.t('reports.pdf.Samples_Passed'), String(q.passed)],
      [this.translation.t('reports.pdf.Samples_Failed'), String(q.failed)],
      [this.translation.t('reports.pdf.Samples_Pending_Configuration'), String(q.recorded - q.assessed)],
      [this.translation.t('reports.pdf.Sample_Pass_Rate'), `${q.passRate}%`]
    ], y, columnStyles, false, visuals);
  }

  private buildPdfDaily(doc: jsPDF, p: ReportParams): void {
    const kpis = this.buildOperationKpis(p);
    const breakdown = this.buildProductBreakdown(p);
    const prodOutput = this.buildProductionOutput(p);
    const lines = this.buildLineOperations(p);
    const materials = this.buildMaterialUsageRows(p);
    const q = this.qualityStats(p.qualityTests);
    const reportLabel = this.translation.t('reports.pdf.Daily_Operational_Report');

    this.drawDailyHeader(doc, p, reportLabel);

    let y = this.drawDailyCells(doc, [
      { label: this.translation.t('reports.pdf.Press_Production'), value: this.fmtNum(kpis.produced) },
      { label: this.translation.t('reports.pdf.Total_Presses'), value: this.fmtNum(kpis.presses) },
      { label: this.translation.t('reports.pdf.Released_Output'), value: this.fmtNum(kpis.released) },
      { label: this.translation.t('reports.pdf.Total_Mixes'), value: this.fmtNum(kpis.mixes) },
      { label: this.translation.t('reports.pdf.Time_Efficiency'), value: `${kpis.timeEfficiency.toFixed(1)}%` },
      { label: this.translation.t('reports.pdf.Sample_Pass_Rate'), value: `${q.passRate}%` }
    ], 33, 6, 13, 11);

    if (!this.hasOperationalData(p)) {
      y = this.drawNoData(doc, y);
      if (!p.maintenance) this.drawDailyFooters(doc, reportLabel);
      return;
    }

    y = this.checkPageBreak(doc, y, 24, p);
    y = this.drawDailySectionTitle(doc, this.translation.t('reports.pdf.Product_Breakdown'), y);
    y = this.drawTable(doc, [[this.translation.t('reports.pdf.Product'), this.translation.t('reports.pdf.Presses'), this.translation.t('reports.pdf.Press_Production'), this.translation.t('reports.pdf.Released_Output')]],
      breakdown.map(b => [b.productName, this.fmtNum(b.presses), this.fmtNum(b.produced), this.fmtNum(b.releasedOutput)]),
      y,
      this.dailyColStyles([136, 38, 50, 45], [1, 2, 3]),
      false,
      this.dailyVisuals(7));

    y += 3;
    y = this.checkPageBreak(doc, y, 24, p);
    y = this.drawDailySectionTitle(doc, this.translation.t('reports.pdf.Production_Output'), y);
    y = this.drawTable(doc, [[this.translation.t('reports.pdf.Date'), this.translation.t('reports.pdf.Line'), this.translation.t('reports.pdf.Product'), this.translation.t('reports.pdf.Presses'), this.translation.t('reports.pdf.Press_Production'), this.translation.t('reports.pdf.Released_Output')]],
      prodOutput.map(po => [po.date, po.lineName, po.productName, this.fmtNum(po.presses), this.fmtNum(po.produced), this.fmtNum(po.releasedOutput)]),
      y,
      this.dailyColStyles([26, 55, 76, 30, 44, 38], [3, 4, 5]),
      false,
      this.dailyVisuals(7));

    y += 3;
    y = this.checkPageBreak(doc, y, 24, p);
    y = this.drawDailySectionTitle(doc, this.translation.t('reports.pdf.Line_Level_Operations'), y);
    y = this.drawLineOpsTable(doc, lines, y,
      this.dailyColStyles([26, 52, 32, 10, 11, 13, 10, 9, 12, 10, 10, 9, 9, 10, 9, 13, 8, 8, 8], [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]),
      this.dailyVisuals(6.6, true));

    y += 3;
    y = this.checkPageBreak(doc, y, 24, p);
    y = this.drawDailySectionTitle(doc, this.translation.t('reports.pdf.Materials_by_Record'), y);
    y = this.drawTable(doc, [[this.translation.t('reports.pdf.Date'), this.translation.t('reports.pdf.Line'), this.translation.t('reports.pdf.Mix'), this.translation.t('reports.pdf.Cement_kg_'), this.translation.t('reports.pdf.Sand_kg_'), this.translation.t('reports.pdf.Sand_m_'), this.translation.t('reports.pdf.Agg_kg_'), this.translation.t('reports.pdf.Agg_m_'), this.translation.t('reports.pdf.Water_L_')]],
      materials.map(m => [m.date, m.lineName, this.fmtNum(m.mixCount), this.fmtNum(m.cementKg), this.fmtNum(m.sandKg), this.fmtM3(m.sandM3), this.fmtNum(m.aggregateKg), this.fmtM3(m.aggregateM3), this.fmtNum(m.waterL)]),
      y,
      this.dailyColStyles([26, 68, 22, 34, 36, 27, 26, 18, 12], [2, 3, 4, 5, 6, 7, 8]),
      false,
      this.dailyVisuals(7));

    y += 3;
    y = this.checkPageBreak(doc, y, 24, p);
    y = this.drawDailySectionTitle(doc, this.translation.t('reports.pdf.Quality_Summary'), y);
    y = this.drawQualityMetricsTable(doc, q, y,
      this.dailyColStyles([215, 54], [1]),
      this.dailyVisuals(7));

    if (!p.maintenance) this.drawDailyFooters(doc, reportLabel);
  }

  private buildPdfMonthly(doc: jsPDF, p: ReportParams): void {
    this.drawHeader(doc, this.translation.t('reports.pdf.Monthly_Operational_Report'));
    const kpis = this.buildOperationKpis(p);
    const breakdown = this.buildProductBreakdown(p);
    const lines = this.buildLineOperations(p);
    const materials = this.buildLineMaterialRows(p);
    const q = this.qualityStats(p.qualityTests);

    let y = this.drawMetadata(doc, p, this.translation.t('reports.pdf.Monthly'), 40);
    y = this.drawSummaryCards(doc, [
      { label: this.translation.t('reports.pdf.Total_Produced'), value: this.fmtNum(kpis.produced), color: this.BRAND_DARK },
      { label: this.translation.t('reports.pdf.Total_Presses'), value: this.fmtNum(kpis.presses), color: this.BRAND_GOLD },
      { label: this.translation.t('reports.pdf.Released_Output'), value: this.fmtNum(kpis.released), color: [63, 125, 90] },
      { label: this.translation.t('reports.pdf.Total_Mixes'), value: this.fmtNum(kpis.mixes), color: [70, 130, 180] },
      { label: this.translation.t('reports.pdf.Time_Efficiency'), value: `${kpis.timeEfficiency.toFixed(1)}%`, color: [180, 130, 50] },
      { label: this.translation.t('reports.pdf.Sample_Pass_Rate'), value: `${q.passRate}%`, color: [160, 82, 45] }
    ], y);

    if (!this.hasOperationalData(p)) {
      y = this.drawNoData(doc, y);
      return;
    }

    y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Monthly_Production_Output_by_Product'), y);
    y = this.drawTable(doc, [[this.translation.t('reports.pdf.Product'), this.translation.t('reports.pdf.Total_Presses'), this.translation.t('reports.pdf.Total_Produced'), this.translation.t('reports.pdf.Total_Released')]],
      breakdown.map(b => [b.productName, this.fmtNum(b.presses), this.fmtNum(b.produced), this.fmtNum(b.releasedOutput)]), y);

    y += 3;
    y = this.checkPageBreak(doc, y, 20, p);
    y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Monthly_Line_Summary'), y);
    y = this.drawLineOpsTable(doc, lines, y);

    y += 3;
    y = this.checkPageBreak(doc, y, 20, p);
    y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Monthly_Materials_by_Line'), y);
    y = this.drawTable(doc, [[this.translation.t('reports.pdf.Line'), this.translation.t('reports.pdf.Mix'), this.translation.t('reports.pdf.Cement_kg_'), this.translation.t('reports.pdf.Sand_kg_'), this.translation.t('reports.pdf.Sand_m_'), this.translation.t('reports.pdf.Agg_kg_'), this.translation.t('reports.pdf.Agg_m_'), this.translation.t('reports.pdf.Water_L_')]],
      materials.map(m => [m.lineName, this.fmtNum(m.mixCount), this.fmtNum(m.cementKg), this.fmtNum(m.sandKg), this.fmtM3(m.sandM3), this.fmtNum(m.aggregateKg), this.fmtM3(m.aggregateM3), this.fmtNum(m.waterL)]), y);

    y += 3;
    y = this.checkPageBreak(doc, y, 20, p);
    y = this.drawSectionTitle(doc, this.translation.t('reports.pdf.Monthly_Quality_Summary'), y);
    y = this.drawQualityMetricsTable(doc, q, y);
  }

  // ─── No Data Message ───────────────────────────────────────────────────────

  private drawNoData(doc: jsPDF, y: number): number {
    const pageW = doc.internal.pageSize.getWidth();
    doc.setFont(this.translation.isArabic() ? this.ARABIC_FONT : 'helvetica', this.translation.isArabic() ? 'normal' : 'italic');
    doc.setFontSize(9);
    doc.setTextColor(...this.TEXT_LIGHT);
    doc.text(this.translation.t('reports.pdf.No_data_available_for_this_report_type_in_the_selected_date_range_'), pageW / 2, y + 5, { align: 'center' });
    return y + 15;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // HELPERS
  // ═══════════════════════════════════════════════════════════════════════════

  // ─── Daily / Monthly Operational Report Builder Helpers ─────────────────────

  private buildOperationKpis(p: ReportParams): ReportOperationKpis {
    let presses = 0;
    let produced = 0;
    p.productions.forEach(pr => {
      presses += pr.presses || 0;
      produced += pr.produced || 0;
    });
    const released = p.releases.reduce((s, r) => s + (r.releasedQuantity || 0), 0);
    const mixes = p.materials.reduce((s, m) => s + (m.mixCount || 0), 0);
    const cementKg = this.materialKgByName(p, 'Cement');
    const sandKg = this.materialKgByName(p, 'Sand');
    const aggregateKg = this.materialKgByName(p, 'Aggregate');
    const waterL = this.materialKgByName(p, 'Water');

    let downtime = 0;
    const time = this.timeAggregate(p);
    const q = this.qualityStats(p.qualityTests);

    return {
      presses, produced, released, mixes, cementKg, sandKg,
      sandM3: this.cubicDisplay(sandKg, this.conversionFactorByName('Sand', p.materialsMaster)),
      aggregateKg,
      aggregateM3: this.cubicDisplay(aggregateKg, this.conversionFactorByName('Aggregate', p.materialsMaster)),
      waterL, downtime: time.totalDowntimeMinutes, timeEfficiency: Number(time.timeEfficiency),
      qualityRecorded: q.recorded,
      qualityAssessed: q.assessed,
      qualityPassed: q.passed,
      qualityFailed: q.failed,
      qualityRate: q.passRate
    };
  }

  /**
   * Report kg → m³ via the configured per-material factor (Material master).
   * A missing/zero factor yields CONFIGURATION_REQUIRED — never a fabricated
   * number. Stored kg values are NEVER mutated.
   */
  private cubicDisplay(kg: number | null, factor: number | undefined): number | typeof CONFIGURATION_REQUIRED | null {
    // Nothing entered means nothing to convert: a dash, not 0.00 m³.
    if (kg === null) return null;
    const res = MaterialConversionUtil.kgToM3(kg, factor);
    return res.status === OK ? res.cubicMeters : CONFIGURATION_REQUIRED;
  }

  private conversionFactorByName(name: string, materialsMaster: Material[]): number | undefined {
    const n = name.toLowerCase();
    return materialsMaster.find(m => (m.name || '').toLowerCase() === n)?.conversionKgPerM3;
  }

  private materialKgByName(p: ReportParams, name: string): number | null {
    const n = name.toLowerCase();
    let total: number | null = null;
    p.materials.forEach(rec => {
      (rec.materials || []).forEach(item => {
        if ((item.materialName || '').toLowerCase() === n) total = this.addQuantity(total, item.actualQuantity);
      });
    });
    return total;
  }

  /**
   * Adds a quantity that may be "not entered" (null). A null never drags a
   * total to zero: it is skipped, and a total with nothing added stays null so
   * the report can print a dash instead of a zero the operator never measured.
   */
  private addQuantity(total: number | null, value: number | null | undefined): number | null {
    if (value === null || value === undefined || !Number.isFinite(value)) return total;
    return (total ?? 0) + value;
  }

  /**
   * True when the stored per-mix standard quantity is a positive configured
   * value. A missing/zero standard means the recipe was NOT configured at entry
   * time — the report must then show 'Not Configured' for Theoretical and '—'
   * for Variance, never 0 or Actual − 0.
   */
  private materialStandardConfigured(perMixStandard: number | undefined): boolean {
    return typeof perMixStandard === 'number' && Number.isFinite(perMixStandard) && perMixStandard > 0;
  }

  // ─── Authoritative time & cost helpers ────────────────────────────────────

  /**
   * AUTHORITATIVE time aggregation. The base available window is 390 minutes per
   * Line per DAY plus overtime*60 — it is NEVER multiplied by the number of
   * products, sessions, records or lines. Entries are grouped by date|lineId so
   * several production rows or sessions for one Line on the same day still yield
   * exactly one 390-minute day per Line.
   */
  private timeAggregate(p: ReportParams): {
    totalAvailableMinutes: number;
    totalActualRunMinutes: number;
    totalDowntimeMinutes: number;
    totalOvertimeHours: number;
    timeEfficiency: string;
  } {
    const byDay = new Map<string, { overtimeHours: number; downtimeMinutes: number }>();
    p.sessions.forEach(s => {
      (s.dailyLineTime || []).forEach(d => {
        const key = `${s.date}_${d.lineId}`;
        const acc = byDay.get(key) ?? { overtimeHours: 0, downtimeMinutes: 0 };
        acc.overtimeHours += d.overtimeHours || 0;
        acc.downtimeMinutes += d.downtimeMinutes || 0;
        byDay.set(key, acc);
      });
    });

    let available = 0, run = 0, downtime = 0, overtime = 0;
    byDay.forEach(day => {
      const eff = EfficiencyUtil.calculateEfficiency(day.overtimeHours, day.downtimeMinutes);
      available += eff.availableMinutes;
      run += eff.actualRunMinutes;
      downtime += day.downtimeMinutes;
      overtime += day.overtimeHours;
    });
    const timeEfficiency = available > 0 ? ((run / available) * 100).toFixed(1) : '0.0';
    return {
      totalAvailableMinutes: available,
      totalActualRunMinutes: run,
      totalDowntimeMinutes: downtime,
      totalOvertimeHours: overtime,
      timeEfficiency
    };
  }

  /** Same authoritative rule scoped to one Line (used for per-line rows). */
  private lineTimeAggregate(p: ReportParams, lineId: string): {
    availableMinutes: number;
    actualRunMinutes: number;
    timeEfficiency: number;
  } {
    const byDay = new Map<string, { overtimeHours: number; downtimeMinutes: number }>();
    p.sessions.forEach(s => {
      (s.dailyLineTime || []).forEach(d => {
        if (d.lineId !== lineId) return;
        const key = `${s.date}_${d.lineId}`;
        const acc = byDay.get(key) ?? { overtimeHours: 0, downtimeMinutes: 0 };
        acc.overtimeHours += d.overtimeHours || 0;
        acc.downtimeMinutes += d.downtimeMinutes || 0;
        byDay.set(key, acc);
      });
    });

    let available = 0, run = 0;
    byDay.forEach(day => {
      const eff = EfficiencyUtil.calculateEfficiency(day.overtimeHours, day.downtimeMinutes);
      available += eff.availableMinutes;
      run += eff.actualRunMinutes;
    });
    return {
      availableMinutes: available,
      actualRunMinutes: run,
      timeEfficiency: available > 0 ? (run / available) * 100 : 0
    };
  }

  /**
   * Demo (business-unverified) unit-costs never appear in operational reports.
   * Their price cells render as '—' and totals containing them are unavailable;
   * the master config itself is never touched.
   */
  private isDemoCost(p: ReportParams, materialId?: string): boolean {
    if (!materialId) return false;
    return (p.unitCostsMaster ?? []).some(c => c.materialId === materialId && c.demo === true);
  }

  /** Snapshot cost is unavailable when unconfigured, incompatible or demo/unverified. */
  private effectiveItemCost(p: ReportParams, item: { materialId?: string; unitCost?: number | null; totalCost?: number | null; dimensionOk?: boolean }):
    { unitCost: number | null; totalCost: number | null } {
    if (this.isDemoCost(p, item.materialId)) {
      return { unitCost: null, totalCost: null };
    }
    const cost = MaterialPresentationUtil.itemCost({
      dimensionOk: item.dimensionOk,
      unitCost: item.unitCost ?? undefined,
      totalCost: item.totalCost ?? undefined
    });
    return { unitCost: cost === null ? null : item.unitCost!, totalCost: cost };
  }

  /** Incomplete item coverage never masquerades as a complete record total. */
  private effectiveRecordCost(p: ReportParams, rec: MaterialRecord): number | null {
    if ((rec.materials || []).length > 0) {
      return MaterialPresentationUtil.sum(rec.materials.map(it => this.effectiveItemCost(p, it).totalCost));
    }
    return MaterialPresentationUtil.recordCost(rec);
  }

  /**
   * Product-level Production vs Released Output.
   * Independent transactions — NO genealogy implied. Legacy releases without a
   * productId are labeled "Unattributed Release" (never invented onto a product).
   */
  private buildProductBreakdown(p: ReportParams): ReportProductBreakdownRow[] {
    const productMap = this.buildMap(p.products);
    const rows = new Map<string, ReportProductBreakdownRow>();
    const keyOf = (productId?: string): string =>
      productId ? (productMap.get(productId) ?? `Product ${productId.substring(0, 8)}`) : 'Unattributed Release';

    p.productions.forEach(pr => {
      const key = keyOf(pr.productId);
      const row = rows.get(key) ?? { productName: key, presses: 0, produced: 0, releasedOutput: 0 };
      row.presses += pr.presses || 0;
      row.produced += pr.produced || 0;
      rows.set(key, row);
    });

    p.releases.forEach(r => {
      const key = keyOf(r.productId);
      const row = rows.get(key) ?? { productName: key, presses: 0, produced: 0, releasedOutput: 0 };
      row.releasedOutput += r.releasedQuantity || 0;
      rows.set(key, row);
    });

    return Array.from(rows.values())
      .sort((a, b) => (b.produced + b.releasedOutput) - (a.produced + a.releasedOutput));
  }

  /**
   * Production + Released Output comparison rows (per date / line / product).
   * Unions both transactions so a manager can read production output and
   * released output side by side without implying traceability.
   */
  private buildProductionOutput(p: ReportParams): ReportProductionOutputRow[] {
    const productMap = this.buildMap(p.products);
    const lineMap = this.buildMap(p.lines);
    const map = new Map<string, ReportProductionOutputRow>();
    const keyOf = (productId?: string): string =>
      productId ? (productMap.get(productId) ?? `Product ${productId.substring(0, 8)}`) : 'Unattributed Release';

    p.productions.forEach(pr => {
      const key = `${pr.date}|${pr.lineId}|${keyOf(pr.productId)}`;
      const entry = map.get(key) ?? {
        date: pr.date,
        lineName: lineMap.get(pr.lineId) ?? pr.lineId,
        productName: keyOf(pr.productId),
        presses: 0, produced: 0, releasedOutput: 0
      };
      entry.presses += pr.presses || 0;
      entry.produced += pr.produced || 0;
      map.set(key, entry);
    });

    p.releases.forEach(r => {
      const lineKey = r.lineId ?? '';
      const key = `${r.releaseDate.substring(0, 10)}|${lineKey}|${keyOf(r.productId)}`;
      const entry = map.get(key) ?? {
        date: r.releaseDate.substring(0, 10),
        lineName: r.lineId ? (lineMap.get(r.lineId) ?? r.lineId) : 'Unknown Line',
        productName: keyOf(r.productId),
        presses: 0, produced: 0, releasedOutput: 0
      };
      entry.releasedOutput += r.releasedQuantity || 0;
      map.set(key, entry);
    });

    return Array.from(map.values())
      .sort((a, b) => a.date.localeCompare(b.date) || a.lineName.localeCompare(b.lineName));
  }

  /**
   * Per-line operational rows for the daily/monthly reports. Lines appear when
   * they have ANY activity (production, release, materials, quality, downtime
   * or overtime). Multi-product lines carry a full product breakdown.
   * Time efficiency is delegated to EfficiencyUtil (authoritative).
   */
  private buildLineOperations(p: ReportParams): ReportLineOpsRow[] {
    const lineNameMap = this.buildMap(p.lines);
    const productMap = this.buildMap(p.products);
    const shiftMap = this.buildMap(p.shifts);
    const sessionMap = this.buildSessionMap(p.sessions);

    const rows = new Map<string, ReportLineOpsRow>();
    const shiftIds = new Map<string, Set<string>>();

    const rowOf = (lineId: string, fallbackName?: string): ReportLineOpsRow => {
      let row = rows.get(lineId);
      if (!row) {
        row = {
          lineId,
          lineName: lineNameMap.get(lineId) ?? fallbackName ?? `Line ${lineId.substring(0, 8)}`,
          products: [], productLabel: '', pressedProductsLabel: '', releasedProductsLabel: '', shiftsLabel: '',
          presses: 0, produced: 0, releasedOutput: 0, mixCount: 0,
          cementKg: null, sandKg: null, sandM3: null, aggregateKg: null, aggregateM3: null, waterL: null,
          downtimeMinutes: 0, overtimeHours: 0,
          availableMinutes: 0, actualRunMinutes: 0, timeEfficiency: 0,
          samples: 0, passed: 0, failed: 0
        };
        rows.set(lineId, row);
        shiftIds.set(lineId, new Set<string>());
      }
      return row;
    };

    const upsertProduct = (row: ReportLineOpsRow, productName: string, presses: number, produced: number, releasedOutput: number) => {
      const existing = row.products.find(pd => pd.productName === productName);
      if (existing) {
        existing.presses += presses;
        existing.produced += produced;
        existing.releasedOutput += releasedOutput;
      } else {
        row.products.push({ productName, presses, produced, releasedOutput });
      }
    };

    const productNameOf = (productId?: string): string =>
      productId ? (productMap.get(productId) ?? `Product ${productId.substring(0, 8)}`) : 'Unattributed Release';

    p.productions.forEach(pr => {
      const row = rowOf(pr.lineId);
      row.presses += pr.presses || 0;
      row.produced += pr.produced || 0;
      upsertProduct(row, productNameOf(pr.productId), pr.presses || 0, pr.produced || 0, 0);
      const session = this.findSession(pr, sessionMap);
      if (session?.shiftId) shiftIds.get(row.lineId)!.add(session.shiftId);
    });

    p.releases.forEach(r => {
      if (!r.lineId) return;
      const row = rowOf(r.lineId);
      row.releasedOutput += r.releasedQuantity || 0;
      upsertProduct(row, productNameOf(r.productId), 0, 0, r.releasedQuantity || 0);
    });

    p.materials.forEach(rec => {
      if (!rec.lineId) return;
      const row = rowOf(rec.lineId);
      row.mixCount += rec.mixCount || 0;
      if (rec.shiftId) shiftIds.get(row.lineId)!.add(rec.shiftId);
      (rec.materials || []).forEach(item => {
        const name = (item.materialName || '').toLowerCase();
        if (name === 'cement') row.cementKg = this.addQuantity(row.cementKg, item.actualQuantity);
        else if (name === 'sand') row.sandKg = this.addQuantity(row.sandKg, item.actualQuantity);
        else if (name === 'aggregate') row.aggregateKg = this.addQuantity(row.aggregateKg, item.actualQuantity);
        else if (name === 'water') row.waterL = this.addQuantity(row.waterL, item.actualQuantity);
      });
    });

    p.qualityTests.forEach(q => {
      if (!q.lineId) return;
      const row = rowOf(q.lineId);
      const samples = (q.samples || []).filter(s => !!s);
      if (samples.length > 0) {
        row.samples += samples.length;
        samples.forEach(s => {
          if (s.compressionResult === 'PASS') row.passed++;
          else if (s.compressionResult === 'FAIL') row.failed++;
        });
      } else {
        row.samples += 1;
        if (q.result === 'PASS') row.passed++;
        else if (q.result === 'FAIL') row.failed++;
      }
    });

    p.sessions.forEach(s => {
      (s.dailyLineTime || []).forEach(d => {
        const row = rowOf(d.lineId, d.lineName);
        row.downtimeMinutes += d.downtimeMinutes || 0;
        row.overtimeHours += d.overtimeHours || 0;
        if (s.shiftId) shiftIds.get(row.lineId)!.add(s.shiftId);
      });
    });

    const result = Array.from(rows.values());
    result.forEach(row => {
      const eff = this.lineTimeAggregate(p, row.lineId);
      row.availableMinutes = eff.availableMinutes;
      row.actualRunMinutes = eff.actualRunMinutes;
      row.timeEfficiency = eff.timeEfficiency;
      row.sandM3 = this.cubicDisplay(row.sandKg, this.conversionFactorByName('Sand', p.materialsMaster));
      row.aggregateM3 = this.cubicDisplay(row.aggregateKg, this.conversionFactorByName('Aggregate', p.materialsMaster));
      row.products.sort((a, b) => (b.produced + b.releasedOutput) - (a.produced + a.releasedOutput));
      const pressed = row.products.filter(pd => (pd.produced || 0) > 0);
      const released = row.products.filter(pd => (pd.releasedOutput || 0) > 0);
      row.productLabel = row.products.map(pd => pd.productName).join(', ') || '—';
      row.pressedProductsLabel = pressed.length > 0 ? pressed.map(pd => pd.productName).join(', ') : '—';
      row.releasedProductsLabel = released.length > 0 ? released.map(pd => pd.productName).join(', ') : '—';
      row.shiftsLabel = Array.from(shiftIds.get(row.lineId) ?? [])
        .map(id => shiftMap.get(id) ?? id)
        .filter(Boolean)
        .join(', ') || '—';
    });

    return result.sort((a, b) => a.lineName.localeCompare(b.lineName));
  }

  private buildMaterialUsageRows(p: ReportParams): ReportMaterialUsageRow[] {
    const lineMap = this.buildMap(p.lines);
    return p.materials.map(rec => {
      let cementKg: number | null = null, sandKg: number | null = null,
          aggregateKg: number | null = null, waterL: number | null = null;
      (rec.materials || []).forEach(item => {
        const name = (item.materialName || '').toLowerCase();
        if (name === 'cement') cementKg = this.addQuantity(cementKg, item.actualQuantity);
        else if (name === 'sand') sandKg = this.addQuantity(sandKg, item.actualQuantity);
        else if (name === 'aggregate') aggregateKg = this.addQuantity(aggregateKg, item.actualQuantity);
        else if (name === 'water') waterL = this.addQuantity(waterL, item.actualQuantity);
      });
      return {
        date: rec.date,
        lineId: rec.lineId,
        lineName: lineMap.get(rec.lineId) ?? `Line ${rec.lineId.substring(0, 8)}`,
        mixCount: rec.mixCount || 0,
        cementKg, sandKg,
        sandM3: this.cubicDisplay(sandKg, this.conversionFactorByName('Sand', p.materialsMaster)),
        aggregateKg,
        aggregateM3: this.cubicDisplay(aggregateKg, this.conversionFactorByName('Aggregate', p.materialsMaster)),
        waterL
      };
    });
  }

  private buildLineMaterialRows(p: ReportParams): ReportLineMaterialRow[] {
    const lineMap = this.buildMap(p.lines);
    const map = new Map<string, ReportLineMaterialRow>();
    p.materials.forEach(rec => {
      const row = map.get(rec.lineId) ?? {
        lineId: rec.lineId,
        lineName: lineMap.get(rec.lineId) ?? `Line ${rec.lineId.substring(0, 8)}`,
        mixCount: 0, cementKg: null, sandKg: null, sandM3: null, aggregateKg: null, aggregateM3: null, waterL: null
      };
      row.mixCount += rec.mixCount || 0;
      (rec.materials || []).forEach(item => {
        const name = (item.materialName || '').toLowerCase();
        if (name === 'cement') row.cementKg = this.addQuantity(row.cementKg, item.actualQuantity);
        else if (name === 'sand') row.sandKg = this.addQuantity(row.sandKg, item.actualQuantity);
        else if (name === 'aggregate') row.aggregateKg = this.addQuantity(row.aggregateKg, item.actualQuantity);
        else if (name === 'water') row.waterL = this.addQuantity(row.waterL, item.actualQuantity);
      });
      map.set(rec.lineId, row);
    });
    const rows = Array.from(map.values());
    rows.forEach(row => {
      row.sandM3 = this.cubicDisplay(row.sandKg, this.conversionFactorByName('Sand', p.materialsMaster));
      row.aggregateM3 = this.cubicDisplay(row.aggregateKg, this.conversionFactorByName('Aggregate', p.materialsMaster));
    });
    return rows.sort((a, b) => a.lineName.localeCompare(b.lineName));
  }

  private buildMap<T extends { id: string; name: string }>(items: T[]): Map<string, string> {
    return new Map(items.map(item => [item.id, item.name]));
  }

  private buildSessionMap(sessions: ProductionSession[]): Map<string, ProductionSession> {
    const map = new Map<string, ProductionSession>();
    sessions.forEach(s => {
      map.set(s.id, s);
      map.set(`${s.date}_${s.shiftId}_${s.lineId}`, s);
    });
    return map;
  }

  private findSession(prod: Production, sessionMap: Map<string, ProductionSession>): ProductionSession | undefined {
    if (prod.sessionId) {
      const byId = sessionMap.get(prod.sessionId);
      if (byId) return byId;
    }
    return sessionMap.get(`${prod.date}_${prod.shiftId}_${prod.lineId}`);
  }

  private computeStats(p: ReportParams): {
    totalPresses: number; totalProduced: number; totalReleased: number;
    totalOvertime: number; totalDowntime: number; totalMixes: number;
    totalCost: number | null; totalSamples: number; recorded: number; assessed: number;
    passed: number; failed: number; passRate: string;
    timeEfficiency: string;
  } {
    let totalPresses = 0, totalProduced = 0;
    p.productions.forEach(prod => {
      totalPresses += prod.presses || 0;
      totalProduced += prod.produced || 0;
    });

    // Released Output is an independent Output-Release aggregate — never
    // production.releasedOutput. Time comes from the authoritative 390/day/line
    // aggregation (never × products/sessions/records/lines). Total cost excludes
    // demo (business-unverified) unit-costs.
    const totalReleased = p.releases.reduce((s, r) => s + (r.releasedQuantity || 0), 0);
    const time = this.timeAggregate(p);
    const totalOvertime = time.totalOvertimeHours;
    const totalDowntime = time.totalDowntimeMinutes;

    const totalMixes = p.materials.reduce((s, m) => s + (m.mixCount || 0), 0);
    const totalCost = MaterialPresentationUtil.sum(p.materials.map(m => this.effectiveRecordCost(p, m)));
    const qStats = this.qualityStats(p.qualityTests);
    const totalSamples = qStats.recorded;
    const recorded = qStats.recorded;
    const assessed = qStats.assessed;
    const passed = qStats.passed;
    const failed = qStats.failed;
    const passRate = qStats.passRate;

    const timeEfficiency = time.timeEfficiency;

    return { totalPresses, totalProduced, totalReleased, totalOvertime, totalDowntime, totalMixes, totalCost, totalSamples, recorded, assessed, passed, failed, passRate, timeEfficiency };
  }

  private countUnique<T>(items: T[], key: keyof T): number {
    return new Set(items.map(i => i[key])).size;
  }

  private fmtDate(dateStr: string): string {
    if (!dateStr) return '';
    return formatPdfDate(dateStr, this.translation.isArabic() ? 'ar' : 'en');
  }

  /** Null means "not entered": print a dash, never a zero the operator did not type. */
  private duration(value: number, unit: 'min' | 'h'): string {
    return formatPdfDuration(value, unit, this.translation.isArabic() ? 'ar' : 'en');
  }

  private fmtNum(n: number | null): string {
    if (n === null || n === undefined || Number.isNaN(n)) return '—';
    return n.toLocaleString('en-US');
  }

  private fmtCurrency(n: number | null): string {
    if (n === null) return this.translation.t('reports.status.notConfigured');
    return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  private buildFilename(p: ReportParams, ext: string): string {
    const type = p.type.charAt(0).toUpperCase() + p.type.slice(1);
    const today = p.range.endDate;
    return p.range.startDate === p.range.endDate
      ? `TPMS_${type}_Report_${today}.${ext}`
      : `TPMS_${type}_Report_${p.range.startDate}_to_${p.range.endDate}.${ext}`;
  }
}
