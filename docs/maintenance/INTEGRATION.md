# TPMS Maintenance integration handoff

The delivery branch is `codex/tpms-maintenance-integration`, based on Instinct's
shared package commit `4a855864ca720619980ac5fa8334e933030cbfee`. The initial
implementation was developed separately on `codex/tpms-maintenance` from
`48b97a2374aad84b0c5654b3dd9b577b0ffbf7cc`. The delivery commits retain the
newer Reports Center export and range query behavior. Instinct's working branch
and the original main checkout were left alone.

## What the module provides

| View | Behavior |
|---|---|
| Maintenance Dashboard | Range, line, shift, session and status filters, fault counts and known downtime per line |
| Records and record details | Paginated list, full fault description and category, production context, optional machine, actual repair times, diagnosis, corrective action, status, notes, repairers and consumed parts |
| Create Maintenance Request and Edit | Stable request ID, multiple faults on the same shift, internal and external repairers, repeatable parts, time preview, validation and a conflict message that preserves the form |
| Maintenance History | Before and after values, the actor's saved name, change time and record version |
| Spare Parts Usage | Consumption grouped by part name and unit, with quantity and number of records |
| Repairer Information | Repairer name and type, with the number of matching fault records |

The editor accepts full timestamps in the device time zone and stores an
offset-aware instant. It keeps timestamp precision when an unrelated field is
edited. Repairs may run past midnight. The operating date is a separate field.
An incomplete interval has no measured duration. Equal start and end times
produce a genuine zero. Duration uses elapsed time between these timestamps.

The application unions overlapping intervals for the same line before adding
the totals for distinct lines. It reports incomplete intervals separately.
This measure is repair interval coverage. It does not assume the factory line
was blocked for the whole shift, and it is distinct from the historical
Production downtime and efficiency metrics. The 390-minute baseline, shift
and overtime rules, efficiency formula, quantity, pieces per press, trolley,
quality, and material conversion calculations were not edited.

On Production, the new-fault link opens Maintenance in another tab with the
current production context, leaving the Production form in place. Historical
events remain visible. The existing Production compatibility path for old
scalar downtime stays in place. A new session association must match the
recorded date, line and shift. Its ID remains in Maintenance history if the
Production session is later changed or removed. The database checks new
associations without adding a constraint that would interfere with existing
Production session deletion.

The Reports Center shows Maintenance faults for Production, Downtime and
Lines. The PDF adds the same section for these reports and for Complete, Daily
and Monthly reports. The selected date range and line are inherited. Shift
and session narrow the fault section, and an exact session excludes unlinked
faults. Existing production figures still use their existing filters,
including the product filter. A failed Maintenance read is labeled separately
from an empty period in the UI and PDF.

Admin can create and edit. Both Admin and User can read. No Maintenance delete
action or grant is exposed. Existing PDF export and source permissions are
retained. The repairer picker uses the existing Admin profile read. Reader
pages use saved repairer names and require no additional profile access.

Parts record a name, positive quantity and unit only. There are no prices,
maintenance costs, stock deductions or inventory transactions.

## Review the delivery

The incremental Git bundle requires the exact base commit above. Verify the
checksum from the delivery manifest before importing. Run these commands in
an isolated checkout of the matching base:

```sh
git bundle verify /path/to/tpms-maintenance-integration.bundle
git fetch /path/to/tpms-maintenance-integration.bundle refs/heads/codex/tpms-maintenance-integration:refs/remotes/maintenance/delivery
git log --oneline 4a85586..refs/remotes/maintenance/delivery
git diff 4a85586..refs/remotes/maintenance/delivery
```

Use the branch delta on a separate review or integration branch. Preserve
Instinct's newer edits in `dashboard.component.ts`, `reports.component.ts`
and `report.service.ts` if the base has since advanced. Apply Maintenance
changes by intent rather than copying those shared files over newer versions.
The per-commit mailbox patches and aggregate diff can also be reviewed without
importing the bundle. The delivery package includes test and PDF evidence.

## Verify without a database

```sh
npm ci
npm run test:maintenance
npm run test:safe
npm run verify:maintenance
npm run verify:rls
npm run build
npm run start:maintenance
```

While that server is running, open `http://127.0.0.1:4300/maintenance?fixture=configured`.
Run `npm run test:maintenance:e2e` from a second terminal with Node 24 and
Chrome. Set `CHROME_BIN` if Chrome uses a different path. Each run uses a new
profile and writes results into a new evidence directory under the OS temp
directory or `MAINTENANCE_EVIDENCE_DIR`. Use `role=User` to view reader
permissions, `fixture=empty` for no rows, and `maintenanceError=1` for a failed
read. Synthetic saved records use only that test tab's session storage.

Unit tests, the isolated test app and the browser harness use synthetic data,
in-memory services and a loopback-only browser profile. The served CSP restricts
connections to the same origin. The test app has no production credentials,
and it runs no database initialization, seed or migration.

For localization validation on Windows, use the checker's explicit root:

```powershell
$env:TPMS_ROOT = (Get-Location).Path
npm run verify:i18n
```

The database prerequisites and authorization gate are in
[`DEFERRED-MIGRATION.md`](DEFERRED-MIGRATION.md). No merge, push, deployment
or database operation is part of this delivery.
