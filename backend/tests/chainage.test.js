import {
  parseChainage,
  formatChainage,
  formatRange,
  validateRange,
  overlaps,
  mergeRanges,
  totalLength,
  missingParts,
  isFullyCovered,
  splitRange,
  kmDone,
  formatMissingMessage,
} from '../src/lib/chainage.js';

describe('parseChainage and formatChainage', () => {
  test('parses valid chainages including 0+000 and multi-km strings', () => {
    expect(parseChainage('0+000')).toBe(0);
    expect(parseChainage('0+050')).toBe(50);
    expect(parseChainage('10+500')).toBe(10500);
    expect(parseChainage('12+300')).toBe(12300);
    expect(parseChainage('125+999')).toBe(125999);
  });

  test('rejects metres with fewer than 3 digits', () => {
    expect(() => parseChainage('12+5')).toThrow(/3 metre digits/i);
    expect(() => parseChainage('12+50')).toThrow(/3 metre digits/i);
  });

  test('rejects metres with more than 3 digits (metres > 999)', () => {
    expect(() => parseChainage('12+1000')).toThrow(/3 metre digits/i);
    expect(() => parseChainage('0+1200')).toThrow(/3 metre digits/i);
  });

  test('rejects negative values and malformed strings', () => {
    expect(() => parseChainage('-1+000')).toThrow();
    expect(() => parseChainage('12+-300')).toThrow();
    expect(() => parseChainage('12300')).toThrow();
    expect(() => parseChainage('12+')).toThrow();
    expect(() => parseChainage('+300')).toThrow();
    expect(() => parseChainage('abc+def')).toThrow();
    expect(() => parseChainage(' 12+300 ')).toThrow();
    expect(() => parseChainage(null)).toThrow();
    expect(() => parseChainage(12300)).toThrow();
  });

  test('formats integer metres into zero-padded km+mmm strings', () => {
    expect(formatChainage(0)).toBe('0+000');
    expect(formatChainage(7)).toBe('0+007');
    expect(formatChainage(45)).toBe('0+045');
    expect(formatChainage(10500)).toBe('10+500');
    expect(formatChainage(12300)).toBe('12+300');
  });

  test('formatChainage throws on negative or non-integer values', () => {
    expect(() => formatChainage(-1)).toThrow();
    expect(() => formatChainage(12.5)).toThrow();
    expect(() => formatChainage(NaN)).toThrow();
    expect(() => formatChainage('1000')).toThrow();
  });

  test('round-trips between formatChainage and parseChainage', () => {
    const samples = [0, 1, 99, 500, 1000, 10500, 12300, 20000];
    for (const m of samples) {
      expect(parseChainage(formatChainage(m))).toBe(m);
    }
  });
});

describe('formatRange and validateRange', () => {
  test('formatRange formats half-open range cleanly', () => {
    expect(formatRange({ from: 10500, to: 10700 })).toBe('10+500 to 10+700');
    expect(formatRange({ from: 0, to: 20000 })).toBe('0+000 to 20+000');
  });

  test('formatRange rejects invalid ranges', () => {
    expect(() => formatRange({ from: 10500, to: 10500 })).toThrow();
    expect(() => formatRange({ from: 10700, to: 10500 })).toThrow();
  });

  test('validateRange accepts valid range within default bounds [0, 20000]', () => {
    expect(validateRange({ from: 0, to: 20000 })).toBe(true);
    expect(validateRange({ from: 10000, to: 11000 })).toBe(true);
  });

  test('validateRange throws when from >= to', () => {
    expect(() => validateRange({ from: 1000, to: 1000 }, { min: 0, max: 20000 })).toThrow();
    expect(() => validateRange({ from: 1500, to: 1000 }, { min: 0, max: 20000 })).toThrow();
  });

  test('validateRange throws when bounds are not integers', () => {
    expect(() => validateRange({ from: 100.5, to: 200 }, { min: 0, max: 20000 })).toThrow();
    expect(() => validateRange({ from: 100, to: '200' }, { min: 0, max: 20000 })).toThrow();
  });

  test('validateRange throws when range exceeds package min/max bounds', () => {
    expect(() => validateRange({ from: -10, to: 500 }, { min: 0, max: 20000 })).toThrow();
    expect(() => validateRange({ from: 19000, to: 20001 }, { min: 0, max: 20000 })).toThrow();
    expect(() => validateRange({ from: 4000, to: 6000 }, { min: 5000, max: 15000 })).toThrow();
  });
});

