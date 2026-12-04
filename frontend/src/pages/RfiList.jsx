import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { apiFetch } from '../api.js';
import { useAuth } from '../auth.jsx';
import Banner from '../components/Banner.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { OVERDUE_INSPECTION_HOURS } from '../constants.js';

const ALL_STATUSES = [
  'Draft',
  'Submitted',
  'Scheduled',
  'Inspected',
  'Approved',
  'Rejected',
  'Partly approved',
];

const OVERDUE_THRESHOLD_MS = OVERDUE_INSPECTION_HOURS * 60 * 60 * 1000;

function isOverdue(rfi) {
  if (rfi.status !== 'Submitted' && rfi.status !== 'Scheduled') {
    return false;
  }
  const timestamp = rfi.effective_submitted_at || rfi.submitted_at || rfi.created_at;
  const createdMs = new Date(timestamp).getTime();
  if (Number.isNaN(createdMs)) {
    return false;
  }
  return Date.now() - createdMs > OVERDUE_THRESHOLD_MS;
}

export default function RfiList() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [rfis, setRfis] = useState([]);
  const [layers, setLayers] = useState([]);
  const [layerFilter, setLayerFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch('/api/meta', { signal: controller.signal })
      .then((data) => {
        setLayers(data.layers || []);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') {
          console.error('Failed to load layers:', err);
        }
      });

    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    const params = new URLSearchParams();
    if (layerFilter) params.set('layerName', layerFilter);
    if (statusFilter) params.set('status', statusFilter);

    const queryString = params.toString();
    const path = queryString ? `/api/rfis?${queryString}` : '/api/rfis';

    apiFetch(path, { signal: controller.signal })
      .then((data) => {
        setRfis(data.rfis || []);
        setLoading(false);
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setError(err.message || 'Failed to load RFIs');
        setLoading(false);
      });

    return () => controller.abort();
  }, [layerFilter, statusFilter]);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            {user?.role === 'contractor' ? 'My Requests for Inspection' : 'All Requests for Inspection'}
          </h1>
          <p className="page-subtitle">
            Click any RFI row to inspect chainage details, workflow actions, and audit history
          </p>
        </div>

        {user?.role === 'contractor' && (
          <Link to="/rfis/new" className="btn btn-primary">
            + New RFI
          </Link>
        )}
      </div>

      {error && (
        <Banner
          type="error"
          title="Could not load RFIs"
          message={error}
          onDismiss={() => setError(null)}
        />
      )}

      <div className="card">
        <div className="filter-bar">
          <select
            className="select"
            aria-label="Filter by layer"
            value={layerFilter}
            onChange={(e) => setLayerFilter(e.target.value)}
            disabled={loading}
          >
            <option value="">All Layers</option>
            {layers.map((layer) => (
              <option key={layer.id} value={layer.name}>
                {layer.order_index}. {layer.name}
              </option>
            ))}
          </select>

          <select
            className="select"
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            disabled={loading}
          >
            <option value="">All Statuses</option>
            {ALL_STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>

          {(layerFilter || statusFilter) && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loading}
              onClick={() => {
                setLayerFilter('');
                setStatusFilter('');
              }}
            >
              Clear filters
            </button>
          )}
        </div>

        {loading ? (
          <div className="empty-state">Loading RFIs...</div>
        ) : rfis.length === 0 ? (
          <div className="empty-state">
            <p style={{ margin: '0 0 0.75rem', fontWeight: 600 }}>No RFIs match your filters.</p>
            {user?.role === 'contractor' && (
              <Link to="/rfis/new" className="btn btn-primary btn-sm">
                Create your first RFI
              </Link>
            )}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>RFI Number</th>
                  <th>Layer</th>
                  <th>Chainage Range</th>
                  <th>Length</th>
                  <th>Status</th>
                  <th>Contractor</th>
                </tr>
              </thead>
              <tbody>
                {rfis.map((rfi) => {
                  const overdue = isOverdue(rfi);
                  const lengthM = rfi.to_m - rfi.from_m;
                  return (
                    <tr
                      key={rfi.id}
                      className="clickable-row"
                      onClick={() => navigate(`/rfis/${rfi.id}`)}
                    >
                      <td>
                        <strong className="mono">{rfi.rfi_number}</strong>
                        {rfi.revision > 0 && (
                          <span
                            style={{
                              marginLeft: '0.45rem',
                              fontSize: '0.74rem',
                              color: '#64748b',
                            }}
                          >
                            (Rev {rfi.revision})
                          </span>
                        )}
                      </td>
                      <td>
                        <strong>{rfi.layer_name}</strong>
                      </td>
                      <td className="mono">
                        {rfi.from_chainage} to {rfi.to_chainage}
                      </td>
                      <td>{lengthM} m</td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                          <StatusBadge status={rfi.status} />
                          {overdue && <span className="badge badge-overdue">Overdue</span>}
                        </div>
                      </td>
                      <td>{rfi.contractor_name}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}