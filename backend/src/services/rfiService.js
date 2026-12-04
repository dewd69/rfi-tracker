/**
 * WORKFLOW ASSUMPTIONS:
 * 1. Every transition increments rfis.version by exactly 1.
 * 2. Any engineer may act on any RFI (no per-engineer assignment). The acting engineer is recorded
 *    in rfis.engineer_id and in rfi_audit_log.
 * 3. Final statuses ('Approved', 'Rejected', 'Partly approved') never move again. A rejected
 *    stretch is corrected through a NEW revision RFI.
 * 4. If a partial approval leaves two rejected pieces (approved stretch in the middle), each piece
 *    becomes its own Draft revision with consecutive revision numbers (R1, R2), because rfi_number is unique.
 */

import pool from '../db.js';
import { logAudit } from '../lib/audit.js';
import { formatChainage, validateRange } from '../lib/chainage.js';
import { now as getNow } from '../lib/clock.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { planPartialApproval } from '../lib/partialApproval.js';
import { assertNoOverlap, evaluateRequest } from '../lib/requestRules.js';
import { formatRfiNumber } from '../lib/rfiNumber.js';
import { assertTransition, isEditable, nextActions } from '../lib/stateMachine.js';

const OPEN_STATUS_LIST = ['Draft', 'Submitted', 'Scheduled', 'Inspected', 'Approved'];

function formatRfiRow(row, userRole = null) {
  if (!row) return null;
  const formatted = {
    ...row,
    from_chainage: formatChainage(row.from_m),
    to_chainage: formatChainage(row.to_m),
  };

  if (userRole) {
    formatted.allowedActions = nextActions(row.status, userRole);
  }

  return formatted;
}

function assertExpectedVersion(existing, expectedVersion) {
  if (
    expectedVersion !== undefined &&
    expectedVersion !== null &&
    existing.version !== expectedVersion
  ) {
    throw conflict(
      `This RFI was just updated by another user and is now '${existing.status}'. Refresh the page and check before acting again.`,
      'CONCURRENT_UPDATE'
    );
  }
}

async function loadLayerHierarchy(client) {
  const res = await client.query(
    `SELECT l.id,
            l.name,
            l.order_index,
            COALESCE(ct.wait_hours, 0) AS wait_hours
     FROM layers l
     LEFT JOIN curing_times ct ON ct.layer_id = l.id
     ORDER BY l.order_index ASC`
  );

  const layers = res.rows;
  const waitHoursByLayer = {};
  for (const l of layers) {
    waitHoursByLayer[l.name] = Number(l.wait_hours) || 0;
  }

  return { layers, waitHoursByLayer };
}

async function fetchRfiDetailed(client, id) {
  const res = await client.query(
    `SELECT r.*,
            COALESCE(r.submitted_at, r.created_at) AS effective_submitted_at,
            p.code AS package_code,
            p.name AS package_name,
            p.start_m AS package_start_m,
            p.end_m AS package_end_m,
            l.name AS layer_name,
            l.order_index AS layer_order_index,
            cu.name AS contractor_name,
            eu.name AS engineer_name,
            pr.rfi_number AS parent_rfi_number
     FROM rfis r
     JOIN packages p ON p.id = r.package_id
     JOIN layers l ON l.id = r.layer_id
     JOIN users cu ON cu.id = r.contractor_id
     LEFT JOIN users eu ON eu.id = r.engineer_id
     LEFT JOIN rfis pr ON pr.id = r.parent_rfi_id
     WHERE r.id = $1`,
    [id]
  );

  return res.rows[0] || null;
}

/**
 * Fetches all blocking chainage ranges on the same package and layer:
 * 1) Active/open RFIs (Draft, Submitted, Scheduled, Inspected, Approved)
 * 2) Non-revoked rfi_approved_ranges (covering approved stretches of 'Partly approved' RFIs)
 *    excluding RFIs already counted as Approved in step 1 so they are not duplicated.
 */
async function fetchBlockingRanges(client, { packageId, layerId, excludeRfiId = null }) {
  const openRes = await client.query(
    `SELECT id, rfi_number, from_m, to_m, status
     FROM rfis
     WHERE package_id = $1
       AND layer_id = $2
       AND ($3::uuid IS NULL OR id <> $3)
       AND status = ANY($4::text[])`,
    [packageId, layerId, excludeRfiId, OPEN_STATUS_LIST]
  );

  const openRows = openRes.rows;
  const countedRfiIds = openRows.map((row) => row.id);

  const approvedRangesRes = await client.query(
    `SELECT ar.id,
            ar.rfi_id,
            r.rfi_number,
            ar.from_m,
            ar.to_m,
            'Approved'::text AS status
     FROM rfi_approved_ranges ar
     JOIN rfis r ON r.id = ar.rfi_id
     WHERE ar.package_id = $1
       AND ar.layer_id = $2
       AND ar.revoked_at IS NULL
       AND ($3::uuid IS NULL OR ar.rfi_id <> $3)
       AND NOT (ar.rfi_id = ANY($4::uuid[]))`,
    [packageId, layerId, excludeRfiId, countedRfiIds]
  );

  return [...openRows, ...approvedRangesRes.rows];
}

