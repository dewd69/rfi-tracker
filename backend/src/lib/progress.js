import { kmDone, mergeRanges, missingParts, overlaps } from './chainage.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function toDate(value, label = 'date') {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Invalid ${label}: ${value}`);
  }
  return d;
}

function normalizeApprovalRow(row) {
  return {
    from: row.from ?? row.from_m,
    to: row.to ?? row.to_m,
    approvedAt: toDate(row.approvedAt ?? row.approved_at, 'approvedAt'),
    revokedAt:
      (row.revokedAt ?? row.revoked_at) != null
        ? toDate(row.revokedAt ?? row.revoked_at, 'revokedAt')
        : null,
  };
}

function normalizeRange(row) {
  return {
    from: row.from ?? row.from_m,
    to: row.to ?? row.to_m,
  };
}

function parseMonthParts(monthValue) {
  if (monthValue instanceof Date) {
    return {
      year: monthValue.getUTCFullYear(),
      month: monthValue.getUTCMonth() + 1,
    };
  }
  const str = String(monthValue).trim();
  const match = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(str);
  if (!match) {
    throw new Error(`Invalid month format "${monthValue}": expected YYYY-MM or YYYY-MM-01`);
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
  };
}

function monthStartMs(monthValue) {
  const { year, month } = parseMonthParts(monthValue);
  return Date.UTC(year, month - 1, 1, 0, 0, 0, 0);
}

function nextMonthStartMs(monthValue) {
  const { year, month } = parseMonthParts(monthValue);
  return Date.UTC(year, month, 1, 0, 0, 0, 0);
}

/**
 * Filters approved range rows active at `asOf`.
 * When `asOf` is omitted, returns all non-revoked rows ("now" semantics).
 *
 * @param {Array<Object>} rows
 * @param {Date|string|number} [asOf]
 * @returns {Array<{ from: number, to: number }>}
 */
export function activeApprovedRanges(rows = [], asOf) {
  const normalized = rows.map(normalizeApprovalRow);

  if (asOf === undefined || asOf === null) {
    return normalized
      .filter((row) => row.revokedAt === null)
      .map(({ from, to }) => ({ from, to }));
  }

  const asOfMs = toDate(asOf, 'asOf').getTime();

  return normalized
    .filter(
      (row) =>
        row.approvedAt.getTime() <= asOfMs &&
        (row.revokedAt === null || row.revokedAt.getTime() > asOfMs)
    )
    .map(({ from, to }) => ({ from, to }));
}

/**
 * Computes completed kilometres as of `asOf` from `rfi_approved_ranges` rows,
 * deduplicating any overlapping stretches.
 *
 * @param {Array<Object>} rows
 * @param {Date|string|number} [asOf]
 * @returns {number}
 */
export function kmDoneAsOf(rows = [], asOf) {
  const active = activeApprovedRanges(rows, asOf);
  return kmDone(mergeRanges(active));
}

/**
 * Partitions `[packageStart, packageEnd)` into ordered, non-overlapping status segments
 * with precedence: approved > under_inspection > rejected > not_started.
 * Adjacent segments with identical status are merged.
 *
 * @param {Object} params
 * @param {number} params.packageStart
 * @param {number} params.packageEnd
 * @param {Array<{ from: number, to: number }>} [params.approvedRanges=[]]
 * @param {Array<{ from: number, to: number }>} [params.underInspectionRanges=[]]
 * @param {Array<{ from: number, to: number }>} [params.rejectedRanges=[]]
 * @returns {Array<{ from: number, to: number, status: 'approved'|'under_inspection'|'rejected'|'not_started' }>}
 */
export function stripSegments({
  packageStart,
  packageEnd,
  approvedRanges = [],
  underInspectionRanges = [],
  rejectedRanges = [],
}) {
  if (!Number.isInteger(packageStart) || !Number.isInteger(packageEnd) || packageStart >= packageEnd) {
    throw new Error(`Invalid package bounds: [${packageStart}, ${packageEnd})`);
  }

  const approved = mergeRanges(approvedRanges.map(normalizeRange));
  const underInspection = mergeRanges(underInspectionRanges.map(normalizeRange));
  const rejected = mergeRanges(rejectedRanges.map(normalizeRange));

  const boundarySet = new Set([packageStart, packageEnd]);

  for (const list of [approved, underInspection, rejected]) {
    for (const seg of list) {
      const clampedFrom = Math.max(packageStart, seg.from);
      const clampedTo = Math.min(packageEnd, seg.to);
      if (clampedFrom < clampedTo) {
        boundarySet.add(clampedFrom);
        boundarySet.add(clampedTo);
      }
    }
  }

  const boundaries = Array.from(boundarySet).sort((a, b) => a - b);
  const segments = [];

  const isCoveredBy = (mergedList, from, to) =>
    mergedList.some((seg) => seg.from <= from && seg.to >= to);

  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const from = boundaries[i];
    const to = boundaries[i + 1];

    let status = 'not_started';
    if (isCoveredBy(approved, from, to)) {
      status = 'approved';
    } else if (isCoveredBy(underInspection, from, to)) {
      status = 'under_inspection';
    } else if (isCoveredBy(rejected, from, to)) {
      status = 'rejected';
    }

    const prev = segments[segments.length - 1];
    if (prev && prev.status === status) {
      prev.to = to;
    } else {
      segments.push({ from, to, status });
    }
  }

  return segments;
}

/**
 * Identifies approved stretches of a layer that have waited strictly more than `thresholdDays`
 * before `now` without the next layer above having started.
 *
 * @param {Object} params
 * @param {Array<Object>} params.approvedRows
 * @param {Array<{ from: number, to: number }>} [params.nextLayerStartedRanges=[]]
 * @param {Date|string|number} params.now
 * @param {number} [params.thresholdDays=30]
 * @returns {Array<{ from: number, to: number, approvedAt: Date, daysWaiting: number }>}
 */
