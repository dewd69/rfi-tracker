const rawApiUrl = import.meta.env.VITE_API_URL || 'http://localhost:4000';

export const API_BASE_URL =
  String(rawApiUrl)
    .replace(/\\/g, '')
    .trim()
    .replace(/\/+\$/, '') || 'http://localhost:4000';

export const TOKEN_STORAGE_KEY = 'rfi_tracker_token';
export const USER_STORAGE_KEY = 'rfi_tracker_user';

export function getStoredToken() {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function clearStoredAuth() {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(USER_STORAGE_KEY);
  window.dispatchEvent(new Event('auth:unauthorized'));
}

/**
 * Fetch wrapper that attaches Authorization Bearer token, parses JSON,
 * normalizes non-2xx errors into { message, code, status }, and handles 401 redirects.
 */
export async function apiFetch(path, { method = 'GET', body, headers = {}, signal } = {}) {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${API_BASE_URL}${cleanPath}`;

  const token = getStoredToken();
  const requestHeaders = {
    ...headers,
  };

  if (body !== undefined && !requestHeaders['Content-Type']) {
    requestHeaders['Content-Type'] = 'application/json';
  }

  if (token) {
    requestHeaders.Authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetch(url, {
      method,
      headers: requestHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (networkErr) {
    if (networkErr.name === 'AbortError') {
      throw networkErr;
    }
    const err = new Error(networkErr.message || 'Unable to reach server');
    err.code = 'NETWORK_ERROR';
    err.status = 0;
    throw err;
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const isLoginEndpoint = cleanPath === '/api/auth/login';
    if (response.status === 401 && !isLoginEndpoint) {
      clearStoredAuth();
      if (window.location.pathname !== '/login') {
        window.location.assign('/login?expired=1');
      }
    }

    const err = new Error(data?.error || `Request failed with status ${response.status}`);
    err.code = data?.code || 'ERROR';
    err.status = response.status;
    throw err;
  }

  return data;
}