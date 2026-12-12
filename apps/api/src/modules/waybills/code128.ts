/**
 * Code 128 (set B) barcode encoding for the waybill number printed on the
 * PDF (spec WB 05: "a stable waybill identifier"). Dependency-free: returns
 * the module widths of alternating bars and spaces, starting with a bar.
 */

/** Bar/space widths of the 107 Code 128 symbols (values 0-105, then the stop symbol). */
const PATTERNS = [
  '212222',
  '222122',
  '222221',
  '121223',
  '121322',
  '131222',
  '122213',
  '122312',
  '132212',
  '221213',
  '221312',
  '231212',
  '112232',
  '122132',
  '122231',
  '113222',
  '123122',
  '123221',
  '223211',
  '221132',
  '221231',
  '213212',
  '223112',
  '312131',
  '311222',
  '321122',
  '321221',
  '312212',
  '322112',
  '322211',
  '212123',
  '212321',
  '232121',
  '111323',
  '131123',
  '131321',
  '112313',
  '132113',
  '132311',
  '211313',
  '231113',
  '231311',
  '112133',
  '112331',
  '132131',
  '113123',
  '113321',
  '133121',
  '313121',
  '211331',
  '231131',
  '213113',
  '213311',
  '213131',
  '311123',
  '311321',
  '331121',
  '312113',
  '312311',
  '332111',
  '314111',
  '221411',
  '431111',
  '111224',
  '111422',
  '121124',
  '121421',
  '141122',
  '141221',
  '112214',
  '112412',
  '122114',
  '122411',
  '142112',
  '142211',
  '241211',
  '221114',
  '413111',
  '241112',
  '134111',
  '111242',
  '121142',
  '121241',
  '114212',
  '124112',
  '124211',
  '411212',
  '421112',
  '421211',
  '212141',
  '214121',
  '412121',
  '111143',
  '111341',
  '131141',
  '114113',
  '114311',
  '411113',
  '411311',
  '113141',
  '114131',
  '311141',
  '411131',
  '211412',
  '211214',
  '211232',
  '2331112',
] as const;

export const CODE128_PATTERNS: readonly string[] = PATTERNS;

const START_B = 104;
const STOP = 106;

/** Symbol values of `text` in set B, with the start symbol, check symbol and stop symbol. */
export function code128Values(text: string): number[] {
  const values: number[] = [START_B];
  for (const character of text) {
    const code = character.charCodeAt(0);
    if (code < 32 || code > 126) {
      throw new Error(`Code 128 set B cannot encode ${JSON.stringify(character)}`);
    }
    values.push(code - 32);
  }
  const checksum =
    values.reduce((sum, value, index) => sum + (index === 0 ? value : value * index), 0) % 103;
  values.push(checksum, STOP);
  return values;
}

/** Module widths of bars and spaces, alternating and starting with a bar. */
export function code128Widths(text: string): number[] {
  return code128Values(text).flatMap((value) => {
    const pattern = PATTERNS[value];
    if (pattern === undefined) throw new Error(`No Code 128 symbol ${String(value)}`);
    return Array.from({ length: pattern.length }, (_, index) => Number(pattern.charAt(index)));
  });
}
