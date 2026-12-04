import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { apiFetch } from '../api.js';
import { useAuth } from '../auth.jsx';
import Banner from '../components/Banner.jsx';
import StatusBadge from '../components/StatusBadge.jsx';

const IST_DATE_TIME = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function formatIstTimestamp(isoString) {
  if (!isoString) return '—';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '—';
  return `${IST_DATE_TIME.format(d)} IST`;
}

function renderAuditValue(val) {
  if (!val || typeof val !== 'object') {
    return <span style={{ color: '#94a3b8' }}>—</span>;
  }

  const hiddenKeys = new Set(['acted_by', 'acted_at', 'engineer_id', 'parent_rfi_id']);
  const entries = Object.entries(val).filter(
    ([k, v]) => !hiddenKeys.has(k) && v !== null && v !== undefined
  );

  if (entries.length === 0) {
    return <span style={{ color: '#94a3b8' }}>—</span>;
  }

  return (
    <div className="kv-list">
      {entries.map(([key, value]) => {
        let displayVal;
        if (Array.isArray(value)) {
          displayVal = value
            .map((item) => {
              if (item && typeof item === 'object' && item.rfi_number) {
                return `${item.rfi_number} (${item.from_m}–${item.to_m})`;
              }
              if (item && typeof item === 'object' && item.from !== undefined) {
                return `${item.from}–${item.to}`;
              }
              return JSON.stringify(item);
            })
            .join(', ');
        } else if (typeof value === 'object') {
          displayVal = JSON.stringify(value);
        } else {
          displayVal = String(value);
        }

        return (
          <span key={key} className="kv-chip">
            <strong>{key}:</strong> {displayVal}
          </span>
        );
      })}
    </div>
  );
}

function StatusStepper({ status }) {
  const baseSteps = ['Draft', 'Submitted', 'Scheduled', 'Inspected'];
  const isOutcomeFinal =
    status === 'Approved' || status === 'Rejected' || status === 'Partly approved';
  const finalLabel = isOutcomeFinal ? status : 'Decision';
  const steps = [...baseSteps, finalLabel];

  const currentIdx = isOutcomeFinal ? 4 : baseSteps.indexOf(status);

  return (
    <div className="stepper" aria-label="RFI workflow progress">
      {steps.map((label, idx) => {
        let stateClass = '';
        if (idx < currentIdx) {
          stateClass = 'done';
        } else if (idx === currentIdx) {
          if (status === 'Rejected') stateClass = 'rejected';
          else if (status === 'Partly approved') stateClass = 'partial';
          else if (status === 'Approved') stateClass = 'done';
          else stateClass = 'current';
        }

        return (
          <div key={label} className={`step-item ${stateClass}`}>
            <div className="step-circle">{idx < currentIdx || status === 'Approved' ? '✓' : idx + 1}</div>
            <span className="step-label">{label}</span>
          </div>
        );
      })}
    </div>
  );
}

