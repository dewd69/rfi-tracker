/**
 * @typedef {{ from: number, to: number }} ChainageRange
 */

/**
 * Validates that a range object has integer bounds with `from < to`.
 *
 * @param {ChainageRange} range
 * @param {string} [label='range']
 * @throws {Error} When the range is missing, non-integer, or `from >= to`.
 */
function assertValidRangeShape(range, label = 'range') {
  if (!range || typeof range !== 'object') {
    throw new Error(`Invalid ${label}: expected an object with { from, to }`);
  }
  const { from, to } = range;
  if (!Number.isInteger(from) || !Number.isInteger(to)) {
    throw new Error(`Invalid ${label}: "from" and "to" must be integers`);
  }
  if (from >= to) {
    throw new Error(`Invalid ${label}: "from" (${from}) must be strictly less than "to" (${to})`);
  }
}

/**
 * Parses a chainage string in `"km+mmm"` format (e.g. `"12+300"`, `"0+000"`) into integer metres.
 * Requires non-negative integer kilometres and exactly 3 digits for metres (`000`–`999`).
 *
 * @param {string} str
 * @returns {number} Chainage in integer metres.
 * @throws {Error} When the input format is invalid, negative, or metres is not 3 digits.
 */
export function parseChainage(str) {
  if (typeof str !== 'string') {
    throw new Error('Invalid chainage: expected a string in "km+mmm" format');
  }

  const match = /^(\d+)\+(\d{3})$/.exec(str);
  if (!match) {
    throw new Error(
      `Invalid chainage "${str}": must be non-negative "km+mmm" with exactly 3 metre digits (000-999)`
    );
  }

  const km = Number(match[1]);
  const metres = Number(match[2]);
  const totalMetres = km * 1000 + metres;

  if (!Number.isSafeInteger(totalMetres)) {
    throw new Error(`Invalid chainage "${str}": value exceeds safe integer range`);
  }

  return totalMetres;
}

/**
 * Formats integer metres into `"km+mmm"` notation (e.g. `10500` -> `"10+500"`, `0` -> `"0+000"`).
 *
 * @param {number} m Non-negative integer metres.
 * @returns {string} Formatted chainage string.
 * @throws {Error} When `m` is not a non-negative integer.
 */
export function formatChainage(m) {
  if (!Number.isInteger(m) || m < 0) {
    throw new Error(`Invalid chainage metres "${m}": must be a non-negative integer`);
  }

  const km = Math.floor(m / 1000);
  const metres = m % 1000;
  return `${km}+${String(metres).padStart(3, '0')}`;
}

/**
 * Formats a half-open chainage range `{ from, to }` as `"10+500 to 10+700"`.
 *
 * @param {ChainageRange} range
 * @returns {string} Human-readable range string.
 * @throws {Error} When `range` has invalid or negative bounds or `from >= to`.
 */
export function formatRange(range) {
  assertValidRangeShape(range);
  return `${formatChainage(range.from)} to ${formatChainage(range.to)}`;
}

/**
 * Validates that a chainage range has integer bounds with `from < to` and lies within `[min, max]`.
 *
 * @param {ChainageRange} range
 * @param {{ min?: number, max?: number }} [bounds]
 * @returns {true}
 * @throws {Error} When `from >= to`, bounds are not integers, or range falls outside `[min, max]`.
 */
export function validateRange(range, { min = 0, max = 20000 } = {}) {
  assertValidRangeShape(range);

  if (!Number.isInteger(min) || !Number.isInteger(max) || min >= max) {
    throw new Error(`Invalid package bounds: min (${min}) must be less than max (${max})`);
  }

  if (range.from < min || range.to > max) {
    throw new Error(
      `Range ${range.from}-${range.to} falls outside package bounds [${min}, ${max}]`
    );
  }

  return true;
}

/**
 * Determines whether two half-open chainage ranges `[from, to)` share any interior length.
 * Touching ranges (where `a.to === b.from` or `b.to === a.from`) return `false`.
 *
 * @param {ChainageRange} a
 * @param {ChainageRange} b
 * @returns {boolean}
 * @throws {Error} When either range is invalid.
 */
export function overlaps(a, b) {
  assertValidRangeShape(a, 'first range');
  assertValidRangeShape(b, 'second range');
  return a.from < b.to && b.from < a.to;
}

/**
 * Returns a new sorted array of disjoint, non-touching ranges where all overlapping
 * and touching input ranges have been merged into single continuous intervals.
 * Does not mutate the input array or its elements.
 *
 * @param {ChainageRange[]} ranges
 * @returns {ChainageRange[]}
 * @throws {Error} When `ranges` is not an array or contains an invalid range.
 */