/**
 * Creates a new RFI (either Submitted or Draft) inside a single serializable package+layer transaction.
 */
export async function createRfi({
  packageCode,
  layerName,
  fromM,
  toM,
  description = '',
  submit = true,
  user,
  now = getNow(),
}) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const pkgRes = await client.query(
      `SELECT id, code, name, start_m, end_m
       FROM packages
       WHERE code = $1`,
      [packageCode]
    );
    const pkg = pkgRes.rows[0];
    if (!pkg) {
      throw notFound(`Package "${packageCode}" not found`);
    }

    const { layers, waitHoursByLayer } = await loadLayerHierarchy(client);
    const layerIdx = layers.findIndex((l) => l.name === layerName);
    if (layerIdx === -1) {
      throw notFound(`Layer "${layerName}" not found`);
    }
    const layer = layers[layerIdx];
    const layerBelow = layerIdx > 0 ? layers[layerIdx - 1] : null;

    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      pkg.id,
      layer.id,
    ]);

    try {
      validateRange({ from: fromM, to: toM }, { min: pkg.start_m, max: pkg.end_m });
    } catch (err) {
      throw badRequest(err.message, 'INVALID_RANGE');
    }

    const seqRes = await client.query(
      `SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq
       FROM rfis
       WHERE package_id = $1 AND layer_id = $2`,
      [pkg.id, layer.id]
    );
    const seq = Number(seqRes.rows[0].next_seq);
    const rfiNumber = formatRfiNumber({
      packageCode: pkg.code,
      layerName: layer.name,
      seq,
      revision: 0,
    });

    const openRfis = await fetchBlockingRanges(client, {
      packageId: pkg.id,
      layerId: layer.id,
    });

    if (submit) {
      let approvedBelowRows = [];
      if (layerBelow) {
        const belowRes = await client.query(
          `SELECT id, from_m, to_m, approved_at, revoked_at
           FROM rfi_approved_ranges
           WHERE package_id = $1
             AND layer_id = $2
             AND revoked_at IS NULL`,
          [pkg.id, layerBelow.id]
        );
        approvedBelowRows = belowRes.rows;
      }

      evaluateRequest({
        target: { from: fromM, to: toM },
        layerName: layer.name,
        layerBelowName: layerBelow ? layerBelow.name : null,
        approvedBelowRows,
        openRfis,
        waitHoursByLayer,
        now,
      });
    } else {
      assertNoOverlap({ from: fromM, to: toM }, openRfis);
    }

    const initialStatus = submit ? 'Submitted' : 'Draft';
    const submittedAt = submit ? now : null;

    let insertedRow;
    try {
      const insertRes = await client.query(
        `INSERT INTO rfis (
           rfi_number,
           package_id,
           layer_id,
           seq,
           revision,
           from_m,
           to_m,
           status,
           description,
           contractor_id,
           submitted_at,
           created_at,
           updated_at
         )
         VALUES ($1, $2, $3, $4, 0, $5, $6, $7, $8, $9, $10, $11, $11)
         RETURNING *`,
        [
          rfiNumber,
          pkg.id,
          layer.id,
          seq,
          fromM,
          toM,
          initialStatus,
          description,
          user.id,
          submittedAt,
          now,
        ]
      );
      insertedRow = insertRes.rows[0];
    } catch (err) {
      if (err.code === '23P01') {
        throw conflict(
          `Requested range ${formatChainage(fromM)} to ${formatChainage(toM)} overlaps with an existing active RFI`,
          'OVERLAP'
        );
      }
      throw err;
    }

    await logAudit(client, {
      entityType: 'rfi',
      entityId: insertedRow.id,
      action: submit ? 'SUBMITTED' : 'CREATED_DRAFT',
      actorId: user.id,
      oldValue: null,
      newValue: {
        rfi_number: insertedRow.rfi_number,
        status: insertedRow.status,
        version: insertedRow.version,
        from_m: insertedRow.from_m,
        to_m: insertedRow.to_m,
        description: insertedRow.description,
        submitted_at: insertedRow.submitted_at,
        acted_by: user.id,
        acted_at: insertedRow.created_at,
      },
    });

    const fullRfi = await fetchRfiDetailed(client, insertedRow.id);
    await client.query('COMMIT');
    return formatRfiRow(fullRfi, user.role);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Updates an existing Draft RFI owned by the contractor using optimistic locking (`version`).
 */
