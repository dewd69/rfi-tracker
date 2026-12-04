-- Idempotent seed data for Road RFI & Layer-Wise Progress Tracker
-- Inserts demo records only when the users table is empty.

DO $$
DECLARE
  v_admin_id uuid;
  v_pm_id uuid;
  v_eng1_id uuid;
  v_eng2_id uuid;
  v_contractor_id uuid;

  v_pkg_id uuid;

  v_emb_id uuid;
  v_sub_id uuid;
  v_gsb_id uuid;
  v_wmm_id uuid;
  v_dbm_id uuid;
  v_bc_id uuid;

  v_rfi_id uuid;
  v_t_10d timestamptz := now() - interval '10 days';
  v_t_40d timestamptz := now() - interval '40 days';
  v_t_2h timestamptz := now() - interval '2 hours';
  v_t_3d timestamptz := now() - interval '3 days';
BEGIN
  IF EXISTS (SELECT 1 FROM users LIMIT 1) THEN
    RETURN;
  END IF;

  -- 1. Seed Users (password: 'password123')
  INSERT INTO users (name, email, password_hash, role)
  VALUES ('System Admin', 'admin@demo.com', crypt('password123', gen_salt('bf')), 'admin')
  RETURNING id INTO v_admin_id;

  INSERT INTO users (name, email, password_hash, role)
  VALUES ('Project Manager', 'pm@demo.com', crypt('password123', gen_salt('bf')), 'pm')
  RETURNING id INTO v_pm_id;

  INSERT INTO users (name, email, password_hash, role)
  VALUES ('Site Engineer 1', 'eng1@demo.com', crypt('password123', gen_salt('bf')), 'engineer')
  RETURNING id INTO v_eng1_id;

  INSERT INTO users (name, email, password_hash, role)
  VALUES ('Site Engineer 2', 'eng2@demo.com', crypt('password123', gen_salt('bf')), 'engineer')
  RETURNING id INTO v_eng2_id;

  INSERT INTO users (name, email, password_hash, role)
  VALUES ('Highway Contractor', 'contractor@demo.com', crypt('password123', gen_salt('bf')), 'contractor')
  RETURNING id INTO v_contractor_id;

  -- 2. Seed Package PKG-1 (0+000 to 20+000)
  INSERT INTO packages (code, name, start_m, end_m)
  VALUES ('PKG-1', 'Package 1 — Main Carriageway (0+000 to 20+000)', 0, 20000)
  RETURNING id INTO v_pkg_id;

  -- 3. Seed 6 Road Layers (Bottom to Top)
  INSERT INTO layers (name, order_index) VALUES ('Embankment', 1) RETURNING id INTO v_emb_id;
  INSERT INTO layers (name, order_index) VALUES ('Subgrade', 2)   RETURNING id INTO v_sub_id;
  INSERT INTO layers (name, order_index) VALUES ('GSB', 3)        RETURNING id INTO v_gsb_id;
  INSERT INTO layers (name, order_index) VALUES ('WMM', 4)        RETURNING id INTO v_wmm_id;
  INSERT INTO layers (name, order_index) VALUES ('DBM', 5)        RETURNING id INTO v_dbm_id;
  INSERT INTO layers (name, order_index) VALUES ('BC', 6)         RETURNING id INTO v_bc_id;

  -- 4. Seed Curing Times (hours required before layer above can be requested)
  INSERT INTO curing_times (layer_id, wait_hours) VALUES
    (v_emb_id, 0),
    (v_sub_id, 0),
    (v_gsb_id, 24),
    (v_wmm_id, 0),
    (v_dbm_id, 72),
    (v_bc_id, 0);

  -- =========================================================================
  -- 5A. PANEL SCENARIO (Chainage 10+000 to 11+000, approved 10 days ago)
  -- Embankment & Subgrade approved on 10000-11000.
  -- GSB approved on 10000-10500 and 10700-11000 (gap at 10500-10700).
  -- =========================================================================

  -- Embankment 10000-11000
  INSERT INTO rfis (
    rfi_number, package_id, layer_id, seq, revision, from_m, to_m,
    status, description, contractor_id, engineer_id,
    scheduled_at, inspected_at, decided_at, decision_reason, created_at, updated_at
  ) VALUES (
    'PKG-1/EMBANKMENT/0001', v_pkg_id, v_emb_id, 1, 0, 10000, 11000,
    'Approved', 'Embankment compaction layer verification 10+000 to 11+000',
    v_contractor_id, v_eng1_id,
    v_t_10d - interval '6 hours', v_t_10d - interval '2 hours', v_t_10d,
    'Field dry density >= 97% MDD achieved across stretch',
    v_t_10d - interval '1 day', v_t_10d
  ) RETURNING id INTO v_rfi_id;

  INSERT INTO rfi_approved_ranges (rfi_id, package_id, layer_id, from_m, to_m, approved_at)
  VALUES (v_rfi_id, v_pkg_id, v_emb_id, 10000, 11000, v_t_10d);

  INSERT INTO rfi_audit_log (entity_type, entity_id, action, actor_id, new_value, created_at)
  VALUES ('rfi', v_rfi_id::text, 'APPROVED', v_eng1_id, '{"status":"Approved","from_m":10000,"to_m":11000}'::jsonb, v_t_10d);

  -- Subgrade 10000-11000
  INSERT INTO rfis (
    rfi_number, package_id, layer_id, seq, revision, from_m, to_m,
    status, description, contractor_id, engineer_id,
    scheduled_at, inspected_at, decided_at, decision_reason, created_at, updated_at
  ) VALUES (
    'PKG-1/SUBGRADE/0001', v_pkg_id, v_sub_id, 1, 0, 10000, 11000,
    'Approved', 'Subgrade top level & CBR compliance 10+000 to 11+000',
    v_contractor_id, v_eng1_id,
    v_t_10d - interval '5 hours', v_t_10d - interval '1 hour', v_t_10d,
    'Levels within +/- 10mm tolerance and density passed',
    v_t_10d - interval '18 hours', v_t_10d
  ) RETURNING id INTO v_rfi_id;

  INSERT INTO rfi_approved_ranges (rfi_id, package_id, layer_id, from_m, to_m, approved_at)
  VALUES (v_rfi_id, v_pkg_id, v_sub_id, 10000, 11000, v_t_10d);

  INSERT INTO rfi_audit_log (entity_type, entity_id, action, actor_id, new_value, created_at)
  VALUES ('rfi', v_rfi_id::text, 'APPROVED', v_eng1_id, '{"status":"Approved","from_m":10000,"to_m":11000}'::jsonb, v_t_10d);

  -- GSB 10000-10500
  INSERT INTO rfis (
    rfi_number, package_id, layer_id, seq, revision, from_m, to_m,
    status, description, contractor_id, engineer_id,
    scheduled_at, inspected_at, decided_at, decision_reason, created_at, updated_at
  ) VALUES (
    'PKG-1/GSB/0001', v_pkg_id, v_gsb_id, 1, 0, 10000, 10500,
    'Approved', 'Granular Sub-Base grading and compaction 10+000 to 10+500',
    v_contractor_id, v_eng1_id,
    v_t_10d - interval '4 hours', v_t_10d - interval '1 hour', v_t_10d,
    'Gradation and compaction approved',
    v_t_10d - interval '12 hours', v_t_10d
  ) RETURNING id INTO v_rfi_id;

  INSERT INTO rfi_approved_ranges (rfi_id, package_id, layer_id, from_m, to_m, approved_at)
  VALUES (v_rfi_id, v_pkg_id, v_gsb_id, 10000, 10500, v_t_10d);

  INSERT INTO rfi_audit_log (entity_type, entity_id, action, actor_id, new_value, created_at)
  VALUES ('rfi', v_rfi_id::text, 'APPROVED', v_eng1_id, '{"status":"Approved","from_m":10000,"to_m":10500}'::jsonb, v_t_10d);

  -- GSB 10700-11000 (10500-10700 deliberately left unapproved)
  INSERT INTO rfis (
    rfi_number, package_id, layer_id, seq, revision, from_m, to_m,
    status, description, contractor_id, engineer_id,
    scheduled_at, inspected_at, decided_at, decision_reason, created_at, updated_at
  ) VALUES (
    'PKG-1/GSB/0002', v_pkg_id, v_gsb_id, 2, 0, 10700, 11000,
    'Approved', 'Granular Sub-Base grading and compaction 10+700 to 11+000',
    v_contractor_id, v_eng1_id,
    v_t_10d - interval '4 hours', v_t_10d - interval '1 hour', v_t_10d,
    'Gradation and compaction approved',
    v_t_10d - interval '12 hours', v_t_10d
  ) RETURNING id INTO v_rfi_id;

  INSERT INTO rfi_approved_ranges (rfi_id, package_id, layer_id, from_m, to_m, approved_at)
  VALUES (v_rfi_id, v_pkg_id, v_gsb_id, 10700, 11000, v_t_10d);

  INSERT INTO rfi_audit_log (entity_type, entity_id, action, actor_id, new_value, created_at)
  VALUES ('rfi', v_rfi_id::text, 'APPROVED', v_eng1_id, '{"status":"Approved","from_m":10700,"to_m":11000}'::jsonb, v_t_10d);

  -- =========================================================================
  -- 5B. CURING DEMO (Chainage 14+000 to 14+500)
  -- Embankment & Subgrade approved long ago; GSB approved only 2 hours ago
  -- (GSB wait_hours = 24, so WMM request here must be blocked for curing).
  -- =========================================================================

  -- Embankment 14000-14500
  INSERT INTO rfis (
    rfi_number, package_id, layer_id, seq, revision, from_m, to_m,
    status, description, contractor_id, engineer_id,
    scheduled_at, inspected_at, decided_at, decision_reason, created_at, updated_at
  ) VALUES (
    'PKG-1/EMBANKMENT/0002', v_pkg_id, v_emb_id, 2, 0, 14000, 14500,
    'Approved', 'Embankment layer check 14+000 to 14+500',
    v_contractor_id, v_eng2_id,
    v_t_10d - interval '6 hours', v_t_10d - interval '2 hours', v_t_10d,
    'Approved per specification',
    v_t_10d - interval '1 day', v_t_10d
  ) RETURNING id INTO v_rfi_id;

  INSERT INTO rfi_approved_ranges (rfi_id, package_id, layer_id, from_m, to_m, approved_at)
  VALUES (v_rfi_id, v_pkg_id, v_emb_id, 14000, 14500, v_t_10d);

  -- Subgrade 14000-14500
  INSERT INTO rfis (
    rfi_number, package_id, layer_id, seq, revision, from_m, to_m,
    status, description, contractor_id, engineer_id,
    scheduled_at, inspected_at, decided_at, decision_reason, created_at, updated_at
  ) VALUES (
    'PKG-1/SUBGRADE/0002', v_pkg_id, v_sub_id, 2, 0, 14000, 14500,
    'Approved', 'Subgrade layer check 14+000 to 14+500',
    v_contractor_id, v_eng2_id,
    v_t_10d - interval '5 hours', v_t_10d - interval '1 hour', v_t_10d,
    'Subgrade approved',
    v_t_10d - interval '18 hours', v_t_10d
  ) RETURNING id INTO v_rfi_id;

  INSERT INTO rfi_approved_ranges (rfi_id, package_id, layer_id, from_m, to_m, approved_at)
  VALUES (v_rfi_id, v_pkg_id, v_sub_id, 14000, 14500, v_t_10d);

  -- GSB 14000-14500 (approved 2 hours ago)
  INSERT INTO rfis (
    rfi_number, package_id, layer_id, seq, revision, from_m, to_m,
    status, description, contractor_id, engineer_id,
    scheduled_at, inspected_at, decided_at, decision_reason, created_at, updated_at
  ) VALUES (
    'PKG-1/GSB/0003', v_pkg_id, v_gsb_id, 3, 0, 14000, 14500,
    'Approved', 'GSB compaction & profile check 14+000 to 14+500',
    v_contractor_id, v_eng2_id,
    v_t_2h - interval '3 hours', v_t_2h - interval '1 hour', v_t_2h,
    'GSB approved; 24h curing window active before WMM',
    v_t_2h - interval '8 hours', v_t_2h
  ) RETURNING id INTO v_rfi_id;

  INSERT INTO rfi_approved_ranges (rfi_id, package_id, layer_id, from_m, to_m, approved_at)
  VALUES (v_rfi_id, v_pkg_id, v_gsb_id, 14000, 14500, v_t_2h);

  INSERT INTO rfi_audit_log (entity_type, entity_id, action, actor_id, new_value, created_at)
  VALUES ('rfi', v_rfi_id::text, 'APPROVED', v_eng2_id, '{"status":"Approved","from_m":14000,"to_m":14500}'::jsonb, v_t_2h);

  -- =========================================================================
  -- 5C. STUCK DEMO (Chainage 12+000 to 12+500)
  -- Embankment, Subgrade & GSB approved 40 days ago, with no WMM started.
  -- =========================================================================

  -- Embankment 12000-12500
  INSERT INTO rfis (
    rfi_number, package_id, layer_id, seq, revision, from_m, to_m,
    status, description, contractor_id, engineer_id,
    scheduled_at, inspected_at, decided_at, decision_reason, created_at, updated_at
  ) VALUES (
    'PKG-1/EMBANKMENT/0003', v_pkg_id, v_emb_id, 3, 0, 12000, 12500,
    'Approved', 'Embankment verification 12+000 to 12+500',
    v_contractor_id, v_eng1_id,
    v_t_40d - interval '2 days', v_t_40d - interval '2 days', v_t_40d - interval '2 days',
    'Approved',
    v_t_40d - interval '3 days', v_t_40d - interval '2 days'
  ) RETURNING id INTO v_rfi_id;

  INSERT INTO rfi_approved_ranges (rfi_id, package_id, layer_id, from_m, to_m, approved_at)
  VALUES (v_rfi_id, v_pkg_id, v_emb_id, 12000, 12500, v_t_40d - interval '2 days');

  -- Subgrade 12000-12500
  INSERT INTO rfis (
    rfi_number, package_id, layer_id, seq, revision, from_m, to_m,
    status, description, contractor_id, engineer_id,
    scheduled_at, inspected_at, decided_at, decision_reason, created_at, updated_at
  ) VALUES (
    'PKG-1/SUBGRADE/0003', v_pkg_id, v_sub_id, 3, 0, 12000, 12500,
    'Approved', 'Subgrade verification 12+000 to 12+500',
    v_contractor_id, v_eng1_id,
    v_t_40d - interval '1 day', v_t_40d - interval '1 day', v_t_40d - interval '1 day',
    'Approved',
    v_t_40d - interval '2 days', v_t_40d - interval '1 day'
  ) RETURNING id INTO v_rfi_id;

  INSERT INTO rfi_approved_ranges (rfi_id, package_id, layer_id, from_m, to_m, approved_at)
  VALUES (v_rfi_id, v_pkg_id, v_sub_id, 12000, 12500, v_t_40d - interval '1 day');

  -- GSB 12000-12500 (approved 40 days ago, stalled before WMM)
  INSERT INTO rfis (
    rfi_number, package_id, layer_id, seq, revision, from_m, to_m,
    status, description, contractor_id, engineer_id,
    scheduled_at, inspected_at, decided_at, decision_reason, created_at, updated_at
  ) VALUES (
    'PKG-1/GSB/0004', v_pkg_id, v_gsb_id, 4, 0, 12000, 12500,
    'Approved', 'GSB verification 12+000 to 12+500',
    v_contractor_id, v_eng1_id,
    v_t_40d - interval '4 hours', v_t_40d - interval '1 hour', v_t_40d,
    'GSB approved; ready for WMM',
    v_t_40d - interval '12 hours', v_t_40d
  ) RETURNING id INTO v_rfi_id;

  INSERT INTO rfi_approved_ranges (rfi_id, package_id, layer_id, from_m, to_m, approved_at)
  VALUES (v_rfi_id, v_pkg_id, v_gsb_id, 12000, 12500, v_t_40d);

  INSERT INTO rfi_audit_log (entity_type, entity_id, action, actor_id, new_value, created_at)
  VALUES ('rfi', v_rfi_id::text, 'APPROVED', v_eng1_id, '{"status":"Approved","from_m":12000,"to_m":12500}'::jsonb, v_t_40d);

  -- =========================================================================
  -- 5D. OVERDUE SUBMITTED RFI (Chainage 15+000 to 15+500 on Embankment)
  -- Submitted 3 days ago, not yet scheduled or inspected.
  -- =========================================================================

  INSERT INTO rfis (
    rfi_number, package_id, layer_id, seq, revision, from_m, to_m,
    status, description, contractor_id, created_at, updated_at
  ) VALUES (
    'PKG-1/EMBANKMENT/0004', v_pkg_id, v_emb_id, 4, 0, 15000, 15500,
    'Submitted', 'Embankment lift #4 compaction test request 15+000 to 15+500',
    v_contractor_id, v_t_3d, v_t_3d
  ) RETURNING id INTO v_rfi_id;

  INSERT INTO rfi_audit_log (entity_type, entity_id, action, actor_id, new_value, created_at)
  VALUES ('rfi', v_rfi_id::text, 'SUBMITTED', v_contractor_id, '{"status":"Submitted","from_m":15000,"to_m":15500}'::jsonb, v_t_3d);

  -- =========================================================================
  -- 6. MONTHLY PLANS (Last 3 months, current month, and next 2 months)
  -- =========================================================================

  INSERT INTO monthly_plans (package_id, layer_id, month, planned_km)
  SELECT
    v_pkg_id,
    l.id,
    (date_trunc('month', now()) + (m.offset_months || ' months')::interval)::date,
    CASE l.order_index
      WHEN 1 THEN 3.200  -- Embankment
      WHEN 2 THEN 2.800  -- Subgrade
      WHEN 3 THEN 2.400  -- GSB
      WHEN 4 THEN 2.000  -- WMM
      WHEN 5 THEN 1.500  -- DBM
      WHEN 6 THEN 1.200  -- BC
    END
  FROM layers l
  CROSS JOIN generate_series(-3, 2) AS m(offset_months);
END $$;