describe('overlaps', () => {
  test('returns true for partially overlapping ranges', () => {
    expect(overlaps({ from: 10000, to: 10600 }, { from: 10400, to: 11000 })).toBe(true);
    expect(overlaps({ from: 10400, to: 11000 }, { from: 10000, to: 10600 })).toBe(true);
  });

  test('returns true when one range is completely contained inside another', () => {
    expect(overlaps({ from: 10000, to: 11000 }, { from: 10200, to: 10800 })).toBe(true);
    expect(overlaps({ from: 10200, to: 10800 }, { from: 10000, to: 11000 })).toBe(true);
  });

  test('returns false for touching half-open ranges [10000, 10500) and [10500, 11000)', () => {
    expect(overlaps({ from: 10000, to: 10500 }, { from: 10500, to: 11000 })).toBe(false);
    expect(overlaps({ from: 10500, to: 11000 }, { from: 10000, to: 10500 })).toBe(false);
  });

  test('returns true for identical ranges', () => {
    expect(overlaps({ from: 10000, to: 10500 }, { from: 10000, to: 10500 })).toBe(true);
  });

  test('returns false for disjoint ranges with a gap', () => {
    expect(overlaps({ from: 10000, to: 10400 }, { from: 10600, to: 11000 })).toBe(false);
    expect(overlaps({ from: 10600, to: 11000 }, { from: 10000, to: 10400 })).toBe(false);
  });

  test('throws if either range is invalid', () => {
    expect(() => overlaps({ from: 500, to: 500 }, { from: 0, to: 1000 })).toThrow();
    expect(() => overlaps({ from: 0, to: 1000 }, { from: 800, to: 400 })).toThrow();
  });
});

describe('mergeRanges', () => {
  test('returns empty array for empty input', () => {
    expect(mergeRanges([])).toEqual([]);
  });

  test('sorts unsorted ranges and merges overlapping intervals', () => {
    const input = [
      { from: 10600, to: 11000 },
      { from: 10000, to: 10400 },
      { from: 10300, to: 10700 },
    ];
    expect(mergeRanges(input)).toEqual([{ from: 10000, to: 11000 }]);
  });

  test('joins touching intervals into a single continuous range', () => {
    const input = [
      { from: 10500, to: 11000 },
      { from: 10000, to: 10500 },
      { from: 12000, to: 12500 },
    ];
    expect(mergeRanges(input)).toEqual([
      { from: 10000, to: 11000 },
      { from: 12000, to: 12500 },
    ]);
  });

  test('absorbs nested ranges completely inside a wider range', () => {
    const input = [
      { from: 10000, to: 12000 },
      { from: 10200, to: 10500 },
      { from: 10800, to: 11500 },
    ];
    expect(mergeRanges(input)).toEqual([{ from: 10000, to: 12000 }]);
  });

  test('does not mutate the input array or its range objects', () => {
    const r1 = { from: 10500, to: 11000 };
    const r2 = { from: 10000, to: 10600 };
    const input = [r1, r2];
    const snapshot = JSON.parse(JSON.stringify(input));

    const result = mergeRanges(input);

    expect(result).toEqual([{ from: 10000, to: 11000 }]);
    expect(input).toEqual(snapshot);
    expect(input[0]).toBe(r1);
    expect(input[1]).toBe(r2);
  });

  test('throws when any element in the array is invalid', () => {
    expect(() =>
      mergeRanges([
        { from: 1000, to: 2000 },
        { from: 3000, to: 3000 },
      ])
    ).toThrow();
  });
});

