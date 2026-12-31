import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { queryClient } from '../lib/queryClient';
import type { Label, Task, Workspace } from '../lib/types';
import {
  countsOf,
  defaultColumns,
  jsonResponse,
  label as makeLabel,
  mockFetch,
  noContentResponse,
  requestBody,
  setPath,
  task as makeTask,
  workspace as makeWorkspace,
} from './helpers';

interface BackendState {
  tasks: Task[];
  labels: Label[];
  workspaces: Workspace[];
  nextLabelId: number;
  rejectLabelName?: string;
}

function createBackend(initial: Partial<BackendState> = {}) {
  const state: BackendState = {
    tasks: initial.tasks ?? [],
    labels: initial.labels ?? [],
    workspaces: initial.workspaces ?? [],
    nextLabelId: initial.nextLabelId ?? 50,
    rejectLabelName: initial.rejectLabelName,
  };

  function workspaceItems() {
    return state.workspaces.map((workspace) => ({
      ...workspace,
      task_count: state.tasks.filter((item) => item.workspace_id === workspace.id && item.archived_at === null).length,
      archived_count: state.tasks.filter((item) => item.workspace_id === workspace.id && item.archived_at !== null).length,
    }));
  }

  const fetchMock = mockFetch((url, init) => {
    const method = init?.method ?? 'GET';
    const parsed = new URL(url, 'http://localhost');
    const path = parsed.pathname;

    if (path === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
    if (path === '/api/workspaces' && method === 'GET') {
      return jsonResponse({ items: workspaceItems() });
    }
    if (/^\/api\/workspaces\/\d+\/labels$/.test(path) && method === 'GET') {
      return jsonResponse({ items: state.labels });
    }
    const columnsMatch = path.match(/^\/api\/workspaces\/(\d+)\/columns$/);
    if (columnsMatch && method === 'GET') {
      return jsonResponse({ items: defaultColumns(Number(columnsMatch[1])) });
    }
    if (/^\/api\/workspaces\/\d+\/labels$/.test(path) && method === 'POST') {
      const body = requestBody(init);
      const name = String(body.name);
      if (
        state.rejectLabelName === name ||
        state.labels.some((item) => item.name.toLowerCase() === name.toLowerCase())
      ) {
        return jsonResponse({ error: 'duplicate' }, 409);
      }
      const created = makeLabel({
        id: state.nextLabelId++,
        name,
        color_token: body.color_token as Label['color_token'],
      });
      state.labels.push(created);
      return jsonResponse({ item: created }, 201);
    }
    const labelMatch = path.match(/^\/api\/labels\/(\d+)$/);
    if (labelMatch && method === 'PATCH') {
      const id = Number(labelMatch[1]);
      const target = state.labels.find((item) => item.id === id);
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      const body = requestBody(init);
      const name = String(body.name);
      if (state.labels.some((item) => item.id !== id && item.name.toLowerCase() === name.toLowerCase())) {
        return jsonResponse({ error: 'duplicate' }, 409);
      }
      target.name = name;
      target.color_token = body.color_token as Label['color_token'];
      return jsonResponse({ item: target });
    }
    if (labelMatch && method === 'DELETE') {
      const id = Number(labelMatch[1]);
      const index = state.labels.findIndex((item) => item.id === id);
      if (index < 0) return jsonResponse({ error: 'not found' }, 404);
      state.labels.splice(index, 1);
      for (const item of state.tasks) {
        item.labels = item.labels.filter((entry) => entry.id !== id);
      }
      return noContentResponse();
    }

    if (path === '/api/tasks' && method === 'GET') {
      const workspaceId = Number(parsed.searchParams.get('workspace_id'));
      const q = (parsed.searchParams.get('q') ?? '').toLowerCase();
      const priority = parsed.searchParams.get('priority') ?? '';
      const labelId = parsed.searchParams.get('label_id') ?? '';
      const archived = parsed.searchParams.get('archived') === 'true';
      const workspaceTasks = state.tasks.filter((item) => item.workspace_id === workspaceId);
      const archivedCount = workspaceTasks.filter((item) => item.archived_at !== null).length;
      const active = workspaceTasks.filter((item) =>
        archived ? item.archived_at !== null : item.archived_at === null
      );
      const searched = active.filter(
        (item) =>
          (!q || item.title.toLowerCase().includes(q) || item.description.toLowerCase().includes(q)) &&
          (!labelId || item.labels.some((entry) => entry.id === Number(labelId)))
      );
      const counts = countsOf(searched);
      const items = searched.filter((item) => !priority || item.priority === priority);
      return jsonResponse({ items, counts, archived_count: archivedCount });
    }

    const restoreMatch = path.match(/^\/api\/tasks\/(\d+)\/(archive|restore)$/);
    if (restoreMatch && method === 'POST') {
      const target = state.tasks.find((item) => item.id === Number(restoreMatch[1]));
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      target.archived_at = restoreMatch[2] === 'archive' ? '2026-12-31T05:00:00Z' : null;
      return jsonResponse({ item: target });
    }
    const taskMatch = path.match(/^\/api\/tasks\/(\d+)$/);
    if (taskMatch && method === 'DELETE') {
      const index = state.tasks.findIndex((item) => item.id === Number(taskMatch[1]));
      if (index < 0) return jsonResponse({ error: 'not found' }, 404);
      state.tasks.splice(index, 1);
      return noContentResponse();
    }
    if (taskMatch && method === 'GET') {
      const target = state.tasks.find((item) => item.id === Number(taskMatch[1]));
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      return jsonResponse({ item: { ...target, checklist: [], attachments: [], activities: [] } });
    }

    return jsonResponse({ error: 'not found' }, 404);
  });

  return { state, fetchMock };
}

function setMobileMatchMedia() {
  const original = window.matchMedia;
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
  return () => {
    window.matchMedia = original;
  };
}

describe('label dan arsip v1.2', () => {
  beforeEach(() => {
    queryClient.clear();
    setPath('/');
  });

  it('mengelola label (tambah, ubah, duplikat 409, hapus) dan filter 1 label aktif', async () => {
    const user = userEvent.setup();
    const backend = makeLabel({ id: 1, name: 'Backend', color_token: 'blue' });
    const rilis = makeLabel({ id: 2, name: 'Rilis', color_token: 'teal' });
    const tasks = [
      makeTask({ id: 1, title: 'Tugas backend', labels: [backend] }),
      makeTask({ id: 2, title: 'Tugas rilis', labels: [rilis] }),
    ];
    const { state, fetchMock } = createBackend({
      tasks,
      labels: [backend, rilis],
      workspaces: [makeWorkspace({ id: 1, name: 'Pribadi' })],
      rejectLabelName: 'Konflik',
    });

    render(<App />);
    await screen.findByText('Tugas backend');

    const filterGroup = screen.getByRole('group', { name: 'Filter label' });
    const backendFilter = within(filterGroup).getByRole('button', { name: 'Backend' });
    await user.click(backendFilter);
    await waitFor(() => {
      const lastCall = fetchMock.mock.calls
        .map(([url]) => String(url))
        .filter((url) => url.startsWith('/api/tasks?'))
        .at(-1);
      expect(lastCall).toBe('/api/tasks?workspace_id=1&q=&priority=&label_id=1&archived=false');
    });
    expect(backendFilter).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(filterGroup).getByRole('button', { name: 'Rilis' }));
    await waitFor(() => {
      const lastCall = fetchMock.mock.calls
        .map(([url]) => String(url))
        .filter((url) => url.startsWith('/api/tasks?'))
        .at(-1);
      expect(lastCall).toBe('/api/tasks?workspace_id=1&q=&priority=&label_id=2&archived=false');
    });
    expect(within(filterGroup).getByRole('button', { name: 'Backend' })).toHaveAttribute('aria-pressed', 'false');

    await user.click(screen.getAllByRole('button', { name: 'Kelola Label' })[0]);
    expect(await screen.findByRole('heading', { name: 'Kelola Label' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Nama label'), 'Frontend');
    await user.click(screen.getByRole('button', { name: 'Ungu' }));
    await user.click(screen.getByRole('button', { name: 'Tambah Label' }));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) =>
          String(url) === '/api/workspaces/1/labels' &&
          init?.method === 'POST' &&
          requestBody(init).name === 'Frontend'
      );
      expect(requestBody(call?.[1])).toEqual({ name: 'Frontend', color_token: 'purple' });
    });
    expect(await screen.findByRole('button', { name: 'Ubah label Frontend' })).toBeInTheDocument();
    expect(screen.getAllByText('Frontend').length).toBeGreaterThan(0);

    await user.type(screen.getByLabelText('Nama label'), 'backEnd');
    await user.click(screen.getByRole('button', { name: 'Tambah Label' }));
    expect(await screen.findByText('Nama label sudah digunakan di workspace ini.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Nama label'));
    await user.type(screen.getByLabelText('Nama label'), 'Konflik');
    await user.click(screen.getByRole('button', { name: 'Tambah Label' }));
    expect(await screen.findByText('Nama label sudah digunakan di workspace ini.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ubah label Frontend' }));
    const nameInput = screen.getByLabelText('Nama label');
    await user.clear(nameInput);
    await user.type(nameInput, 'Frontend Web');
    await user.click(screen.getByRole('button', { name: 'Simpan Perubahan' }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url).match(/^\/api\/labels\/\d+$/) &&
            init?.method === 'PATCH' &&
            requestBody(init).name === 'Frontend Web'
        )
      ).toBe(true);
    });

    // Rilis sedang aktif; hapus Rilis harus mereset filter label_id.
    const deleteRilis = await screen.findByRole('button', { name: 'Hapus label Rilis' });
    await user.click(deleteRilis);
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => String(url) === '/api/labels/2' && init?.method === 'DELETE'
        )
      ).toBe(true);
    });
    await waitFor(() => {
      const lastCall = fetchMock.mock.calls
        .map(([url]) => String(url))
        .filter((url) => url.startsWith('/api/tasks?'))
        .at(-1);
      expect(lastCall).toBe('/api/tasks?workspace_id=1&q=&priority=&label_id=&archived=false');
    });
    expect(state.labels.some((item) => item.name === 'Rilis')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Tutup kelola label' }));
    expect(await screen.findByText('Tugas backend')).toBeInTheDocument();
  }, 15000);

  it('view arsip: pulihkan, hapus permanen, blokir hapus workspace berarsip, dan badge tidak tampil', async () => {
    const user = userEvent.setup();
    const archivedLabel = makeLabel({ id: 3, name: 'Arsip', color_token: 'slate' });
    const tasks = [
      makeTask({ id: 1, title: 'Tugas aktif' }),
      makeTask({
        id: 2,
        title: 'Arsip pulih',
        column_id: 1,
        column_name: 'Belum',
        column_is_done: false,
        due_date: '2026-12-20',
        archived_at: '2026-12-30T02:00:00Z',
        labels: [archivedLabel],
      }),
      makeTask({
        id: 3,
        title: 'Arsip hapus',
        column_id: 1,
        column_name: 'Belum',
        column_is_done: false,
        due_date: '2026-12-20',
        archived_at: '2026-12-30T03:00:00Z',
      }),
      makeTask({
        id: 4,
        workspace_id: 2,
        title: 'Arsip pekerjaan',
        archived_at: '2026-12-30T04:00:00Z',
      }),
    ];
    const { fetchMock } = createBackend({
      tasks,
      labels: [archivedLabel],
      workspaces: [
        makeWorkspace({ id: 1, name: 'Pribadi' }),
        makeWorkspace({ id: 2, name: 'Pekerjaan' }),
      ],
    });

    render(<App />);
    await screen.findByText('Tugas aktif');

    const deletePekerjaan = screen.getByRole('button', { name: 'Hapus workspace Pekerjaan' });
    expect(deletePekerjaan).toBeDisabled();
    expect(deletePekerjaan).toHaveAttribute('title', 'Workspace masih memiliki tugas.');

    await user.click(screen.getAllByRole('button', { name: 'Arsip (2)' })[0]);
    expect(await screen.findByRole('heading', { name: 'Arsip Tugas' })).toBeInTheDocument();
    expect(await screen.findByText('Arsip pulih')).toBeInTheDocument();
    expect(screen.getByText('Tugas terarsip tidak tampil di papan utama.')).toBeInTheDocument();
    const archivedCard = document.querySelector('.archive-card[data-task-id="2"]') as HTMLElement;
    expect(within(archivedCard).queryByText('Terlambat')).not.toBeInTheDocument();
    expect(within(archivedCard).queryByText('Hari ini')).not.toBeInTheDocument();

    await user.click(within(archivedCard).getByRole('button', { name: 'Pulihkan' }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => String(url) === '/api/tasks/2/restore' && init?.method === 'POST'
        )
      ).toBe(true);
    });
    await waitFor(() => expect(screen.queryByText('Arsip pulih')).not.toBeInTheDocument());

    const deleteCard = document.querySelector('.archive-card[data-task-id="3"]') as HTMLElement;
    await user.click(within(deleteCard).getByRole('button', { name: 'Hapus Permanen' }));
    expect(await screen.findByRole('heading', { name: 'Hapus tugas permanen?' })).toBeInTheDocument();
    const dialog = screen.getByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Hapus Permanen' }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => String(url) === '/api/tasks/3' && init?.method === 'DELETE'
        )
      ).toBe(true);
    });
    expect(await screen.findByText('Belum ada tugas yang diarsipkan di workspace ini.')).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'Kembali ke Papan' })[0]);
    expect(await screen.findByText('Tugas aktif')).toBeInTheDocument();
    expect(await screen.findByText('Arsip pulih')).toBeInTheDocument();
  });

  it('mobile: bottom nav D-18 exact, Filter Bottom Sheet punya seksi label, Workspace sheet punya pintasan arsip', async () => {
    const restoreMatchMedia = setMobileMatchMedia();
    try {
      const user = userEvent.setup();
      const backend = makeLabel({ id: 1, name: 'Backend', color_token: 'blue' });
      const tasks = [
        makeTask({ id: 1, title: 'Tugas mobile', labels: [backend] }),
        makeTask({ id: 2, title: 'Arsip mobile', archived_at: '2026-12-30T02:00:00Z' }),
      ];
      const { fetchMock } = createBackend({
        tasks,
        labels: [backend],
        workspaces: [makeWorkspace({ id: 1, name: 'Pribadi' })],
      });

      render(<App />);
      await screen.findByText('Tugas mobile');

      const nav = screen.getByRole('navigation', { name: 'Navigasi mobile' });
      const labels = within(nav)
        .getAllByRole('button')
        .map((button) => button.textContent?.trim());
      expect(labels).toEqual(['Papan', 'Workspace', 'Tambah', 'Filter', 'Keluar']);
      const tambah = within(nav).getByRole('button', { name: 'Tambah' });
      expect(tambah.querySelectorAll('svg')).toHaveLength(1);
      expect(tambah.textContent).not.toContain('+');

      expect(screen.getAllByRole('button', { name: 'Arsip (1)' }).length).toBeGreaterThan(0);
      await user.click(screen.getAllByRole('button', { name: 'Arsip (1)' })[0]);
      expect(await screen.findByRole('heading', { name: 'Arsip Tugas' })).toBeInTheDocument();
      await user.click(within(nav).getByRole('button', { name: 'Papan' }));

      await user.click(within(nav).getByRole('button', { name: 'Filter' }));
      expect(await screen.findByRole('heading', { name: 'Filter Papan' })).toBeInTheDocument();
      const labelGroup = screen.getByRole('group', { name: 'Pilih filter label' });
      expect(within(labelGroup).getByRole('button', { name: 'Semua Label' })).toBeInTheDocument();
      await user.click(within(labelGroup).getByRole('button', { name: 'Backend' }));
      await waitFor(() => {
        const lastCall = fetchMock.mock.calls
          .map(([url]) => String(url))
          .filter((url) => url.startsWith('/api/tasks?'))
          .at(-1);
        expect(lastCall).toBe('/api/tasks?workspace_id=1&q=&priority=&label_id=1&archived=false');
      });
      expect(nav.querySelector('.bottom-nav-dot')).not.toBeNull();

      await user.click(within(nav).getByRole('button', { name: 'Workspace' }));
      expect(await screen.findByRole('heading', { name: 'Workspace' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Lihat Arsip (1)' })).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: 'Kelola Label' }).length).toBeGreaterThan(0);
    } finally {
      restoreMatchMedia();
    }
  });
});
