import {
  activeApprovedRanges,
  actualSeries,
  daysBehind,
  kmDoneAsOf,
  plannedCumulativeKm,
  stripSegments,
  stuckStretches,
} from '../src/lib/progress.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('activeApprovedRanges and kmDoneAsOf', () => {
  const t1 = new Date('2026-09-10T10:00:00.000Z');
  const t2 = new Date('2026-10-15T10:00:00.000Z');
  const tRevoked = new Date('2026-11-01T10:00:00.000Z');

  test('PANEL SCENARIO: approved ranges [10000-10300] yields kmDone 0.3', () => {
    const rows = [
      { from: 10000, to: 10300, approvedAt: t1, revokedAt: null },
    ];
    expect(kmDoneAsOf(rows, new Date('2026-12-01T00:00:00.000Z'))).toBe(0.3);
    expect(kmDoneAsOf(rows)).toBe(0.3);
  });

  test('ignores revoked rows when asOf is omitted or after revokedAt', () => {
    const rows = [
      { from: 10000, to: 10500, approvedAt: t1, revokedAt: null },
      { from: 10500, to: 11000, approvedAt: t1, revokedAt: tRevoked },
    ];

    expect(activeApprovedRanges(rows)).toEqual([{ from: 10000, to: 10500 }]);
    expect(kmDoneAsOf(rows)).toBe(0.5);
    expect(kmDoneAsOf(rows, new Date('2026-11-02T00:00:00.000Z'))).toBe(0.5);
  });

  test('includes a row revoked AFTER asOf when querying a historical asOf', () => {
    const rows = [
      { from: 10000, to: 10500, approvedAt: t1, revokedAt: null },
      { from: 10500, to: 11000, approvedAt: t1, revokedAt: tRevoked },
    ];

    const beforeRevocation = new Date('2026-10-20T00:00:00.000Z');
    expect(activeApprovedRanges(rows, beforeRevocation)).toEqual([
      { from: 10000, to: 10500 },
      { from: 10500, to: 11000 },
    ]);
    expect(kmDoneAsOf(rows, beforeRevocation)).toBe(1.0);
  });

  test('ignores future approvals whose approvedAt is after asOf', () => {
    const rows = [
      { from: 10000, to: 10500, approvedAt: t1, revokedAt: null },
      { from: 12000, to: 13000, approvedAt: t2, revokedAt: null },
    ];

    const betweenT1AndT2 = new Date('2026-09-25T00:00:00.000Z');
    expect(kmDoneAsOf(rows, betweenT1AndT2)).toBe(0.5);
    expect(kmDoneAsOf(rows, t2)).toBe(1.5);
  });

  test('includes approval at exact boundary approvedAt === asOf', () => {
    const rows = [{ from: 0, to: 400, approvedAt: t1, revokedAt: null }];
    expect(kmDoneAsOf(rows, t1)).toBe(0.4);
  });

  test('counts overlapping approved ranges only once', () => {
    const rows = [
      { from: 10000, to: 10500, approvedAt: t1, revokedAt: null },
      { from: 10300, to: 10800, approvedAt: t1, revokedAt: null },
    ];
    expect(kmDoneAsOf(rows, t2)).toBe(0.8);
  });
});

describe('stripSegments', () => {
  test('returns single not_started segment when package has no ranges', () => {
    expect(
      stripSegments({
        packageStart: 0,
        packageEnd: 20000,
        approvedRanges: [],
        underInspectionRanges: [],
        rejectedRanges: [],
      })
    ).toEqual([{ from: 0, to: 20000, status: 'not_started' }]);
  });

  test('enforces strict precedence: approved > under_inspection > rejected > not_started', () => {
    const segments = stripSegments({
      packageStart: 0,
      packageEnd: 1000,
      approvedRanges: [{ from: 200, to: 400 }],
      underInspectionRanges: [{ from: 100, to: 600 }],
      rejectedRanges: [{ from: 0, to: 800 }],
    });

    expect(segments).toEqual([
      { from: 0, to: 100, status: 'rejected' },
      { from: 100, to: 200, status: 'under_inspection' },
      { from: 200, to: 400, status: 'approved' },
      { from: 400, to: 600, status: 'under_inspection' },
      { from: 600, to: 800, status: 'rejected' },
      { from: 800, to: 1000, status: 'not_started' },
    ]);
  });

  test('merges adjacent segments that resolve to the same status', () => {
    const segments = stripSegments({
      packageStart: 0,
      packageEnd: 1000,
      approvedRanges: [
        { from: 100, to: 300 },
        { from: 300, to: 500 },
      ],
      underInspectionRanges: [{ from: 250, to: 350 }],
      rejectedRanges: [],
    });

    expect(segments).toEqual([
      { from: 0, to: 100, status: 'not_started' },
      { from: 100, to: 500, status: 'approved' },
      { from: 500, to: 1000, status: 'not_started' },
    ]);
  });

  test('covers packageStart to packageEnd continuously with zero gaps or overlaps', () => {
    const segments = stripSegments({
      packageStart: 5000,
      packageEnd: 15000,
      approvedRanges: [
        { from: 10000, to: 10500 },
        { from: 10700, to: 11000 },
      ],
      underInspectionRanges: [{ from: 12000, to: 12500 }],
      rejectedRanges: [{ from: 10500, to: 10700 }],
    });

    expect(segments[0].from).toBe(5000);
    expect(segments[segments.length - 1].to).toBe(15000);
    for (let i = 1; i < segments.length; i += 1) {
      expect(segments[i].from).toBe(segments[i - 1].to);
      expect(segments[i].status).not.toBe(segments[i - 1].status);
    }
  });
});

