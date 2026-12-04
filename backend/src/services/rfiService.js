import pool from '../db.js';
import { logAudit } from '../lib/audit.js';
import { formatChainage, validateRange } from '../lib/chainage.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { assertNoOverlap, evaluateRequest } from '../lib/requestRules.js';
import { formatRfiNumber } from '../lib/rfiNumber.js';
import { assertTransition, isEditable } from '../lib/stateMachine.js';

const OPEN_STATUS_LIST = ['Draft', 'Submitted', 'Scheduled', 'Inspected', 'Approved'];

function formatRfiRow(row) {
  if (!row) return null;
  return {
    ...row,
    from_chainage: formatChainage(row.from_m),
    to_chainage: formatChainage(row.to_m),
  };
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
            p.code AS package_code,
            p.name AS package_name,
            p.start_m AS package_start_m,
            p.end_m AS package_end_m,
            l.name AS layer_name,
            l.order_index AS layer_order_index,
            cu.name AS contractor_name,
            eu.name AS engineer_name
     FROM rfis r
     JOIN packages p ON p.id = r.package_id
     JOIN layers l ON l.id = r.layer_id
     JOIN users cu ON cu.id = r.contractor_id
     LEFT JOIN users eu ON eu.id = r.engineer_id
     WHERE r.id = $1`,
    [id]
  );

  return res.rows[0] || null;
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

    // Acquire transaction-scoped advisory lock per (package, layer)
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

    const openRes = await client.query(
      `SELECT id, rfi_number, from_m, to_m, status
       FROM rfis
       WHERE package_id = $1
         AND layer_id = $2
         AND status = ANY($3::text[])`,
      [pkg.id, layer.id, OPEN_STATUS_LIST]
    );
    const openRfis = openRes.rows;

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
        now: new Date(),
      });
    } else {
      assertNoOverlap({ from: fromM, to: toM }, openRfis);
    }

    const initialStatus = submit ? 'Submitted' : 'Draft';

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
           contractor_id
         )
         VALUES ($1, $2, $3, $4, 0, $5, $6, $7, $8, $9)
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
        from_m: insertedRow.from_m,
        to_m: insertedRow.to_m,
        description: insertedRow.description,
      },
    });

    const fullRfi = await fetchRfiDetailed(client, insertedRow.id);
    await client.query('COMMIT');
    return formatRfiRow(fullRfi);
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
export async function updateDraftRfi({ id, version, fromM, toM, description, user }) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const existing = await fetchRfiDetailed(client, id);
    if (!existing) {
      throw notFound('RFI not found');
    }

    if (existing.contractor_id !== user.id) {
      throw forbidden('You can only edit your own RFIs', 'NOT_OWNER');
    }

    if (!isEditable(existing.status)) {
      throw badRequest(
        `Cannot edit RFI in "${existing.status}" status: only Draft RFIs can be edited`,
        'NOT_EDITABLE'
      );
    }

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

    const openRes = await client.query(
      `SELECT id, rfi_number, from_m, to_m, status
       FROM rfis
       WHERE package_id = $1
         AND layer_id = $2
         AND id <> $3
         AND status = ANY($4::text[])`,
      [existing.package_id, existing.layer_id, existing.id, OPEN_STATUS_LIST]
    );
    assertNoOverlap({ from: nextFromM, to: nextToM }, openRes.rows);

    let updatedRow;
    try {
      const updateRes = await client.query(
        `UPDATE rfis
         SET from_m = $1,
             to_m = $2,
             description = $3,
             version = version + 1,
             updated_at = now()
         WHERE id = $4
           AND version = $5
         RETURNING *`,
        [nextFromM, nextToM, nextDescription, existing.id, version]
      );

      if (updateRes.rowCount === 0) {
        throw conflict(
          'RFI has been modified since you loaded it (version conflict). Reload and try again.',
          'VERSION_CONFLICT'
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
        from_m: existing.from_m,
        to_m: existing.to_m,
        description: existing.description,
        version: existing.version,
      },
      newValue: {
        from_m: updatedRow.from_m,
        to_m: updatedRow.to_m,
        description: updatedRow.description,
        version: updatedRow.version,
      },
    });

    const fullRfi = await fetchRfiDetailed(client, existing.id);
    await client.query('COMMIT');
    return formatRfiRow(fullRfi);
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
export async function submitDraftRfi({ id, version, user }) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const existing = await fetchRfiDetailed(client, id);
    if (!existing) {
      throw notFound('RFI not found');
    }

    if (existing.contractor_id !== user.id) {
      throw forbidden('You can only submit your own RFIs', 'NOT_OWNER');
    }

    assertTransition(existing.status, 'Submitted', user.role);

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

    const openRes = await client.query(
      `SELECT id, rfi_number, from_m, to_m, status
       FROM rfis
       WHERE package_id = $1
         AND layer_id = $2
         AND id <> $3
         AND status = ANY($4::text[])`,
      [existing.package_id, existing.layer_id, existing.id, OPEN_STATUS_LIST]
    );

    evaluateRequest({
      target: { from: existing.from_m, to: existing.to_m },
      layerName: existing.layer_name,
      layerBelowName: layerBelow ? layerBelow.name : null,
      approvedBelowRows,
      openRfis: openRes.rows,
      waitHoursByLayer,
      now: new Date(),
    });

    const params = [existing.id];
    let versionClause = '';
    if (version !== undefined) {
      params.push(version);
      versionClause = ` AND version = $${params.length}`;
    }

    let updatedRow;
    try {
      const updateRes = await client.query(
        `UPDATE rfis
         SET status = 'Submitted',
             version = version + 1,
             updated_at = now()
         WHERE id = $1${versionClause}
         RETURNING *`,
        params
      );

      if (updateRes.rowCount === 0) {
        throw conflict(
          'RFI has been modified since you loaded it (version conflict). Reload and try again.',
          'VERSION_CONFLICT'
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
      },
    });

    const fullRfi = await fetchRfiDetailed(client, existing.id);
    await client.query('COMMIT');
    return formatRfiRow(fullRfi);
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

  return res.rows.map(formatRfiRow);
}

/**
 * Retrieves a single RFI with its immutable audit trail (enforcing contractor ownership).
 */
export async function getRfiById({ id, user }) {
  const rfi = await fetchRfiDetailed(pool, id);
  if (!rfi) {
    throw notFound('RFI not found');
  }

  if (user.role === 'contractor' && rfi.contractor_id !== user.id) {
    throw forbidden('You can only view your own RFIs', 'NOT_OWNER');
  }

  const [auditRes, approvedRes] = await Promise.all([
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
  ]);

  return {
    rfi: {
      ...formatRfiRow(rfi),
      approved_ranges: approvedRes.rows,
    },
    auditTrail: auditRes.rows,
  };
}