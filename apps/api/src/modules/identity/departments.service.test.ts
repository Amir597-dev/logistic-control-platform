import { describe, expect, it } from 'vitest';

import { departmentCodeFromName } from './departments.service.js';

describe('departmentCodeFromName', () => {
  it('derives an uppercase underscore code from the name', () => {
    expect(departmentCodeFromName('Logistics Support')).toBe('LOGISTICS_SUPPORT');
    expect(departmentCodeFromName('  Sales & Marketing (East) ')).toBe('SALES_MARKETING_EAST');
  });

  it('starts with a letter, stays within 32 characters and never ends in an underscore', () => {
    expect(departmentCodeFromName('2nd Shift')).toBe('D_2ND_SHIFT');
    const long = departmentCodeFromName('International Freight Forwarding Department');
    expect(long.length).toBeLessThanOrEqual(32);
    expect(long).not.toMatch(/_$/);
    expect(long).toMatch(/^[A-Z][A-Z0-9_]+$/);
  });

  it('falls back when the name has no usable characters', () => {
    expect(departmentCodeFromName('ሽያጭ')).toBe('DEPARTMENT');
  });
});
