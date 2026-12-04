-- PostgreSQL 16 schema for Road RFI & Layer-Wise Progress Tracker
-- Idempotent: safe to run on every backend startup inside a transaction.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 1. Project users and RBAC roles
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('contractor', 'engineer', 'pm', 'admin')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

-- 2. Highway contract packages and chainage limits (in integer metres)
CREATE TABLE IF NOT EXISTS packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  start_m integer NOT NULL DEFAULT 0,
  end_m integer NOT NULL DEFAULT 20000,
  CONSTRAINT packages_valid_chainage CHECK (start_m >= 0 AND start_m < end_m)
);

-- 3. Pavement layer hierarchy (bottom-to-top via order_index)
CREATE TABLE IF NOT EXISTS layers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  order_index integer NOT NULL UNIQUE
);

-- 4. Mandatory curing/waiting hours after a layer is approved before the layer above may be requested
CREATE TABLE IF NOT EXISTS curing_times (
  layer_id uuid PRIMARY KEY REFERENCES layers(id) ON DELETE CASCADE,
  wait_hours integer NOT NULL DEFAULT 0 CHECK (wait_hours >= 0)
);

-- 5. Requests for Inspection (RFIs)
CREATE TABLE IF NOT EXISTS rfis (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rfi_number text NOT NULL UNIQUE,
  package_id uuid NOT NULL REFERENCES packages(id),
  layer_id uuid NOT NULL REFERENCES layers(id),
  seq integer NOT NULL CHECK (seq > 0),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  parent_rfi_id uuid NULL REFERENCES rfis(id),
  from_m integer NOT NULL,
  to_m integer NOT NULL,
  status text NOT NULL CHECK (
    status IN (
      'Draft',
      'Submitted',
      'Scheduled',
      'Inspected',
      'Approved',
      'Rejected',
      'Partly approved'
    )
  ),
  description text,
  contractor_id uuid NOT NULL REFERENCES users(id),
  engineer_id uuid NULL REFERENCES users(id),
  submitted_at timestamptz NULL,
  scheduled_at timestamptz NULL,
  inspected_at timestamptz NULL,
  decided_at timestamptz NULL,
  decision_reason text NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rfis_valid_chainage_range CHECK (from_m < to_m),
  CONSTRAINT rfis_no_active_overlap EXCLUDE USING gist (
    package_id WITH =,
    layer_id WITH =,
    int4range(from_m, to_m) WITH &&
  ) WHERE (status IN ('Draft', 'Submitted', 'Scheduled', 'Inspected', 'Approved'))
);

ALTER TABLE rfis ADD COLUMN IF NOT EXISTS submitted_at timestamptz;
UPDATE rfis SET submitted_at = created_at WHERE submitted_at IS NULL AND status <> 'Draft';

CREATE INDEX IF NOT EXISTS idx_rfis_package_layer_status
  ON rfis (package_id, layer_id, status);

CREATE INDEX IF NOT EXISTS idx_rfis_status_created_at
  ON rfis (status, created_at);

-- 6. Single source of truth for approved chainage intervals (supports full and partial approvals)
CREATE TABLE IF NOT EXISTS rfi_approved_ranges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rfi_id uuid NOT NULL REFERENCES rfis(id),
  package_id uuid NOT NULL REFERENCES packages(id),
  layer_id uuid NOT NULL REFERENCES layers(id),
  from_m integer NOT NULL,
  to_m integer NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz NULL,
  CONSTRAINT rfi_approved_ranges_valid_range CHECK (from_m < to_m)
);

CREATE INDEX IF NOT EXISTS idx_rfi_approved_ranges_package_layer
  ON rfi_approved_ranges (package_id, layer_id);

-- 7. Immutable insert-only audit trail
CREATE TABLE IF NOT EXISTS rfi_audit_log (
  id bigserial PRIMARY KEY,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  action text NOT NULL,
  actor_id uuid NULL REFERENCES users(id),
  old_value jsonb NULL,
  new_value jsonb NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION prevent_rfi_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'rfi_audit_log is insert-only: % operations are prohibited', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_rfi_audit_log_no_update_delete ON rfi_audit_log;
CREATE TRIGGER trg_rfi_audit_log_no_update_delete
  BEFORE UPDATE OR DELETE ON rfi_audit_log
  FOR EACH ROW
  EXECUTE FUNCTION prevent_rfi_audit_log_mutation();

DROP TRIGGER IF EXISTS trg_rfi_audit_log_no_truncate ON rfi_audit_log;
CREATE TRIGGER trg_rfi_audit_log_no_truncate
  BEFORE TRUNCATE ON rfi_audit_log
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_rfi_audit_log_mutation();

-- 8. Planned monthly progress targets (km) per package and layer
CREATE TABLE IF NOT EXISTS monthly_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL REFERENCES packages(id),
  layer_id uuid NOT NULL REFERENCES layers(id),
  month date NOT NULL CHECK (date_trunc('month', month)::date = month),
  planned_km numeric(8, 3) NOT NULL CHECK (planned_km >= 0),
  CONSTRAINT monthly_plans_unique_pkg_layer_month UNIQUE (package_id, layer_id, month)
);