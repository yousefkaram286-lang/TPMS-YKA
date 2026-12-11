# What the rendered PDFs were checked against

Run: `bash staging/checks/pdf-render/run.sh /tmp/pdf-render` (English) and
`... /tmp/pdf-render ar` (Arabic). Sixteen PDFs: the eight report kinds in both
languages, from the synthetic data in `render.mjs`.

The figures below were read back out of the PDFs with `pdftotext` and compared with the
source data the report was built from - not with the screen, which needs a browser this
host cannot build.

| report | figures printed in the PDF | source arithmetic |
| --- | --- | --- |
| Production | 7,939.5 produced, 267 presses, 2 products, 2 lines, 2 h overtime, 95 min downtime | 840 + 955.5 + 6,144; 80 + 91 + 96; 0 + 2 + 0; 30 + 45 + 20 |
| Materials | 2 mixes, 2,025.00 cost, 1 material type | 2 records; 400 + 1,625 |
| Quality | 3 samples, 2 passed, 1 failed, 66.7% | three samples, two PASS one FAIL |
| Downtime | 95 minutes, 3 records; 30 / 20 / 45 | three sessions' downtime |
| Lines | 7,939.5 total; Line 1 1,795.5, Line 2 6,144 | 840 + 955.5; 6,144 |
| Output | 500 released, 1 record | one release of 500 |
| Costs | 2,025 cost; Cement 400, Sand 1,625 | 200 x 2 and 3,250 x 0.5 |
| Efficiency | 92.64%, 1,290 minutes; Line 1 900 available / 825 run / 91.67% | 390 + 510 available, downtime subtracted |

Every figure ties. The five computed kinds (Downtime, Lines, Output, Costs, Efficiency)
print the report the screen computed, so a tie here is also a tie with the preview; the
other three aggregate inside the PDF layer and are checked against the same source data.

Arabic: the same eight render, one page each except Quality (2 pages, landscape). The
Arabic pages were inspected visually (title and reference right-aligned, metadata
mirrored, Arabic-Indic digits with U+066C grouping, Arabic headers and footer); the
figures were not re-read from the Arabic text because `pdftotext` extracts that page as
glyph runs, not characters.

Not covered: the pages inside the running application, the browser's own Arabic shaping,
and the Reports screen's own export button - all of which need a build.
