-- PREPARED, NOT APPLIED. Dashboard and report read patterns.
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