export async function updateDraftRfi({
  id,
  version,
  fromM,
  toM,
  description,
  user,
  now = getNow(),
}) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const lockRes = await client.query('SELECT * FROM rfis WHERE id = $1 FOR UPDATE', [id]);
    const locked = lockRes.rows[0];
    if (!locked) {
      throw notFound('RFI not found');
    }

    assertExpectedVersion(locked, version);

    if (locked.contractor_id !== user.id) {
      throw forbidden('You can only edit your own RFIs', 'NOT_OWNER');
    }

    if (!isEditable(locked.status)) {
      throw badRequest(
        `Cannot edit RFI in "${locked.status}" status: only Draft RFIs can be edited`,
        'NOT_EDITABLE'
      );
    }

    const existing = await fetchRfiDetailed(client, id);

    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      existing.package_id,
      existing.layer_id,
    ]);

    const nextFromM = fromM !== undefined ? fromM : existing.from_m;
    const nextToM = toM !== undefined ? toM : existing.to_m;
    const nextDescription =
      description !== undefined ? description : existing.description;

    try {
      validateRange(
        { from: nextFromM, to: nextToM },
        { min: existing.package_start_m, max: existing.package_end_m }
      );
    } catch (err) {
      throw badRequest(err.message, 'INVALID_RANGE');
    }

    const openRfis = await fetchBlockingRanges(client, {
      packageId: existing.package_id,
      layerId: existing.layer_id,
      excludeRfiId: existing.id,
    });
    assertNoOverlap({ from: nextFromM, to: nextToM }, openRfis);

    let updatedRow;
    try {
      const updateRes = await client.query(
        `UPDATE rfis
         SET from_m = $1,
             to_m = $2,
             description = $3,
             version = version + 1,
             updated_at = $4
         WHERE id = $5
           AND version = $6
         RETURNING *`,
        [nextFromM, nextToM, nextDescription, now, existing.id, locked.version]
      );

      if (updateRes.rowCount === 0) {
        throw conflict(
          `This RFI was just updated by another user and is now '${existing.status}'. Refresh the page and check before acting again.`,
          'CONCURRENT_UPDATE'
        );
      }
      updatedRow = updateRes.rows[0];
    } catch (err) {
      if (err.code === '23P01') {
        throw conflict(
          `Updated range ${formatChainage(nextFromM)} to ${formatChainage(nextToM)} overlaps with an existing active RFI`,
          'OVERLAP'
        );
      }
      throw err;
    }

    await logAudit(client, {
      entityType: 'rfi',
      entityId: existing.id,
      action: 'UPDATED',
      actorId: user.id,
      oldValue: {
        status: existing.status,
        from_m: existing.from_m,
        to_m: existing.to_m,
        description: existing.description,
        version: existing.version,
      },
      newValue: {
        status: updatedRow.status,
        from_m: updatedRow.from_m,
        to_m: updatedRow.to_m,
        description: updatedRow.description,
        version: updatedRow.version,
        acted_by: user.id,
        acted_at: updatedRow.updated_at,
      },
    });

    const fullRfi = await fetchRfiDetailed(client, existing.id);
    await client.query('COMMIT');
    return formatRfiRow(fullRfi, user.role);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Transitions a contractor's Draft RFI to Submitted after validating prerequisite layers, curing, and overlaps.
 */
