import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { queryClient } from '../lib/queryClient';
import type { Task, TaskDetail } from '../lib/types';
import { countsOf, defaultColumns, jsonResponse, mockFetch, noContentResponse, requestBody, setPath, task } from './helpers';

function seedTasks(): Task[] {
  return [
    task({ id: 1, title: 'Susun rencana', description: 'Rapat mingguan', column_id: 1, column_name: 'Belum', column_is_done: false, priority: 'tinggi', due_date: '2026-12-31', position: 1 }),
    task({ id: 2, title: 'Cek migrasi', column_id: 1, column_name: 'Belum', column_is_done: false, priority: 'rendah', due_date: null, position: 2 }),
    task({ id: 3, title: 'Tinjau desain', column_id: 2, column_name: 'Berjalan', column_is_done: false, priority: 'sedang', due_date: '2027-01-05', position: 1 }),
    task({ id: 4, title: 'Kirim laporan', column_id: 3, column_name: 'Selesai', column_is_done: true, priority: 'tinggi', due_date: '2027-01-02', position: 1 }),
  ];
}

function detailOf(item: Task): TaskDetail {
  return { ...item, checklist: [], attachments: [], activities: [] };
}

function workspacesResponse(tasks: Task[]) {
  return jsonResponse({
    items: [
      { id: 1, name: 'Pribadi', task_count: tasks.length, archived_count: 0 },
      { id: 2, name: 'Pekerjaan', task_count: 0, archived_count: 0 },
    ],
  });
}

