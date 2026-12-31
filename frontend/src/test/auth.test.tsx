import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { queryClient } from '../lib/queryClient';
import { defaultColumns, jsonResponse, mockFetch, noContentResponse, requestBody, setPath } from './helpers';

describe('alur autentikasi', () => {
  beforeEach(() => {
    queryClient.clear();
    setPath('/login');
  });

  it('login sukses mengarahkan ke papan /', async () => {
    const user = userEvent.setup();
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/auth/me') return jsonResponse({ error: 'unauthorized' }, 401);
      if (url === '/api/auth/login' && init?.method === 'POST') {
        return jsonResponse({ authenticated: true, username: 'demo' });
      }
      if (url === '/api/workspaces') return jsonResponse({ items: [{ id: 1, name: 'Pribadi', task_count: 0 }] });
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) return jsonResponse({ items: [], counts: { semua: 0, tinggi: 0, sedang: 0, rendah: 0 } });
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Kanban Pribadi' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Username'), 'demo');
    await user.type(screen.getByLabelText('Password'), 'rahasia-dummy');
    await user.click(screen.getByRole('button', { name: 'Masuk' }));

    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(await screen.findByRole('heading', { name: 'Pribadi' })).toBeInTheDocument();

    const loginCall = fetchMock.mock.calls.find(([url]) => String(url) === '/api/auth/login');
    expect(loginCall).toBeTruthy();
    expect(loginCall?.[1]?.method).toBe('POST');
    expect(loginCall?.[1]?.credentials).toBe('same-origin');
    expect(requestBody(loginCall?.[1])).toEqual({ username: 'demo', password: 'rahasia-dummy' });
  });

  it('login gagal 401 dan 429 menampilkan role alert', async () => {
    const user = userEvent.setup();
    let loginStatus = 401;
    mockFetch((url, init) => {
      if (url === '/api/auth/me') return jsonResponse({ error: 'unauthorized' }, 401);
      if (url === '/api/auth/login' && init?.method === 'POST') {
        return jsonResponse({ error: 'gagal' }, loginStatus);
      }
      if (url === '/api/workspaces') return jsonResponse({ items: [{ id: 1, name: 'Pribadi', task_count: 0 }] });
      return jsonResponse({ items: [], counts: { semua: 0, tinggi: 0, sedang: 0, rendah: 0 } });
    });

    render(<App />);
    await screen.findByRole('heading', { name: 'Kanban Pribadi' });
    await user.type(screen.getByLabelText('Username'), 'demo');
    await user.type(screen.getByLabelText('Password'), 'salah');
    await user.click(screen.getByRole('button', { name: 'Masuk' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Username atau password salah.');
    expect(window.location.pathname).toBe('/login');

    loginStatus = 429;
    await user.click(screen.getByRole('button', { name: 'Masuk' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Terlalu banyak percobaan');
  });

  it('login kosong menampilkan validasi tanpa memanggil API', async () => {
    const user = userEvent.setup();
    const fetchMock = mockFetch((url) => {
      if (url === '/api/auth/me') return jsonResponse({ error: 'unauthorized' }, 401);
      if (url === '/api/workspaces') return jsonResponse({ items: [{ id: 1, name: 'Pribadi', task_count: 0 }] });
      return jsonResponse({ items: [], counts: { semua: 0, tinggi: 0, sedang: 0, rendah: 0 } });
    });

    render(<App />);
    await screen.findByRole('heading', { name: 'Kanban Pribadi' });
    await user.click(screen.getByRole('button', { name: 'Masuk' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Username dan password wajib diisi.');
    expect(fetchMock.mock.calls.some(([url]) => String(url) === '/api/auth/login')).toBe(false);
  });

  it('401 dari /api/tasks membersihkan cache dan mengarahkan ke /login', async () => {
    setPath('/');
    mockFetch((url) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return jsonResponse({ items: [{ id: 1, name: 'Pribadi', task_count: 0 }] });
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) return jsonResponse({ error: 'unauthorized' }, 401);
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Kanban Pribadi' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/login');
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it('logout memanggil POST /api/auth/logout, membersihkan cache, dan kembali ke /login', async () => {
    setPath('/');
    const user = userEvent.setup();
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return jsonResponse({ items: [{ id: 1, name: 'Pribadi', task_count: 0 }] });
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) return jsonResponse({ items: [], counts: { semua: 0, tinggi: 0, sedang: 0, rendah: 0 } });
      if (url === '/api/auth/logout' && init?.method === 'POST') return noContentResponse();
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Pribadi' })).toBeInTheDocument();

    const logoutButtons = screen.getAllByRole('button', { name: 'Keluar' });
    await user.click(logoutButtons[0]);

    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    expect(await screen.findByRole('heading', { name: 'Kanban Pribadi' })).toBeInTheDocument();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    const logoutCall = fetchMock.mock.calls.find(([url]) => String(url) === '/api/auth/logout');
    expect(logoutCall?.[1]?.method).toBe('POST');
    expect(logoutCall?.[1]?.credentials).toBe('same-origin');
  });

  it('tombol Keluar disabled selama logout in-flight dan aktif lagi bila gagal', async () => {
    setPath('/');
    const user = userEvent.setup();
    let resolveLogout: (response: Response) => void = () => undefined;
    mockFetch((url, init) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return jsonResponse({ items: [{ id: 1, name: 'Pribadi', task_count: 0 }] });
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) return jsonResponse({ items: [], counts: { semua: 0, tinggi: 0, sedang: 0, rendah: 0 } });
      if (url === '/api/auth/logout' && init?.method === 'POST') {
        return new Promise<Response>((resolve) => {
          resolveLogout = resolve;
        });
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Pribadi' })).toBeInTheDocument();
    const logoutButtons = screen.getAllByRole('button', { name: 'Keluar' });
    await user.click(logoutButtons[0]);

    expect(logoutButtons[0]).toBeDisabled();
    expect(logoutButtons[1]).toBeDisabled();

    await act(async () => {
      resolveLogout(jsonResponse({ error: 'internal' }, 500));
      await Promise.resolve();
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('Sesi server belum diputus');
    expect(logoutButtons[0]).toBeEnabled();
    expect(logoutButtons[1]).toBeEnabled();
  });

  it('logout gagal 500 menampilkan alert dan tidak redirect ke /login', async () => {
    setPath('/');
    const user = userEvent.setup();
    mockFetch((url, init) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return jsonResponse({ items: [{ id: 1, name: 'Pribadi', task_count: 0 }] });
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) return jsonResponse({ items: [], counts: { semua: 0, tinggi: 0, sedang: 0, rendah: 0 } });
      if (url === '/api/auth/logout' && init?.method === 'POST') return jsonResponse({ error: 'internal' }, 500);
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Pribadi' })).toBeInTheDocument();
    const logoutButtons = screen.getAllByRole('button', { name: 'Keluar' });
    await user.click(logoutButtons[0]);

    expect(await screen.findByRole('alert')).toHaveTextContent('Sesi server belum diputus');
    expect(window.location.pathname).toBe('/');
    expect(screen.getByRole('heading', { name: 'Pribadi' })).toBeInTheDocument();
  });

  it('hasil getMe lama diabaikan setelah login berhasil', async () => {
    setPath('/login');
    const user = userEvent.setup();
    let resolveMe: (response: Response) => void = () => undefined;
    mockFetch((url, init) => {
      if (url === '/api/auth/me') {
        return new Promise<Response>((resolve) => {
          resolveMe = resolve;
        });
      }
      if (url === '/api/auth/login' && init?.method === 'POST') {
        return jsonResponse({ authenticated: true, username: 'demo' });
      }
      if (url === '/api/workspaces') return jsonResponse({ items: [{ id: 1, name: 'Pribadi', task_count: 0 }] });
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) return jsonResponse({ items: [], counts: { semua: 0, tinggi: 0, sedang: 0, rendah: 0 } });
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByRole('heading', { name: 'Kanban Pribadi' });
    await user.type(screen.getByLabelText('Username'), 'demo');
    await user.type(screen.getByLabelText('Password'), 'rahasia-dummy');
    await user.click(screen.getByRole('button', { name: 'Masuk' }));
    expect(await screen.findByRole('heading', { name: 'Pribadi' })).toBeInTheDocument();

    await act(async () => {
      resolveMe(jsonResponse({ error: 'unauthorized' }, 401));
      await Promise.resolve();
    });

    expect(window.location.pathname).toBe('/');
    expect(screen.getByRole('heading', { name: 'Pribadi' })).toBeInTheDocument();
    expect(screen.getAllByText('Belum ada tugas')).toHaveLength(3);
  });
});
