import { maintenanceFixture, maintenanceFixtures, maintenanceReferences } from './testing/maintenance-fixtures';
import { filterMaintenance, isCalendarDate, localInputToIso, maintenanceCoverage, maintenanceDraft, partUsage, repairMinutes, validateMaintenance, validateMaintenanceFilter, validateReferences } from './maintenance.util';
import { MaintenanceError } from './maintenance.model';
describe('Maintenance domain (synthetic, no DB)', () => {
  it('accepts multiple independent faults in the same production session', () => {
    const rows = maintenanceFixtures(); expect(rows[0].sessionId).toBe(rows[1].sessionId);
    expect(validateMaintenance(rows[0])).toEqual([]); expect(validateMaintenance(rows[1])).toEqual([]);
  });
  it('computes actual timestamp duration across midnight without shift inference', () => {
    expect(repairMinutes('2026-12-09T23:30:00Z', '2026-12-10T00:45:00Z')).toBe(75);
    expect(repairMinutes('2026-12-09T10:00:00+02:00', '2026-12-09T09:00:00Z')).toBe(60);
  });
  it('keeps incomplete duration unknown, preserves a genuine zero and rejects reversed time', () => {
    expect(repairMinutes(null, null)).toBeNull(); expect(repairMinutes('08:00', '09:00')).toBeNull();
    expect(repairMinutes('2026-12-09T08:00:00Z', '2026-12-09T08:00:00Z')).toBe(0);
    expect(repairMinutes('2026-12-09T09:00:00Z', '2026-12-09T08:00:00Z')).toBeNull();
  });
  it('unions overlapping/nested intervals per line, never per fault or legacy downtime', () => {
    const rows = maintenanceFixtures().slice(0, 2); expect(rows.reduce((n, r) => n + r.repairDurationMinutes!, 0)).toBe(120);
    expect(maintenanceCoverage(rows).knownMinutes).toBe(90);
    const nested = maintenanceFixture({ id: 'nested', startedAt: rows[0].startedAt, endedAt: rows[0].endedAt });
    expect(maintenanceCoverage([...rows, nested]).knownMinutes).toBe(90);
    expect(maintenanceCoverage([...rows, { ...nested, lineId: 'other' }]).knownMinutes).toBe(150);
  });
  it('labels incomplete coverage rather than treating open faults as zero', () => {
    expect(maintenanceCoverage(maintenanceFixtures())).toEqual({ knownMinutes: 90, incomplete: 1, intervals: 2 });
    expect(maintenanceCoverage([maintenanceFixtures()[2]]).knownMinutes).toBeNull();
    expect(maintenanceCoverage([]).knownMinutes).toBe(0);
  });
  it('does not mutate historical production-style inputs when calculating coverage', () => {
    const rows = maintenanceFixtures(), before = JSON.stringify(rows); maintenanceCoverage(rows); partUsage(rows);
    expect(JSON.stringify(rows)).toBe(before);
  });
  it('combines consumed parts by name AND unit, with no monetary or stock fields', () => {
    const a = maintenanceFixture({ spareParts: [{ name: 'Oil', quantity: 1.5, unit: 'L' }, { name: 'Oil', quantity: 2, unit: 'kg' }] });
    const b = maintenanceFixture({ id: 'second', spareParts: [{ name: 'oil', quantity: 0.5, unit: 'L' }] });
    expect(partUsage([a, b])).toEqual([{ name: 'Oil', unit: 'L', quantity: 2, records: 2 }, { name: 'Oil', unit: 'kg', quantity: 2, records: 1 }]);
    expect(Object.keys(maintenanceDraft(a))).not.toContain('cost');
  });
  for (const quantity of [0, -1, NaN, Infinity]) it('rejects invalid consumed quantity ' + quantity, () => {
    expect(validateMaintenance(maintenanceFixture({ spareParts: [{ name: 'Belt', quantity, unit: 'piece' }] }))).toContain('parts');
  });
  it('supports multiple internal/external repairers and rejects duplicate assignments', () => {
    const r = maintenanceFixture(); expect(r.repairers.length).toBe(2);
    expect(validateMaintenance(r)).toEqual([]);
    expect(validateMaintenance({ ...r, repairers: [...r.repairers, r.repairers[0]] })).toContain('repairers');
  });
  it('requires coherent timestamps for lifecycle status', () => {
    expect(validateMaintenance(maintenanceFixture({ status: 'IN_PROGRESS', startedAt: null, endedAt: null }))).toContain('startRequired');
    expect(validateMaintenance(maintenanceFixture({ status: 'COMPLETED', endedAt: null }))).toContain('completionTimes');
    expect(validateMaintenance(maintenanceFixture({ endedAt: '2020-01-01T00:00:00Z' }))).toContain('timeOrder');
  });
  it('validates day-first ambiguity away with ISO calendar input and leap boundaries', () => {
    expect(isCalendarDate('2026-12-09')).toBeTrue(); expect(isCalendarDate('09/12/2026')).toBeFalse();
    expect(isCalendarDate('2026-02-29')).toBeFalse(); expect(isCalendarDate('2028-02-29')).toBeTrue();
    expect(localInputToIso('2026-02-30T10:00')).toBeNull();
    expect(() => validateMaintenanceFilter({ from: '2026-12-10', to: '2026-12-01' })).toThrowError(MaintenanceError);
  });
  it('filters by operating day, line, shift and explicit session, without attributing unlinked faults', () => {
    const rows = maintenanceFixtures(), day = rows[0].productionDate;
    expect(filterMaintenance(rows, { from: day, to: day, lineId: rows[0].lineId, shiftId: rows[0].shiftId, sessionId: 'fixture-session' }).length).toBe(2);
    expect(filterMaintenance(rows, { sessionId: 'other' })).toEqual([]);
    expect(filterMaintenance(rows, { lineId: 'fixture-line-2', sessionId: 'fixture-session' })).toEqual([]);
  });
  it('rejects a session belonging to a different line/date/shift', () => {
    const r = maintenanceFixture(); expect(() => validateReferences(r, maintenanceReferences())).not.toThrow();
    expect(() => validateReferences({ ...r, lineId: 'fixture-line-2' }, maintenanceReferences())).toThrowError(MaintenanceError);
  });
  it('rejects a machine from a different line without inventing a mapping', () => {
    const r = maintenanceFixture({ machineId: 'fixture-machine', machineName: 'Synthetic press', sessionId: null, lineId: 'fixture-line-2' });
    expect(() => validateReferences(r, maintenanceReferences())).toThrowError(MaintenanceError);
  });
  it('allows existing inactive reference snapshots but refuses a new inactive assignment', () => {
    const refs = maintenanceReferences(), row = maintenanceFixture(); refs.lines[0].active = false; refs.users[0].active = false;
    expect(() => validateReferences(row, refs, row)).not.toThrow();
    expect(() => validateReferences(row, refs)).toThrowError(MaintenanceError);
  });
});

describe('Historical session links', () => {
  it('keeps the original association when a session later disappears, but refuses a new or changed link', () => {
    const original = maintenanceFixture();
    const references = { ...maintenanceReferences(), sessions: [] };
    expect(() => validateReferences({ ...original, notes: 'Synthetic correction' }, references, original)).not.toThrow();
    expect(() => validateReferences(original, references)).toThrow();
    expect(() => validateReferences({ ...original, lineId: 'fixture-line-2' }, references, original)).toThrow();
  });
});
