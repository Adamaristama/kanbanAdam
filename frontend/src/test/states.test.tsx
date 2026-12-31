import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { queryClient } from '../lib/queryClient';
import type { Task } from '../lib/types';
import { countsOf, defaultColumns, jsonResponse, mockFetch, setPath, task } from './helpers';

function setNavigatorOnline(value: boolean): void {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value });
}

describe('state wajib UI', () => {
  beforeEach(() => {
    queryClient.clear();
    setPath('/');
    setNavigatorOnline(true);
  });

  afterEach(() => {
    setNavigatorOnline(true);
  });

  it('menampilkan loading skeleton dengan aria-busy', async () => {
    mockFetch((url) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return jsonResponse({ items: [{ id: 1, name: 'Pribadi', task_count: 0 }] });
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) return new Promise<Response>(() => undefined);
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    const loading = await screen.findByTestId('board-loading');
    expect(loading).toHaveAttribute('aria-busy', 'true');
  });

  it('menampilkan error banner role alert dan tombol Coba Lagi', async () => {
    const user = userEvent.setup();
    let calls = 0;
    mockFetch((url) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return jsonResponse({ items: [{ id: 1, name: 'Pribadi', task_count: 0 }] });
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) {
        calls += 1;
        if (calls === 1) return jsonResponse({ error: 'internal' }, 500);
        return jsonResponse({ items: [], counts: { semua: 0, tinggi: 0, sedang: 0, rendah: 0 } });
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Terjadi kesalahan pada server');
    expect(alert).not.toHaveTextContent('stack');

    await user.click(screen.getByRole('button', { name: 'Coba Lagi' }));
    await waitFor(() => expect(calls).toBeGreaterThanOrEqual(2));
    expect(await screen.findAllByText('Belum ada tugas')).toHaveLength(3);
  });

  it('menampilkan empty state per kolom dan empty state filter aktif', async () => {
    const user = userEvent.setup();
    mockFetch((url) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return jsonResponse({ items: [{ id: 1, name: 'Pribadi', task_count: 0 }] });
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) return jsonResponse({ items: [], counts: { semua: 0, tinggi: 0, sedang: 0, rendah: 0 } });
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    expect(await screen.findAllByText('Belum ada tugas')).toHaveLength(3);

    const topbarFilters = screen.getByRole('group', { name: 'Filter prioritas' });
    await user.click(within(topbarFilters).getByRole('button', { name: /Tinggi/ }));

    expect(await screen.findByText('Tidak ada tugas yang cocok')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset pencarian & filter' }));
    expect(await screen.findAllByText('Belum ada tugas')).toHaveLength(3);
  });

  it('menampilkan banner offline dan menonaktifkan semua tombol mutasi', async () => {
    const user = userEvent.setup();
    const tasks: Task[] = [
      task({ id: 1, title: 'Tugas contoh', column_id: 1, column_name: 'Belum', column_is_done: false, priority: 'sedang' }),
    ];
    mockFetch((url) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') {
        return jsonResponse({ items: [{ id: 1, name: 'Pribadi', task_count: tasks.length, archived_count: 0 }] });
      }
      if (url.startsWith('/api/workspaces/') && url.endsWith('/labels')) return jsonResponse({ items: [] });
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) return jsonResponse({ items: tasks, counts: countsOf(tasks), archived_count: 0 });
      if (url === '/api/tasks/1') {
        return jsonResponse({ item: { ...tasks[0], checklist: [], attachments: [], activities: [] } });
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByText('Tugas contoh');

    await user.click(screen.getByRole('button', { name: 'Detail Tugas contoh' }));
    await screen.findByLabelText('Judul tugas');

    act(() => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event('offline'));
    });

    expect(await screen.findByText('Anda sedang offline. Perubahan tidak dapat dikirim.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Simpan Deskripsi' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Hapus Permanen' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Tutup detail kartu' }));

    expect(screen.getByRole('button', { name: 'Tambah Tugas' })).toBeDisabled();
    expect(screen.getByLabelText('Pindah kolom untuk Tugas contoh')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Naikkan urutan kartu' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Turunkan urutan kartu' })).toBeDisabled();
    for (const logoutButton of screen.getAllByRole('button', { name: 'Keluar' })) {
      expect(logoutButton).toBeDisabled();
    }
  });
});
