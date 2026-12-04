import { useEffect, useState } from 'react';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

const ROAD_LAYERS = ['Embankment', 'Subgrade', 'GSB', 'WMM', 'DBM', 'BC'];

export default function App() {
  const [health, setHealth] = useState({
    loading: true,
    backendOk: false,
    dbOk: false,
    error: null,
  });

  useEffect(() => {
    const controller = new AbortController();

    async function checkHealth() {
      try {
        const response = await fetch(`${API_URL}/api/health`, {
          signal: controller.signal,
        });
        const data = await response.json();

        setHealth({
          loading: false,
          backendOk: data?.status === 'ok',
          dbOk: Boolean(data?.db),
          error: null,
        });
      } catch (err) {
        if (err.name === 'AbortError') return;
        setHealth({
          loading: false,
          backendOk: false,
          dbOk: false,
          error: err.message || 'Unable to reach backend',
        });
      }
    }

    checkHealth();
    return () => controller.abort();
  }, []);

  const statusText = health.loading
    ? 'Checking services...'
    : `Backend: ${health.backendOk ? 'OK' : 'DOWN'} / DB: ${health.dbOk ? 'OK' : 'DOWN'}`;

  const isHealthy = !health.loading && health.backendOk && health.dbOk;

  return (
    <main style={styles.page}>
      <section style={styles.card}>
        <div style={styles.header}>
          <span style={styles.tag}>Highway QA/QC</span>
          <h1 style={styles.title}>RFI Layer Progress Tracker</h1>
          <p style={styles.subtitle}>
            Chainage-gated Request for Inspection workflow
          </p>
        </div>

        <div style={styles.layersBox}>
          <span style={styles.sectionLabel}>Layer Sequence (Bottom → Top)</span>
          <div style={styles.layerRow}>
            {ROAD_LAYERS.map((layer, idx) => (
              <span key={layer} style={styles.layerPill}>
                {idx + 1}. {layer}
              </span>
            ))}
          </div>
        </div>

        <div
          style={{
            ...styles.statusBox,
            borderColor: health.loading ? '#cbd5e1' : isHealthy ? '#86efac' : '#fca5a5',
            backgroundColor: health.loading ? '#f8fafc' : isHealthy ? '#f0fdf4' : '#fef2f2',
          }}
        >
          <span
            style={{
              ...styles.dot,
              backgroundColor: health.loading ? '#94a3b8' : isHealthy ? '#16a34a' : '#dc2626',
            }}
          />
          <strong style={styles.statusText}>{statusText}</strong>
        </div>

        {health.error && <p style={styles.errorText}>{health.error}</p>}

        <footer style={styles.footer}>
          API Endpoint: <code>{API_URL}/api/health</code>
        </footer>
      </section>
    </main>
  );
}

const styles = {
  page: {
    minHeight: '100vh',
    margin: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f1f5f9',
    fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    color: '#0f172a',
    padding: '1rem',
  },
  card: {
    width: '100%',
    maxWidth: '520px',
    backgroundColor: '#ffffff',
    borderRadius: '12px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 4px 20px rgba(15, 23, 42, 0.06)',
    padding: '1.75rem',
  },
  header: {
    marginBottom: '1.25rem',
  },
  tag: {
    display: 'inline-block',
    fontSize: '0.75rem',
    fontWeight: 600,
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    color: '#0369a1',
    backgroundColor: '#e0f2fe',
    padding: '0.25rem 0.6rem',
    borderRadius: '999px',
    marginBottom: '0.5rem',
  },
  title: {
    margin: '0 0 0.25rem 0',
    fontSize: '1.375rem',
    fontWeight: 700,
  },
  subtitle: {
    margin: 0,
    fontSize: '0.9rem',
    color: '#475569',
  },
  layersBox: {
    marginBottom: '1.25rem',
    padding: '0.9rem',
    backgroundColor: '#f8fafc',
    borderRadius: '8px',
    border: '1px solid #e2e8f0',
  },
  sectionLabel: {
    display: 'block',
    fontSize: '0.75rem',
    fontWeight: 600,
    color: '#64748b',
    marginBottom: '0.5rem',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
  },
  layerRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '0.4rem',
  },
  layerPill: {
    fontSize: '0.8rem',
    fontWeight: 500,
    padding: '0.25rem 0.55rem',
    borderRadius: '6px',
    backgroundColor: '#ffffff',
    border: '1px solid #cbd5e1',
    color: '#1e293b',
  },
  statusBox: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.65rem',
    padding: '0.9rem 1rem',
    borderRadius: '8px',
    border: '1px solid',
  },
  dot: {
    width: '10px',
    height: '10px',
    borderRadius: '50%',
    flexShrink: 0,
  },
  statusText: {
    fontSize: '0.95rem',
  },
  errorText: {
    margin: '0.6rem 0 0 0',
    fontSize: '0.825rem',
    color: '#dc2626',
  },
  footer: {
    marginTop: '1.25rem',
    paddingTop: '0.85rem',
    borderTop: '1px solid #f1f5f9',
    fontSize: '0.8rem',
    color: '#64748b',
  },
};