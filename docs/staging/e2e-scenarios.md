# End-to-end scenarios for staging

Each scenario is written so a person can run it once and mark it PASS or FAIL
without interpretation. Staging only: no scenario here runs against production.

Format: **Setup** is the state to reach first, **Steps** are what to do,
**Must** is what a correct system shows, **Fails if** is the mistake that matters.

---

## S1 — Production reaches the Dashboard and the reports

- **Setup**: Admin signed in, staging seeded, today's date selected.
- **Steps**: Production, record one line with pieces/press 12 and 150 presses,
  shift Day, supervisor named, save. Open Dashboard. Open Reports, Production,
  same date.
- **Must**: Production list shows the record; Dashboard total production rises by
  1,800; the Production report shows the same 1,800 and the same presses.
- **Fails if**: any screen shows a different total, or the record appears only
  after a hard refresh.

## S2 — Materials: null, zero and a real value stay distinct

- **Setup**: staging seed (one priced material, one unpriced, one zero quantity).
- **Steps**: Materials, open the seeded day. Then enter a new record with Cement
  quantity 0 and save.
- **Must**: the unpriced material shows a dash or "not configured" for cost, never
  0.00; the zero quantity shows 0 and is not treated as missing; the new record's
  cost is 0.00 because its quantity really is zero, not because the price is unknown.
- **Fails if**: an unpriced material shows a cost, or a zero renders as a dash.

## S3 — Quality: a pass and a fail, both linked

- **Setup**: seeded quality tests.
- **Steps**: record one passing test with three samples, then one failing test.
  Open Reports, Quality for that date. Open the Dashboard quality card.
- **Must**: each sample carries its own PASS or FAIL; the failing test raises a
  notification linked to that test; the report and the Dashboard count the same
  samples and the same pass rate.
- **Fails if**: an overall verdict is invented for a test whose samples disagree,
  or the pass rate differs between screens.

## S4 — Output release totals

- **Setup**: seeded production of 1,800 on Line 1.
- **Steps**: release 1,750, then release another 100 for the same day and line.
- **Must**: the second release is accepted only as far as it does not contradict
  the recorded production; the release list shows both entries; the report totals
  match the list.
- **Fails if**: a release is silently merged, or the total on the report differs
  from the sum of the rows.

## S5 — Editing a record

- **Setup**: an existing production record.
- **Steps**: open it, change presses from 150 to 160, save. Open the report.
- **Must**: the stored record shows 160 presses and 1,920 produced; the report
  follows; the edit time is recorded; nothing is duplicated.
- **Fails if**: a second record appears instead of an edit, or the old total stays
  on any screen.

## S6 — Deletes that would break history are refused

- **Setup**: seeded material, product, recipe and unit cost, all referenced.
- **Steps**: try to delete each from Settings.
- **Must**: the material is deactivated instead; the product, the recipe and the
  unit cost refuse the delete and say what references them; nothing is deleted.
- **Fails if**: any row disappears while records point at it.

## S7 — Admin and User permissions

- **Setup**: both staging accounts.
- **Steps**: as User, open every business screen, then try Settings and Users, then
  export a report. As Admin, do the same.
- **Must**: User opens the business screens and exports a PDF of a report it can
  open; Settings and Users are not reachable; a direct REST write with the User's
  token fails with a policy error.
- **Fails if**: the User can write anything, or can read a table it should not.

## S8 — The PDF matches the records

- **Setup**: seeded day with known totals.
- **Steps**: open Reports for that day, note the on-screen totals, export the PDF,
  open the file.
- **Must**: every total in the PDF equals the screen; unrecorded values print as a
  dash, not as zero; Arabic is right-to-left with whole words in the header; the
  footer page numbers run 1, 2, 3 with no repeats.
- **Fails if**: any number differs, or a header word is broken mid-word.

## S9 — A dropped connection

- **Setup**: the app open on a list screen.
- **Steps**: cut the network, trigger a reload of the list, restore the network,
  press retry.
- **Must**: the screen says the read failed and offers a retry; it never shows an
  empty list as if there were no records; retry recovers the list.
- **Fails if**: a failure renders as "no records".

## S10 — Double submission

- **Setup**: a form ready to save.
- **Steps**: double-click save as fast as possible.
- **Must**: exactly one record exists afterwards.
- **Fails if**: two records, or two identical notifications.

## S11 — Dashboard at volume

- **Setup**: dataset S, then M, then L from `perf-datasets.md`.
- **Steps**: cold load, warm load, preset switch, recording each time.
- **Must**: S feels instant; the numbers are recorded for M and L rather than judged
  by feel.
- **Fails if**: the page hangs, or a total changes between the two loads.

---

## How to record the run

| Scenario | Result | Evidence (screenshot, id, time) | Note |
|---|---|---|---|
| S1 | | | |
| S2 | | | |
| S3 | | | |
| S4 | | | |
| S5 | | | |
| S6 | | | |
| S7 | | | |
| S8 | | | |
| S9 | | | |
| S10 | | | |
| S11 | | | |

A scenario with no evidence line is NOT RUN, not PASS.
