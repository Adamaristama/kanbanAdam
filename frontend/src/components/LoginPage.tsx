import { useState, type FormEvent } from 'react';
import { ApiError, login } from '../lib/api';
import { BrandMarkIcon, LockIcon } from './Icons';

interface LoginPageProps {
  onLoggedIn: (username: string) => void;
}

export function LoginPage({ onLoggedIn }: LoginPageProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = username.trim();
    if (!trimmed || !password) {
      setError('Username dan password wajib diisi.');
      return;
    }
    setError(null);
    setPending(true);
    try {
      const result = await login(trimmed, password);
      onLoggedIn(result.username);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal masuk. Coba lagi.');
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="login-screen" aria-labelledby="login-title">
      <div className="login-card">
        <div className="login-brand">
          <div className="login-mark" aria-hidden="true">
            <BrandMarkIcon size={25} />
          </div>
          <h1 className="login-title" id="login-title">
            Kanban Pribadi
          </h1>
          <p className="login-sub">Masuk untuk mengelola papan tugas pribadi Anda.</p>
        </div>

        <form className="login-form" onSubmit={handleSubmit} noValidate>
          <div className="field">
            <label htmlFor="login-username">Username</label>
            <input
              className="input"
              id="login-username"
              name="username"
              type="text"
              required
              autoComplete="username"
              placeholder="Masukkan username"
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              disabled={pending}
            />
          </div>
          <div className="field">
            <label htmlFor="login-password">Password</label>
            <input
              className="input"
              id="login-password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
              placeholder="Masukkan password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={pending}
            />
          </div>

          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}

          <button type="submit" className="btn-primary" disabled={pending}>
            {pending ? 'Memproses...' : 'Masuk'}
          </button>

          <p className="login-note">
            <LockIcon size={14} />
            <span>Akses satu pengguna. Kredensial dikelola di lingkungan server, bukan di perangkat ini.</span>
          </p>
        </form>
      </div>
    </section>
  );
}