export async function submitDraftRfi({ id, expectedVersion, user, now = getNow() }) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const lockRes = await client.query('SELECT * FROM rfis WHERE id = $1 FOR UPDATE', [id]);
    const locked = lockRes.rows[0];
    if (!locked) {
      throw notFound('RFI not found');
    }

    assertExpectedVersion(locked, expectedVersion);

    if (locked.contractor_id !== user.id) {
      throw forbidden('You can only submit your own RFIs', 'NOT_OWNER');
    }

    assertTransition(locked.status, 'Submitted', user.role);

    const existing = await fetchRfiDetailed(client, id);

    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      existing.package_id,
      existing.layer_id,
    ]);

    const { layers, waitHoursByLayer } = await loadLayerHierarchy(client);
    const layerIdx = layers.findIndex((l) => l.id === existing.layer_id);
    const layerBelow = layerIdx > 0 ? layers[layerIdx - 1] : null;

    let approvedBelowRows = [];
    if (layerBelow) {
      const belowRes = await client.query(
        `SELECT id, from_m, to_m, approved_at, revoked_at
         FROM rfi_approved_ranges
         WHERE package_id = $1
           AND layer_id = $2
           AND revoked_at IS NULL`,
        [existing.package_id, layerBelow.id]
      );
      approvedBelowRows = belowRes.rows;
    }

    const openRfis = await fetchBlockingRanges(client, {
      packageId: existing.package_id,
      layerId: existing.layer_id,
      excludeRfiId: existing.id,
    });

    evaluateRequest({
      target: { from: existing.from_m, to: existing.to_m },
      layerName: existing.layer_name,
      layerBelowName: layerBelow ? layerBelow.name : null,
      approvedBelowRows,
      openRfis,
      waitHoursByLayer,
      now,
    });

    let updatedRow;
    try {
      const updateRes = await client.query(
        `UPDATE rfis
         SET status = 'Submitted',
             submitted_at = $1,
             version = version + 1,
             updated_at = $1
         WHERE id = $2
           AND version = $3
         RETURNING *`,
        [now, existing.id, locked.version]
      );

      if (updateRes.rowCount === 0) {
        throw conflict(
          `This RFI was just updated by another user and is now '${existing.status}'. Refresh the page and check before acting again.`,
          'CONCURRENT_UPDATE'
        );
      }
      updatedRow = updateRes.rows[0];
    } catch (err) {
      if (err.code === '23P01') {
        throw conflict(
          `Range ${formatChainage(existing.from_m)} to ${formatChainage(existing.to_m)} overlaps with an existing active RFI`,
          'OVERLAP'
        );
      }
      throw err;
    }

    await logAudit(client, {
      entityType: 'rfi',
      entityId: existing.id,
      action: 'SUBMITTED',
      actorId: user.id,
      oldValue: {
        status: existing.status,
        version: existing.version,
      },
      newValue: {
        status: updatedRow.status,
        version: updatedRow.version,
        submitted_at: updatedRow.submitted_at,
        acted_by: user.id,
        acted_at: updatedRow.updated_at,
      },
    });

    const fullRfi = await fetchRfiDetailed(client, existing.id);
    await client.query('COMMIT');
    return formatRfiRow(fullRfi, user.role);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Engineer action: Submitted -> Scheduled.
 */
export async function scheduleRfi({ id, user, expectedVersion, scheduledAt, now = getNow() }) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const lockRes = await client.query('SELECT * FROM rfis WHERE id = $1 FOR UPDATE', [id]);
    const existing = lockRes.rows[0];
    if (!existing) {
      throw notFound('RFI not found');
    }

    assertExpectedVersion(existing, expectedVersion);
    assertTransition(existing.status, 'Scheduled', user.role);

    const scheduleDate = scheduledAt ? new Date(scheduledAt) : now;
    if (Number.isNaN(scheduleDate.getTime())) {
      throw badRequest('Invalid scheduledAt timestamp', 'INVALID_DATE');
    }

    const updateRes = await client.query(
      `UPDATE rfis
       SET status = 'Scheduled',
           engineer_id = $1,
           scheduled_at = $2,
           version = version + 1,
           updated_at = $3
       WHERE id = $4
         AND version = $5
       RETURNING *`,
      [user.id, scheduleDate, now, existing.id, existing.version]
    );

    if (updateRes.rowCount === 0) {
      throw conflict(
        `This RFI was just updated by another user and is now '${existing.status}'. Refresh the page and check before acting again.`,
        'CONCURRENT_UPDATE'
      );
    }

    const updatedRow = updateRes.rows[0];

    await logAudit(client, {
      entityType: 'rfi',
      entityId: existing.id,
      action: 'SCHEDULED',
      actorId: user.id,
      oldValue: {
        status: existing.status,
        version: existing.version,
        engineer_id: existing.engineer_id,
        scheduled_at: existing.scheduled_at,
      },
      newValue: {
        status: updatedRow.status,
        version: updatedRow.version,
        engineer_id: updatedRow.engineer_id,
        scheduled_at: updatedRow.scheduled_at,
        acted_by: user.id,
        acted_at: updatedRow.updated_at,
      },
    });

    const fullRfi = await fetchRfiDetailed(client, existing.id);
    await client.query('COMMIT');
    return formatRfiRow(fullRfi, user.role);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Engineer action: Scheduled -> Inspected.
 */
