import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { queryClient } from '../lib/queryClient';
import type { Task, Workspace } from '../lib/types';
import {
  countsOf,
  defaultColumns,
  jsonResponse,
  mockFetch,
  noContentResponse,
  requestBody,
  setPath,
  task,
  workspace,
} from './helpers';

const pribadiTasks: Task[] = [
  task({ id: 1, workspace_id: 1, title: 'Susun jadwal', description: 'Jadwal mingguan', priority: 'tinggi', column_id: 1, column_name: 'Belum', column_is_done: false }),
  task({ id: 2, workspace_id: 1, title: 'Bayar tagihan', description: 'Listrik rumah', priority: 'tinggi', column_id: 2, column_name: 'Berjalan', column_is_done: false }),
  task({ id: 3, workspace_id: 1, title: 'Arsipkan kuitansi', description: 'Berkas bulan lalu', priority: 'tinggi', column_id: 3, column_name: 'Selesai', column_is_done: true }),
  task({ id: 4, workspace_id: 1, title: 'Rapikan catatan', description: 'Catatan rapat', priority: 'sedang', column_id: 1, column_name: 'Belum', column_is_done: false }),
  task({ id: 5, workspace_id: 1, title: 'Perbarui cadangan', description: 'Dokumen lokal', priority: 'sedang', column_id: 2, column_name: 'Berjalan', column_is_done: false }),
  task({ id: 6, workspace_id: 1, title: 'Rencanakan olahraga', description: 'Tiga sesi ringan', priority: 'sedang', column_id: 3, column_name: 'Selesai', column_is_done: true }),
  task({ id: 7, workspace_id: 1, title: 'Cek belanja', description: 'Stok dapur', priority: 'rendah', column_id: 1, column_name: 'Belum', column_is_done: false }),
  task({ id: 8, workspace_id: 1, title: 'Bereskan meja', description: 'Area kerja', priority: 'rendah', column_id: 2, column_name: 'Berjalan', column_is_done: false }),
];

function defaultWorkspaces(tasks: Task[]): Workspace[] {
  return [
    workspace({ id: 1, name: 'Pribadi', task_count: tasks.length }),
    workspace({ id: 2, name: 'Pekerjaan', task_count: 0 }),
  ];
}

function tasksHandler(tasks: Task[], url: string) {
  const parsed = new URL(url, 'http://localhost');
  const workspaceId = Number(parsed.searchParams.get('workspace_id'));
  const q = (parsed.searchParams.get('q') ?? '').toLowerCase();
  const priority = parsed.searchParams.get('priority') ?? '';
  const labelId = parsed.searchParams.get('label_id') ?? '';
  const archived = parsed.searchParams.get('archived') === 'true';
  const workspaceTasks = tasks.filter((item) => item.workspace_id === workspaceId);
  const archivedCount = workspaceTasks.filter((item) => item.archived_at !== null).length;
  const active = workspaceTasks.filter((item) => (archived ? item.archived_at !== null : item.archived_at === null));
  const searched = active.filter(
    (item) =>
      (!q || item.title.toLowerCase().includes(q) || item.description.toLowerCase().includes(q)) &&
      (!labelId || item.labels.some((label) => label.id === Number(labelId)))
  );
  const counts = countsOf(searched);
  const items = searched.filter((item) => !priority || item.priority === priority);
  return jsonResponse({ items, counts, archived_count: archivedCount });
}

