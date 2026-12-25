import { describe, expect, it } from 'vitest';

import { isDetailInView } from './use-detail-reveal';

describe('isDetailInView', () => {
  const view = { top: 120, bottom: 720 };

  it('is false for a detail below the screen', () => {
    expect(isDetailInView({ top: 900, bottom: 1400 }, view)).toBe(false);
  });
  it('is false when only the start of a long detail shows at the bottom', () => {
    expect(isDetailInView({ top: 650, bottom: 1200 }, view)).toBe(false);
  });
  it('is false when the start is above the screen or behind the header', () => {
    expect(isDetailInView({ top: -300, bottom: 200 }, view)).toBe(false);
    expect(isDetailInView({ top: 60, bottom: 500 }, view)).toBe(false);
  });
  it('is true when all of it is visible', () => {
    expect(isDetailInView({ top: 500, bottom: 700 }, view)).toBe(true);
  });
  it('is true for a long detail that starts near the top, beside the list', () => {
    expect(isDetailInView({ top: 200, bottom: 1500 }, view)).toBe(true);
  });
});
