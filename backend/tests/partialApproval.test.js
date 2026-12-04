import { AppError } from '../src/lib/errors.js';
import { planPartialApproval } from '../src/lib/partialApproval.js';

function catchAppError(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('Expected function to throw AppError, but it succeeded');
}

describe('planPartialApproval', () => {
  const target = { from: 10000, to: 10500 };

  test('PANEL SCENARIO: target 10000-10500, approve 10000-10300 -> approvedKm 0.3 and rejected [10300-10500]', () => {
    const result = planPartialApproval({
      target,
      approved: [{ from: 10000, to: 10300 }],
    });

    expect(result).toEqual({
      approvedRanges: [{ from: 10000, to: 10300 }],
      rejectedRanges: [{ from: 10300, to: 10500 }],
      approvedKm: 0.3,
    });
  });

  test('approving the middle produces two rejected pieces (start and end)', () => {
    const result = planPartialApproval({
      target,
      approved: [{ from: 10200, to: 10350 }],
    });

    expect(result).toEqual({
      approvedRanges: [{ from: 10200, to: 10350 }],
      rejectedRanges: [
        { from: 10000, to: 10200 },
        { from: 10350, to: 10500 },
      ],
      approvedKm: 0.15,
    });
  });

  test('approving the start leaves one trailing rejected piece', () => {
    const result = planPartialApproval({
      target,
      approved: [{ from: 10000, to: 10100 }],
    });

    expect(result).toEqual({
      approvedRanges: [{ from: 10000, to: 10100 }],
      rejectedRanges: [{ from: 10100, to: 10500 }],
      approvedKm: 0.1,
    });
  });

  test('approving the end leaves one leading rejected piece', () => {
    const result = planPartialApproval({
      target,
      approved: [{ from: 10350, to: 10500 }],
    });

    expect(result).toEqual({
      approvedRanges: [{ from: 10350, to: 10500 }],
      rejectedRanges: [{ from: 10000, to: 10350 }],
      approvedKm: 0.15,
    });
  });

  test('supports two approved ranges with a rejected gap between them', () => {
    const result = planPartialApproval({
      target,
      approved: [
        { from: 10000, to: 10150 },
        { from: 10350, to: 10500 },
      ],
    });

    expect(result).toEqual({
      approvedRanges: [
        { from: 10000, to: 10150 },
        { from: 10350, to: 10500 },
      ],
      rejectedRanges: [{ from: 10150, to: 10350 }],
      approvedKm: 0.3,
    });
  });

  test('merges overlapping or touching approved ranges and counts overlapping metres once', () => {
    const result = planPartialApproval({
      target,
      approved: [
        { from: 10000, to: 10200 },
        { from: 10150, to: 10300 },
      ],
    });

    expect(result).toEqual({
      approvedRanges: [{ from: 10000, to: 10300 }],
      rejectedRanges: [{ from: 10300, to: 10500 }],
      approvedKm: 0.3,
    });
  });

  test('throws 400 when any approved range extends outside target', () => {
    const beforeStart = catchAppError(() =>
      planPartialApproval({
        target,
        approved: [{ from: 9900, to: 10200 }],
      })
    );
    expect(beforeStart).toBeInstanceOf(AppError);
    expect(beforeStart.status).toBe(400);
    expect(beforeStart.code).toBe('APPROVED_OUT_OF_RANGE');

    const pastEnd = catchAppError(() =>
      planPartialApproval({
        target,
        approved: [{ from: 10300, to: 10600 }],
      })
    );
    expect(pastEnd).toBeInstanceOf(AppError);
    expect(pastEnd.status).toBe(400);
    expect(pastEnd.code).toBe('APPROVED_OUT_OF_RANGE');
  });

  test('throws 400 when approved ranges cover the entire target', () => {
    const exactFull = catchAppError(() =>
      planPartialApproval({
        target,
        approved: [{ from: 10000, to: 10500 }],
      })
    );
    expect(exactFull).toBeInstanceOf(AppError);
    expect(exactFull.status).toBe(400);
    expect(exactFull.message).toBe('Approved part covers the whole range, use Approve instead');

    const touchingFull = catchAppError(() =>
      planPartialApproval({
        target,
        approved: [
          { from: 10000, to: 10250 },
          { from: 10250, to: 10500 },
        ],
      })
    );
    expect(touchingFull).toBeInstanceOf(AppError);
    expect(touchingFull.status).toBe(400);
    expect(touchingFull.message).toBe('Approved part covers the whole range, use Approve instead');
  });

  test('throws 400 when approved list is empty or contains invalid range', () => {
    const emptyErr = catchAppError(() =>
      planPartialApproval({
        target,
        approved: [],
      })
    );
    expect(emptyErr).toBeInstanceOf(AppError);
    expect(emptyErr.status).toBe(400);

    const badRangeErr = catchAppError(() =>
      planPartialApproval({
        target,
        approved: [{ from: 10200, to: 10200 }],
      })
    );
    expect(badRangeErr).toBeInstanceOf(AppError);
    expect(badRangeErr.status).toBe(400);
  });
});