import { useCallback, useEffect } from 'react';
import { Provider, useDispatch, useSelector } from 'react-redux';
import api, { errorMessage } from './api/client.js';
import { AuthScreen } from './features/auth/AuthScreen.jsx';
import { Portal } from './features/shell/Portal.jsx';
import { AppErrorBoundary } from './components/AppErrorBoundary.jsx';
import { ConfirmationHost, Notice } from './components/ui.jsx';
import {
  sessionEnded,
  sessionFailed,
  sessionLoaded,
} from './store/authSlice.js';
import { store } from './store/index.js';

function AppContent() {
  const dispatch = useDispatch();
  const { user, status, error } = useSelector((state) => state.auth);

  const loadSession = useCallback(
    (signal) =>
      api
        .get('/auth/me', { signal })
        .then(({ data }) => {
          if (!signal?.aborted) {
            dispatch(sessionLoaded(data));
          }
        })
        .catch((failure) => {
          if (signal?.aborted) return;
          if (failure.response?.status === 401) dispatch(sessionEnded());
          else dispatch(sessionFailed(errorMessage(failure)));
        }),
    [dispatch],
  );

  useEffect(() => {
    const controller = new AbortController();
    const clear = () => dispatch(sessionEnded());
    window.addEventListener('portal:session-ended', clear);
    void loadSession(controller.signal);
    return () => {
      controller.abort();
      window.removeEventListener('portal:session-ended', clear);
    };
  }, [dispatch, loadSession]);

  async function signOut() {
    try {
      await api.post('/auth/logout', null, { skipRefresh: true });
      dispatch(sessionEnded());
    } catch (failure) {
      dispatch(sessionFailed(errorMessage(failure)));
    }
  }

  if (status === 'checking')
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
          onUser={(value) => dispatch(sessionLoaded(value))}
          onSignOut={signOut}
        />
      ) : (
        <AppErrorBoundary>
          <Portal user={user} onSignOut={signOut} loadSession={loadSession} />
        </AppErrorBoundary>
      )}
    </>
  );
}

function App() {
  return (
    <Provider store={store}>
      <AppContent />
    </Provider>
  );
}

export default App;
