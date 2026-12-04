import { badRequest, forbidden } from './errors.js';

export const RFI_STATUSES = [
  'Draft',
  'Submitted',
  'Scheduled',
  'Inspected',
  'Approved',
  'Rejected',
  'Partly approved',
];

const LINEAR_FLOW = ['Draft', 'Submitted', 'Scheduled', 'Inspected', 'Approved'];

/**
 * Plain transition rule table.
 * Add, remove, or edit rows here to modify workflow transitions live.
 *
 * @type {Array<{ from: string, to: string, roles: string[], reasonRequired: boolean }>}
 */
export const TRANSITIONS = [
  { from: 'Draft', to: 'Submitted', roles: ['contractor'], reasonRequired: false },
  { from: 'Submitted', to: 'Scheduled', roles: ['engineer'], reasonRequired: false },
  { from: 'Scheduled', to: 'Inspected', roles: ['engineer'], reasonRequired: false },
  { from: 'Inspected', to: 'Approved', roles: ['engineer'], reasonRequired: false },
  { from: 'Inspected', to: 'Rejected', roles: ['engineer'], reasonRequired: true },
  { from: 'Inspected', to: 'Partly approved', roles: ['engineer'], reasonRequired: true },
];

function joinWithAnd(items) {
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

function buildInvalidMoveReason(from, to) {
  if (from === to) {
    return `Cannot move RFI from ${from} to ${to}: RFI is already in ${from} status`;
  }

  if (isFinal(from)) {
    return `Cannot move RFI from ${from} to ${to}: ${from} is a final status and cannot be changed (create a new revision RFI instead)`;
  }

  const fromIdx = LINEAR_FLOW.indexOf(from);
  const toIdx = LINEAR_FLOW.indexOf(to);

  if (fromIdx !== -1 && toIdx !== -1) {
    if (toIdx > fromIdx + 1) {
      const missingSteps = LINEAR_FLOW.slice(fromIdx + 1, toIdx);
      return `Cannot move RFI from ${from} to ${to}: it must be ${joinWithAnd(missingSteps)} first`;
    }
    if (toIdx < fromIdx) {
      return `Cannot move RFI backward from ${from} to ${to}`;
    }
  }

  if ((to === 'Rejected' || to === 'Partly approved') && from !== 'Inspected') {
    return `Cannot move RFI from ${from} to ${to}: it must be Inspected before an approval decision can be made`;
  }

  return `Cannot move RFI from ${from} to ${to}: transition is not allowed`;
}

/**
 * Checks whether an RFI can transition from `from` to `to` when triggered by `role`.
 *
 * @param {string} from Current RFI status.
 * @param {string} to Target RFI status.
 * @param {string} role Actor role ('contractor' | 'engineer' | 'pm' | 'admin').
 * @returns {{ ok: boolean, reason?: string }}
 */
export function canTransition(from, to, role) {
  if (!RFI_STATUSES.includes(from)) {
    return { ok: false, reason: `Unknown source status "${from}"` };
  }
  if (!RFI_STATUSES.includes(to)) {
    return { ok: false, reason: `Unknown target status "${to}"` };
  }

  const rule = TRANSITIONS.find((t) => t.from === from && t.to === to);
  if (!rule) {
    return { ok: false, reason: buildInvalidMoveReason(from, to) };
  }

  if (!rule.roles.includes(role)) {
    return {
      ok: false,
      reason: `Role ${role || 'unknown'} is not allowed to move an RFI from ${from} to ${to}`,
    };
  }

  return { ok: true };
}

/**
 * Validates a transition and throws an AppError (400 or 403) if disallowed or missing required data.
 *
 * @param {string} from Current RFI status.
 * @param {string} to Target RFI status.
 * @param {string} role Actor role.
 * @param {{ reason?: string }} [options]
 * @throws {AppError} 400 for invalid move or missing reason; 403 for unauthorized role.
 */
export function assertTransition(from, to, role, { reason } = {}) {
  if (!RFI_STATUSES.includes(from)) {
    throw badRequest(`Unknown source status "${from}"`, 'INVALID_STATUS');
  }
  if (!RFI_STATUSES.includes(to)) {
    throw badRequest(`Unknown target status "${to}"`, 'INVALID_STATUS');
  }

  const rule = TRANSITIONS.find((t) => t.from === from && t.to === to);
  if (!rule) {
    throw badRequest(buildInvalidMoveReason(from, to), 'INVALID_TRANSITION');
  }

  if (!rule.roles.includes(role)) {
    throw forbidden(
      `Role ${role || 'unknown'} is not allowed to move an RFI from ${from} to ${to}`,
      'ROLE_NOT_ALLOWED'
    );
  }

  if (rule.reasonRequired && (typeof reason !== 'string' || reason.trim().length === 0)) {
    throw badRequest(
      `A decision reason is required when moving an RFI from ${from} to ${to}`,
      'REASON_REQUIRED'
    );
  }
}

/**
 * Returns true if the status has no outgoing transitions in the workflow.
 *
 * @param {string} status
 * @returns {boolean}
 */
export function isFinal(status) {
  if (!RFI_STATUSES.includes(status)) {
    return false;
  }
  return !TRANSITIONS.some((t) => t.from === status);
}

/**
 * Returns true only when the RFI is in Draft status and its fields can be edited.
 *
 * @param {string} status
 * @returns {boolean}
 */
export function isEditable(status) {
  return status === 'Draft';
}

/**
 * Returns the list of target statuses the given `role` is permitted to move an RFI into from `status`.
 *
 * @param {string} status Current RFI status.
 * @param {string} role Actor role.
 * @returns {string[]}
 */
export function nextActions(status, role) {
  return TRANSITIONS.filter((t) => t.from === status && t.roles.includes(role)).map((t) => t.to);
}