describe('workspace, filter tunggal, dan mobile nav', () => {
  beforeEach(() => {
    queryClient.clear();
    setPath('/');
  });

  it('tidak menduplikasi filter prioritas di desktop dan mempertahankan counts server saat filter Rendah dipilih', async () => {
    const user = userEvent.setup();
    const tasks = pribadiTasks;
    const fetchMock = mockFetch((url) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return jsonResponse({ items: defaultWorkspaces(tasks) });
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) return tasksHandler(tasks, url);
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByText('Susun jadwal');

    expect(screen.queryByText(/Filter cepat/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Filter prioritas cepat' })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Navigasi papan' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('group', { name: 'Filter prioritas' })).toHaveLength(1);

    const filters = screen.getByRole('group', { name: 'Filter prioritas' });
    expect(within(filters).getByRole('button', { name: /Semua/ })).toHaveTextContent('Semua 8');
    expect(within(filters).getByRole('button', { name: /Tinggi/ })).toHaveTextContent('Tinggi 3');
    expect(within(filters).getByRole('button', { name: /Sedang/ })).toHaveTextContent('Sedang 3');
    expect(within(filters).getByRole('button', { name: /Rendah/ })).toHaveTextContent('Rendah 2');

    await user.click(within(filters).getByRole('button', { name: /Rendah/ }));

    await waitFor(() => {
      const lastCall = fetchMock.mock.calls
        .map(([url]) => String(url))
        .filter((url) => url.startsWith('/api/tasks?'))
        .at(-1);
      expect(lastCall).toBe('/api/tasks?workspace_id=1&q=&priority=rendah&label_id=&archived=false');
    });

    expect(within(filters).getByRole('button', { name: /Semua/ })).toHaveTextContent('Semua 8');
    expect(within(filters).getByRole('button', { name: /Tinggi/ })).toHaveTextContent('Tinggi 3');
    expect(within(filters).getByRole('button', { name: /Sedang/ })).toHaveTextContent('Sedang 3');
    expect(within(filters).getByRole('button', { name: /Rendah/ })).toHaveTextContent('Rendah 2');
    expect(await screen.findByText('Cek belanja')).toBeInTheDocument();
    expect(screen.queryByText('Susun jadwal')).not.toBeInTheDocument();
  });

  it('pindah Pribadi ↔ Pekerjaan mengisolasi tugas, q, priority, ringkasan, dan URL', async () => {
    const user = userEvent.setup();
    const tasks = pribadiTasks.slice(0, 2);
    const fetchMock = mockFetch((url) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return jsonResponse({ items: defaultWorkspaces(tasks) });
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) return tasksHandler(tasks, url);
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByText('Susun jadwal');
    await waitFor(() => expect(window.location.search).toBe('?workspace=1'));

    const searchInput = within(screen.getByRole('search')).getByPlaceholderText('Cari judul atau deskripsi...');
    await user.type(searchInput, 'Susun');
    await waitFor(() => {
      const lastCall = fetchMock.mock.calls
        .map(([url]) => String(url))
        .filter((url) => url.startsWith('/api/tasks?'))
        .at(-1);
      expect(lastCall).toBe('/api/tasks?workspace_id=1&q=Susun&priority=&label_id=&archived=false');
    });

    await user.click(screen.getByRole('button', { name: /Tinggi/ }));
    await waitFor(() => {
      const lastCall = fetchMock.mock.calls
        .map(([url]) => String(url))
        .filter((url) => url.startsWith('/api/tasks?'))
        .at(-1);
      expect(lastCall).toBe('/api/tasks?workspace_id=1&q=Susun&priority=tinggi&label_id=&archived=false');
    });

    await user.click(screen.getByRole('button', { name: 'Pekerjaan' }));

    await waitFor(() => expect(window.location.search).toBe('?workspace=2'));
    expect(await screen.findByRole('heading', { name: 'Pekerjaan' })).toBeInTheDocument();
    expect(screen.getAllByText('0 tugas')).toHaveLength(2);
    await waitFor(() => {
      const lastCall = fetchMock.mock.calls
        .map(([url]) => String(url))
        .filter((url) => url.startsWith('/api/tasks?'))
        .at(-1);
      expect(lastCall).toBe('/api/tasks?workspace_id=2&q=&priority=&label_id=&archived=false');
    });
    expect(searchInput).toHaveValue('');
    expect(screen.queryByText('Susun jadwal')).not.toBeInTheDocument();
    const filters = screen.getByRole('group', { name: 'Filter prioritas' });
    expect(within(filters).getByRole('button', { name: /Semua/ })).toHaveTextContent('Semua 0');

    await user.click(screen.getByRole('button', { name: 'Pribadi' }));
    await waitFor(() => expect(window.location.search).toBe('?workspace=1'));
    expect(await screen.findByText('Susun jadwal')).toBeInTheDocument();
  });

  it('membaca ?workspace=<id> saat awal dibuka dan fallback ke workspace pertama bila tidak valid', async () => {
    setPath('/?workspace=2');
    const fetchMock = mockFetch((url) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') return jsonResponse({ items: defaultWorkspaces(pribadiTasks) });
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) return tasksHandler(pribadiTasks, url);
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Pekerjaan' })).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/tasks?workspace_id=2'))).toBe(true);
    });

    queryClient.clear();
    setPath('/?workspace=999');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Pribadi' })).toBeInTheDocument();
    await waitFor(() => expect(window.location.search).toBe('?workspace=1'));
  });

  it('menambah, mengubah nama, dan menghapus workspace kosong; tombol hapus non-kosong nonaktif', async () => {
    const user = userEvent.setup();
    const tasks = pribadiTasks.slice(0, 2);
    let workspaces: Workspace[] = [
      workspace({ id: 1, name: 'Pribadi', task_count: tasks.length }),
      workspace({ id: 2, name: 'Pekerjaan', task_count: 0 }),
    ];
    let nextId = 3;
    const fetchMock = mockFetch((url, init) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces' && (!init?.method || init.method === 'GET')) {
        return jsonResponse({ items: workspaces });
      }
      if (url === '/api/workspaces' && init?.method === 'POST') {
        const name = String(requestBody(init).name);
        if (workspaces.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
          return jsonResponse({ error: 'duplicate' }, 409);
        }
        const item = workspace({ id: nextId, name, task_count: 0 });
        nextId += 1;
        workspaces = [...workspaces, item];
        return jsonResponse({ item }, 201);
      }
      const patchMatch = url.match(/^\/api\/workspaces\/(\d+)$/);
      if (patchMatch && init?.method === 'PATCH') {
        const id = Number(patchMatch[1]);
        const name = String(requestBody(init).name);
        const target = workspaces.find((item) => item.id === id);
        if (!target) return jsonResponse({ error: 'not found' }, 404);
        if (
          workspaces.some((item) => item.id !== id && item.name.toLowerCase() === name.toLowerCase())
        ) {
          return jsonResponse({ error: 'duplicate' }, 409);
        }
        target.name = name;
        return jsonResponse({ item: target });
      }
      if (patchMatch && init?.method === 'DELETE') {
        const id = Number(patchMatch[1]);
        const target = workspaces.find((item) => item.id === id);
        if (!target) return jsonResponse({ error: 'not found' }, 404);
        if (target.task_count > 0 || target.archived_count > 0 || workspaces.length <= 1) {
          return jsonResponse({ error: 'conflict' }, 409);
        }
        workspaces = workspaces.filter((item) => item.id !== id);
        return noContentResponse();
      }
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) return tasksHandler(tasks, url);
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByText('Susun jadwal');

    const deletePribadi = screen.getByRole('button', { name: 'Hapus workspace Pribadi' });
    expect(deletePribadi).toBeDisabled();
    expect(deletePribadi).toHaveAttribute('title', 'Workspace masih memiliki tugas.');
    expect(screen.getByRole('button', { name: 'Hapus workspace Pekerjaan' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: '+ Baru' }));
    await user.type(screen.getByLabelText('Nama workspace baru'), 'Kosong');
    await user.click(screen.getByRole('button', { name: 'Simpan' }));

    expect(await screen.findByRole('button', { name: 'Kosong' })).toBeInTheDocument();
    await waitFor(() => expect(window.location.search).toBe('?workspace=3'));
    const postCall = fetchMock.mock.calls.find(
      ([url, init]) => String(url) === '/api/workspaces' && init?.method === 'POST'
    );
    expect(requestBody(postCall?.[1])).toEqual({ name: 'Kosong' });

    await user.click(screen.getByRole('button', { name: 'Ubah nama workspace Pekerjaan' }));
    const renameInput = screen.getByLabelText('Ubah nama workspace');
    await user.clear(renameInput);
    await user.type(renameInput, 'Kantor');
    await user.click(screen.getByRole('button', { name: 'Simpan' }));

    expect(await screen.findByRole('button', { name: 'Kantor' })).toBeInTheDocument();
    const patchCall = fetchMock.mock.calls.find(
      ([url, init]) => String(url) === '/api/workspaces/2' && init?.method === 'PATCH'
    );
    expect(requestBody(patchCall?.[1])).toEqual({ name: 'Kantor' });

    await user.click(screen.getByRole('button', { name: 'Hapus workspace Kosong' }));
    expect(await screen.findByRole('heading', { name: 'Hapus workspace?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hapus' }));

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => String(url) === '/api/workspaces/3' && init?.method === 'DELETE'
        )
      ).toBe(true);
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Kosong' })).not.toBeInTheDocument());
    await waitFor(() => expect(window.location.search).toBe('?workspace=1'));
  });

  it('menampilkan banner error dan refetch daftar workspace saat DELETE 409', async () => {
    const user = userEvent.setup();
    const tasks = pribadiTasks.slice(0, 2);
    let workspacesCalls = 0;
    mockFetch((url, init) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces' && (!init?.method || init.method === 'GET')) {
        workspacesCalls += 1;
        return jsonResponse({ items: defaultWorkspaces(tasks) });
      }
      if (url === '/api/workspaces/2' && init?.method === 'DELETE') {
        return jsonResponse({ error: 'conflict' }, 409);
      }
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) return tasksHandler(tasks, url);
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByText('Susun jadwal');
    const callsBeforeDelete = workspacesCalls;

    await user.click(screen.getByRole('button', { name: 'Hapus workspace Pekerjaan' }));
    expect(await screen.findByRole('heading', { name: 'Hapus workspace?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hapus' }));

    expect(
      await screen.findByText(
        'Workspace tidak dapat dihapus karena masih memiliki tugas atau merupakan workspace terakhir.'
      )
    ).toBeInTheDocument();
    await waitFor(() => expect(workspacesCalls).toBeGreaterThan(callsBeforeDelete));
  });

  it('fallback ke workspace pertama saat GET /api/tasks 404 lalu menyegarkan daftar workspace', async () => {
    setPath('/?workspace=2');
    const tasks = pribadiTasks.slice(0, 1);
    let workspacesCalls = 0;
    const fetchMock = mockFetch((url) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') {
        workspacesCalls += 1;
        const items =
          workspacesCalls === 1
            ? [workspace({ id: 1, name: 'Pribadi', task_count: tasks.length }), workspace({ id: 2, name: 'Pekerjaan', task_count: 0 })]
            : [workspace({ id: 1, name: 'Pribadi', task_count: tasks.length })];
        return jsonResponse({ items });
      }
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) {
        const parsed = new URL(url, 'http://localhost');
        if (Number(parsed.searchParams.get('workspace_id')) === 2) {
          return jsonResponse({ error: 'workspace not found' }, 404);
        }
        return tasksHandler(tasks, url);
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Pribadi' })).toBeInTheDocument();
    expect(await screen.findByText('Susun jadwal')).toBeInTheDocument();
    await waitFor(() => expect(window.location.search).toBe('?workspace=1'));
    await waitFor(() => expect(workspacesCalls).toBeGreaterThan(1));
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/tasks?workspace_id=1'))
    ).toBe(true);
  });

  it('menonaktifkan hapus workspace terakhir', async () => {
    mockFetch((url) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') {
        return jsonResponse({ items: [workspace({ id: 1, name: 'Pribadi', task_count: 0 })] });
      }
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) {
        return jsonResponse({ items: [], counts: { semua: 0, tinggi: 0, sedang: 0, rendah: 0 } });
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    const deleteButton = screen.getByRole('button', { name: 'Hapus workspace Pribadi' });
    expect(deleteButton).toBeDisabled();
    expect(deleteButton).toHaveAttribute('title', 'Workspace terakhir tidak dapat dihapus.');
  });

  it('mobile bottom nav 5 item exact dan bottom sheet tugas, workspace, filter berjalan', async () => {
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
      const tasks = pribadiTasks.slice(0, 2);
      const fetchMock = mockFetch((url, init) => {
        if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
        if (url === '/api/workspaces') return jsonResponse({ items: defaultWorkspaces(tasks) });
        if (url === '/api/tasks' && init?.method === 'POST') {
          const body = requestBody(init);
          const created = task({
            id: 20,
            workspace_id: Number(body.workspace_id),
            title: String(body.title),
            description: String(body.description),
            column_id: Number(body.column_id),
            column_name: 'Belum',
            column_is_done: false,
            priority: body.priority as Task['priority'],
            due_date: (body.due_date as string | null) ?? null,
          });
          tasks.push(created);
          return jsonResponse({ item: created }, 201);
        }
        if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      if (url.startsWith('/api/tasks?')) return tasksHandler(tasks, url);
        return jsonResponse({ error: 'not found' }, 404);
      });

      render(<App />);
      await screen.findByText('Susun jadwal');

      const nav = screen.getByRole('navigation', { name: 'Navigasi mobile' });
      const labels = within(nav)
        .getAllByRole('button')
        .map((button) => button.textContent?.trim());
      expect(labels).toEqual(['Papan', 'Workspace', 'Tambah', 'Filter', 'Keluar']);
      const tambahButton = within(nav).getByRole('button', { name: 'Tambah' });
      expect(tambahButton.querySelectorAll('svg')).toHaveLength(1);
      expect(tambahButton.textContent).not.toContain('+');

      await user.click(tambahButton);
      expect(await screen.findByRole('heading', { name: 'Tambah Tugas' })).toBeInTheDocument();
      await user.type(screen.getByLabelText('Judul tugas'), 'Tugas mobile');
      await user.click(screen.getByRole('button', { name: 'Simpan tugas' }));
      await waitFor(() => {
        const postCall = fetchMock.mock.calls.find(
          ([url, init]) => String(url) === '/api/tasks' && init?.method === 'POST'
        );
        expect(requestBody(postCall?.[1])).toMatchObject({ workspace_id: 1, title: 'Tugas mobile' });
      });
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      await user.click(within(nav).getByRole('button', { name: 'Workspace' }));
      expect(await screen.findByRole('heading', { name: 'Workspace' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Tutup daftar workspace' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      await user.click(within(nav).getByRole('button', { name: 'Filter' }));
      expect(await screen.findByRole('heading', { name: 'Filter Papan' })).toBeInTheDocument();
      const filterGroup = screen.getByRole('group', { name: 'Pilih filter prioritas' });
      expect(within(filterGroup).getByRole('button', { name: /Semua/ })).toHaveTextContent('Semua 3');
      expect(within(filterGroup).getByRole('button', { name: /Tinggi/ })).toHaveTextContent('Tinggi 2');
      expect(within(filterGroup).getByRole('button', { name: /Rendah/ })).toHaveTextContent('Rendah 0');
      await user.click(within(filterGroup).getByRole('button', { name: /Rendah/ }));

      await waitFor(() => {
        const lastCall = fetchMock.mock.calls
          .map(([url]) => String(url))
          .filter((url) => url.startsWith('/api/tasks?'))
          .at(-1);
        expect(lastCall).toBe('/api/tasks?workspace_id=1&q=&priority=rendah&label_id=&archived=false');
      });
      expect(nav.querySelector('.bottom-nav-dot')).not.toBeNull();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});