describe('totalLength and kmDone', () => {
  test('returns 0 for empty ranges', () => {
    expect(totalLength([])).toBe(0);
    expect(kmDone([])).toBe(0);
  });

  test('sums disjoint ranges accurately', () => {
    const ranges = [
      { from: 10000, to: 10500 },
      { from: 10700, to: 11000 },
    ];
    expect(totalLength(ranges)).toBe(800);
    expect(kmDone(ranges)).toBe(0.8);
  });

  test('counts overlapping ranges only once', () => {
    const ranges = [
      { from: 10000, to: 10600 },
      { from: 10400, to: 11000 },
      { from: 10200, to: 10500 },
    ];
    expect(totalLength(ranges)).toBe(1000);
    expect(kmDone(ranges)).toBe(1);
  });

  test('kmDone rounds cleanly to 3 decimal places', () => {
    expect(kmDone([{ from: 0, to: 333 }])).toBe(0.333);
    expect(kmDone([{ from: 1000, to: 2255 }])).toBe(1.255);
  });
});

describe('missingParts and isFullyCovered', () => {
  const target = { from: 10000, to: 11000 };

  test('detects a single gap in the middle', () => {
    const covering = [
      { from: 10000, to: 10500 },
      { from: 10700, to: 11000 },
    ];
    expect(missingParts(target, covering)).toEqual([{ from: 10500, to: 10700 }]);
    expect(isFullyCovered(target, covering)).toBe(false);
  });

  test('detects multiple gaps across target', () => {
    const covering = [
      { from: 10200, to: 10400 },
      { from: 10600, to: 10800 },
    ];
    expect(missingParts(target, covering)).toEqual([
      { from: 10000, to: 10200 },
      { from: 10400, to: 10600 },
      { from: 10800, to: 11000 },
    ]);
    expect(isFullyCovered(target, covering)).toBe(false);
  });

  test('detects a gap at the start of target', () => {
    const covering = [{ from: 10300, to: 11000 }];
    expect(missingParts(target, covering)).toEqual([{ from: 10000, to: 10300 }]);
    expect(isFullyCovered(target, covering)).toBe(false);
  });

  test('detects a gap at the end of target', () => {
    const covering = [{ from: 10000, to: 10750 }];
    expect(missingParts(target, covering)).toEqual([{ from: 10750, to: 11000 }]);
    expect(isFullyCovered(target, covering)).toBe(false);
  });

  test('returns entire target when coveringRanges is empty or disjoint', () => {
    expect(missingParts(target, [])).toEqual([{ from: 10000, to: 11000 }]);
    expect(
      missingParts(target, [
        { from: 8000, to: 10000 },
        { from: 11000, to: 12000 },
      ])
    ).toEqual([{ from: 10000, to: 11000 }]);
    expect(isFullyCovered(target, [])).toBe(false);
  });

  test('returns [] and true when touching/overlapping ranges fully cover target', () => {
    const covering = [
      { from: 10500, to: 11000 },
      { from: 10000, to: 10500 },
    ];
    expect(missingParts(target, covering)).toEqual([]);
    expect(isFullyCovered(target, covering)).toBe(true);
  });

  test('handles covering ranges that extend beyond target boundaries', () => {
    const covering = [{ from: 9000, to: 12500 }];
    expect(missingParts(target, covering)).toEqual([]);
    expect(isFullyCovered(target, covering)).toBe(true);

    const partialOverhang = [
      { from: 9500, to: 10400 },
      { from: 10800, to: 11500 },
    ];
    expect(missingParts(target, partialOverhang)).toEqual([{ from: 10400, to: 10800 }]);
    expect(isFullyCovered(target, partialOverhang)).toBe(false);
  });
});

