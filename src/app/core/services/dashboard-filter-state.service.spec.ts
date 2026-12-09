
import { DashboardFilterStateService } from './dashboard-filter-state.service';
describe('Dashboard app-lifetime date selection', () => {
 it('starts with the existing operational-date default', () => {
  expect(new DashboardFilterStateService().selection.preset).toBe('yesterday');
 });
 it('copies selections so consumers cannot accidentally reset shared state', () => {
  const svc = new DashboardFilterStateService();
  const value = {preset:'custom' as const,customStart:'2026-08-01',customEnd:'2026-08-31'};
  svc.save(value); value.customStart = '';
  const read = svc.selection; read.customEnd = '';
  expect(svc.selection).toEqual({preset:'custom',customStart:'2026-08-01',customEnd:'2026-08-31'});
 });
});
