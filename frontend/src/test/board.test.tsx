import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { queryClient } from '../lib/queryClient';
import type { Task } from '../lib/types';
import { countsOf, jsonResponse, mockFetch, noContentResponse, requestBody, setPath, task } from './helpers';

function seedTasks(): Task[] {
  return [
    task({ id: 1, title: 'Susun rencana', description: 'Rapat mingguan', status: 'belum', priority: 'tinggi', due_date: '2026-12-31', position: 1 }),
    task({ id: 2, title: 'Cek migrasi', status: 'belum', priority: 'rendah', due_date: null, position: 2 }),
    task({ id: 3, title: 'Tinjau desain', status: 'berjalan', priority: 'sedang', due_date: '2027-01-05', position: 1 }),
    task({ id: 4, title: 'Kirim laporan', status: 'selesai', priority: 'tinggi', due_date: '2027-01-02', position: 1 }),
  ];
}

function workspacesResponse(tasks: Task[]) {
  return jsonResponse({
    items: [
      { id: 1, name: 'Pribadi', task_count: tasks.length },
      { id: 2, name: 'Pekerjaan', task_count: 0 },
    ],
  });
}

function authAndTasks(getTasks: () => Task[]) {
  return mockFetch((url, init) => {
    if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
    if (url === '/api/workspaces') return workspacesResponse(getTasks());
    if (url.startsWith('/api/tasks?') && (!init?.method || init.method === 'GET')) {
      const tasks = getTasks();
      return jsonResponse({ items: tasks, counts: countsOf(tasks) });
    }
    return jsonResponse({ error: 'not found' }, 404);
  });
}

