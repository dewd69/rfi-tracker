import { overlaps } from './chainage.js';

const IST_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/**
 * Formats a Date in Asia/Kolkata timezone as `"14 Mar 18:30 IST"`.
 *
 * @param {Date|string|number} date
 * @returns {string}
 * @throws {Error} When `date` cannot be converted to a valid Date.
 */
export function formatIst(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) {
    throw new Error('Invalid date provided to formatIst');
  }

  const parts = IST_FORMATTER.formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? '';

  return `${get('day')} ${get('month')} ${get('hour')}:${get('minute')} IST`;
}

/**
 * Checks whether the mandatory curing/waiting period after approval of the layer below
 * has elapsed across all approved intervals overlapping `target`.
 *
 * @param {Object} params
 * @param {string} params.layerName Layer being requested (e.g. `"WMM"`).
 * @param {string|null|undefined} params.layerBelowName Layer directly beneath (e.g. `"GSB"`).
 * @param {{ from: number, to: number }} params.target Requested chainage range in metres.
 * @param {Array<{ from: number, to: number, approvedAt: Date|string, revokedAt?: Date|string|null }>} params.approvedRows Approved ranges of the layer below.
 * @param {Record<string, number>} params.waitHoursByLayer Map of layer name to curing hours required before the upper layer may be requested.
 * @param {Date|string|number} params.now Current reference timestamp (never defaults to `new Date()`).
 * @returns {{ ok: true } | { ok: false, availableAt: Date, message: string }}
 */
export function checkCuring({
  layerName,
  layerBelowName,
  target,
  approvedRows = [],
  waitHoursByLayer = {},
  now,
}) {
  if (!now) {
    throw new Error('Explicit "now" timestamp is required for checkCuring');
  }
  const nowDate = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(nowDate.getTime())) {
    throw new Error('Invalid "now" timestamp provided to checkCuring');
  }

  if (!layerBelowName) {
    return { ok: true };
  }

  const waitHours = Number(waitHoursByLayer?.[layerBelowName] ?? 0);
  if (!Number.isFinite(waitHours) || waitHours <= 0) {
    return { ok: true };
  }

  const relevantRows = approvedRows.filter(
    (row) => row.revokedAt == null && overlaps(target, { from: row.from, to: row.to })
  );

  if (relevantRows.length === 0) {
    return { ok: true };
  }

  let latestApprovedMs = -Infinity;
  for (const row of relevantRows) {
    const approvedDate =
      row.approvedAt instanceof Date ? row.approvedAt : new Date(row.approvedAt);
    const ts = approvedDate.getTime();
    if (Number.isNaN(ts)) {
      throw new Error('Invalid approvedAt timestamp in approvedRows');
    }
    if (ts > latestApprovedMs) {
      latestApprovedMs = ts;
    }
  }

  const availableAt = new Date(latestApprovedMs + waitHours * 60 * 60 * 1000);

  if (nowDate.getTime() >= availableAt.getTime()) {
    return { ok: true };
  }

  const message = `${layerName} can be requested after ${formatIst(availableAt)} (${waitHours} h curing after ${layerBelowName} approval)`;

  return {
    ok: false,
    availableAt,
    message,
  };
}