export async function inspectRfi({ id, user, expectedVersion, now = getNow() }) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const lockRes = await client.query('SELECT * FROM rfis WHERE id = $1 FOR UPDATE', [id]);
    const existing = lockRes.rows[0];
    if (!existing) {
      throw notFound('RFI not found');
    }

    assertExpectedVersion(existing, expectedVersion);
    assertTransition(existing.status, 'Inspected', user.role);

    const updateRes = await client.query(
      `UPDATE rfis
       SET status = 'Inspected',
           engineer_id = $1,
           inspected_at = $2,
           version = version + 1,
           updated_at = $2
       WHERE id = $3
         AND version = $4
       RETURNING *`,
      [user.id, now, existing.id, existing.version]
    );

    if (updateRes.rowCount === 0) {
      throw conflict(
        `This RFI was just updated by another user and is now '${existing.status}'. Refresh the page and check before acting again.`,
        'CONCURRENT_UPDATE'
      );
    }

    const updatedRow = updateRes.rows[0];

    await logAudit(client, {
      entityType: 'rfi',
      entityId: existing.id,
      action: 'INSPECTED',
      actorId: user.id,
      oldValue: {
        status: existing.status,
        version: existing.version,
        engineer_id: existing.engineer_id,
        inspected_at: existing.inspected_at,
      },
      newValue: {
        status: updatedRow.status,
        version: updatedRow.version,
        engineer_id: updatedRow.engineer_id,
        inspected_at: updatedRow.inspected_at,
        acted_by: user.id,
        acted_at: updatedRow.updated_at,
      },
    });

    const fullRfi = await fetchRfiDetailed(client, existing.id);
    await client.query('COMMIT');
    return formatRfiRow(fullRfi, user.role);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Engineer action: Inspected -> Approved.
 * Inserts a single rfi_approved_ranges row covering the full RFI chainage.
 */