describe('stuckStretches', () => {
  const now = new Date('2026-12-04T12:00:00.000Z');

  test('marks stretch approved 40 days ago with no next layer started as stuck', () => {
    const approvedAt = new Date(now.getTime() - 40 * DAY_MS);
    const result = stuckStretches({
      approvedRows: [{ from: 12000, to: 12500, approvedAt, revokedAt: null }],
      nextLayerStartedRanges: [],
      now,
      thresholdDays: 30,
    });

    expect(result).toEqual([
      {
        from: 12000,
        to: 12500,
        approvedAt,
        daysWaiting: 40,
      },
    ]);
  });

  test('returns only the uncovered part when next layer partly covers the old approval', () => {
    const approvedAt = new Date(now.getTime() - 45 * DAY_MS);
    const result = stuckStretches({
      approvedRows: [{ from: 12000, to: 13000, approvedAt, revokedAt: null }],
      nextLayerStartedRanges: [
        { from: 12000, to: 12400 },
        { from: 12800, to: 13000 },
      ],
      now,
      thresholdDays: 30,
    });

    expect(result).toEqual([
      {
        from: 12400,
        to: 12800,
        approvedAt,
        daysWaiting: 45,
      },
    ]);
  });

  test('does not flag stretches approved 10 days ago', () => {
    const approvedAt = new Date(now.getTime() - 10 * DAY_MS);
    const result = stuckStretches({
      approvedRows: [{ from: 10000, to: 11000, approvedAt, revokedAt: null }],
      nextLayerStartedRanges: [],
      now,
      thresholdDays: 30,
    });

    expect(result).toEqual([]);
  });

  test('handles exact threshold boundary (not stuck at 30.0 days, stuck once > 30 days)', () => {
    const exact30DaysAgo = new Date(now.getTime() - 30 * DAY_MS);
    const justOver30DaysAgo = new Date(now.getTime() - 30 * DAY_MS - 1000);

    expect(
      stuckStretches({
        approvedRows: [{ from: 1000, to: 2000, approvedAt: exact30DaysAgo, revokedAt: null }],
        nextLayerStartedRanges: [],
        now,
        thresholdDays: 30,
      })
    ).toEqual([]);

    expect(
      stuckStretches({
        approvedRows: [{ from: 1000, to: 2000, approvedAt: justOver30DaysAgo, revokedAt: null }],
        nextLayerStartedRanges: [],
        now,
        thresholdDays: 30,
      })
    ).toEqual([
      {
        from: 1000,
        to: 2000,
        approvedAt: justOver30DaysAgo,
        daysWaiting: 30,
      },
    ]);
  });

  test('treats Draft revision on next layer as not started (empty nextLayerStartedRanges)', () => {
    const approvedAt = new Date(now.getTime() - 35 * DAY_MS);
    const result = stuckStretches({
      approvedRows: [{ from: 5000, to: 5500, approvedAt, revokedAt: null }],
      nextLayerStartedRanges: [],
      now,
    });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ from: 5000, to: 5500, daysWaiting: 35 });
  });

  test('uses the latest approvedAt among touching/overlapping old rows covering a gap', () => {
    const older = new Date(now.getTime() - 50 * DAY_MS);
    const newer = new Date(now.getTime() - 32 * DAY_MS);

    const result = stuckStretches({
      approvedRows: [
        { from: 1000, to: 1500, approvedAt: older, revokedAt: null },
        { from: 1500, to: 2000, approvedAt: newer, revokedAt: null },
      ],
      nextLayerStartedRanges: [],
      now,
    });

    expect(result).toEqual([
      {
        from: 1000,
        to: 2000,
        approvedAt: newer,
        daysWaiting: 32,
      },
    ]);
  });
});

