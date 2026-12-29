import { describe, expect, it } from 'vitest';

import { containerSearch, containerSearchKey } from './container-search.js';

describe('containerSearchKey', () => {
  it.each(['MSCU-663201-4', 'mscu 6632014', ' MSCU6632014 ', 'MSCU–663201–4'])(
    'keeps the letters and digits of %j',
    (search) => {
      expect(containerSearchKey(search)).toBe('MSCU6632014');
    },
  );

  it.each(['', '-', ' - ', '%', '_', '100%', 'BL/7', 'ሰላም 7'])(
    'gives no key for %j, which would match unrelated containers',
    (search) => {
      expect(containerSearchKey(search)).toBeUndefined();
    },
  );
});

describe('containerSearch', () => {
  it('leaves out removed containers and an empty key', () => {
    expect(containerSearch('-')).toEqual({
      removedAt: null,
      OR: [{ containerNumber: { contains: '-', mode: 'insensitive' } }],
    });
    expect(containerSearch('MSCU 66')).toEqual({
      removedAt: null,
      OR: [
        { containerNumber: { contains: 'MSCU 66', mode: 'insensitive' } },
        { numberKey: { contains: 'MSCU66' } },
      ],
    });
  });
});
