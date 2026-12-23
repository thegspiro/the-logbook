import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { InventoryStatusReport } from '../../types';
import { InventoryStatusRenderer, getInventoryStatusExportData } from './InventoryStatusRenderer';

const report = {
  total_items: 1,
  low_stock_count: 0,
  assigned_count: 0,
  total_value: 1234.5,
  entries: [
    {
      name: 'Gauze',
      item_type: 'medical_supply',
      category_name: 'Medical',
      total_quantity: 1,
      assigned_quantity: 0,
      available_quantity: 1,
      condition: 'out_of_service',
      is_low_stock: false,
      last_audit_date: null,
    },
  ],
} as unknown as InventoryStatusReport;

describe('InventoryStatusRenderer', () => {
  it('names types and conditions in words and keeps the cents', () => {
    render(<InventoryStatusRenderer data={report} />);
    expect(screen.getByText('Medical Supply')).toBeInTheDocument();
    expect(screen.getByText('Out Of Service')).toBeInTheDocument();
    expect(screen.getByText('$1,234.50')).toBeInTheDocument();
  });

  it('exports the same words', () => {
    expect(getInventoryStatusExportData(report).rows[0]).toMatchObject({
      item_type: 'Medical Supply',
      condition: 'Out Of Service',
    });
  });
});
