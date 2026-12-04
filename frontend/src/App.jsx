import { useEffect, useState } from 'react';
import {
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
  useNavigate,
} from 'react-router-dom';
import { API_BASE_URL } from './api.js';
import { useAuth } from './auth.jsx';
import Login from './pages/Login.jsx';
import RfiList from './pages/RfiList.jsx';
import RfiNew from './pages/RfiNew.jsx';
import RfiDetail from './pages/RfiDetail.jsx';

function ApiHealthFooter() {
  const [apiOk, setApiOk] = useState(null);

  useEffect(() => {
    const controller = new AbortController();

    async function check() {
      try {
        const res = await fetch(`${API_BASE_URL}/api/health`, {
          signal: controller.signal,
        });
        const data = await res.json();
        setApiOk(res.ok && data?.status === 'ok' && Boolean(data?.db));
      } catch (err) {
        if (err.name !== 'AbortError') {
          setApiOk(false);
        }
      }
    }

    check();
    const timer = setInterval(check, 30000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, []);

  const dotClass = apiOk === null ? '' : apiOk ? 'ok' : 'down';
  const label = apiOk === null ? 'API: Checking...' : apiOk ? 'API: OK' : 'API: Offline';

  return (
    <footer className="footer">
      <div className="footer-inner">
        <span>Road Layer QA/QC — RFI Progress Tracker</span>
        <span className="health-indicator">
          <span className={`health-dot ${dotClass}`} />
          {label}
        </span>
      </div>
    </footer>
  );
}

function ProtectedLayout() {
  const { user, token, logout } = useAuth();
  const navigate = useNavigate();

  if (!token || !user) {
    return <Navigate to="/login" replace />;
  }

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="topbar-left">
            <NavLink to="/rfis" className="brand">
              <span className="brand-mark">QA/QC</span>
              <span>RFI Tracker</span>
            </NavLink>

            <nav className="nav-links">
              {user.role === 'contractor' && (
                <>
                  <NavLink
                    to="/rfis"
                    end
                    className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                  >
                    My RFIs
                  </NavLink>
                  <NavLink
                    to="/rfis/new"
                    className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                  >
                    New RFI
                  </NavLink>
                </>
              )}

              {user.role === 'engineer' && (
                <NavLink
                  to="/rfis"
                  className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                >
                  RFIs
                </NavLink>
              )}

              {(user.role === 'pm' || user.role === 'admin') && (
                <>
                  <NavLink
                    to="/rfis"
                    className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                  >
                    RFIs
                  </NavLink>
                  <NavLink
                    to="/dashboard"
                    className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                  >
                    Dashboard
                  </NavLink>
                </>
              )}
            </nav>
          </div>

          <div className="topbar-right">
            <div className="user-chip">
              <span>{user.name}</span>
              <span className="role-pill">{user.role}</span>
            </div>
            <button type="button" className="btn btn-ghost-dark" onClick={handleLogout}>
              Logout
            </button>
          </div>
        </div>
      </header>

      <main className="main-container">
        <Outlet />
      </main>

      <ApiHealthFooter />
    </div>
  );
}

function DashboardPlaceholder() {
  return (
    <section className="card">
      <h1 className="page-title">Progress & Analytics Dashboard</h1>
      <p className="page-subtitle">Coming next — layer strip map, plan vs. actual curves, and bottleneck alerts.</p>
    </section>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<ProtectedLayout />}>
        <Route path="/rfis" element={<RfiList />} />
        <Route path="/rfis/new" element={<RfiNew />} />
        <Route path="/rfis/:id" element={<RfiDetail />} />
        <Route path="/dashboard" element={<DashboardPlaceholder />} />
      </Route>
      <Route path="*" element={<Navigate to="/rfis" replace />} />
    </Routes>
  );
}