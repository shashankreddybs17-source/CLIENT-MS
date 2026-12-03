import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? '/api',
  withCredentials: true,
  headers: {
    'X-Portal-Request': '1',
  },
});

let refreshing;

function renewSession() {
  const refresh = () => api.post('/auth/refresh', null, { skipRefresh: true });
  const locks = globalThis.navigator?.locks;
  if (!locks) return refresh();
  return locks.request('client-management-session', async () => {
    try {
      await api.get('/auth/me', { skipRefresh: true });
    } catch (error) {
      if (error.response?.status !== 401) throw error;
      await refresh();
    }
  });
}

api.interceptors.response.use(undefined, async (error) => {
  const request = error.config;
  if (
    error.response?.status !== 401 ||
    !request ||
    request.skipRefresh ||
    request.retried ||
    request.signal?.aborted
  ) {
    throw error;
  }
  request.retried = true;
  refreshing ??= renewSession().finally(() => {
    refreshing = undefined;
  });
  try {
    await refreshing;
  } catch (refreshError) {
    if (refreshError.response?.status === 401)
      window.dispatchEvent(new Event('portal:session-ended'));
    throw refreshError;
  }
  return api(request);
});

export function errorMessage(error) {
  return (
    error.response?.data?.message ??
    'The server could not be reached. Try again.'
  );
}

export default api;
