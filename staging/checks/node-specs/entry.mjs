/**
 * Specs that do not need the Angular compiler: pure functions and a pure report
 * builder. They are the same spec files the Karma gate runs - not a copy - so a
 * pass here is the same assertion, executed in plain node.
 */
import '../../../src/app/core/utils/day-first-date.util.spec.ts';
import '../../../src/app/features/reports/reports.service.spec.ts';
import '../../../src/app/core/utils/fetch-all.util.spec.ts';
import '../../../src/app/core/utils/report-cell.util.spec.ts';
import '../../../src/app/core/utils/pdf-locale.util.spec.ts';
import '../../../src/app/core/utils/keyset-paging.util.spec.ts';