export default function RfiDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);

  const [banner, setBanner] = useState(null);

  // Engineer sub-forms
  const [activeForm, setActiveForm] = useState(null); // 'reject' | 'partial' | 'editDraft' | null
  const [rejectReason, setRejectReason] = useState('');
  const [partialReason, setPartialReason] = useState('');
  const [partialRanges, setPartialRanges] = useState([{ from: '', to: '' }]);

  // Contractor draft edit fields
  const [editFrom, setEditFrom] = useState('');
  const [editTo, setEditTo] = useState('');
  const [editDescription, setEditDescription] = useState('');

  const loadRfi = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch(`/api/rfis/${id}`);
      setDetail(data);
      setEditFrom(data.rfi?.from_chainage || '');
      setEditTo(data.rfi?.to_chainage || '');
      setEditDescription(data.rfi?.description || '');
    } catch (err) {
      setBanner({
        type: 'error',
        title: 'Failed to load RFI',
        message: err.message,
        code: err.code,
      });
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setBanner(null);
    setActiveForm(null);
    setRejectReason('');
    setPartialReason('');
    setPartialRanges([{ from: '', to: '' }]);
    loadRfi();
  }, [loadRfi]);

  const runAction = async (endpoint, body, successMessage, { navigateToNewRfi = false } = {}) => {
    setBanner(null);
    setActing(true);

    try {
      const res = await apiFetch(endpoint, {
        method: 'POST',
        body,
      });

      setActiveForm(null);
      setRejectReason('');
      setPartialReason('');
      setPartialRanges([{ from: '', to: '' }]);

      if (navigateToNewRfi && res?.rfi?.id) {
        navigate(`/rfis/${res.rfi.id}`);
        return;
      }

      setBanner({
        type: 'success',
        title: 'Action completed',
        message: successMessage,
      });
      await loadRfi();
    } catch (err) {
      if (err.code === 'CONCURRENT_UPDATE' || err.code === 'VERSION_CONFLICT') {
        setActiveForm(null);
        setBanner({
          type: 'warning',
          title: 'RFI Updated by Another User',
          message: err.message,
          code: err.code,
        });
        await loadRfi();
      } else {
        setBanner({
          type: 'error',
          title: 'Action Failed',
          message: err.message,
          code: err.code,
        });
      }
    } finally {
      setActing(false);
    }
  };

  const handleSaveDraftEdit = async (e) => {
    e.preventDefault();
    if (!detail?.rfi) return;

    setBanner(null);
    setActing(true);
    try {
      await apiFetch(`/api/rfis/${id}`, {
        method: 'PUT',
        body: {
          version: detail.rfi.version,
          from: editFrom.trim(),
          to: editTo.trim(),
          description: editDescription.trim(),
        },
      });
      setActiveForm(null);
      setBanner({
        type: 'success',
        title: 'Draft updated',
        message: 'Chainage range and description saved.',
      });
      await loadRfi();
    } catch (err) {
      if (err.code === 'CONCURRENT_UPDATE' || err.code === 'VERSION_CONFLICT') {
        setActiveForm(null);
        setBanner({
          type: 'warning',
          title: 'RFI Updated by Another User',
          message: err.message,
          code: err.code,
        });
        await loadRfi();
      } else {
        setBanner({
          type: 'error',
          title: 'Could not update draft',
          message: err.message,
          code: err.code,
        });
      }
    } finally {
      setActing(false);
    }
  };

  if (loading && !detail) {
    return <div className="card empty-state">Loading RFI details...</div>;
  }

  if (!detail?.rfi) {
    return (
      <div>
        {banner && (
          <Banner
            type={banner.type}
            title={banner.title}
            message={banner.message}
            code={banner.code}
          />
        )}
        <Link to="/rfis" className="btn btn-secondary">
          ← Back to RFIs
        </Link>
      </div>
    );
  }

  const { rfi } = detail;
  const allowedActions = detail.allowedActions ?? rfi.allowedActions ?? [];
  const approvedRanges = detail.approvedRanges ?? rfi.approved_ranges ?? [];
  const revisions = detail.revisions ?? rfi.revisions ?? [];
  const auditTrail = detail.auditTrail ?? [];

  const hasChildRevision = revisions.some((rev) => rev.parent_rfi_id === rfi.id);
  const canCreateRevision =
    user?.role === 'contractor' &&
    rfi.contractor_id === user.id &&
    rfi.status === 'Rejected' &&
    !hasChildRevision;

  const hasAnyAction = allowedActions.length > 0 || canCreateRevision;

  return (
    <div>
      <div className="page-header">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <h1 className="page-title mono">{rfi.rfi_number}</h1>
            <StatusBadge status={rfi.status} />
            <span style={{ fontSize: '0.82rem', color: '#64748b' }}>v{rfi.version}</span>
          </div>
          <p className="page-subtitle">
            {rfi.package_code} — {rfi.package_name}
          </p>
        </div>

        <Link to="/rfis" className="btn btn-secondary">
          ← Back to RFIs
        </Link>
      </div>

      {banner && (
        <Banner
          type={banner.type}
          title={banner.title}
          message={banner.message}
          code={banner.code}
          onDismiss={() => setBanner(null)}
        />
      )}

      {/* Header & Metadata Card */}
      <section className="card">
        <StatusStepper status={rfi.status} />

        <div className="detail-meta-grid">
          <div>
            <span className="meta-item-label">Layer</span>
            <span className="meta-item-value">{rfi.layer_name}</span>
          </div>
          <div>
            <span className="meta-item-label">Chainage Range</span>
            <span className="meta-item-value mono">
              {rfi.from_chainage} to {rfi.to_chainage} ({rfi.to_m - rfi.from_m} m)
            </span>
          </div>
          <div>
            <span className="meta-item-label">Contractor</span>
            <span className="meta-item-value">{rfi.contractor_name}</span>
          </div>
          <div>
            <span className="meta-item-label">Inspecting Engineer</span>
            <span className="meta-item-value">{rfi.engineer_name || 'Unassigned'}</span>
          </div>
          {rfi.parent_rfi_id && (
            <div>
              <span className="meta-item-label">Parent RFI</span>
              <span className="meta-item-value mono">
                <Link to={`/rfis/${rfi.parent_rfi_id}`}>
                  {rfi.parent_rfi_number || 'View Parent RFI'}
                </Link>
              </span>
            </div>
          )}
          {rfi.scheduled_at && (
            <div>
              <span className="meta-item-label">Scheduled At</span>
              <span className="meta-item-value">{formatIstTimestamp(rfi.scheduled_at)}</span>
            </div>
          )}
          {rfi.inspected_at && (
            <div>
              <span className="meta-item-label">Inspected At</span>
              <span className="meta-item-value">{formatIstTimestamp(rfi.inspected_at)}</span>
            </div>
          )}
          {rfi.decided_at && (
            <div>
              <span className="meta-item-label">Decision At</span>
              <span className="meta-item-value">{formatIstTimestamp(rfi.decided_at)}</span>
            </div>
          )}
        </div>

        {rfi.description && (
          <div style={{ marginTop: '1rem', paddingTop: '0.85rem', borderTop: '1px solid #e2e8f0' }}>
            <span className="meta-item-label">Description</span>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.92rem' }}>{rfi.description}</p>
          </div>
        )}

        {rfi.decision_reason && (
          <div
            style={{
              marginTop: '0.9rem',
              padding: '0.75rem 0.9rem',
              borderRadius: '7px',
              backgroundColor: rfi.status === 'Rejected' ? '#fef2f2' : '#fff7ed',
              border: `1px solid ${rfi.status === 'Rejected' ? '#fca5a5' : '#fdba74'}`,
            }}
          >
            <span className="meta-item-label" style={{ color: '#9a3412' }}>
              Engineer Decision Reason
            </span>
            <p style={{ margin: '0.15rem 0 0', fontSize: '0.9rem', fontWeight: 500 }}>
              {rfi.decision_reason}
            </p>
          </div>
        )}
      </section>

      {/* Dynamic Role-Driven Action Panel */}
      {hasAnyAction && (
        <section className="card action-panel">
          <h2 className="section-title">Available Actions</h2>

          <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
            {/* Contractor: Submit Draft */}
            {allowedActions.includes('Submitted') && (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={acting}
                  onClick={() =>
                    runAction(
                      `/api/rfis/${rfi.id}/submit`,
                      { expectedVersion: rfi.version },
                      'RFI submitted for engineer inspection.'
                    )
                  }
                >
                  {acting ? 'Working...' : 'Submit'}
                </button>

                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={acting}
                  onClick={() =>
                    setActiveForm(activeForm === 'editDraft' ? null : 'editDraft')
                  }
                >
                  Edit Draft
                </button>
              </>
            )}

            {/* Contractor: Create revision from Rejected */}
            {canCreateRevision && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={acting}
                onClick={() =>
                  runAction(
                    `/api/rfis/${rfi.id}/revise`,
                    { expectedVersion: rfi.version },
                    'Draft revision created.',
                    { navigateToNewRfi: true }
                  )
                }
              >
                {acting ? 'Creating...' : 'Create revision'}
              </button>
            )}

            {/* Engineer: Schedule */}
            {allowedActions.includes('Scheduled') && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={acting}
                onClick={() =>
                  runAction(
                    `/api/rfis/${rfi.id}/schedule`,
                    { expectedVersion: rfi.version },
                    'Inspection scheduled.'
                  )
                }
              >
                {acting ? 'Working...' : 'Schedule'}
              </button>
            )}

            {/* Engineer: Inspect */}
            {allowedActions.includes('Inspected') && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={acting}
                onClick={() =>
                  runAction(
                    `/api/rfis/${rfi.id}/inspect`,
                    { expectedVersion: rfi.version },
                    'Field inspection recorded.'
                  )
                }
              >
                {acting ? 'Working...' : 'Inspect'}
              </button>
            )}

            {/* Engineer: Approve */}
            {allowedActions.includes('Approved') && (
              <button
                type="button"
                className="btn btn-success"
                disabled={acting}
                onClick={() =>
                  runAction(
                    `/api/rfis/${rfi.id}/approve`,
                    { expectedVersion: rfi.version },
                    'RFI approved across full chainage range.'
                  )
                }
              >
                {acting ? 'Working...' : 'Approve'}
              </button>
            )}

            {/* Engineer: Partial Approve Toggle */}
            {allowedActions.includes('Partly approved') && (
              <button
                type="button"
                className="btn btn-warning"
                disabled={acting}
                onClick={() =>
                  setActiveForm(activeForm === 'partial' ? null : 'partial')
                }
              >
                Partial approve
              </button>
            )}

            {/* Engineer: Reject Toggle */}
            {allowedActions.includes('Rejected') && (
              <button
                type="button"
                className="btn btn-danger"
                disabled={acting}
                onClick={() =>
                  setActiveForm(activeForm === 'reject' ? null : 'reject')
                }
              >
                Reject
              </button>
            )}
          </div>

          {/* Contractor Edit Draft Sub-form */}
          {activeForm === 'editDraft' && allowedActions.includes('Submitted') && (
            <form className="subform-box" onSubmit={handleSaveDraftEdit}>
              <h3 className="section-title">Edit Draft Range & Description</h3>
              <div className="form-grid">
                <div className="form-group">
                  <label className="form-label" htmlFor="editFrom">
                    From Chainage
                  </label>
                  <input
                    id="editFrom"
                    type="text"
                    className="input mono"
                    value={editFrom}
                    onChange={(e) => setEditFrom(e.target.value)}
                    disabled={acting}
                    required
                  />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="editTo">
                    To Chainage
                  </label>
                  <input
                    id="editTo"
                    type="text"
                    className="input mono"
                    value={editTo}
                    onChange={(e) => setEditTo(e.target.value)}
                    disabled={acting}
                    required
                  />
                </div>
                <div className="form-group full-width">
                  <label className="form-label" htmlFor="editDesc">
                    Description
                  </label>
                  <textarea
                    id="editDesc"
                    className="textarea"
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    disabled={acting}
                  />
                </div>
              </div>
              <div className="form-actions">
                <button type="submit" className="btn btn-primary" disabled={acting}>
                  {acting ? 'Saving...' : 'Save Draft Changes'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={acting}
                  onClick={() => setActiveForm(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Engineer Reject Sub-form */}
          {activeForm === 'reject' && allowedActions.includes('Rejected') && (
            <form
              className="subform-box"
              onSubmit={(e) => {
                e.preventDefault();
                runAction(
                  `/api/rfis/${rfi.id}/reject`,
                  {
                    expectedVersion: rfi.version,
                    reason: rejectReason.trim(),
                  },
                  'RFI rejected.'
                );
              }}
            >
              <h3 className="section-title">Reject RFI</h3>
              <div className="form-group">
                <label className="form-label" htmlFor="rejectReason">
                  Rejection Reason (required)
                </label>
                <textarea
                  id="rejectReason"
                  className="textarea"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Specify failed test criteria or defective chainage stretch"
                  disabled={acting}
                  required
                />
              </div>
              <div className="form-actions">
                <button
                  type="submit"
                  className="btn btn-danger"
                  disabled={acting || !rejectReason.trim()}
                >
                  {acting ? 'Submitting...' : 'Confirm Rejection'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={acting}
                  onClick={() => setActiveForm(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Engineer Partial Approve Sub-form */}
          {activeForm === 'partial' && allowedActions.includes('Partly approved') && (
            <form
              className="subform-box"
              onSubmit={(e) => {
                e.preventDefault();
                runAction(
                  `/api/rfis/${rfi.id}/partial-approve`,
                  {
                    expectedVersion: rfi.version,
                    reason: partialReason.trim(),
                    approvedRanges: partialRanges.map((r) => ({
                      from: r.from.trim(),
                      to: r.to.trim(),
                    })),
                  },
                  'RFI partially approved; Draft revisions created for rejected stretches.'
                );
              }}
            >
              <h3 className="section-title">
                Partial Approval (RFI Stretch: <span className="mono">{rfi.from_chainage} to {rfi.to_chainage}</span>)
              </h3>

              <div className="form-group" style={{ marginBottom: '1rem' }}>
                <label className="form-label" htmlFor="partialReason">
                  Reason for Rejected Stretch(es) (required)
                </label>
                <textarea
                  id="partialReason"
                  className="textarea"
                  value={partialReason}
                  onChange={(e) => setPartialReason(e.target.value)}
                  placeholder="Explain why the remaining chainage was not approved"
                  disabled={acting}
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label">Approved Sub-Ranges (format km+m, e.g. 10+000)</label>
                {partialRanges.map((range, index) => (
                  <div key={index} className="range-input-row">
                    <input
                      type="text"
                      className="input mono"
                      placeholder="From (e.g. 10+000)"
                      value={range.from}
                      onChange={(e) => {
                        const updated = partialRanges.map((item, idx) =>
                          idx === index ? { ...item, from: e.target.value } : item
                        );
                        setPartialRanges(updated);
                      }}
                      disabled={acting}
                      required
                    />
                    <span>to</span>
                    <input
                      type="text"
                      className="input mono"
                      placeholder="To (e.g. 10+300)"
                      value={range.to}
                      onChange={(e) => {
                        const updated = partialRanges.map((item, idx) =>
                          idx === index ? { ...item, to: e.target.value } : item
                        );
                        setPartialRanges(updated);
                      }}
                      disabled={acting}
                      required
                    />
                    {partialRanges.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={acting}
                        onClick={() =>
                          setPartialRanges(partialRanges.filter((_, idx) => idx !== index))
                        }
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}

                <div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={acting}
                    onClick={() => setPartialRanges([...partialRanges, { from: '', to: '' }])}
                  >
                    + Add range
                  </button>
                </div>
              </div>

              <div className="form-actions">
                <button
                  type="submit"
                  className="btn btn-warning"
                  disabled={acting || !partialReason.trim()}
                >
                  {acting ? 'Submitting...' : 'Confirm Partial Approval'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={acting}
                  onClick={() => setActiveForm(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Approved Ranges & Revisions */}
      <div className="two-col">
        <section className="card" style={{ marginTop: 0 }}>
          <h2 className="section-title">Approved Ranges</h2>
          {approvedRanges.length === 0 ? (
            <p style={{ margin: 0, fontSize: '0.88rem', color: '#64748b' }}>
              No approved chainage ranges recorded for this RFI yet.
            </p>
          ) : (
            <div className="range-pill-list">
              {approvedRanges.map((ar) => (
                <div key={ar.id} className="range-pill mono">
                  <span>
                    {ar.from_chainage} to {ar.to_chainage}
                  </span>
                  <span style={{ fontSize: '0.76rem', opacity: 0.85 }}>
                    ({ar.to_m - ar.from_m} m)
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card" style={{ marginTop: 0 }}>
          <h2 className="section-title">Revisions ({revisions.length})</h2>
          {revisions.length === 0 ? (
            <p style={{ margin: 0, fontSize: '0.88rem', color: '#64748b' }}>
              No revisions found.
            </p>
          ) : (
            <div className="revision-list">
              {revisions.map((rev) => {
                const isCurrent = rev.id === rfi.id;
                return (
                  <div
                    key={rev.id}
                    className={`revision-row ${isCurrent ? 'current' : ''}`}
                  >
                    <div>
                      <div className="mono" style={{ fontWeight: 700, fontSize: '0.88rem' }}>
                        {isCurrent ? (
                          <span>{rev.rfi_number} (Current)</span>
                        ) : (
                          <Link to={`/rfis/${rev.id}`}>{rev.rfi_number}</Link>
                        )}
                      </div>
                      <div className="mono" style={{ fontSize: '0.78rem', color: '#475569' }}>
                        {rev.from_chainage} to {rev.to_chainage}
                      </div>
                    </div>
                    <StatusBadge status={rev.status} />
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Audit Trail */}
      <section className="card">
        <h2 className="section-title">Audit Trail ({auditTrail.length})</h2>
        {auditTrail.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.88rem', color: '#64748b' }}>
            No audit events recorded.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>When (IST)</th>
                  <th>Who</th>
                  <th>Action</th>
                  <th>Old Value</th>
                  <th>New Value</th>
                </tr>
              </thead>
              <tbody>
                {auditTrail.map((entry) => (
                  <tr key={entry.id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: '0.82rem' }}>
                      {formatIstTimestamp(entry.created_at)}
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{entry.actor_name || 'System'}</div>
                      {entry.actor_role && (
                        <div style={{ fontSize: '0.75rem', color: '#64748b', textTransform: 'uppercase' }}>
                          {entry.actor_role}
                        </div>
                      )}
                    </td>
                    <td>
                      <strong className="mono" style={{ fontSize: '0.82rem' }}>
                        {entry.action}
                      </strong>
                    </td>
                    <td>{renderAuditValue(entry.old_value)}</td>
                    <td>{renderAuditValue(entry.new_value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}