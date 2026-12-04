import {
  formatRfiNumber,
  parseRfiNumber,
  nextRevisionNumber,
} from '../src/lib/rfiNumber.js';

describe('formatRfiNumber', () => {
  test('formats revision 0 without /R suffix and pads sequence to 4 digits', () => {
    expect(
      formatRfiNumber({ packageCode: 'PKG-1', layerName: 'GSB', seq: 42, revision: 0 })
    ).toBe('PKG-1/GSB/0042');

    expect(
      formatRfiNumber({ packageCode: 'PKG-1', layerName: 'Embankment', seq: 1 })
    ).toBe('PKG-1/Embankment/0001');

    expect(
      formatRfiNumber({ packageCode: 'PKG-2', layerName: 'BC', seq: 9999, revision: 0 })
    ).toBe('PKG-2/BC/9999');
  });

  test('formats revision >= 1 with /R<n> suffix', () => {
    expect(
      formatRfiNumber({ packageCode: 'PKG-1', layerName: 'GSB', seq: 42, revision: 1 })
    ).toBe('PKG-1/GSB/0042/R1');

    expect(
      formatRfiNumber({ packageCode: 'PKG-1', layerName: 'GSB', seq: 42, revision: 12 })
    ).toBe('PKG-1/GSB/0042/R12');
  });

  test('throws on invalid packageCode, layerName, seq, or revision', () => {
    expect(() =>
      formatRfiNumber({ packageCode: '', layerName: 'GSB', seq: 1, revision: 0 })
    ).toThrow();
    expect(() =>
      formatRfiNumber({ packageCode: 'PKG/1', layerName: 'GSB', seq: 1, revision: 0 })
    ).toThrow();
    expect(() =>
      formatRfiNumber({ packageCode: 'PKG-1', layerName: '', seq: 1, revision: 0 })
    ).toThrow();
    expect(() =>
      formatRfiNumber({ packageCode: 'PKG-1', layerName: 'GSB', seq: 0, revision: 0 })
    ).toThrow();
    expect(() =>
      formatRfiNumber({ packageCode: 'PKG-1', layerName: 'GSB', seq: 10000, revision: 0 })
    ).toThrow();
    expect(() =>
      formatRfiNumber({ packageCode: 'PKG-1', layerName: 'GSB', seq: 1.5, revision: 0 })
    ).toThrow();
    expect(() =>
      formatRfiNumber({ packageCode: 'PKG-1', layerName: 'GSB', seq: 1, revision: -1 })
    ).toThrow();
  });
});

describe('parseRfiNumber', () => {
  test('parses revision 0 and revision > 0 RFI numbers', () => {
    expect(parseRfiNumber('PKG-1/GSB/0042')).toEqual({
      packageCode: 'PKG-1',
      layerName: 'GSB',
      seq: 42,
      revision: 0,
    });

    expect(parseRfiNumber('PKG-1/GSB/0042/R1')).toEqual({
      packageCode: 'PKG-1',
      layerName: 'GSB',
      seq: 42,
      revision: 1,
    });

    expect(parseRfiNumber('PKG-1/DBM/0105/R3')).toEqual({
      packageCode: 'PKG-1',
      layerName: 'DBM',
      seq: 105,
      revision: 3,
    });
  });

  test('throws on invalid RFI number strings', () => {
    const badInputs = [
      '',
      null,
      undefined,
      123,
      'PKG-1/GSB',
      'PKG-1/GSB/42',
      'PKG-1/GSB/00042',
      'PKG-1/GSB/0000',
      'PKG-1/GSB/abcd',
      'PKG-1/GSB/0042/R0',
      'PKG-1/GSB/0042/R01',
      'PKG-1/GSB/0042/R-1',
      'PKG-1/GSB/0042/1',
      'PKG-1/GSB/0042/',
      'PKG-1/GSB/0042/R1/EXTRA',
    ];

    for (const input of badInputs) {
      expect(() => parseRfiNumber(input)).toThrow();
    }
  });

  test('round-trips cleanly between formatRfiNumber and parseRfiNumber', () => {
    const samples = [
      { packageCode: 'PKG-1', layerName: 'Embankment', seq: 1, revision: 0 },
      { packageCode: 'PKG-1', layerName: 'GSB', seq: 42, revision: 1 },
      { packageCode: 'PKG-9', layerName: 'BC', seq: 9999, revision: 7 },
    ];

    for (const item of samples) {
      const formatted = formatRfiNumber(item);
      expect(parseRfiNumber(formatted)).toEqual(item);
    }
  });
});

describe('nextRevisionNumber', () => {
  test('increments revision from 0 to R1, R1 to R2, and R2 to R3', () => {
    expect(nextRevisionNumber('PKG-1/GSB/0042')).toBe('PKG-1/GSB/0042/R1');
    expect(nextRevisionNumber('PKG-1/GSB/0042/R1')).toBe('PKG-1/GSB/0042/R2');
    expect(nextRevisionNumber('PKG-1/GSB/0042/R2')).toBe('PKG-1/GSB/0042/R3');
  });

  test('throws on malformed RFI number', () => {
    expect(() => nextRevisionNumber('PKG-1/GSB/42')).toThrow();
    expect(() => nextRevisionNumber('PKG-1/GSB/0042/R0')).toThrow();
  });
});