# Compiler-free spec runner

`./build-and-run.sh` transpiles the specs that need no Angular TestBed and runs them
under jasmine in plain node:

- `src/app/core/utils/day-first-date.util.spec.ts` (IV-04's parser)
- `src/app/features/reports/reports.service.spec.ts` (the pure `buildReport` specs,
  including IV-01's cost snapshot, IV-02's missing-recipe case and IV-06's legacy
  quality verdicts)

The specs are imported from their real locations, not copied, so these are the same
assertions the Karma gate runs. The stubs only replace `@angular/core` decorators and
`TestBed`, which these specs never use at runtime.

Suites that build a component (the dashboard specs) need the Angular compiler and are
listed as skipped in the output, not reported as passing.