export async function approveRfi({ id, user, expectedVersion, now = getNow() }) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const lockRes = await client.query('SELECT * FROM rfis WHERE id = $1 FOR UPDATE', [id]);
    const existing = lockRes.rows[0];
    if (!existing) {
      throw notFound('RFI not found');
    }

    assertExpectedVersion(existing, expectedVersion);
    assertTransition(existing.status, 'Approved', user.role);

    const updateRes = await client.query(
      `UPDATE rfis
       SET status = 'Approved',
           engineer_id = $1,
           decided_at = $2,
           version = version + 1,
           updated_at = $2
       WHERE id = $3
         AND version = $4
       RETURNING *`,
      [user.id, now, existing.id, existing.version]
    );

    if (updateRes.rowCount === 0) {
      throw conflict(
        `This RFI was just updated by another user and is now '${existing.status}'. Refresh the page and check before acting again.`,
        'CONCURRENT_UPDATE'
      );
    }

    const updatedRow = updateRes.rows[0];

    await client.query(
      `INSERT INTO rfi_approved_ranges (
         rfi_id,
         package_id,
         layer_id,
         from_m,
         to_m,
         approved_at
       )
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        existing.id,
        existing.package_id,
        existing.layer_id,
        existing.from_m,
        existing.to_m,
        updatedRow.decided_at,
      ]
    );

    await logAudit(client, {
      entityType: 'rfi',
      entityId: existing.id,
      action: 'APPROVED',
      actorId: user.id,
      oldValue: {
        status: existing.status,
        version: existing.version,
        engineer_id: existing.engineer_id,
      },
      newValue: {
        status: updatedRow.status,
        version: updatedRow.version,
        engineer_id: updatedRow.engineer_id,
        approved_range: { from_m: existing.from_m, to_m: existing.to_m },
        acted_by: user.id,
        acted_at: updatedRow.decided_at,
      },
    });

    const fullRfi = await fetchRfiDetailed(client, existing.id);
    await client.query('COMMIT');
    return formatRfiRow(fullRfi, user.role);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Engineer action: Inspected -> Rejected (reason required).
 */
export async function rejectRfi({ id, user, expectedVersion, reason, now = getNow() }) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const lockRes = await client.query('SELECT * FROM rfis WHERE id = $1 FOR UPDATE', [id]);
    const existing = lockRes.rows[0];
    if (!existing) {
      throw notFound('RFI not found');
    }

    assertExpectedVersion(existing, expectedVersion);
    assertTransition(existing.status, 'Rejected', user.role, { reason });

    const cleanReason = reason.trim();

    const updateRes = await client.query(
      `UPDATE rfis
       SET status = 'Rejected',
           engineer_id = $1,
           decided_at = $2,
           decision_reason = $3,
           version = version + 1,
           updated_at = $2
       WHERE id = $4
         AND version = $5
       RETURNING *`,
      [user.id, now, cleanReason, existing.id, existing.version]
    );

    if (updateRes.rowCount === 0) {
      throw conflict(
        `This RFI was just updated by another user and is now '${existing.status}'. Refresh the page and check before acting again.`,
        'CONCURRENT_UPDATE'
      );
    }

    const updatedRow = updateRes.rows[0];

    await logAudit(client, {
      entityType: 'rfi',
      entityId: existing.id,
      action: 'REJECTED',
      actorId: user.id,
      oldValue: {
        status: existing.status,
        version: existing.version,
        engineer_id: existing.engineer_id,
      },
      newValue: {
        status: updatedRow.status,
        version: updatedRow.version,
        engineer_id: updatedRow.engineer_id,
        decision_reason: updatedRow.decision_reason,
        acted_by: user.id,
        acted_at: updatedRow.decided_at,
      },
    });

    const fullRfi = await fetchRfiDetailed(client, existing.id);
    await client.query('COMMIT');
    return formatRfiRow(fullRfi, user.role);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Engineer action: Inspected -> Partly approved (reason required).
 * Inserts approved ranges and spawns Draft revision RFIs for each rejected piece.
 */
export async function partialApproveRfi({
  id,
  user,
  expectedVersion,
  reason,
  approvedRanges,
  now = getNow(),
}) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const lockRes = await client.query('SELECT * FROM rfis WHERE id = $1 FOR UPDATE', [id]);
    const existing = lockRes.rows[0];
    if (!existing) {
      throw notFound('RFI not found');
    }

    assertExpectedVersion(existing, expectedVersion);
    assertTransition(existing.status, 'Partly approved', user.role, { reason });

    const plan = planPartialApproval({
      target: { from: existing.from_m, to: existing.to_m },
      approved: approvedRanges,
    });

    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      existing.package_id,
      existing.layer_id,
    ]);

    const detailedBefore = await fetchRfiDetailed(client, existing.id);
    const cleanReason = reason.trim();

    const updateRes = await client.query(
      `UPDATE rfis
       SET status = 'Partly approved',
           engineer_id = $1,
           decided_at = $2,
           decision_reason = $3,
           version = version + 1,
           updated_at = $2
       WHERE id = $4
         AND version = $5
       RETURNING *`,
      [user.id, now, cleanReason, existing.id, existing.version]
    );

    if (updateRes.rowCount === 0) {
      throw conflict(
        `This RFI was just updated by another user and is now '${existing.status}'. Refresh the page and check before acting again.`,
        'CONCURRENT_UPDATE'
      );
    }

    const updatedRow = updateRes.rows[0];

    for (const seg of plan.approvedRanges) {
      await client.query(
        `INSERT INTO rfi_approved_ranges (
           rfi_id,
           package_id,
           layer_id,
           from_m,
           to_m,
           approved_at
         )
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          existing.id,
          existing.package_id,
          existing.layer_id,
          seg.from,
          seg.to,
          updatedRow.decided_at,
        ]
      );
    }

    const revMaxRes = await client.query(
      `SELECT COALESCE(MAX(revision), 0) AS max_rev
       FROM rfis
       WHERE package_id = $1
         AND layer_id = $2
         AND seq = $3`,
      [existing.package_id, existing.layer_id, existing.seq]
    );
    let nextRevision = Number(revMaxRes.rows[0].max_rev) + 1;

    const createdRevisions = [];
    for (const rejectedPiece of plan.rejectedRanges) {
      const revRfiNumber = formatRfiNumber({
        packageCode: detailedBefore.package_code,
        layerName: detailedBefore.layer_name,
        seq: existing.seq,
        revision: nextRevision,
      });

      const revInsertRes = await client.query(
        `INSERT INTO rfis (
           rfi_number,
           package_id,
           layer_id,
           seq,
           revision,
           parent_rfi_id,
           from_m,
           to_m,
           status,
           description,
           contractor_id,
           created_at,
           updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Draft', $9, $10, $11, $11)
         RETURNING *`,
        [
          revRfiNumber,
          existing.package_id,
          existing.layer_id,
          existing.seq,
          nextRevision,
          existing.id,
          rejectedPiece.from,
          rejectedPiece.to,
          existing.description,
          existing.contractor_id,
          now,
        ]
      );

      const createdRev = revInsertRes.rows[0];
      createdRevisions.push({
        id: createdRev.id,
        rfi_number: createdRev.rfi_number,
        revision: createdRev.revision,
        from_m: createdRev.from_m,
        to_m: createdRev.to_m,
        status: createdRev.status,
      });

      await logAudit(client, {
        entityType: 'rfi',
        entityId: createdRev.id,
        action: 'CREATED_REVISION',
        actorId: user.id,
        oldValue: null,
        newValue: {
          rfi_number: createdRev.rfi_number,
          parent_rfi_id: existing.id,
          parent_rfi_number: existing.rfi_number,
          revision: createdRev.revision,
          status: createdRev.status,
          from_m: createdRev.from_m,
          to_m: createdRev.to_m,
          acted_by: user.id,
          acted_at: createdRev.created_at,
        },
      });

      nextRevision += 1;
    }

    await logAudit(client, {
      entityType: 'rfi',
      entityId: existing.id,
      action: 'PARTIALLY_APPROVED',
      actorId: user.id,
      oldValue: {
        status: existing.status,
        version: existing.version,
        engineer_id: existing.engineer_id,
      },
      newValue: {
        status: updatedRow.status,
        version: updatedRow.version,
        engineer_id: updatedRow.engineer_id,
        decision_reason: updatedRow.decision_reason,
        approved_ranges: plan.approvedRanges,
        approved_km: plan.approvedKm,
        rejected_ranges: plan.rejectedRanges,
        created_revisions: createdRevisions,
        acted_by: user.id,
        acted_at: updatedRow.decided_at,
      },
    });

    const fullRfi = await fetchRfiDetailed(client, existing.id);
    await client.query('COMMIT');

    return {
      ...formatRfiRow(fullRfi, user.role),
      approved_ranges: plan.approvedRanges,
      revisions: createdRevisions,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Contractor action: creates a Draft revision RFI from a Rejected RFI owned by the contractor
 * when no child revision exists yet.
 */
export async function reviseRfi({ id, user, expectedVersion, now = getNow() }) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const lockRes = await client.query('SELECT * FROM rfis WHERE id = $1 FOR UPDATE', [id]);
    const existing = lockRes.rows[0];
    if (!existing) {
      throw notFound('RFI not found');
    }

    assertExpectedVersion(existing, expectedVersion);

    if (user.role !== 'contractor') {
      throw forbidden(
        `Role ${user.role} is not allowed to revise an RFI`,
        'ROLE_NOT_ALLOWED'
      );
    }

    if (existing.contractor_id !== user.id) {
      throw forbidden('You can only revise your own RFIs', 'NOT_OWNER');
    }

    if (existing.status !== 'Rejected') {
      throw badRequest(
        `Cannot revise RFI in "${existing.status}" status: only Rejected RFIs can be revised`,
        'INVALID_STATUS'
      );
    }

    await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
      existing.package_id,
      existing.layer_id,
    ]);

    const childRes = await client.query(
      `SELECT id, rfi_number
       FROM rfis
       WHERE parent_rfi_id = $1
       LIMIT 1`,
      [existing.id]
    );

    if (childRes.rowCount > 0) {
      throw conflict(
        `A revision (${childRes.rows[0].rfi_number}) already exists for this RFI`,
        'REVISION_ALREADY_EXISTS'
      );
    }

    const detailedBefore = await fetchRfiDetailed(client, existing.id);

    const revMaxRes = await client.query(
      `SELECT COALESCE(MAX(revision), 0) + 1 AS next_rev
       FROM rfis
       WHERE package_id = $1
         AND layer_id = $2
         AND seq = $3`,
      [existing.package_id, existing.layer_id, existing.seq]
    );
    const nextRevision = Number(revMaxRes.rows[0].next_rev);

    const revRfiNumber = formatRfiNumber({
      packageCode: detailedBefore.package_code,
      layerName: detailedBefore.layer_name,
      seq: existing.seq,
      revision: nextRevision,
    });

    const revInsertRes = await client.query(
      `INSERT INTO rfis (
         rfi_number,
         package_id,
         layer_id,
         seq,
         revision,
         parent_rfi_id,
         from_m,
         to_m,
         status,
         description,
         contractor_id,
         created_at,
         updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Draft', $9, $10, $11, $11)
       RETURNING *`,
      [
        revRfiNumber,
        existing.package_id,
        existing.layer_id,
        existing.seq,
        nextRevision,
        existing.id,
        existing.from_m,
        existing.to_m,
        existing.description,
        existing.contractor_id,
        now,
      ]
    );

    const createdRev = revInsertRes.rows[0];

    await logAudit(client, {
      entityType: 'rfi',
      entityId: createdRev.id,
      action: 'CREATED_REVISION',
      actorId: user.id,
      oldValue: null,
      newValue: {
        rfi_number: createdRev.rfi_number,
        parent_rfi_id: existing.id,
        parent_rfi_number: existing.rfi_number,
        revision: createdRev.revision,
        status: createdRev.status,
        from_m: createdRev.from_m,
        to_m: createdRev.to_m,
        acted_by: user.id,
        acted_at: createdRev.created_at,
      },
    });

    await logAudit(client, {
      entityType: 'rfi',
      entityId: existing.id,
      action: 'REVISED',
      actorId: user.id,
      oldValue: {
        status: existing.status,
        version: existing.version,
      },
      newValue: {
        revision_rfi_id: createdRev.id,
        revision_rfi_number: createdRev.rfi_number,
        acted_by: user.id,
        acted_at: createdRev.created_at,
      },
    });

    const fullRevisionRfi = await fetchRfiDetailed(client, createdRev.id);
    await client.query('COMMIT');
    return formatRfiRow(fullRevisionRfi, user.role);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Lists RFIs filtered by packageCode, layerName, status, and role visibility.
 */