describe('splitRange', () => {
  const target = { from: 10000, to: 11000 };

  test('approving start leaves 1 trailing rejected range', () => {
    expect(splitRange(target, { from: 10000, to: 10300 })).toEqual({
      approved: [{ from: 10000, to: 10300 }],
      rejected: [{ from: 10300, to: 11000 }],
    });
  });

  test('approving end leaves 1 leading rejected range', () => {
    expect(splitRange(target, { from: 10700, to: 11000 })).toEqual({
      approved: [{ from: 10700, to: 11000 }],
      rejected: [{ from: 10000, to: 10700 }],
    });
  });

  test('approving middle leaves 2 rejected pieces (before and after)', () => {
    expect(splitRange(target, { from: 10300, to: 10700 })).toEqual({
      approved: [{ from: 10300, to: 10700 }],
      rejected: [
        { from: 10000, to: 10300 },
        { from: 10700, to: 11000 },
      ],
    });
  });

  test('approving whole target leaves no rejected pieces', () => {
    expect(splitRange(target, { from: 10000, to: 11000 })).toEqual({
      approved: [{ from: 10000, to: 11000 }],
      rejected: [],
    });
  });

  test('throws when approvedSubRange extends outside target', () => {
    expect(() => splitRange(target, { from: 9900, to: 10500 })).toThrow(/inside target/i);
    expect(() => splitRange(target, { from: 10500, to: 11100 })).toThrow(/inside target/i);
    expect(() => splitRange(target, { from: 9000, to: 12000 })).toThrow(/inside target/i);
  });

  test('throws when approvedSubRange is invalid (from >= to)', () => {
    expect(() => splitRange(target, { from: 10500, to: 10500 })).toThrow();
    expect(() => splitRange(target, { from: 10600, to: 10400 })).toThrow();
  });
});

describe('formatMissingMessage', () => {
  test('formats single gap message', () => {
    expect(formatMissingMessage('GSB', [{ from: 10500, to: 10700 }])).toBe(
      'GSB not approved on 10+500 to 10+700'
    );
  });

  test('formats multiple gaps separated by comma and space', () => {
    expect(
      formatMissingMessage('GSB', [
        { from: 10500, to: 10700 },
        { from: 10800, to: 10900 },
      ])
    ).toBe('GSB not approved on 10+500 to 10+700, 10+800 to 10+900');
  });

  test('returns empty string when missing array is empty', () => {
    expect(formatMissingMessage('GSB', [])).toBe('');
  });
});

describe('PANEL SCENARIO', () => {
  const gsbApproved = [
    { from: 10000, to: 10500 },
    { from: 10700, to: 11000 },
  ];

  test('requesting WMM for 10000-11000 identifies [10500-10700] gap and formats exact blocker message', () => {
    const requestedWmm = { from: 10000, to: 11000 };
    const gaps = missingParts(requestedWmm, gsbApproved);

    expect(gaps).toEqual([{ from: 10500, to: 10700 }]);
    expect(isFullyCovered(requestedWmm, gsbApproved)).toBe(false);
    expect(formatMissingMessage('GSB', gaps)).toBe('GSB not approved on 10+500 to 10+700');
  });

  test('requesting WMM for 10000-10500 is fully covered by GSB', () => {
    const validWmmRequest = { from: 10000, to: 10500 };

    expect(missingParts(validWmmRequest, gsbApproved)).toEqual([]);
    expect(isFullyCovered(validWmmRequest, gsbApproved)).toBe(true);
  });

  test('partial approval of WMM 10000-10500 on 10000-10300 yields 0.3 km done', () => {
    const wmmRfiRange = { from: 10000, to: 10500 };
    const { approved, rejected } = splitRange(wmmRfiRange, { from: 10000, to: 10300 });

    expect(approved).toEqual([{ from: 10000, to: 10300 }]);
    expect(rejected).toEqual([{ from: 10300, to: 10500 }]);
    expect(kmDone(approved)).toBe(0.3);
  });
});