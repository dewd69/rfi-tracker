import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { apiFetch } from '../api.js';
import { useAuth } from '../auth.jsx';
import Banner from '../components/Banner.jsx';

function friendlyTitleForCode(code) {
  switch (code) {
    case 'LAYER_BELOW_NOT_APPROVED':
      return 'Prerequisite Layer Not Approved';
    case 'CURING_NOT_COMPLETE':
      return 'Curing Window Still Active';
    case 'OVERLAP':
      return 'Chainage Range Overlaps Existing RFI';
    case 'INVALID_RANGE':
    case 'VALIDATION_ERROR':
      return 'Invalid Chainage Input';
    default:
      return 'RFI Request Rejected';
  }
}

export default function RfiNew() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [packages, setPackages] = useState([]);
  const [layers, setLayers] = useState([]);
  const [loadingMeta, setLoadingMeta] = useState(true);

  const [packageCode, setPackageCode] = useState('');
  const [layerName, setLayerName] = useState('');
  const [fromChainage, setFromChainage] = useState('');
  const [toChainage, setToChainage] = useState('');
  const [description, setDescription] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorInfo, setErrorInfo] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch('/api/meta', { signal: controller.signal })
      .then((data) => {
        const loadedPackages = data.packages || [];
        const loadedLayers = [...(data.layers || [])].sort(
          (a, b) => a.order_index - b.order_index
        );
        setPackages(loadedPackages);
        setLayers(loadedLayers);
        if (loadedPackages[0]) setPackageCode(loadedPackages[0].code);
        if (loadedLayers[0]) setLayerName(loadedLayers[0].name);
        setLoadingMeta(false);
      })
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setErrorInfo({
          title: 'Failed to load project metadata',
          message: err.message,
          code: err.code,
        });
        setLoadingMeta(false);
      });

    return () => controller.abort();
  }, []);

  if (user?.role !== 'contractor') {
    return <Navigate to="/rfis" replace />;
  }

  const handleCreate = async (submitFlag) => {
    setErrorInfo(null);
    setSubmitting(true);

    try {
      const data = await apiFetch('/api/rfis', {
        method: 'POST',
        body: {
          packageCode,
          layerName,
          from: fromChainage.trim(),
          to: toChainage.trim(),
          description: description.trim(),
          submit: submitFlag,
        },
      });

      navigate(`/rfis/${data.rfi.id}`);
    } catch (err) {
      setErrorInfo({
        title: friendlyTitleForCode(err.code),
        message: err.message,
        code: err.code,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const selectedLayer = layers.find((l) => l.name === layerName);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">New Request for Inspection</h1>
          <p className="page-subtitle">
            Submit a chainage stretch for inspection or save as a draft first
          </p>
        </div>
        <Link to="/rfis" className="btn btn-secondary">
          ← Back to RFIs
        </Link>
      </div>

      {errorInfo && (
        <Banner
          type="error"
          title={errorInfo.title}
          message={errorInfo.message}
          code={errorInfo.code}
          onDismiss={() => setErrorInfo(null)}
        />
      )}

      <div className="card">
        {loadingMeta ? (
          <div className="empty-state">Loading packages and layers...</div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleCreate(true);
            }}
          >
            <div className="form-grid">
              <div className="form-group">
                <label htmlFor="packageCode" className="form-label">
                  Contract Package
                </label>
                <select
                  id="packageCode"
                  className="select"
                  value={packageCode}
                  onChange={(e) => setPackageCode(e.target.value)}
                  disabled={submitting}
                  required
                >
                  {packages.map((pkg) => (
                    <option key={pkg.id} value={pkg.code}>
                      {pkg.code} — {pkg.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="layerName" className="form-label">
                  Road Layer (Bottom → Top)
                </label>
                <select
                  id="layerName"
                  className="select"
                  value={layerName}
                  onChange={(e) => setLayerName(e.target.value)}
                  disabled={submitting}
                  required
                >
                  {layers.map((layer) => (
                    <option key={layer.id} value={layer.name}>
                      {layer.order_index}. {layer.name}
                      {layer.wait_hours > 0 ? ` (${layer.wait_hours}h curing after approval)` : ''}
                    </option>
                  ))}
                </select>
                {selectedLayer && selectedLayer.order_index > 1 && (
                  <span className="form-hint">
                    Requires {layers[selectedLayer.order_index - 2]?.name} approved across the full range.
                  </span>
                )}
              </div>

              <div className="form-group">
                <label htmlFor="fromChainage" className="form-label">
                  From Chainage
                </label>
                <input
                  id="fromChainage"
                  type="text"
                  className="input mono"
                  value={fromChainage}
                  onChange={(e) => setFromChainage(e.target.value)}
                  placeholder="10+000"
                  disabled={submitting}
                  required
                />
                <span className="form-hint">format km+m, e.g. 10+500</span>
              </div>

              <div className="form-group">
                <label htmlFor="toChainage" className="form-label">
                  To Chainage
                </label>
                <input
                  id="toChainage"
                  type="text"
                  className="input mono"
                  value={toChainage}
                  onChange={(e) => setToChainage(e.target.value)}
                  placeholder="10+500"
                  disabled={submitting}
                  required
                />
                <span className="form-hint">format km+m, e.g. 10+500</span>
              </div>

              <div className="form-group full-width">
                <label htmlFor="description" className="form-label">
                  Work Description & Test Readiness Notes
                </label>
                <textarea
                  id="description"
                  className="textarea"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="e.g. WMM layer laid, watered, and compacted; ready for field density & level check"
                  disabled={submitting}
                />
              </div>
            </div>

            <div className="form-actions">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting}
              >
                {submitting ? 'Submitting...' : 'Submit for inspection'}
              </button>

              <button
                type="button"
                className="btn btn-secondary"
                disabled={submitting}
                onClick={() => handleCreate(false)}
              >
                Save as draft
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}