export function stuckStretches({
  approvedRows = [],
  nextLayerStartedRanges = [],
  now,
  thresholdDays = 30,
}) {
  if (!now) {
    throw new Error('Explicit "now" timestamp is required for stuckStretches');
  }
  const nowMs = toDate(now, 'now').getTime();
  const thresholdMs = thresholdDays * DAY_MS;

  const oldApprovedRows = approvedRows
    .map(normalizeApprovalRow)
    .filter(
      (row) =>
        (row.revokedAt === null || row.revokedAt.getTime() > nowMs) &&
        nowMs - row.approvedAt.getTime() > thresholdMs
    );

  if (oldApprovedRows.length === 0) {
    return [];
  }

  const mergedOld = mergeRanges(oldApprovedRows.map(({ from, to }) => ({ from, to })));
  const normalizedStarted = mergeRanges(nextLayerStartedRanges.map(normalizeRange));

  const results = [];

  for (const block of mergedOld) {
    const uncovered = missingParts(block, normalizedStarted);

    for (const gap of uncovered) {
      const coveringRows = oldApprovedRows.filter((row) => overlaps(gap, row));
      const latestApprovedMs = Math.max(
        ...coveringRows.map((row) => row.approvedAt.getTime())
      );
      const approvedAt = new Date(latestApprovedMs);
      const daysWaiting = Math.floor((nowMs - latestApprovedMs) / DAY_MS);

      results.push({
        from: gap.from,
        to: gap.to,
        approvedAt,
        daysWaiting,
      });
    }
  }

  return results;
}

/**
 * Calculates cumulative planned kilometres at `date` assuming each month's `plannedKm`
 * is delivered linearly across that calendar month (UTC).
 *
 * @param {Array<{ month: string|Date, plannedKm?: number, planned_km?: number|string }>} plan
 * @param {Date|string|number} date
 * @returns {number}
 */
export function plannedCumulativeKm(plan = [], date) {
  const targetMs = toDate(date, 'date').getTime();
  let cumulative = 0;

  for (const row of plan) {
    const km = Number(row.plannedKm ?? row.planned_km ?? 0);
    if (!Number.isFinite(km) || km <= 0) {
      continue;
    }

    const startMs = monthStartMs(row.month);
    const endMs = nextMonthStartMs(row.month);

    if (targetMs <= startMs) {
      continue;
    }

    if (targetMs >= endMs) {
      cumulative += km;
    } else {
      const fraction = (targetMs - startMs) / (endMs - startMs);
      cumulative += km * fraction;
    }
  }

  return Number(cumulative.toFixed(6));
}

/**
 * Computes cumulative actual kilometres at the end of each month in `months`.
 * Months whose start is after `now` return `null`.
 *
 * @param {Array<Object>} rows
 * @param {Array<string>} months List of `'YYYY-MM-01'` strings.
 * @param {Date|string|number} now Reference current timestamp.
 * @returns {Array<number|null>}
 */
export function actualSeries(rows = [], months = [], now) {
  if (!now) {
    throw new Error('Explicit "now" timestamp is required for actualSeries');
  }
  const nowMs = toDate(now, 'now').getTime();

  return months.map((monthStr) => {
    const startMs = monthStartMs(monthStr);
    if (startMs > nowMs) {
      return null;
    }

    const endMs = nextMonthStartMs(monthStr) - 1;
    const effectiveAsOf = new Date(Math.min(endMs, nowMs));
    return kmDoneAsOf(rows, effectiveAsOf);
  });
}

/**
 * Computes how many whole days actual progress is behind the linear monthly planned curve at `now`.
 *
 * @param {Object} params
 * @param {Array<{ month: string|Date, plannedKm?: number, planned_km?: number|string }>} params.plan
 * @param {number} params.actualKm
 * @param {Date|string|number} params.now
 * @returns {number}
 */
export function daysBehind({ plan = [], actualKm, now }) {
  if (!now) {
    throw new Error('Explicit "now" timestamp is required for daysBehind');
  }
  const nowDate = toDate(now, 'now');
  const nowMs = nowDate.getTime();

  if (!Array.isArray(plan) || plan.length === 0) {
    return 0;
  }

  const sortedPlan = [...plan]
    .map((entry) => ({
      month: entry.month,
      plannedKm: Number(entry.plannedKm ?? entry.planned_km ?? 0),
      startMs: monthStartMs(entry.month),
      endMs: nextMonthStartMs(entry.month),
    }))
    .sort((a, b) => a.startMs - b.startMs);

  const plannedAtNow = plannedCumulativeKm(sortedPlan, nowDate);
  if (plannedAtNow <= actualKm + 1e-9) {
    return 0;
  }

  if (actualKm <= 0) {
    const firstActiveMonth = sortedPlan.find((m) => m.plannedKm > 0);
    if (!firstActiveMonth || firstActiveMonth.startMs >= nowMs) {
      return 0;
    }
    return Math.max(0, Math.floor((nowMs - firstActiveMonth.startMs) / DAY_MS));
  }

  let cumulative = 0;
  for (const m of sortedPlan) {
    if (m.plannedKm <= 0) {
      continue;
    }

    if (cumulative + m.plannedKm >= actualKm - 1e-9) {
      const remainingKm = Math.max(0, actualKm - cumulative);
      const fraction = Math.min(1, remainingKm / m.plannedKm);
      const targetMs = m.startMs + fraction * (m.endMs - m.startMs);
      return Math.max(0, Math.floor((nowMs - targetMs) / DAY_MS));
    }

    cumulative += m.plannedKm;
  }

  return 0;
}