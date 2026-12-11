-- PREPARED, NOT APPLIED. Indexes for the reads the app actually issues.
--
-- Every index here answers a WHERE and an ORDER BY that exists in the code, not a
-- guess: the period reads filter on the date column and order by (date desc, id asc),
-- which is what keyset paging seeks with. Nothing is applied by the app, by
-- staging/bootstrap.mjs, or by `supabase db push`; the file lives outside
-- supabase/migrations on purpose.
--
-- Measured cost of applying them (500k production rows, 30-day window, page 1000):
-- offset paging 1,075 -> 363 ms, keyset paging 1,229 -> 127 ms. See
-- docs/performance-results.md.

-- Apply only after the measurements in docs/performance-results.md are reviewed;
-- this file lives outside supabase/migrations on purpose so no push picks it up.
-- Indexes change query plans only. No column, constraint, formula or stored value
-- is touched, so every KPI and factory rule (efficiency, 390-minute base) is
-- unchanged.
CREATE INDEX IF NOT EXISTS idx_productions_date ON public.productions (date);
CREATE INDEX IF NOT EXISTS idx_productions_date_line ON public.productions (date, line_id);
CREATE INDEX IF NOT EXISTS idx_productions_session ON public.productions (session_id);
CREATE INDEX IF NOT EXISTS idx_production_sessions_date ON public.production_sessions (date);
CREATE INDEX IF NOT EXISTS idx_material_records_date ON public.material_records (date);
CREATE INDEX IF NOT EXISTS idx_quality_tests_date ON public.quality_tests (date);
CREATE INDEX IF NOT EXISTS idx_output_releases_release_date ON public.output_releases (release_date);

-- The keyset cursor seeks with (date, id): the composite index is what makes that a
-- range scan instead of a window scan. One per period table, matching each table's
-- own date column and the (date desc, id asc) order the queries use.
CREATE INDEX IF NOT EXISTS idx_productions_date_id          ON public.productions (date, id);
CREATE INDEX IF NOT EXISTS idx_production_sessions_date_id  ON public.production_sessions (date, id);
CREATE INDEX IF NOT EXISTS idx_material_records_date_id     ON public.material_records (date, id);
CREATE INDEX IF NOT EXISTS idx_quality_tests_test_date_id   ON public.quality_tests (test_date, id);
CREATE INDEX IF NOT EXISTS idx_output_releases_date_id      ON public.output_releases (release_date, id);
