import { getDefaultOperationalDate } from '../core/utils/date.util';

export function syntheticTables(scenario: string): Record<string, any[]> {
  const day = getDefaultOperationalDate();
  const date = [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-');
  const now = date + 'T12:00:00Z';
  const configured = scenario === 'configured' || scenario === 'zero';
  const products = [
    { id: 'fixture-block', name: 'Fixture Block', name_ar: 'بلوك تجريبي', type: 'BLOCK', pieces_per_press: 10.5, product_area: 400, standard_strength: 45, standard_height: 10, standard_weight: 12, active: true, created_at: now },
    { id: 'fixture-solid', name: 'Fixture Solid', name_ar: 'مصمت تجريبي', type: 'SOLID', pieces_per_press: 64, product_area: 300, standard_strength: 180, standard_height: 12, standard_weight: 3.7, active: true, created_at: now }
  ];
  const materials = [
    { id: 'fixture-cement', name: 'Cement', unit: 'kg', active: true, conversion_kg_per_m3: null },
    { id: 'fixture-sand', name: 'Sand', unit: 'kg', active: true, conversion_kg_per_m3: 1625 },
    { id: 'fixture-aggregate', name: 'Aggregate', unit: 'kg', active: true, conversion_kg_per_m3: 1550 },
    { id: 'fixture-water', name: 'Water', unit: 'L', active: true, conversion_kg_per_m3: null }
  ];
  const item = (m: any, quantity: number) => ({
    materialId: m.id, materialName: m.name, unit: m.unit, perMixStandard: configured ? quantity : 0,
    perMixActual: quantity, theoreticalQuantity: configured ? quantity * 2 : 0, actualQuantity: quantity * 2,
    variance: configured ? 0 : quantity * 2, dimensionOk: configured,
    unitCost: configured && scenario !== 'zero' ? 2 : 0, totalCost: configured && scenario !== 'zero' ? quantity * 4 : 0
  });
  const tables: Record<string, any[]> = {
    products, materials,
    lines: [{ id: 'fixture-line-1', name: 'Fixture Line 1', active: true, created_at: now }, { id: 'fixture-line-2', name: 'Fixture Line 2', active: true, created_at: now }],
    shifts: [{ id: 'fixture-shift', name: 'Fixture Day', start_time: '08:00', end_time: '15:30', active: true, created_at: now }],
    productions: [{ id: 'fixture-production', session_id: 'fixture-session', date, line_id: 'fixture-line-1', product_id: 'fixture-block', shift_id: 'fixture-shift', pieces_per_press: 10.5, presses: 100, produced: 1050, created_at: now }],
    production_sessions: [{ id: 'fixture-session', date, line_id: 'fixture-line-1', shift_id: 'fixture-shift', overtime: false, overtime_hours: 0, daily_line_time: [{ lineId: 'fixture-line-1', overtimeHours: 0, downtimeMinutes: 30, downtimeReason: 'Synthetic stop', notes: '' }], created_at: now }],
    material_records: [{ id: 'fixture-material-record', date, line_id: 'fixture-line-1', product_id: 'fixture-block', mix_count: 2, materials: materials.map((m, index) => item(m, [100, 1625, 1550, 0][index])), total_cost: configured && scenario !== 'zero' ? 13100 : 0, created_at: now }],
    profiles: [{ id: 'fixture-admin', username: 'fixture-admin', display_name: 'Synthetic Administrator', role: 'Admin', active: true, created_at: now }],
    quality_tests: scenario === 'empty' ? [] : [{ id: 'fixture-quality', date, product_id: 'fixture-block', product_name: 'Fixture Block', line_id: 'fixture-line-1', line_name: 'Fixture Line 1', test_date: date,
      samples: [1, 2, 3].map(n => ({ sampleNumber: n, actualHeight: 200, actualWeight: 99, load: 4, compression: n === 3 ? 12 : 20, compressionResult: n === 3 ? 'FAIL' : 'PASS' })),
      created_at: now }], output_releases: [], machines: [], product_machine_configs: [],
    line_products: products.map((p, index) => ({ id: 'fixture-mapping-' + index, line_id: 'fixture-line-1', product_id: p.id })),
    // A recipe and a price per material exist in every scenario except the empty
    // one, so the Settings delete guards for Recipes and Unit Costs have a row to
    // act on when the build is driven by hand.
    recipes: scenario === 'empty' ? [] : [{ id: 'fixture-recipe', product_id: 'fixture-block', items: materials.map((m, index) => ({ materialId: m.id, quantity: [100, 1625, 1550, 0][index] })), demo: false }],
    unit_costs: scenario === 'empty' ? [] : materials.map(m => ({ id: 'fixture-price-' + m.id, material_id: m.id, unit: m.unit, unit_cost: scenario === 'zero' ? 0 : 2, demo: false }))
  };
  if (scenario === 'empty') for (const key of ['productions', 'production_sessions', 'material_records']) tables[key] = [];
  return tables;
}
