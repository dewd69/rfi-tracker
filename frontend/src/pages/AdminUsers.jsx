import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { apiFetch } from '../api.js';
import { useAuth } from '../auth.jsx';
import Banner from '../components/Banner.jsx';

const ROLE_OPTIONS = [
  { value: 'contractor', label: 'Contractor' },
  { value: 'engineer', label: 'Engineer' },
  { value: 'pm', label: 'Project Manager (PM)' },
  { value: 'admin', label: 'Admin' },
];

export default function AdminUsers() {
  const { user: currentUser } = useAuth();

  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [error, setError] = useState(null);
  const [toast, setToast] = useState(null);

  // Add user form state
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('engineer');

  // Per-row password reset state
  const [resetTarget, setResetTarget] = useState(null);
  const [newPassword, setNewPassword] = useState('');

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch('/api/admin/users');
      setUsers(data.users || []);
    } catch (err) {
      setError(err.message || 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (currentUser?.role === 'admin') {
      loadUsers();
    }
  }, [currentUser, loadUsers]);

  if (currentUser?.role !== 'admin') {
    return <Navigate to="/rfis" replace />;
  }

  const handleAddUser = async (e) => {
    e.preventDefault();
    setError(null);
    setToast(null);
    setBusy(true);

    try {
      const res = await apiFetch('/api/admin/users', {
        method: 'POST',
        body: {
          name: name.trim(),
          email: email.trim(),
          password,
          role,
        },
      });
      setName('');
      setEmail('');
      setPassword('');
      setRole('engineer');
      setToast(`Created user ${res.user.name} (${res.user.email})`);
      await loadUsers();
    } catch (err) {
      setError(err.message || 'Failed to create user');
    } finally {
      setBusy(false);
    }
  };

  const handleRoleChange = async (targetUser, nextRole) => {
    if (nextRole === targetUser.role) return;
    setError(null);
    setToast(null);
    setBusy(true);

    try {
      await apiFetch(`/api/admin/users/${targetUser.id}`, {
        method: 'PATCH',
        body: { role: nextRole },
      });
      setToast(`Updated role for ${targetUser.name} to ${nextRole}`);
      await loadUsers();
    } catch (err) {
      setError(err.message || 'Failed to update role');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleActive = async (targetUser) => {
    setError(null);
    setToast(null);
    setBusy(true);

    const nextActive = !targetUser.is_active;
    try {
      await apiFetch(`/api/admin/users/${targetUser.id}`, {
        method: 'PATCH',
        body: { is_active: nextActive },
      });
      setToast(
        `${nextActive ? 'Activated' : 'Deactivated'} user ${targetUser.name} (${targetUser.email})`
      );
      await loadUsers();
    } catch (err) {
      setError(err.message || 'Failed to update account status');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmPasswordReset = async (e) => {
    e.preventDefault();
    if (!resetTarget) return;

    setError(null);
    setToast(null);
    setBusy(true);

    try {
      await apiFetch(`/api/admin/users/${resetTarget.id}`, {
        method: 'PATCH',
        body: { newPassword },
      });
      setToast(`Password reset for ${resetTarget.name} (${resetTarget.email})`);
      setResetTarget(null);
      setNewPassword('');
    } catch (err) {
      setError(err.message || 'Failed to reset password');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">User Management</h1>
          <p className="page-subtitle">
            Create user accounts, manage roles, reset passwords, or revoke active access
          </p>
        </div>
      </div>

      {toast && (
        <Banner
          type="success"
          message={toast}
          onDismiss={() => setToast(null)}
        />
      )}

      {error && (
        <Banner
          type="error"
          title="User Management Error"
          message={error}
          onDismiss={() => setError(null)}
        />
      )}

      {/* Add User Form */}
      <section className="card">
        <h2 className="section-title">Add User</h2>
        <form onSubmit={handleAddUser}>
          <div className="form-grid">
            <div className="form-group">
              <label htmlFor="newUserName" className="form-label">
                Full Name
              </label>
              <input
                id="newUserName"
                type="text"
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Rajesh Verma"
                disabled={busy}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="newUserEmail" className="form-label">
                Email Address
              </label>
              <input
                id="newUserEmail"
                type="email"
                className="input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="rajesh@demo.com"
                disabled={busy}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="newUserPassword" className="form-label">
                Initial Password
              </label>
              <input
                id="newUserPassword"
                type="password"
                className="input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                minLength={8}
                disabled={busy}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="newUserRole" className="form-label">
                Role
              </label>
              <select
                id="newUserRole"
                className="select"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                disabled={busy}
              >
                {ROLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving...' : 'Add user'}
            </button>
          </div>
        </form>
      </section>

      {/* Reset Password Inline Box */}
      {resetTarget && (
        <section className="card action-panel">
          <h2 className="section-title">
            Reset Password for {resetTarget.name} (<span className="mono">{resetTarget.email}</span>)
          </h2>
          <form onSubmit={handleConfirmPasswordReset}>
            <div className="form-group" style={{ maxWidth: '380px' }}>
              <label htmlFor="resetPasswordInput" className="form-label">
                New Password (minimum 8 characters)
              </label>
              <input
                id="resetPasswordInput"
                type="password"
                className="input"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Enter new password"
                minLength={8}
                disabled={busy}
                required
              />
            </div>
            <div className="form-actions">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={busy || newPassword.length < 8}
              >
                {busy ? 'Updating...' : 'Save new password'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => {
                  setResetTarget(null);
                  setNewPassword('');
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Users Table */}
      <section className="card">
        <h2 className="section-title">Project Users ({users.length})</h2>

        {loading ? (
          <div className="empty-state">Loading users...</div>
        ) : users.length === 0 ? (
          <div className="empty-state">No users found.</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const isSelf = u.id === currentUser.id;
                  return (
                    <tr key={u.id}>
                      <td>
                        <strong>{u.name}</strong>
                        {isSelf && (
                          <span
                            style={{
                              marginLeft: '0.45rem',
                              fontSize: '0.74rem',
                              color: '#0284c7',
                              fontWeight: 700,
                            }}
                          >
                            (You)
                          </span>
                        )}
                      </td>
                      <td className="mono" style={{ fontSize: '0.84rem' }}>
                        {u.email}
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <span className="badge badge-scheduled" style={{ textTransform: 'uppercase' }}>
                            {u.role}
                          </span>
                          <select
                            className="select"
                            style={{ width: 'auto', padding: '0.28rem 0.5rem', fontSize: '0.82rem' }}
                            aria-label={`Change role for ${u.name}`}
                            value={u.role}
                            disabled={busy || isSelf}
                            onChange={(e) => handleRoleChange(u, e.target.value)}
                          >
                            {ROLE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.value}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>
                      <td>
                        {u.is_active ? (
                          <span className="badge badge-approved">Active</span>
                        ) : (
                          <span className="badge badge-rejected">Inactive</span>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className={`btn btn-sm ${u.is_active ? 'btn-danger' : 'btn-success'}`}
                            disabled={busy || isSelf}
                            onClick={() => handleToggleActive(u)}
                          >
                            {u.is_active ? 'Deactivate' : 'Activate'}
                          </button>

                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={busy}
                            onClick={() => {
                              setResetTarget(u);
                              setNewPassword('');
                            }}
                          >
                            Reset password
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}