import { AppError } from '../src/lib/errors.js';
import { evaluateRequest } from '../src/lib/requestRules.js';

const WAIT_HOURS = {
  Embankment: 0,
  Subgrade: 0,
  GSB: 24,
  WMM: 0,
  DBM: 72,
  BC: 0,
};

function catchAppError(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('Expected function to throw AppError, but it succeeded');
}

describe('evaluateRequest', () => {
  const longAgo = new Date('2026-03-01T10:00:00.000Z');
  const now = new Date('2026-03-14T13:00:00.000Z');

  test('PANEL SCENARIO: GSB approved on 10000-10500 and 10700-11000 refuses WMM 10000-11000 with exact gap message', () => {
    const err = catchAppError(() =>
      evaluateRequest({
        target: { from: 10000, to: 11000 },
        layerName: 'WMM',
        layerBelowName: 'GSB',
        approvedBelowRows: [
          { from: 10000, to: 10500, approvedAt: longAgo, revokedAt: null },
          { from: 10700, to: 11000, approvedAt: longAgo, revokedAt: null },
        ],
        openRfis: [],
        waitHoursByLayer: WAIT_HOURS,
        now,
      })
    );

    expect(err).toBeInstanceOf(AppError);
    expect(err.status).toBe(400);
    expect(err.code).toBe('LAYER_BELOW_NOT_APPROVED');
    expect(err.message).toBe('GSB not approved on 10+500 to 10+700');
  });

  test('accepts request when target is fully covered by two touching approved ranges', () => {
    const result = evaluateRequest({
      target: { from: 10000, to: 11000 },
      layerName: 'WMM',
      layerBelowName: 'GSB',
      approvedBelowRows: [
        { from: 10000, to: 10500, approvedAt: longAgo, revokedAt: null },
        { from: 10500, to: 11000, approvedAt: longAgo, revokedAt: null },
      ],
      openRfis: [],
      waitHoursByLayer: WAIT_HOURS,
      now,
    });

    expect(result).toEqual({ ok: true });
  });

  test('ignores revoked approvals when checking layer-below coverage', () => {
    const err = catchAppError(() =>
      evaluateRequest({
        target: { from: 10000, to: 11000 },
        layerName: 'WMM',
        layerBelowName: 'GSB',
        approvedBelowRows: [
          { from: 10000, to: 10500, approvedAt: longAgo, revokedAt: null },
          {
            from: 10500,
            to: 11000,
            approvedAt: longAgo,
            revokedAt: new Date('2026-03-05T10:00:00.000Z'),
          },
        ],
        openRfis: [],
        waitHoursByLayer: WAIT_HOURS,
        now,
      })
    );

    expect(err).toBeInstanceOf(AppError);
    expect(err.status).toBe(400);
    expect(err.code).toBe('LAYER_BELOW_NOT_APPROVED');
    expect(err.message).toBe('GSB not approved on 10+500 to 11+000');
  });

  test('skips layer-below and curing rules for Embankment (lowest layer)', () => {
    const result = evaluateRequest({
      target: { from: 5000, to: 5500 },
      layerName: 'Embankment',
      layerBelowName: null,
      approvedBelowRows: [],
      openRfis: [],
      waitHoursByLayer: WAIT_HOURS,
      now,
    });

    expect(result).toEqual({ ok: true });
  });

  test('refuses during 24 h GSB curing window and accepts once 24 h have elapsed', () => {
    const gsbApprovedAt = new Date('2026-03-14T11:00:00.000Z'); // 2 hours before `now`
    const afterCuring = new Date('2026-03-15T11:00:00.000Z'); // 24 hours after approval

    const refused = catchAppError(() =>
      evaluateRequest({
        target: { from: 14000, to: 14500 },
        layerName: 'WMM',
        layerBelowName: 'GSB',
        approvedBelowRows: [
          { from: 14000, to: 14500, approvedAt: gsbApprovedAt, revokedAt: null },
        ],
        openRfis: [],
        waitHoursByLayer: WAIT_HOURS,
        now,
      })
    );

    expect(refused).toBeInstanceOf(AppError);
    expect(refused.status).toBe(400);
    expect(refused.code).toBe('CURING_NOT_COMPLETE');
    expect(refused.message).toContain('24 h curing after GSB approval');

    const accepted = evaluateRequest({
      target: { from: 14000, to: 14500 },
      layerName: 'WMM',
      layerBelowName: 'GSB',
      approvedBelowRows: [
        { from: 14000, to: 14500, approvedAt: gsbApprovedAt, revokedAt: null },
      ],
      openRfis: [],
      waitHoursByLayer: WAIT_HOURS,
      now: afterCuring,
    });

    expect(accepted).toEqual({ ok: true });
  });

  test('enforces strict check precedence: layer rule -> curing rule -> overlap rule', () => {
    const recentApproval = new Date('2026-03-14T12:00:00.000Z'); // 1 hour ago (< 24h curing)
    const overlappingOpenRfi = [
      { rfi_number: 'PKG-1/WMM/0010', from_m: 10000, to_m: 10800, status: 'Submitted' },
    ];

    // Case 1: Fails ALL THREE (partial GSB gap 10500-11000, recent GSB approval 1h ago, overlapping WMM RFI)
    // Must fail on LAYER_BELOW_NOT_APPROVED first
    const firstErr = catchAppError(() =>
      evaluateRequest({
        target: { from: 10000, to: 11000 },
        layerName: 'WMM',
        layerBelowName: 'GSB',
        approvedBelowRows: [
          { from: 10000, to: 10500, approvedAt: recentApproval, revokedAt: null },
        ],
        openRfis: overlappingOpenRfi,
        waitHoursByLayer: WAIT_HOURS,
        now,
      })
    );
    expect(firstErr.status).toBe(400);
    expect(firstErr.code).toBe('LAYER_BELOW_NOT_APPROVED');

    // Case 2: Layer-below is now fully covered, but STILL fails curing (1h ago) AND overlap
    // Must fail on CURING_NOT_COMPLETE second
    const secondErr = catchAppError(() =>
      evaluateRequest({
        target: { from: 10000, to: 11000 },
        layerName: 'WMM',
        layerBelowName: 'GSB',
        approvedBelowRows: [
          { from: 10000, to: 11000, approvedAt: recentApproval, revokedAt: null },
        ],
        openRfis: overlappingOpenRfi,
        waitHoursByLayer: WAIT_HOURS,
        now,
      })
    );
    expect(secondErr.status).toBe(400);
    expect(secondErr.code).toBe('CURING_NOT_COMPLETE');

    // Case 3: Layer-below is covered and curing is complete (longAgo), but STILL overlaps open RFI
    // Must fail on OVERLAP (409) third
    const thirdErr = catchAppError(() =>
      evaluateRequest({
        target: { from: 10000, to: 11000 },
        layerName: 'WMM',
        layerBelowName: 'GSB',
        approvedBelowRows: [
          { from: 10000, to: 11000, approvedAt: longAgo, revokedAt: null },
        ],
        openRfis: overlappingOpenRfi,
        waitHoursByLayer: WAIT_HOURS,
        now,
      })
    );
    expect(thirdErr.status).toBe(409);
    expect(thirdErr.code).toBe('OVERLAP');
    expect(thirdErr.message).toContain('PKG-1/WMM/0010');
  });

  test('refuses overlap with open RFI, accepts touching ranges, and ignores Rejected RFIs', () => {
    const approvedGSB = [{ from: 10000, to: 12000, approvedAt: longAgo, revokedAt: null }];

    // Overlapping Submitted RFI -> 409 OVERLAP
    const overlapErr = catchAppError(() =>
      evaluateRequest({
        target: { from: 10400, to: 10800 },
        layerName: 'WMM',
        layerBelowName: 'GSB',
        approvedBelowRows: approvedGSB,
        openRfis: [
          { rfi_number: 'PKG-1/WMM/0001', from_m: 10000, to_m: 10500, status: 'Submitted' },
        ],
        waitHoursByLayer: WAIT_HOURS,
        now,
      })
    );
    expect(overlapErr.status).toBe(409);
    expect(overlapErr.code).toBe('OVERLAP');
    expect(overlapErr.message).toContain('PKG-1/WMM/0001');
    expect(overlapErr.message).toContain('10+000 to 10+500');

    // Touching range [10500, 11000) next to [10000, 10500) -> accepted
    expect(
      evaluateRequest({
        target: { from: 10500, to: 11000 },
        layerName: 'WMM',
        layerBelowName: 'GSB',
        approvedBelowRows: approvedGSB,
        openRfis: [
          { rfi_number: 'PKG-1/WMM/0001', from_m: 10000, to_m: 10500, status: 'Approved' },
        ],
        waitHoursByLayer: WAIT_HOURS,
        now,
      })
    ).toEqual({ ok: true });

    // Rejected RFI on the exact same range -> ignored and accepted
    expect(
      evaluateRequest({
        target: { from: 10000, to: 10500 },
        layerName: 'WMM',
        layerBelowName: 'GSB',
        approvedBelowRows: approvedGSB,
        openRfis: [
          { rfi_number: 'PKG-1/WMM/0001', from_m: 10000, to_m: 10500, status: 'Rejected' },
        ],
        waitHoursByLayer: WAIT_HOURS,
        now,
      })
    ).toEqual({ ok: true });
  });
});