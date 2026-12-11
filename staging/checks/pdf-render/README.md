# Render a report PDF without the Angular compiler

`bash staging/checks/pdf-render/run.sh` builds five real PDFs (Downtime, Lines,
Output, Costs, Efficiency) from synthetic data and writes them to `/tmp/pdf-render/`.

It works because the PDF layer only formats: the report is built by `buildReport`, the
same function the Reports screen uses, and handed to the PDF service. esbuild bundles
the two TypeScript modules with `@angular/core` replaced by decorator stubs and a
translation that interpolates like the app's, jsPDF and autoTable come from
node_modules, and `pdftoppm` turns the pages into images for inspection.

What it proves: the five layouts print their own report - title, period, KPI cards,
table rows and totals, footer - in English, with day-first dates.
What it does not prove: the Arabic page, the RTL layout, or anything about the app
itself; those need the browser build.
