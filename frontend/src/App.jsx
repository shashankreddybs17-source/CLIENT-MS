import { useCallback, useEffect, useState } from 'react';
import api, { errorMessage } from './api/client.js';
import { AuthScreen } from './features/auth/AuthScreen.jsx';
import { Portal } from './features/shell/Portal.jsx';
import { ConfirmationHost, Notice } from './components/ui.jsx';

function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadSession = useCallback(
    (signal) =>
      api
        .get('/auth/me', { signal })
        .then(({ data }) => {
          if (!signal?.aborted) {
            setUser(data);
            setError('');
          }
        })
        .catch((failure) => {
          if (signal?.aborted) return;
          if (failure.response?.status === 401) setUser(null);
          else setError(errorMessage(failure));
        })
        .finally(() => {
          if (!signal?.aborted) setLoading(false);
        }),
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    const clear = () => setUser(null);
    window.addEventListener('portal:session-ended', clear);
    void loadSession(controller.signal);
    return () => {
      controller.abort();
      window.removeEventListener('portal:session-ended', clear);
    };
  }, [loadSession]);

  async function signOut() {
    try {
      await api.post('/auth/logout', null, { skipRefresh: true });
      setUser(null);
      setError('');
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  if (loading)
    return (
      <main
        className="grid min-h-dvh place-items-center text-muted"
        role="status"
      >
        Checking your session…
      </main>
    );

  return (
    <>
      <ConfirmationHost />
      {error && (
        <div className="fixed right-3 top-3 z-10 max-w-[min(90vw,480px)]">
          <Notice error={error} />
        </div>
      )}
      {!user || user.mustChangePassword ? (
        <AuthScreen
          key={user?.id ?? 'login'}
          changing={!!user}
          onUser={setUser}
          onSignOut={signOut}
        />
      ) : (
        <Portal user={user} onSignOut={signOut} loadSession={loadSession} />
      )}
    </>
  );
}

export default App;
