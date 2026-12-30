import { useCallback, useEffect, useRef, useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiError, getMe, logout, setUnauthorizedHandler } from './lib/api';
import { queryClient } from './lib/queryClient';
import { getPathname, navigate } from './lib/router';
import { LoginPage } from './components/LoginPage';
import { BoardPage } from './components/BoardPage';

type AuthState = 'checking' | 'authenticated' | 'unauthenticated' | 'error';

function AppInner() {
  const [path, setPath] = useState(getPathname());
  const [auth, setAuth] = useState<AuthState>('checking');
  const [username, setUsername] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const authEpochRef = useRef(0);
  const logoutInFlightRef = useRef(false);

  useEffect(() => {
    const sync = () => setPath(getPathname());
    window.addEventListener('popstate', sync);
    window.addEventListener('app:navigate', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('app:navigate', sync);
    };
  }, []);

  useEffect(() => {
    return () => {
      authEpochRef.current += 1;
    };
  }, []);

  const checkAuth = useCallback(async () => {
    const epoch = ++authEpochRef.current;
    setAuth('checking');
    setAuthError(null);
    try {
      const me = await getMe();
      if (authEpochRef.current !== epoch) return;
      setUsername(me.username);
      setAuth('authenticated');
      if (getPathname() === '/login') navigate('/', true);
    } catch (err) {
      if (authEpochRef.current !== epoch) return;
      if (err instanceof ApiError && err.status === 401) {
        queryClient.clear();
        setUsername('');
        setAuth('unauthenticated');
        navigate('/login', true);
      } else {
        setAuthError(err instanceof ApiError ? err.message : 'Gagal memeriksa sesi. Coba lagi.');
        setAuth('error');
      }
    }
  }, []);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      authEpochRef.current += 1;
      queryClient.clear();
      setUsername('');
      setLogoutError(null);
      setAuth('unauthenticated');
      navigate('/login', true);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    if (path === '/login' && auth === 'authenticated') {
      navigate('/', true);
    }
  }, [path, auth]);

  function handleLoggedIn(nextUsername: string) {
    authEpochRef.current += 1;
    queryClient.clear();
    setLogoutError(null);
    setUsername(nextUsername);
    setAuth('authenticated');
    setAuthError(null);
    navigate('/', true);
  }

  async function handleLogout() {
    if (logoutInFlightRef.current) return;
    logoutInFlightRef.current = true;
    setLoggingOut(true);
    const epoch = ++authEpochRef.current;
    setLogoutError(null);
    try {
      await logout();
    } catch (err) {
      logoutInFlightRef.current = false;
      if (authEpochRef.current !== epoch) {
        setLoggingOut(false);
        return;
      }
      setLoggingOut(false);
      if (err instanceof ApiError && err.status === 401) {
        queryClient.clear();
        setUsername('');
        setAuth('unauthenticated');
        navigate('/login', true);
        return;
      }
      const detail = err instanceof ApiError && err.message ? err.message : 'Coba lagi.';
      setLogoutError(`Gagal keluar. Sesi server belum diputus. ${detail}`);
      return;
    }
    logoutInFlightRef.current = false;
    if (authEpochRef.current !== epoch) {
      setLoggingOut(false);
      return;
    }
    setLoggingOut(false);
    queryClient.clear();
    setUsername('');
    setAuth('unauthenticated');
    navigate('/login', true);
  }

  if (path === '/login') {
    return <LoginPage onLoggedIn={handleLoggedIn} />;
  }

  if (auth === 'checking') {
    return (
      <div className="login-screen" aria-busy="true">
        <div className="login-card" role="status">
          Memeriksa sesi...
        </div>
      </div>
    );
  }

  if (auth === 'error') {
    return (
      <div className="login-screen">
        <div className="login-card">
          <div className="banner banner-danger" role="alert">
            <p>{authError ?? 'Gagal memeriksa sesi. Coba lagi.'}</p>
            <button type="button" className="btn-secondary" onClick={() => void checkAuth()}>
              Coba Lagi
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (auth !== 'authenticated') {
    return (
      <div className="login-screen" aria-busy="true">
        <div className="login-card" role="status">
          Mengarahkan ke halaman masuk...
        </div>
      </div>
    );
  }

  return <BoardPage key={username} onLogout={handleLogout} logoutError={logoutError} loggingOut={loggingOut} />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AppInner />
    </QueryClientProvider>
  );
}
