# Production efficiency — factory confirmation pending

No efficiency implementation, 390-minute baseline, aggregation rule, historical figure, shift configuration or overtime rule was changed in Phase 1.

## Existing behavior

- `src/app/core/utils/efficiency.util.ts`: available minutes = 390 + max(0, overtime hours) × 60; runtime = max(0, available − max(0, downtime)); efficiency = runtime / available × 100.
- `src/app/core/utils/production.util.ts` retains its existing separate 390-minute calculation.
- Dashboard `calcStats` and `buildLineStatus` pass every stored daily-line-time entry to the aggregate utility. Each entry contributes a baseline.
- Report `timeAggregate` and `lineTimeAggregate` first group by stored date and line, sum recorded overtime/downtime, and contribute one baseline per date/line.
- Synthetic duplicate date/line entries with 30 and 60 downtime minutes therefore give Dashboard 690/780 = 88.4615% and Report 300/390 = 76.9%. These characterization tests document the current distinction; they do not approve it as factory policy.
- Existing behavior ignores shift clock labels for this calculation. No duration was inferred from ambiguous clock values.

## Required factory decisions before any implementation

1. Confirm full shift definitions, AM/PM meaning and cross-midnight handling.
2. Confirm whether 390 minutes is the effective baseline per shift, date/line or another reporting grain.
3. Confirm treatment of breaks, scheduled downtime and downtime shared across entries.
4. Confirm whether an overtime session adds overtime to the same base shift or represents a separate shift.
5. Confirm whether repeated date/line entries should share a baseline and how overtime/downtime should be deduplicated.
6. Approve any future aggregation/formula change and the separate policy for historical reports.

Automated characterization coverage is in `efficiency.util.spec.ts` and `dashboard.service.spec.ts`. Formula modification remains explicitly **PENDING FACTORY CONFIRMATION AND APPROVAL**.
