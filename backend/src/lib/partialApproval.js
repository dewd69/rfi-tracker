import { isFullyCovered, kmDone, mergeRanges, missingParts } from './chainage.js';
import { badRequest } from './errors.js';

function assertRangeBounds(range, label) {
  if (
    !range ||
    typeof range !== 'object' ||
    !Number.isInteger(range.from) ||
    !Number.isInteger(range.to) ||
    range.from >= range.to
  ) {
    throw badRequest(
      `Invalid ${label}: "from" and "to" must be integers with from < to`,
      'INVALID_RANGE'
    );
  }
}

/**
 * Computes the merged approved ranges, remaining rejected sub-ranges, and approved kilometres
 * for a partial approval decision.
 *
 * @param {{ target: { from: number, to: number }, approved: Array<{ from: number, to: number }> }} params
 * @returns {{
 *   approvedRanges: Array<{ from: number, to: number }>,
 *   rejectedRanges: Array<{ from: number, to: number }>,
 *   approvedKm: number
 * }}
 * @throws {AppError} 400 when approved list is empty, out of bounds, or covers the entire target.
 */
export function planPartialApproval({ target, approved }) {
  assertRangeBounds(target, 'target range');

  if (!Array.isArray(approved) || approved.length === 0) {
    throw badRequest(
      'At least one approved chainage range is required for partial approval',
      'EMPTY_APPROVED_RANGES'
    );
  }

  for (let i = 0; i < approved.length; i += 1) {
    assertRangeBounds(approved[i], `approvedRanges[${i}]`);
  }

  const approvedRanges = mergeRanges(approved);

  for (const seg of approvedRanges) {
    if (seg.from < target.from || seg.to > target.to) {
      throw badRequest(
        `Approved range ${seg.from}-${seg.to} must lie completely inside RFI range ${target.from}-${target.to}`,
        'APPROVED_OUT_OF_RANGE'
      );
    }
  }

  if (isFullyCovered(target, approvedRanges)) {
    throw badRequest(
      'Approved part covers the whole range, use Approve instead',
      'FULL_APPROVAL_USE_APPROVE'
    );
  }

  const rejectedRanges = missingParts(target, approvedRanges);
  const approvedKm = kmDone(approvedRanges);

  return {
    approvedRanges,
    rejectedRanges,
    approvedKm,
  };
}