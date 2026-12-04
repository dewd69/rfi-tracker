import { checkCuring, formatIst } from '../src/lib/curing.js';

const WAIT_HOURS = {
  Embankment: 0,
  Subgrade: 0,
  GSB: 24,
  WMM: 0,
  DBM: 72,
  BC: 0,
};

describe('formatIst', () => {
  test('formats UTC timestamps accurately in Asia/Kolkata timezone', () => {
    // 2026-03-14 13:00 UTC = 2026-03-14 18:30 IST
    const d1 = new Date('2026-03-14T13:00:00.000Z');
    expect(formatIst(d1)).toBe('14 Mar 18:30 IST');

    // 2026-03-14 19:15 UTC = 2026-03-15 00:45 IST
    const d2 = new Date('2026-03-14T19:15:00.000Z');
    expect(formatIst(d2)).toBe('15 Mar 00:45 IST');
  });

  test('throws on invalid date input', () => {
    expect(() => formatIst('not-a-date')).toThrow();
  });
});

describe('checkCuring', () => {
  const target = { from: 10000, to: 10500 };

  test('refuses request 2 hours after a 24 h GSB approval and formats exact message', () => {
    // Approved 13 Mar 18:30 IST (13:00 UTC) -> available 14 Mar 18:30 IST (13:00 UTC)
    const approvedAt = new Date('2026-03-13T13:00:00.000Z');
    const now = new Date('2026-03-13T15:00:00.000Z'); // 2 hours later

    const result = checkCuring({
      layerName: 'WMM',
      layerBelowName: 'GSB',
      target,
      approvedRows: [{ from: 10000, to: 10500, approvedAt, revokedAt: null }],
      waitHoursByLayer: WAIT_HOURS,
      now,
    });

    expect(result.ok).toBe(false);
    expect(result.availableAt).toEqual(new Date('2026-03-14T13:00:00.000Z'));
    expect(result.message).toBe(
      'WMM can be requested after 14 Mar 18:30 IST (24 h curing after GSB approval)'
    );
  });

  test('accepts request at the exact boundary (now === availableAt)', () => {
    const approvedAt = new Date('2026-03-13T13:00:00.000Z');
    const exactBoundary = new Date('2026-03-14T13:00:00.000Z'); // +24h

    const result = checkCuring({
      layerName: 'WMM',
      layerBelowName: 'GSB',
      target,
      approvedRows: [{ from: 10000, to: 10500, approvedAt, revokedAt: null }],
      waitHoursByLayer: WAIT_HOURS,
      now: exactBoundary,
    });

    expect(result).toEqual({ ok: true });
  });

  test('accepts request after the curing window has passed', () => {
    const approvedAt = new Date('2026-03-13T13:00:00.000Z');
    const afterBoundary = new Date('2026-03-14T13:00:01.000Z');

    const result = checkCuring({
      layerName: 'WMM',
      layerBelowName: 'GSB',
      target,
      approvedRows: [{ from: 10000, to: 10500, approvedAt, revokedAt: null }],
      waitHoursByLayer: WAIT_HOURS,
      now: afterBoundary,
    });

    expect(result).toEqual({ ok: true });
  });

  test('uses the LATEST approval among several overlapping rows', () => {
    const earlierApproval = new Date('2026-03-10T08:00:00.000Z');
    const laterApproval = new Date('2026-03-13T10:00:00.000Z');
    // 12 hours after laterApproval -> still blocked because laterApproval + 24h has not passed
    const now = new Date('2026-03-13T22:00:00.000Z');

    const result = checkCuring({
      layerName: 'WMM',
      layerBelowName: 'GSB',
      target: { from: 10000, to: 11000 },
      approvedRows: [
        { from: 10000, to: 10500, approvedAt: earlierApproval, revokedAt: null },
        { from: 10500, to: 11000, approvedAt: laterApproval, revokedAt: null },
      ],
      waitHoursByLayer: WAIT_HOURS,
      now,
    });

    expect(result.ok).toBe(false);
    expect(result.availableAt).toEqual(new Date('2026-03-14T10:00:00.000Z'));
  });

  test('ignores revoked rows', () => {
    const oldValidApproval = new Date('2026-03-01T08:00:00.000Z');
    const recentRevokedApproval = new Date('2026-03-13T12:00:00.000Z');
    const now = new Date('2026-03-13T14:00:00.000Z');

    const result = checkCuring({
      layerName: 'WMM',
      layerBelowName: 'GSB',
      target,
      approvedRows: [
        { from: 10000, to: 10500, approvedAt: oldValidApproval, revokedAt: null },
        {
          from: 10000,
          to: 10500,
          approvedAt: recentRevokedApproval,
          revokedAt: new Date('2026-03-13T13:00:00.000Z'),
        },
      ],
      waitHoursByLayer: WAIT_HOURS,
      now,
    });

    expect(result).toEqual({ ok: true });
  });

  test('ignores rows that do not overlap target (including touching ranges)', () => {
    const justApproved = new Date('2026-03-13T13:30:00.000Z');
    const now = new Date('2026-03-13T14:00:00.000Z');

    const result = checkCuring({
      layerName: 'WMM',
      layerBelowName: 'GSB',
      target: { from: 10000, to: 10500 },
      approvedRows: [
        { from: 9000, to: 10000, approvedAt: justApproved, revokedAt: null },
        { from: 10500, to: 11000, approvedAt: justApproved, revokedAt: null },
        { from: 14000, to: 14500, approvedAt: justApproved, revokedAt: null },
      ],
      waitHoursByLayer: WAIT_HOURS,
      now,
    });

    expect(result).toEqual({ ok: true });
  });

  test('zero wait or missing layer below is always OK', () => {
    const justApproved = new Date('2026-03-13T13:59:00.000Z');
    const now = new Date('2026-03-13T14:00:00.000Z');

    // Subgrade -> GSB (Subgrade has 0 wait hours)
    expect(
      checkCuring({
        layerName: 'GSB',
        layerBelowName: 'Subgrade',
        target,
        approvedRows: [{ from: 10000, to: 10500, approvedAt: justApproved, revokedAt: null }],
        waitHoursByLayer: WAIT_HOURS,
        now,
      })
    ).toEqual({ ok: true });

    // Embankment has no layer below
    expect(
      checkCuring({
        layerName: 'Embankment',
        layerBelowName: null,
        target,
        approvedRows: [],
        waitHoursByLayer: WAIT_HOURS,
        now,
      })
    ).toEqual({ ok: true });
  });

  test('enforces 72 h curing wait for DBM before BC can be requested', () => {
    const dbmApprovedAt = new Date('2026-03-10T06:30:00.000Z'); // 10 Mar 12:00 IST
    const nowAfter48h = new Date('2026-03-12T06:30:00.000Z'); // +48h (still blocked)
    const nowAfter72h = new Date('2026-03-13T06:30:00.000Z'); // +72h (allowed)

    const blocked = checkCuring({
      layerName: 'BC',
      layerBelowName: 'DBM',
      target,
      approvedRows: [{ from: 10000, to: 10500, approvedAt: dbmApprovedAt, revokedAt: null }],
      waitHoursByLayer: WAIT_HOURS,
      now: nowAfter48h,
    });

    expect(blocked.ok).toBe(false);
    expect(blocked.availableAt).toEqual(new Date('2026-03-13T06:30:00.000Z'));
    expect(blocked.message).toBe(
      'BC can be requested after 13 Mar 12:00 IST (72 h curing after DBM approval)'
    );

    const allowed = checkCuring({
      layerName: 'BC',
      layerBelowName: 'DBM',
      target,
      approvedRows: [{ from: 10000, to: 10500, approvedAt: dbmApprovedAt, revokedAt: null }],
      waitHoursByLayer: WAIT_HOURS,
      now: nowAfter72h,
    });

    expect(allowed).toEqual({ ok: true });
  });

  test('DEMO CASE: GSB approved 2 hours ago on 14000-14500 blocks WMM with availableAt = approval + 24 h', () => {
    const gsbApprovalTime = new Date('2026-03-14T11:00:00.000Z'); // 16:30 IST
    const currentNow = new Date('2026-03-14T13:00:00.000Z'); // 2 hours later (18:30 IST)

    const res = checkCuring({
      layerName: 'WMM',
      layerBelowName: 'GSB',
      target: { from: 14000, to: 14500 },
      approvedRows: [
        { from: 14000, to: 14500, approvedAt: gsbApprovalTime, revokedAt: null },
      ],
      waitHoursByLayer: WAIT_HOURS,
      now: currentNow,
    });

    expect(res.ok).toBe(false);
    expect(res.availableAt).toEqual(new Date(gsbApprovalTime.getTime() + 24 * 60 * 60 * 1000));
    expect(res.message).toContain('24 h curing after GSB approval');
  });
});