describe('plannedCumulativeKm and actualSeries', () => {
  const plan = [
    { month: '2026-10-01', plannedKm: 3.1 }, // Oct has 31 days -> 0.1 km/day
    { month: '2026-11-01', plannedKm: 3.0 }, // Nov has 30 days -> 0.1 km/day
  ];

  test('returns 0 before the plan starts', () => {
    expect(plannedCumulativeKm(plan, new Date('2026-09-30T23:59:59.000Z'))).toBe(0);
    expect(plannedCumulativeKm(plan, new Date('2026-10-01T00:00:00.000Z'))).toBe(0);
  });

  test('interpolates linearly mid-month across October and November', () => {
    // 15 full days into 31-day October -> 1.5 km
    expect(plannedCumulativeKm(plan, new Date('2026-10-16T00:00:00.000Z'))).toBe(1.5);

    // End of October -> 3.1 km
    expect(plannedCumulativeKm(plan, new Date('2026-11-01T00:00:00.000Z'))).toBe(3.1);

    // 15 full days into 30-day November -> 3.1 + 1.5 = 4.6 km
    expect(plannedCumulativeKm(plan, new Date('2026-11-16T00:00:00.000Z'))).toBe(4.6);
  });

  test('caps at total planned km after the plan ends', () => {
    expect(plannedCumulativeKm(plan, new Date('2026-12-01T00:00:00.000Z'))).toBe(6.1);
    expect(plannedCumulativeKm(plan, new Date('2027-06-01T00:00:00.000Z'))).toBe(6.1);
  });

  test('actualSeries computes end-of-month actuals and returns null for future months', () => {
    const approvals = [
      { from: 0, to: 1000, approvedAt: new Date('2026-10-10T00:00:00.000Z'), revokedAt: null },
      { from: 1000, to: 2500, approvedAt: new Date('2026-11-20T00:00:00.000Z'), revokedAt: null },
    ];
    const months = ['2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01', '2027-01-01'];
    const now = new Date('2026-12-04T12:00:00.000Z');

    expect(actualSeries(approvals, months, now)).toEqual([0, 1.0, 2.5, 2.5, null]);
  });
});

describe('daysBehind', () => {
  const plan = [
    { month: '2026-10-01', plannedKm: 3.1 }, // 0.1 km/day in Oct
    { month: '2026-11-01', plannedKm: 3.0 }, // 0.1 km/day in Nov
  ];

  test('returns 0 when actual progress is ahead of or equal to plan', () => {
    const now = new Date('2026-10-16T00:00:00.000Z'); // planned = 1.5 km
    expect(daysBehind({ plan, actualKm: 2.0, now })).toBe(0);
    expect(daysBehind({ plan, actualKm: 1.5, now })).toBe(0);
  });

  test('calculates exact whole days behind when trailing the planned curve', () => {
    // Planned at Oct 26 00:00 UTC is 2.5 km. Actual is 1.5 km (which was planned by Oct 16 00:00 UTC).
    // Difference = 10 days behind.
    const now = new Date('2026-10-26T00:00:00.000Z');
    expect(daysBehind({ plan, actualKm: 1.5, now })).toBe(10);
  });

  test('calculates days behind across month boundaries accurately', () => {
    // Actual is 3.1 km (reached at end of Oct / Nov 1 00:00 UTC).
    // Now is Nov 13 00:00 UTC -> 12 days behind.
    const now = new Date('2026-11-13T00:00:00.000Z');
    expect(daysBehind({ plan, actualKm: 3.1, now })).toBe(12);
  });

  test('measures from first day of first active plan month when actualKm is 0', () => {
    const planWithLeadingZero = [
      { month: '2026-09-01', plannedKm: 0 },
      { month: '2026-10-01', plannedKm: 3.1 },
    ];
    const now = new Date('2026-10-19T00:00:00.000Z'); // 18 days after Oct 1
    expect(daysBehind({ plan: planWithLeadingZero, actualKm: 0, now })).toBe(18);
  });

  test('returns 0 when actualKm is 0 and plan has not started yet', () => {
    const now = new Date('2026-09-15T00:00:00.000Z');
    expect(daysBehind({ plan, actualKm: 0, now })).toBe(0);
  });
});