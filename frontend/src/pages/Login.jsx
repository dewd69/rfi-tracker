import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import Banner from '../components/Banner.jsx';

const DEMO_ACCOUNTS = [
  { label: 'Contractor', email: 'contractor@demo.com' },
  { label: 'Engineer 1', email: 'eng1@demo.com' },
  { label: 'Engineer 2', email: 'eng2@demo.com' },
  { label: 'Project Manager', email: 'pm@demo.com' },
  { label: 'Admin', email: 'admin@demo.com' },
];

export default function Login() {
  const { user, token, login } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [sessionExpired, setSessionExpired] = useState(
    () => searchParams.get('expired') === '1'
  );

  if (token && user) {
    return <Navigate to="/rfis" replace />;
  }

  const dismissExpired = () => {
    setSessionExpired(false);
    if (searchParams.has('expired')) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('expired');
      setSearchParams(nextParams, { replace: true });
    }
  };

  const performLogin = async (loginEmail, loginPassword) => {
    setError(null);
    dismissExpired();
    setSubmitting(true);
    try {
      await login(loginEmail, loginPassword);
      navigate('/rfis', { replace: true });
    } catch (err) {
      setError(err.message || 'Login failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    performLogin(email, password);
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div style={{ marginBottom: '1.25rem' }}>
          <span className="brand-mark" style={{ display: 'inline-block', marginBottom: '0.5rem' }}>
            HIGHWAY QA/QC
          </span>
          <h1 className="page-title">Sign in to RFI Tracker</h1>
          <p className="page-subtitle">
            Layer-gated Request for Inspection & chainage progress system
          </p>
        </div>

        {sessionExpired && (
          <Banner
            type="warning"
            message="Session expired, please log in again"
            onDismiss={dismissExpired}
          />
        )}

        {error && (
          <Banner
            type="error"
            title="Authentication Failed"
            message={error}
            onDismiss={() => setError(null)}
          />
        )}

        <form onSubmit={handleSubmit}>
          <div className="form-group" style={{ marginBottom: '0.9rem' }}>
            <label htmlFor="email" className="form-label">
              Email
            </label>
            <input
              id="email"
              type="email"
              className="input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@demo.com"
              required
              disabled={submitting}
            />
          </div>

          <div className="form-group" style={{ marginBottom: '1.1rem' }}>
            <label htmlFor="password" className="form-label">
              Password
            </label>
            <input
              id="password"
              type="password"
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
              disabled={submitting}
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: '100%' }}
            disabled={submitting}
          >
            {submitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>

        <div className="demo-divider">One-click Demo Login</div>

        <div className="demo-grid">
          {DEMO_ACCOUNTS.map((acc) => (
            <button
              key={acc.email}
              type="button"
              className="demo-btn"
              disabled={submitting}
              onClick={() => {
                setEmail(acc.email);
                setPassword('password123');
                performLogin(acc.email, 'password123');
              }}
            >
              <span className="demo-btn-role">{acc.label}</span>
              <span className="demo-btn-email">{acc.email}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}