export function mergeRanges(ranges) {
  if (!Array.isArray(ranges)) {
    throw new Error('Invalid ranges: expected an array of { from, to } objects');
  }

  if (ranges.length === 0) {
    return [];
  }

  const sorted = ranges.map((r, idx) => {
    assertValidRangeShape(r, `ranges[${idx}]`);
    return { from: r.from, to: r.to };
  });

  sorted.sort((a, b) => a.from - b.from || a.to - b.to);

  const merged = [sorted[0]];

  for (let i = 1; i < sorted.length; i += 1) {
    const current = sorted[i];
    const last = merged[merged.length - 1];

    if (current.from <= last.to) {
      last.to = Math.max(last.to, current.to);
    } else {
      merged.push(current);
    }
  }

  return merged;
}

/**
 * Computes total covered metres across a list of ranges, counting overlapping intervals only once.
 *
 * @param {ChainageRange[]} ranges
 * @returns {number} Total unique metres covered.
 */
export function totalLength(ranges) {
  const merged = mergeRanges(ranges);
  return merged.reduce((sum, r) => sum + (r.to - r.from), 0);
}

/**
 * Computes the uncovered sub-ranges (gaps) of `target` not covered by the union of `coveringRanges`.
 * Returns `[]` when `target` is completely covered.
 *
 * @param {ChainageRange} target
 * @param {ChainageRange[]} coveringRanges
 * @returns {ChainageRange[]} Ordered list of uncovered sub-ranges within `target`.
 */
export function missingParts(target, coveringRanges = []) {
  assertValidRangeShape(target, 'target range');
  const merged = mergeRanges(coveringRanges);

  const gaps = [];
  let cursor = target.from;

  for (const seg of merged) {
    if (seg.to <= cursor) {
      continue;
    }
    if (seg.from >= target.to) {
      break;
    }
    if (seg.from > cursor) {
      gaps.push({ from: cursor, to: Math.min(seg.from, target.to) });
    }
    cursor = Math.max(cursor, Math.min(seg.to, target.to));
    if (cursor >= target.to) {
      break;
    }
  }

  if (cursor < target.to) {
    gaps.push({ from: cursor, to: target.to });
  }

  return gaps;
}

/**
 * Checks whether `target` is 100% covered by the union of `coveringRanges`.
 *
 * @param {ChainageRange} target
 * @param {ChainageRange[]} coveringRanges
 * @returns {boolean}
 */
export function isFullyCovered(target, coveringRanges = []) {
  return missingParts(target, coveringRanges).length === 0;
}

/**
 * Splits `target` into `{ approved, rejected }` sub-ranges given an `approvedSubRange`
 * that lies completely inside `target`.
 *
 * @param {ChainageRange} target
 * @param {ChainageRange} approvedSubRange
 * @returns {{ approved: ChainageRange[], rejected: ChainageRange[] }}
 * @throws {Error} When ranges are invalid or `approvedSubRange` extends outside `target`.
 */
export function splitRange(target, approvedSubRange) {
  assertValidRangeShape(target, 'target range');
  assertValidRangeShape(approvedSubRange, 'approvedSubRange');

  if (approvedSubRange.from < target.from || approvedSubRange.to > target.to) {
    throw new Error(
      `Approved sub-range ${approvedSubRange.from}-${approvedSubRange.to} must lie inside target ${target.from}-${target.to}`
    );
  }

  const approved = [{ from: approvedSubRange.from, to: approvedSubRange.to }];
  const rejected = [];

  if (approvedSubRange.from > target.from) {
    rejected.push({ from: target.from, to: approvedSubRange.from });
  }
  if (approvedSubRange.to < target.to) {
    rejected.push({ from: approvedSubRange.to, to: target.to });
  }

  return { approved, rejected };
}

/**
 * Converts approved ranges into kilometres completed, deduplicating overlaps
 * and rounding to 3 decimal places.
 *
 * @param {ChainageRange[]} approvedRanges
 * @returns {number} Completed kilometres rounded to 3 decimal places.
 */
export function kmDone(approvedRanges) {
  const metres = totalLength(approvedRanges);
  return Number((metres / 1000).toFixed(3));
}

/**
 * Formats a human-readable prerequisite error message listing uncovered chainage gaps.
 *
 * @param {string} layerName Name of the prerequisite layer (e.g. `"GSB"`).
 * @param {ChainageRange[]} missing Uncovered ranges returned by `missingParts`.
 * @returns {string} e.g. `"GSB not approved on 10+500 to 10+700"`.
 */
export function formatMissingMessage(layerName, missing) {
  if (!Array.isArray(missing) || missing.length === 0) {
    return '';
  }

  const formattedRanges = missing.map((range) => formatRange(range)).join(', ');
  return `${layerName} not approved on ${formattedRanges}`;
}