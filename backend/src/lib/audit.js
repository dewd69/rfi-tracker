/**
 * Inserts an immutable audit record into `rfi_audit_log` inside the active DB transaction.
 *
 * @param {import('pg').PoolClient} client Active PostgreSQL transaction client.
 * @param {Object} entry
 * @param {string} entry.entityType Entity category (e.g. `'rfi'`).
 * @param {string} entry.entityId Entity UUID or identifier.
 * @param {string} entry.action Action name (e.g. `'CREATED_DRAFT'`, `'UPDATED'`, `'SUBMITTED'`).
 * @param {string|null} [entry.actorId=null] User UUID performing the action.
 * @param {any} [entry.oldValue=null] Previous state snapshot.
 * @param {any} [entry.newValue=null] New state snapshot.
 * @returns {Promise<Object>} Inserted audit log row.
 */
export async function logAudit(
  client,
  { entityType, entityId, action, actorId = null, oldValue = null, newValue = null }
) {
  const result = await client.query(
    `INSERT INTO rfi_audit_log (
       entity_type,
       entity_id,
       action,
       actor_id,
       old_value,
       new_value
     )
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)
     RETURNING id, entity_type, entity_id, action, actor_id, old_value, new_value, created_at`,
    [
      entityType,
      String(entityId),
      action,
      actorId,
      oldValue == null ? null : JSON.stringify(oldValue),
      newValue == null ? null : JSON.stringify(newValue),
    ]
  );

  return result.rows[0];
}