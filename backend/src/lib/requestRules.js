import {
  formatMissingMessage,
  formatRange,
  missingParts,
  overlaps,
} from './chainage.js';
import { checkCuring } from './curing.js';
import { badRequest, conflict } from './errors.js';

const OPEN_RFI_STATUSES = new Set([
  'Draft',
  'Submitted',
  'Scheduled',
  'Inspected',
  'Approved',
]);

function normalizeRange(row) {
  return {
    from: row.from ?? row.from_m,
    to: row.to ?? row.to_m,
  };
}

/**
 * Checks that `target` does not overlap any active/open RFI on the same package and layer.
 * Throws 409 OVERLAP if a conflict exists.
 *
 * @param {{ from: number, to: number }} target
 * @param {Array<Object>} openRfis
 * @returns {{ ok: true }}
 */
export function assertNoOverlap(target, openRfis = []) {
  for (const rfi of openRfis) {
    if (rfi.status && !OPEN_RFI_STATUSES.has(rfi.status)) {
      continue;
    }
    const existingRange = normalizeRange(rfi);
    if (overlaps(target, existingRange)) {
      const rfiNumber = rfi.rfiNumber ?? rfi.rfi_number ?? 'existing RFI';
      throw conflict(
        `Requested range ${formatRange(target)} overlaps with ${rfiNumber} (${formatRange(existingRange)})`,
        'OVERLAP'
      );
    }
  }

  return { ok: true };
}

/**
 * Pure domain validator for submitting an RFI on a chainage range.
 * Executes prerequisite checks in strict order:
 *   1. Layer-below full approval coverage (skipped for lowest layer where `layerBelowName` is null)
 *   2. Curing wait time elapsed on overlapping approvals of the layer below
 *   3. No overlap with open RFIs on the same package and layer
 *
 * @param {Object} params
 * @param {{ from: number, to: number }} params.target Requested range in integer metres.
 * @param {string} params.layerName Name of the layer being requested.
 * @param {string|null|undefined} params.layerBelowName Name of the layer immediately below, or null if lowest layer.
 * @param {Array<Object>} [params.approvedBelowRows=[]] Approved ranges of the layer below.
 * @param {Array<Object>} [params.openRfis=[]] Existing RFIs on the same package and layer.
 * @param {Record<string, number>} [params.waitHoursByLayer={}] Map of layer name -> required curing hours.
 * @param {Date|string|number} [params.now=new Date()] Reference timestamp.
 * @returns {{ ok: true }}
 * @throws {AppError}
 */
export function evaluateRequest({
  target,
  layerName,
  layerBelowName,
  approvedBelowRows = [],
  openRfis = [],
  waitHoursByLayer = {},
  now = new Date(),
}) {
  // 1. Layer-below rule (skipped for lowest layer such as Embankment)
  if (layerBelowName) {
    const activeBelowRanges = approvedBelowRows
      .filter((row) => (row.revokedAt ?? row.revoked_at) == null)
      .map(normalizeRange);

    const missing = missingParts(target, activeBelowRanges);
    if (missing.length > 0) {
      throw badRequest(
        formatMissingMessage(layerBelowName, missing),
        'LAYER_BELOW_NOT_APPROVED'
      );
    }
  }

  // 2. Curing rule (Variant A)
  if (layerBelowName) {
    const normalizedBelowRows = approvedBelowRows.map((row) => ({
      from: row.from ?? row.from_m,
      to: row.to ?? row.to_m,
      approvedAt: row.approvedAt ?? row.approved_at,
      revokedAt: row.revokedAt ?? row.revoked_at ?? null,
    }));

    const curing = checkCuring({
      layerName,
      layerBelowName,
      target,
      approvedRows: normalizedBelowRows,
      waitHoursByLayer,
      now,
    });

    if (!curing.ok) {
      throw badRequest(curing.message, 'CURING_NOT_COMPLETE');
    }
  }

  // 3. Overlap rule against open/active RFIs on the same package and layer
  assertNoOverlap(target, openRfis);

  return { ok: true };
}