function authAndTasks(getTasks: () => Task[]) {
  return mockFetch((url, init) => {
    if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
    if (url === '/api/workspaces') return workspacesResponse(getTasks());
    if (url.startsWith('/api/workspaces/') && url.endsWith('/labels')) return jsonResponse({ items: [] });
    const columnsMatch = url.match(/^\/api\/workspaces\/(\d+)\/columns$/);
    if (columnsMatch && (!init?.method || init.method === 'GET')) return jsonResponse({ items: defaultColumns(Number(columnsMatch[1])) });
    if (url.startsWith('/api/tasks?') && (!init?.method || init.method === 'GET')) {
      const tasks = getTasks();
      return jsonResponse({ items: tasks, counts: countsOf(tasks), archived_count: 0 });
    }
    const detailMatch = url.match(/^\/api\/tasks\/(\d+)$/);
    if (detailMatch && (!init?.method || init.method === 'GET')) {
      const target = getTasks().find((item) => item.id === Number(detailMatch[1]));
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      return jsonResponse({ item: detailOf(target) });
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
    expect(screen.getByTestId('count-1')).toHaveTextContent('2');
    expect(screen.getByTestId('count-2')).toHaveTextContent('1');
    expect(screen.getByTestId('count-3')).toHaveTextContent('1');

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
      if (url.startsWith('/api/workspaces/') && url.endsWith('/labels')) return jsonResponse({ items: [] });
      const columnsMatch = url.match(/^\/api\/workspaces\/(\d+)\/columns$/);
      if (columnsMatch && (!init?.method || init.method === 'GET')) return jsonResponse({ items: defaultColumns(Number(columnsMatch[1])) });
      if (url.startsWith('/api/tasks?') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({ items: tasks, counts: countsOf(tasks), archived_count: 0 });
      }
      if (url === '/api/tasks' && init?.method === 'POST') {
        const body = requestBody(init);
        const columnId = Number(body.column_id);
        const created = task({
          id: 10,
          workspace_id: Number(body.workspace_id),
          title: String(body.title),
          description: String(body.description),
          column_id: columnId,
          column_name: columnId === 2 ? 'Berjalan' : columnId === 3 ? 'Selesai' : 'Belum',
          column_is_done: columnId === 3,
          priority: body.priority as Task['priority'],
          start_date: (body.start_date as string | null) ?? null,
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
    await user.selectOptions(screen.getByLabelText('Kolom'), '2');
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
      column_id: 2,
      priority: 'tinggi',
      start_date: null,
      due_date: '2027-01-10',
      label_ids: [],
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
      const nav = screen.getByRole('navigation', { name: 'Navigasi mobile' });
      await user.click(within(nav).getByRole('button', { name: 'Tambah' }));
      expect(await screen.findByRole('dialog')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByLabelText('Judul tugas')).toHaveFocus());
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('memindah kolom lewat select dan mengubah judul di panel detail (PATCH)', async () => {
    const user = userEvent.setup();
    const tasks = seedTasks();
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return workspacesResponse(tasks);
      if (url.startsWith('/api/workspaces/') && url.endsWith('/labels')) return jsonResponse({ items: [] });
      const columnsMatch = url.match(/^\/api\/workspaces\/(\d+)\/columns$/);
      if (columnsMatch && (!init?.method || init.method === 'GET')) return jsonResponse({ items: defaultColumns(Number(columnsMatch[1])) });
      if (url.startsWith('/api/tasks?') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({ items: tasks, counts: countsOf(tasks), archived_count: 0 });
      }
      const taskMatch = url.match(/^\/api\/tasks\/(\d+)$/);
      if (taskMatch && (!init?.method || init.method === 'GET')) {
        const target = tasks.find((item) => item.id === Number(taskMatch[1]));
        if (!target) return jsonResponse({ error: 'not found' }, 404);
        return jsonResponse({ item: detailOf(target) });
      }
      if (taskMatch && init?.method === 'PATCH') {
        const id = Number(taskMatch[1]);
        const body = requestBody(init);
        const target = tasks.find((item) => item.id === id);
        if (!target) return jsonResponse({ error: 'not found' }, 404);
        Object.assign(target, body);
        if (body.column_id !== undefined) {
          const columnId = Number(body.column_id);
          target.column_id = columnId;
          target.column_name = columnId === 2 ? 'Berjalan' : columnId === 3 ? 'Selesai' : 'Belum';
          target.column_is_done = columnId === 3;
        }
        return jsonResponse({ item: target });
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByText('Susun rencana');

    await user.selectOptions(screen.getByLabelText('Pindah kolom untuk Susun rencana'), '3');
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) => String(url) === '/api/tasks/1' && init?.method === 'PATCH'
      );
      expect(call).toBeTruthy();
      expect(requestBody(call?.[1])).toEqual({ column_id: 3 });
    });

    await waitFor(() => {
      const selesai = screen.getByRole('region', { name: 'Selesai' });
      expect(within(selesai).getByText('Susun rencana')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Detail Susun rencana' }));
    const titleInput = await screen.findByLabelText('Judul tugas');
    await user.clear(titleInput);
    await user.type(titleInput, 'Susun rencana baru');
    await user.click(screen.getByRole('button', { name: 'Simpan Judul' }));

    await waitFor(() => {
      const calls = fetchMock.mock.calls.filter(
        ([url, init]) => String(url) === '/api/tasks/1' && init?.method === 'PATCH'
      );
      expect(calls.length).toBeGreaterThanOrEqual(2);
      expect(requestBody(calls[calls.length - 1]?.[1])).toEqual({ title: 'Susun rencana baru' });
    });
    expect(await screen.findByDisplayValue('Susun rencana baru')).toBeInTheDocument();
  });

  it('menghapus tugas permanen via panel detail setelah konfirmasi', async () => {
    const user = userEvent.setup();
    const tasks = seedTasks();
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return workspacesResponse(tasks);
      if (url.startsWith('/api/workspaces/') && url.endsWith('/labels')) return jsonResponse({ items: [] });
      const columnsMatch = url.match(/^\/api\/workspaces\/(\d+)\/columns$/);
      if (columnsMatch && (!init?.method || init.method === 'GET')) return jsonResponse({ items: defaultColumns(Number(columnsMatch[1])) });
      if (url.startsWith('/api/tasks?') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({ items: tasks, counts: countsOf(tasks), archived_count: 0 });
      }
      const taskMatch = url.match(/^\/api\/tasks\/(\d+)$/);
      if (taskMatch && (!init?.method || init.method === 'GET')) {
        const target = tasks.find((item) => item.id === Number(taskMatch[1]));
        if (!target) return jsonResponse({ error: 'not found' }, 404);
        return jsonResponse({ item: detailOf(target) });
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

    await user.click(screen.getByRole('button', { name: 'Detail Cek migrasi' }));
    await screen.findByLabelText('Judul tugas');
    await user.click(screen.getByRole('button', { name: 'Hapus Permanen' }));
    expect(await screen.findByRole('heading', { name: 'Hapus tugas permanen?' })).toBeInTheDocument();
    const dialog = screen.getByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Hapus Permanen' }));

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
      if (url.startsWith('/api/workspaces/') && url.endsWith('/labels')) return jsonResponse({ items: [] });
      const columnsMatch = url.match(/^\/api\/workspaces\/(\d+)\/columns$/);
      if (columnsMatch && (!init?.method || init.method === 'GET')) return jsonResponse({ items: defaultColumns(Number(columnsMatch[1])) });
      if (url.startsWith('/api/tasks?') && (!init?.method || init.method === 'GET')) {
        getCount += 1;
        return jsonResponse({ items: tasks, counts: countsOf(tasks), archived_count: 0 });
      }
      const taskMatch = url.match(/^\/api\/tasks\/(\d+)$/);
      if (taskMatch && (!init?.method || init.method === 'GET')) {
        const target = tasks.find((item) => item.id === Number(taskMatch[1]));
        if (!target) return jsonResponse({ error: 'not found' }, 404);
        return jsonResponse({ item: detailOf(target) });
      }
      if (url === '/api/tasks/2' && init?.method === 'DELETE') {
        return jsonResponse({ error: 'not found' }, 404);
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByText('Cek migrasi');
    const before = getCount;

    await user.click(screen.getByRole('button', { name: 'Detail Cek migrasi' }));
    await screen.findByLabelText('Judul tugas');
    await user.click(screen.getByRole('button', { name: 'Hapus Permanen' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Hapus Permanen' }));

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
      if (url.startsWith('/api/workspaces/') && url.endsWith('/labels')) return jsonResponse({ items: [] });
      const columnsMatch = url.match(/^\/api\/workspaces\/(\d+)\/columns$/);
      if (columnsMatch && (!init?.method || init.method === 'GET')) return jsonResponse({ items: defaultColumns(Number(columnsMatch[1])) });
      if (url.startsWith('/api/tasks?') && (!init?.method || init.method === 'GET')) {
        getCount += 1;
        return jsonResponse({ items: tasks, counts: countsOf(tasks), archived_count: 0 });
      }
      if (url === '/api/tasks/1' && init?.method === 'PATCH') {
        return jsonResponse({ error: 'not found' }, 404);
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByText('Susun rencana');
    const before = getCount;

    await user.selectOptions(screen.getByLabelText('Pindah kolom untuk Susun rencana'), '2');
    expect(await screen.findByText('Tugas sudah tidak ada. Daftar telah disegarkan.')).toBeInTheDocument();
    await waitFor(() => expect(getCount).toBeGreaterThan(before));
  });
});
