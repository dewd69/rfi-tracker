import pool from '../db.js';
import { logAudit } from '../lib/audit.js';
import { formatChainage } from '../lib/chainage.js';
import { badRequest, notFound } from '../lib/errors.js';
import {
  actualSeries,
  daysBehind,
  kmDoneAsOf,
  plannedCumulativeKm,
  stripSegments,
  stuckStretches,
} from '../lib/progress.js';

const UNDER_INSPECTION_STATUSES = new Set(['Submitted', 'Scheduled', 'Inspected']);
const NEXT_LAYER_STARTED_STATUSES = new Set([
  'Submitted',
  'Scheduled',
  'Inspected',
  'Approved',
  'Partly approved',
]);

async function getPackageByCode(client, packageCode) {
  const res = await client.query(
    `SELECT id, code, name, start_m, end_m
     FROM packages
     WHERE code = $1`,
    [packageCode]
  );
  const pkg = res.rows[0];
  if (!pkg) {
    throw notFound(`Package "${packageCode}" not found`);
  }
  return pkg;
}

async function getOrderedLayers(client) {
  const res = await client.query(
    `SELECT id, name, order_index
     FROM layers
     ORDER BY order_index ASC`
  );
  return res.rows;
}

function formatIsoMonth(dateValue) {
  if (typeof dateValue === 'string') {
    return dateValue.slice(0, 10);
  }
  const d = new Date(dateValue);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function monthEndDate(monthStr) {
  const [yStr, mStr] = monthStr.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  return new Date(Date.UTC(year, month, 1, 0, 0, 0, 0) - 1);
}

/**
 * Returns layer-by-layer progress summary as of a given timestamp.
 */
export async function getProgressSummary({ packageCode, asOf }) {
  const pkg = await getPackageByCode(pool, packageCode);
  const [layers, approvedRes, plansRes] = await Promise.all([
    getOrderedLayers(pool),
    pool.query(
      `SELECT id, rfi_id, layer_id, from_m, to_m, approved_at, revoked_at
       FROM rfi_approved_ranges
       WHERE package_id = $1`,
      [pkg.id]
    ),
    pool.query(
      `SELECT id, layer_id, to_char(month, 'YYYY-MM-DD') AS month, planned_km
       FROM monthly_plans
       WHERE package_id = $1
       ORDER BY month ASC`,
      [pkg.id]
    ),
  ]);

  const approvedByLayer = new Map();
  for (const row of approvedRes.rows) {
    if (!approvedByLayer.has(row.layer_id)) {
      approvedByLayer.set(row.layer_id, []);
    }
    approvedByLayer.get(row.layer_id).push(row);
  }

  const plansByLayer = new Map();
  for (const row of plansRes.rows) {
    if (!plansByLayer.has(row.layer_id)) {
      plansByLayer.set(row.layer_id, []);
    }
    plansByLayer.get(row.layer_id).push({
      month: row.month,
      plannedKm: Number(row.planned_km),
    });
  }

  const summaryLayers = layers.map((layer) => {
    const approvedRows = approvedByLayer.get(layer.id) || [];
    const planRows = plansByLayer.get(layer.id) || [];

    const done = kmDoneAsOf(approvedRows, asOf);
    const plannedToDate = Number(plannedCumulativeKm(planRows, asOf).toFixed(3));
    const behind = daysBehind({ plan: planRows, actualKm: done, now: asOf });

    return {
      layerName: layer.name,
      orderIndex: layer.order_index,
      kmDone: done,
      plannedKmToDate: plannedToDate,
      daysBehind: behind,
    };
  });

  return {
    packageCode: pkg.code,
    asOf: asOf.toISOString(),
    layers: summaryLayers,
  };
}

/**
 * Returns full package chainage strip segments per layer from start_m to end_m.
 */
export async function getProgressStrip({ packageCode }) {
  const pkg = await getPackageByCode(pool, packageCode);
  const [layers, approvedRes, rfisRes] = await Promise.all([
    getOrderedLayers(pool),
    pool.query(
      `SELECT id, layer_id, from_m, to_m
       FROM rfi_approved_ranges
       WHERE package_id = $1
         AND revoked_at IS NULL`,
      [pkg.id]
    ),
    pool.query(
      `SELECT id, layer_id, from_m, to_m, status, parent_rfi_id
       FROM rfis
       WHERE package_id = $1`,
      [pkg.id]
    ),
  ]);

  const approvedByLayer = new Map();
  for (const row of approvedRes.rows) {
    if (!approvedByLayer.has(row.layer_id)) {
      approvedByLayer.set(row.layer_id, []);
    }
    approvedByLayer.get(row.layer_id).push({ from: row.from_m, to: row.to_m });
  }

  const underInspectionByLayer = new Map();
  const rejectedByLayer = new Map();

  for (const rfi of rfisRes.rows) {
    if (UNDER_INSPECTION_STATUSES.has(rfi.status)) {
      if (!underInspectionByLayer.has(rfi.layer_id)) {
        underInspectionByLayer.set(rfi.layer_id, []);
      }
      underInspectionByLayer.get(rfi.layer_id).push({ from: rfi.from_m, to: rfi.to_m });
    } else if (
      rfi.status === 'Rejected' ||
      (rfi.status === 'Draft' && rfi.parent_rfi_id !== null)
    ) {
      if (!rejectedByLayer.has(rfi.layer_id)) {
        rejectedByLayer.set(rfi.layer_id, []);
      }
      rejectedByLayer.get(rfi.layer_id).push({ from: rfi.from_m, to: rfi.to_m });
    }
  }

  const stripLayers = layers.map((layer) => {
    const rawSegments = stripSegments({
      packageStart: pkg.start_m,
      packageEnd: pkg.end_m,
      approvedRanges: approvedByLayer.get(layer.id) || [],
      underInspectionRanges: underInspectionByLayer.get(layer.id) || [],
      rejectedRanges: rejectedByLayer.get(layer.id) || [],
    });

    const segments = rawSegments.map((seg) => ({
      from: seg.from,
      to: seg.to,
      fromChainage: formatChainage(seg.from),
      toChainage: formatChainage(seg.to),
      status: seg.status,
    }));

    return {
      layerName: layer.name,
      orderIndex: layer.order_index,
      segments,
    };
  });

  return {
    packageCode: pkg.code,
    start: pkg.start_m,
    end: pkg.end_m,
    layers: stripLayers,
  };
}

/**
 * Lists RFIs on a package & layer overlapping `[fromM, toM)`, ordered newest first.
 */
export async function getStretchRfis({ packageCode, layerName, fromM, toM }) {
  if (fromM >= toM) {
    throw badRequest(
      `Invalid stretch range: "from" (${fromM}) must be strictly less than "to" (${toM})`,
      'INVALID_RANGE'
    );
  }

  const pkg = await getPackageByCode(pool, packageCode);
  const layerRes = await pool.query(
    `SELECT id, name, order_index
     FROM layers
     WHERE name = $1`,
    [layerName]
  );
  const layer = layerRes.rows[0];
  if (!layer) {
    throw notFound(`Layer "${layerName}" not found`);
  }

  const res = await pool.query(
    `SELECT id,
            rfi_number,
            status,
            from_m,
            to_m,
            revision,
            description,
            decision_reason,
            COALESCE(submitted_at, created_at) AS submitted_at,
            updated_at
     FROM rfis
     WHERE package_id = $1
       AND layer_id = $2
       AND int4range(from_m, to_m) && int4range($3, $4)
     ORDER BY updated_at DESC, created_at DESC`,
    [pkg.id, layer.id, fromM, toM]
  );

  const rfis = res.rows.map((row) => ({
    id: row.id,
    rfi_number: row.rfi_number,
    rfiNumber: row.rfi_number,
    status: row.status,
    from: row.from_m,
    to: row.to_m,
    from_m: row.from_m,
    to_m: row.to_m,
    fromChainage: formatChainage(row.from_m),
    toChainage: formatChainage(row.to_m),
    revision: row.revision,
    description: row.description,
    decision_reason: row.decision_reason,
    submitted_at: row.submitted_at,
    updated_at: row.updated_at,
  }));

  return {
    packageCode: pkg.code,
    layerName: layer.name,
    from: fromM,
    to: toM,
    fromChainage: formatChainage(fromM),
    toChainage: formatChainage(toM),
    rfis,
  };
}

/**
 * Returns monthly planned cumulative series vs actual cumulative series per layer.
 */
export async function getPlanVsActual({ packageCode, now }) {
  const pkg = await getPackageByCode(pool, packageCode);
  const [layers, plansRes, approvedRes] = await Promise.all([
    getOrderedLayers(pool),
    pool.query(
      `SELECT id, layer_id, to_char(month, 'YYYY-MM-DD') AS month, planned_km
       FROM monthly_plans
       WHERE package_id = $1
       ORDER BY month ASC`,
      [pkg.id]
    ),
    pool.query(
      `SELECT id, layer_id, from_m, to_m, approved_at, revoked_at
       FROM rfi_approved_ranges
       WHERE package_id = $1`,
      [pkg.id]
    ),
  ]);

  const monthSet = new Set();
  const planMap = new Map();

  for (const row of plansRes.rows) {
    const monthStr = formatIsoMonth(row.month);
    monthSet.add(monthStr);
    if (!planMap.has(row.layer_id)) {
      planMap.set(row.layer_id, new Map());
    }
    planMap.get(row.layer_id).set(monthStr, Number(row.planned_km));
  }

  const months = Array.from(monthSet).sort();

  const approvedByLayer = new Map();
  for (const row of approvedRes.rows) {
    if (!approvedByLayer.has(row.layer_id)) {
      approvedByLayer.set(row.layer_id, []);
    }
    approvedByLayer.get(row.layer_id).push(row);
  }

  const seriesLayers = layers.map((layer) => {
    const layerMonthMap = planMap.get(layer.id) || new Map();
    const layerPlan = months.map((m) => ({
      month: m,
      plannedKm: layerMonthMap.get(m) ?? 0,
    }));

    const approvedRows = approvedByLayer.get(layer.id) || [];

    const plannedCumulative = months.map((m) =>
      Number(plannedCumulativeKm(layerPlan, monthEndDate(m)).toFixed(3))
    );
    const actualCumulative = actualSeries(approvedRows, months, now);
    const actualKmNow = kmDoneAsOf(approvedRows, now);
    const behind = daysBehind({ plan: layerPlan, actualKm: actualKmNow, now });

    return {
      layerName: layer.name,
      orderIndex: layer.order_index,
      months,
      plannedCumulative,
      actualCumulative,
      daysBehind: behind,
    };
  });

  return {
    packageCode: pkg.code,
    months,
    layers: seriesLayers,
  };
}

/**
 * Returns stuck stretches (>30 days waiting for next layer) and overdue inspections (>48 hours).
 */
export async function getStuckAndWaiting({ packageCode, now }) {
  const pkg = await getPackageByCode(pool, packageCode);
  const [layers, approvedRes, rfisRes] = await Promise.all([
    getOrderedLayers(pool),
    pool.query(
      `SELECT id, layer_id, from_m, to_m, approved_at, revoked_at
       FROM rfi_approved_ranges
       WHERE package_id = $1
         AND revoked_at IS NULL`,
      [pkg.id]
    ),
    pool.query(
      `SELECT r.id,
              r.rfi_number,
              r.layer_id,
              l.name AS layer_name,
              r.from_m,
              r.to_m,
              r.status,
              COALESCE(r.submitted_at, r.created_at) AS submitted_at
       FROM rfis r
       JOIN layers l ON l.id = r.layer_id
       WHERE r.package_id = $1
       ORDER BY COALESCE(r.submitted_at, r.created_at) ASC`,
      [pkg.id]
    ),
  ]);

  const approvedByLayer = new Map();
  for (const row of approvedRes.rows) {
    if (!approvedByLayer.has(row.layer_id)) {
      approvedByLayer.set(row.layer_id, []);
    }
    approvedByLayer.get(row.layer_id).push(row);
  }

  const rfisByLayer = new Map();
  for (const rfi of rfisRes.rows) {
    if (!rfisByLayer.has(rfi.layer_id)) {
      rfisByLayer.set(rfi.layer_id, []);
    }
    rfisByLayer.get(rfi.layer_id).push(rfi);
  }

  const allStuckStretches = [];

  // Skip the top layer (e.g. BC at layers.length - 1) because there is no layer above it
  for (let i = 0; i < layers.length - 1; i += 1) {
    const currentLayer = layers[i];
    const nextLayer = layers[i + 1];

    const currentApproved = approvedByLayer.get(currentLayer.id) || [];
    const nextLayerRfis = rfisByLayer.get(nextLayer.id) || [];
    const nextLayerApproved = approvedByLayer.get(nextLayer.id) || [];

    const nextLayerStartedRanges = [
      ...nextLayerRfis
        .filter((r) => NEXT_LAYER_STARTED_STATUSES.has(r.status))
        .map((r) => ({ from: r.from_m, to: r.to_m })),
      ...nextLayerApproved.map((ar) => ({ from: ar.from_m, to: ar.to_m })),
    ];

    const layerStuck = stuckStretches({
      approvedRows: currentApproved,
      nextLayerStartedRanges,
      now,
      thresholdDays: 30,
    });

    for (const item of layerStuck) {
      allStuckStretches.push({
        layerName: currentLayer.name,
        nextLayerName: nextLayer.name,
        from: item.from,
        to: item.to,
        fromChainage: formatChainage(item.from),
        toChainage: formatChainage(item.to),
        approvedAt: item.approvedAt.toISOString(),
        daysWaiting: item.daysWaiting,
      });
    }
  }

  const nowMs = now.getTime();
  const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;
  const HOUR_MS = 60 * 60 * 1000;

  const waitingInspection = rfisRes.rows
    .filter((r) => {
      if (r.status !== 'Submitted' && r.status !== 'Scheduled') {
        return false;
      }
      const submittedMs = new Date(r.submitted_at).getTime();
      return nowMs - submittedMs > FORTY_EIGHT_HOURS_MS;
    })
    .map((r) => {
      const submittedDate = new Date(r.submitted_at);
      const hoursWaiting = Math.floor((nowMs - submittedDate.getTime()) / HOUR_MS);
      return {
        id: r.id,
        rfiNumber: r.rfi_number,
        layerName: r.layer_name,
        from: r.from_m,
        to: r.to_m,
        fromChainage: formatChainage(r.from_m),
        toChainage: formatChainage(r.to_m),
        status: r.status,
        submittedAt: submittedDate.toISOString(),
        hoursWaiting,
      };
    });

  return {
    packageCode: pkg.code,
    stuckStretches: allStuckStretches,
    waitingInspection,
  };
}

/**
 * Upserts monthly planned km rows for a package and writes an immutable audit log entry.
 */
export async function upsertMonthlyPlans({ packageCode, rows, user }) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const pkg = await getPackageByCode(client, packageCode);
    const layers = await getOrderedLayers(client);
    const layerIdByName = new Map(layers.map((l) => [l.name, l.id]));

    for (const row of rows) {
      if (!layerIdByName.has(row.layerName)) {
        throw badRequest(`Unknown layer "${row.layerName}"`, 'UNKNOWN_LAYER');
      }
    }

    const normalizedRows = rows.map((row) => {
      const monthFirstDay = row.month.length === 7 ? `${row.month}-01` : row.month;
      return {
        layerId: layerIdByName.get(row.layerName),
        layerName: row.layerName,
        month: monthFirstDay,
        plannedKm: row.plannedKm,
      };
    });

    for (const item of normalizedRows) {
      await client.query(
        `INSERT INTO monthly_plans (package_id, layer_id, month, planned_km)
         VALUES ($1, $2, $3::date, $4)
         ON CONFLICT (package_id, layer_id, month)
         DO UPDATE SET planned_km = EXCLUDED.planned_km`,
        [pkg.id, item.layerId, item.month, item.plannedKm]
      );
    }

    await logAudit(client, {
      entityType: 'monthly_plan',
      entityId: pkg.code,
      action: 'UPSERTED_PLANS',
      actorId: user.id,
      oldValue: null,
      newValue: {
        packageCode: pkg.code,
        savedCount: normalizedRows.length,
        rows: normalizedRows.map(({ layerName, month, plannedKm }) => ({
          layerName,
          month,
          plannedKm,
        })),
      },
    });

    await client.query('COMMIT');

    return {
      packageCode: pkg.code,
      saved: normalizedRows.length,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Lists saved monthly plan rows for a package ordered by month and layer sequence.
 */
export async function getMonthlyPlans({ packageCode }) {
  const pkg = await getPackageByCode(pool, packageCode);

  const res = await pool.query(
    `SELECT mp.id,
            l.name AS layer_name,
            l.order_index,
            to_char(mp.month, 'YYYY-MM-DD') AS month,
            mp.planned_km
     FROM monthly_plans mp
     JOIN layers l ON l.id = mp.layer_id
     WHERE mp.package_id = $1
     ORDER BY mp.month ASC, l.order_index ASC`,
    [pkg.id]
  );

  return {
    packageCode: pkg.code,
    rows: res.rows.map((r) => ({
      id: r.id,
      layerName: r.layer_name,
      orderIndex: r.order_index,
      month: r.month,
      plannedKm: Number(r.planned_km),
    })),
  };
}