describe('papan dan CRUD tugas', () => {
  beforeEach(() => {
    queryClient.clear();
    setPath('/');
  });

  it('merender 3 kolom dengan hitungan benar tanpa drag-and-drop', async () => {
    const tasks = seedTasks();
    authAndTasks(() => tasks);

    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Pribadi' })).toBeInTheDocument();
    expect(await screen.findByText('Susun rencana')).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: 'Belum' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Berjalan' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Selesai' })).toBeInTheDocument();
    expect(screen.getByTestId('count-belum')).toHaveTextContent('2');
    expect(screen.getByTestId('count-berjalan')).toHaveTextContent('1');
    expect(screen.getByTestId('count-selesai')).toHaveTextContent('1');

    expect(await screen.findByText('Susun rencana')).toBeInTheDocument();
    expect(screen.getByText('Tanpa tanggal')).toBeInTheDocument();
    expect(screen.getAllByText('Tinggi').length).toBeGreaterThan(0);
    expect(document.querySelector('[draggable]')).toBeNull();
  });

  it('menambah tugas via POST /api/tasks', async () => {
    const user = userEvent.setup();
    const tasks = seedTasks();
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return workspacesResponse(tasks);
      if (url.startsWith('/api/tasks?') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({ items: tasks, counts: countsOf(tasks) });
      }
      if (url === '/api/tasks' && init?.method === 'POST') {
        const body = requestBody(init);
        const created = task({
          id: 10,
          workspace_id: Number(body.workspace_id),
          title: String(body.title),
          description: String(body.description),
          status: body.status as Task['status'],
          priority: body.priority as Task['priority'],
          due_date: (body.due_date as string | null) ?? null,
          position: 9,
        });
        tasks.push(created);
        return jsonResponse({ item: created }, 201);
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByText('Susun rencana');

    await user.click(screen.getByRole('button', { name: 'Tambah Tugas' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Judul tugas'), 'Tugas baru');
    await user.type(screen.getByLabelText(/Deskripsi/), 'Detail singkat');
    await user.selectOptions(screen.getByLabelText('Status'), 'berjalan');
    await user.selectOptions(screen.getByLabelText('Prioritas'), 'tinggi');
    await user.type(screen.getByLabelText('Tanggal target'), '2027-01-10');
    await user.click(screen.getByRole('button', { name: 'Simpan Tugas' }));

    expect(await screen.findByText('Tugas baru')).toBeInTheDocument();
    const postCall = fetchMock.mock.calls.find(
      ([url, init]) => String(url) === '/api/tasks' && init?.method === 'POST'
    );
    expect(postCall).toBeTruthy();
    expect(requestBody(postCall?.[1])).toEqual({
      workspace_id: 1,
      title: 'Tugas baru',
      description: 'Detail singkat',
      status: 'berjalan',
      priority: 'tinggi',
      due_date: '2027-01-10',
    });
  });

  it('fokus awal modal jatuh ke input Judul tugas', async () => {
    const user = userEvent.setup();
    authAndTasks(() => []);

    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    await user.click(screen.getByRole('button', { name: 'Tambah Tugas' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Judul tugas')).toHaveFocus());
  });

  it('fokus awal bottom sheet mobile jatuh ke input Judul tugas', async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) =>
      ({
        matches: true,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      }) as MediaQueryList) as typeof window.matchMedia;
    try {
      const user = userEvent.setup();
      authAndTasks(() => []);

      render(<App />);
      await screen.findByRole('heading', { name: 'Pribadi' });
      await user.click(screen.getByRole('button', { name: '+ Tambah' }));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByLabelText('Judul tugas')).toHaveFocus());
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('mengubah tugas dan memindah kolom lewat kontrol status (PATCH)', async () => {
    const user = userEvent.setup();
    const tasks = seedTasks();
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return workspacesResponse(tasks);
      if (url.startsWith('/api/tasks?') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({ items: tasks, counts: countsOf(tasks) });
      }
      const patchMatch = url.match(/^\/api\/tasks\/(\d+)$/);
      if (patchMatch && init?.method === 'PATCH') {
        const id = Number(patchMatch[1]);
        const body = requestBody(init);
        const target = tasks.find((item) => item.id === id);
        if (!target) return jsonResponse({ error: 'not found' }, 404);
        Object.assign(target, body);
        return jsonResponse({ item: target });
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByText('Susun rencana');

    await user.selectOptions(screen.getByLabelText('Pindah status untuk Susun rencana'), 'selesai');
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) => String(url) === '/api/tasks/1' && init?.method === 'PATCH'
      );
      expect(call).toBeTruthy();
      expect(requestBody(call?.[1])).toEqual({ status: 'selesai' });
    });

    await waitFor(() => {
      const selesai = screen.getByRole('region', { name: 'Selesai' });
      expect(within(selesai).getByText('Susun rencana')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Ubah Susun rencana' }));
    expect(await screen.findByRole('heading', { name: 'Ubah Tugas' })).toBeInTheDocument();
    const titleInput = screen.getByLabelText('Judul tugas');
    await user.clear(titleInput);
    await user.type(titleInput, 'Susun rencana baru');
    await user.click(screen.getByRole('button', { name: 'Simpan Tugas' }));

    await waitFor(() => {
      const calls = fetchMock.mock.calls.filter(
        ([url, init]) => String(url) === '/api/tasks/1' && init?.method === 'PATCH'
      );
      expect(calls.length).toBeGreaterThanOrEqual(2);
      expect(requestBody(calls[calls.length - 1]?.[1])).toMatchObject({
        title: 'Susun rencana baru',
        description: 'Rapat mingguan',
        status: 'selesai',
        priority: 'tinggi',
        due_date: '2026-12-31',
      });
    });
    expect(await screen.findByText('Susun rencana baru')).toBeInTheDocument();
  });

  it('menghapus tugas via DELETE setelah konfirmasi', async () => {
    const user = userEvent.setup();
    const tasks = seedTasks();
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return workspacesResponse(tasks);
      if (url.startsWith('/api/tasks?') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({ items: tasks, counts: countsOf(tasks) });
      }
      if (url === '/api/tasks/2' && init?.method === 'DELETE') {
        const index = tasks.findIndex((item) => item.id === 2);
        if (index >= 0) tasks.splice(index, 1);
        return noContentResponse();
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByText('Cek migrasi');

    await user.click(screen.getByRole('button', { name: 'Hapus Cek migrasi' }));
    expect(await screen.findByRole('heading', { name: 'Hapus Tugas?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ya, Hapus' }));

    await waitFor(() => expect(screen.queryByText('Cek migrasi')).not.toBeInTheDocument());
    const deleteCall = fetchMock.mock.calls.find(
      ([url, init]) => String(url) === '/api/tasks/2' && init?.method === 'DELETE'
    );
    expect(deleteCall).toBeTruthy();
  });

  it('DELETE 404 menyegarkan daftar dan menampilkan pesan', async () => {
    const user = userEvent.setup();
    const tasks = seedTasks();
    let getCount = 0;
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return workspacesResponse(tasks);
      if (url.startsWith('/api/tasks?') && (!init?.method || init.method === 'GET')) {
        getCount += 1;
        return jsonResponse({ items: tasks, counts: countsOf(tasks) });
      }
      if (url === '/api/tasks/2' && init?.method === 'DELETE') {
        return jsonResponse({ error: 'not found' }, 404);
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByText('Cek migrasi');
    const before = getCount;

    await user.click(screen.getByRole('button', { name: 'Hapus Cek migrasi' }));
    await user.click(await screen.findByRole('button', { name: 'Ya, Hapus' }));

    expect(await screen.findByText('Tugas sudah tidak ada. Daftar telah disegarkan.')).toBeInTheDocument();
    await waitFor(() => expect(getCount).toBeGreaterThan(before));
    expect(fetchMock).toHaveBeenCalled();
  });

  it('PATCH 404 menyegarkan daftar dan menampilkan pesan', async () => {
    const user = userEvent.setup();
    const tasks = seedTasks();
    let getCount = 0;
    mockFetch((url, init) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return workspacesResponse(tasks);
      if (url.startsWith('/api/tasks?') && (!init?.method || init.method === 'GET')) {
        getCount += 1;
        return jsonResponse({ items: tasks, counts: countsOf(tasks) });
      }
      if (url === '/api/tasks/1' && init?.method === 'PATCH') {
        return jsonResponse({ error: 'not found' }, 404);
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByText('Susun rencana');
    const before = getCount;

    await user.selectOptions(screen.getByLabelText('Pindah status untuk Susun rencana'), 'berjalan');
    expect(await screen.findByText('Tugas sudah tidak ada. Daftar telah disegarkan.')).toBeInTheDocument();
    await waitFor(() => expect(getCount).toBeGreaterThan(before));
  });
});