export async function listRfis({ packageCode, layerName, status, user }) {
  const conditions = [];
  const params = [];

  if (user.role === 'contractor') {
    params.push(user.id);
    conditions.push(`r.contractor_id = $${params.length}`);
  }

  if (packageCode) {
    params.push(packageCode);
    conditions.push(`p.code = $${params.length}`);
  }

  if (layerName) {
    params.push(layerName);
    conditions.push(`l.name = $${params.length}`);
  }

  if (status) {
    params.push(status);
    conditions.push(`r.status = $${params.length}`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const res = await pool.query(
    `SELECT r.*,
            COALESCE(r.submitted_at, r.created_at) AS effective_submitted_at,
            p.code AS package_code,
            p.name AS package_name,
            l.name AS layer_name,
            l.order_index AS layer_order_index,
            cu.name AS contractor_name,
            eu.name AS engineer_name
     FROM rfis r
     JOIN packages p ON p.id = r.package_id
     JOIN layers l ON l.id = r.layer_id
     JOIN users cu ON cu.id = r.contractor_id
     LEFT JOIN users eu ON eu.id = r.engineer_id
     ${whereClause}
     ORDER BY r.created_at DESC, r.rfi_number DESC`,
    params
  );

  return res.rows.map((row) => formatRfiRow(row, user.role));
}

/**
 * Retrieves a single RFI with its allowedActions, approved ranges, revision family, and audit trail.
 */
export async function getRfiById({ id, user }) {
  const rfi = await fetchRfiDetailed(pool, id);
  if (!rfi) {
    throw notFound('RFI not found');
  }

  if (user.role === 'contractor' && rfi.contractor_id !== user.id) {
    throw forbidden('You can only view your own RFIs', 'NOT_OWNER');
  }

  const [auditRes, approvedRes, revisionsRes] = await Promise.all([
    pool.query(
      `SELECT al.id,
              al.entity_type,
              al.entity_id,
              al.action,
              al.actor_id,
              u.name AS actor_name,
              u.role AS actor_role,
              al.old_value,
              al.new_value,
              al.created_at
       FROM rfi_audit_log al
       LEFT JOIN users u ON u.id = al.actor_id
       WHERE al.entity_type = 'rfi'
         AND al.entity_id = $1
       ORDER BY al.created_at ASC, al.id ASC`,
      [String(id)]
    ),
    pool.query(
      `SELECT id, from_m, to_m, approved_at, revoked_at
       FROM rfi_approved_ranges
       WHERE rfi_id = $1
       ORDER BY from_m ASC`,
      [id]
    ),
    pool.query(
      `SELECT id,
              rfi_number,
              seq,
              revision,
              parent_rfi_id,
              from_m,
              to_m,
              status,
              version,
              created_at
       FROM rfis
       WHERE package_id = $1
         AND layer_id = $2
         AND seq = $3
       ORDER BY revision ASC`,
      [rfi.package_id, rfi.layer_id, rfi.seq]
    ),
  ]);

  const approvedRanges = approvedRes.rows.map((row) => ({
    ...row,
    from_chainage: formatChainage(row.from_m),
    to_chainage: formatChainage(row.to_m),
  }));

  const revisions = revisionsRes.rows.map((row) => ({
    ...row,
    from_chainage: formatChainage(row.from_m),
    to_chainage: formatChainage(row.to_m),
  }));

  const allowedActions = nextActions(rfi.status, user.role);

  return {
    rfi: {
      ...formatRfiRow(rfi, user.role),
      allowedActions,
      approved_ranges: approvedRanges,
      revisions,
    },
    allowedActions,
    approvedRanges,
    revisions,
    auditTrail: auditRes.rows,
  };
}