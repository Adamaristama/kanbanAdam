import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { queryClient } from '../lib/queryClient';
import type { Column, Label, Task, Workspace } from '../lib/types';
import {
  column,
  countsOf,
  jsonResponse,
  mockFetch,
  noContentResponse,
  requestBody,
  setPath,
  task,
  workspace,
} from './helpers';

interface BackendOptions {
  columns: Column[];
  tasks: Task[];
  workspaces?: Workspace[];
  labels?: Label[];
}

function createColumnsBackend(options: BackendOptions) {
  const columns = options.columns;
  const tasks = options.tasks;
  const labels = options.labels ?? [];
  const workspaces = options.workspaces ?? [workspace({ id: 1, name: 'Pribadi' })];
  let nextColumnId = Math.max(...columns.map((item) => item.id)) + 1;
  let nextTaskId = Math.max(0, ...tasks.map((item) => item.id)) + 1;

  function sortColumns() {
    columns.sort((a, b) => a.position - b.position || a.id - b.id);
  }

  function columnView(item: Column): Column {
    const active = tasks.filter(
      (entry) => entry.workspace_id === item.workspace_id && entry.column_id === item.id && entry.archived_at === null
    ).length;
    const archived = tasks.filter(
      (entry) => entry.workspace_id === item.workspace_id && entry.column_id === item.id && entry.archived_at !== null
    ).length;
    return { ...item, task_count: active, archived_count: archived };
  }

  function columnsFor(workspaceId: number): Column[] {
    sortColumns();
    return columns.filter((item) => item.workspace_id === workspaceId).map(columnView);
  }

  function taskView(item: Task): Task {
    const col = columns.find((entry) => entry.id === item.column_id && entry.workspace_id === item.workspace_id);
    return { ...item, column_name: col?.name ?? item.column_name, column_is_done: col?.is_done ?? false };
  }

  function workspaceViews(): Workspace[] {
    return workspaces.map((item) => ({
      ...item,
      task_count: tasks.filter((entry) => entry.workspace_id === item.id && entry.archived_at === null).length,
      archived_count: tasks.filter((entry) => entry.workspace_id === item.id && entry.archived_at !== null).length,
    }));
  }

  function activeColumnTasks(workspaceId: number, columnId: number, excludeId?: number): Task[] {
    return tasks
      .filter(
        (entry) =>
          entry.workspace_id === workspaceId &&
          entry.column_id === columnId &&
          entry.archived_at === null &&
          entry.id !== excludeId
      )
      .sort((a, b) => a.position - b.position || a.id - b.id);
  }

  const fetchMock = mockFetch((url, init) => {
    const method = init?.method ?? 'GET';
    const parsed = new URL(url, 'http://localhost');
    const path = parsed.pathname;

    if (path === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
    if (path === '/api/workspaces' && method === 'GET') {
      return jsonResponse({ items: workspaceViews() });
    }

    const labelsMatch = path.match(/^\/api\/workspaces\/(\d+)\/labels$/);
    if (labelsMatch && method === 'GET') return jsonResponse({ items: labels });

    const columnsMatch = path.match(/^\/api\/workspaces\/(\d+)\/columns$/);
    if (columnsMatch && method === 'GET') {
      return jsonResponse({ items: columnsFor(Number(columnsMatch[1])) });
    }
    if (columnsMatch && method === 'POST') {
      const workspaceId = Number(columnsMatch[1]);
      if (!workspaces.some((item) => item.id === workspaceId)) return jsonResponse({ error: 'not found' }, 404);
      const body = requestBody(init);
      const name = String(body.name ?? '').trim();
      if (!name || name.length > 40) return jsonResponse({ error: 'invalid' }, 400);
      if (
        columns.some(
          (item) => item.workspace_id === workspaceId && item.name.toLowerCase() === name.toLowerCase()
        )
      ) {
        return jsonResponse({ error: 'duplicate' }, 409);
      }
      const workspaceColumns = columns.filter((item) => item.workspace_id === workspaceId);
      const created = column({
        id: nextColumnId++,
        workspace_id: workspaceId,
        name,
        position: Math.max(0, ...workspaceColumns.map((item) => item.position)) + 10,
        is_done: Boolean(body.is_done),
      });
      columns.push(created);
      return jsonResponse({ item: columnView(created) }, 201);
    }

    const reorderMatch = path.match(/^\/api\/workspaces\/(\d+)\/columns\/reorder$/);
    if (reorderMatch && method === 'POST') {
      const workspaceId = Number(reorderMatch[1]);
      const workspaceColumns = columnsFor(workspaceId);
      const ids = (requestBody(init).column_ids as number[] | undefined) ?? [];
      const existingIds = workspaceColumns.map((item) => item.id).sort((a, b) => a - b);
      const givenIds = [...ids].sort((a, b) => a - b);
      if (
        ids.length !== workspaceColumns.length ||
        new Set(ids).size !== ids.length ||
        existingIds.join(',') !== givenIds.join(',')
      ) {
        return jsonResponse({ error: 'invalid' }, 400);
      }
      ids.forEach((id, index) => {
        const target = columns.find((item) => item.id === id && item.workspace_id === workspaceId);
        if (target) target.position = (index + 1) * 10;
      });
      return jsonResponse({ items: columnsFor(workspaceId) });
    }

    const columnMatch = path.match(/^\/api\/columns\/(\d+)$/);
    if (columnMatch && method === 'PATCH') {
      const id = Number(columnMatch[1]);
      const target = columns.find((item) => item.id === id);
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      const body = requestBody(init);
      if ('name' in body) {
        const name = String(body.name ?? '').trim();
        if (!name || name.length > 40) return jsonResponse({ error: 'invalid' }, 400);
        if (
          columns.some(
            (item) =>
              item.workspace_id === target.workspace_id &&
              item.id !== id &&
              item.name.toLowerCase() === name.toLowerCase()
          )
        ) {
          return jsonResponse({ error: 'duplicate' }, 409);
        }
        target.name = name;
      }
      if (typeof body.is_done === 'boolean') target.is_done = body.is_done;
      return jsonResponse({ item: columnView(target) });
    }
    if (columnMatch && method === 'DELETE') {
      const id = Number(columnMatch[1]);
      const target = columns.find((item) => item.id === id);
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      const view = columnView(target);
      const total = columns.filter((item) => item.workspace_id === target.workspace_id).length;
      if (view.task_count > 0 || view.archived_count > 0 || total <= 1) {
        return jsonResponse({ error: 'conflict' }, 409);
      }
      columns.splice(columns.indexOf(target), 1);
      return noContentResponse();
    }

    if (path === '/api/tasks' && method === 'GET') {
      const workspaceId = Number(parsed.searchParams.get('workspace_id'));
      const q = (parsed.searchParams.get('q') ?? '').toLowerCase();
      const priority = parsed.searchParams.get('priority') ?? '';
      const labelId = parsed.searchParams.get('label_id') ?? '';
      const archived = parsed.searchParams.get('archived') === 'true';
      const workspaceTasks = tasks.filter((item) => item.workspace_id === workspaceId);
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
      const columnOrder = new Map(columnsFor(workspaceId).map((item, index) => [item.id, index]));
      const items = searched
        .filter((item) => !priority || item.priority === priority)
        .sort(
          (a, b) =>
            (columnOrder.get(a.column_id) ?? 999) - (columnOrder.get(b.column_id) ?? 999) ||
            a.position - b.position ||
            a.id - b.id
        )
        .map(taskView);
      return jsonResponse({ items, counts, archived_count: archivedCount });
    }
    if (path === '/api/tasks' && method === 'POST') {
      const body = requestBody(init);
      const workspaceId = Number(body.workspace_id);
      const columnId = Number(body.column_id);
      const targetColumn = columns.find((item) => item.id === columnId && item.workspace_id === workspaceId);
      if (!targetColumn) return jsonResponse({ error: 'invalid' }, 400);
      const existing = activeColumnTasks(workspaceId, columnId);
      const created = task({
        id: nextTaskId++,
        workspace_id: workspaceId,
        title: String(body.title),
        description: String(body.description ?? ''),
        column_id: columnId,
        column_name: targetColumn.name,
        column_is_done: targetColumn.is_done,
        priority: body.priority as Task['priority'],
        start_date: (body.start_date as string | null) ?? null,
        due_date: (body.due_date as string | null) ?? null,
        position: Math.max(0, ...existing.map((item) => item.position)) + 10,
      });
      tasks.push(created);
      return jsonResponse({ item: taskView(created) }, 201);
    }

    const moveMatch = path.match(/^\/api\/tasks\/(\d+)\/move$/);
    if (moveMatch && method === 'POST') {
      const id = Number(moveMatch[1]);
      const target = tasks.find((item) => item.id === id);
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      if (target.archived_at) return jsonResponse({ error: 'archived' }, 409);
      const body = requestBody(init);
      const columnId = Number(body.column_id);
      const targetColumn = columns.find((item) => item.id === columnId && item.workspace_id === target.workspace_id);
      if (!targetColumn) return jsonResponse({ error: 'invalid' }, 400);
      const targetIndex = body.target_index === undefined ? undefined : Number(body.target_index);
      if (targetIndex !== undefined && (!Number.isInteger(targetIndex) || targetIndex < 0)) {
        return jsonResponse({ error: 'invalid' }, 400);
      }
      const sourceColumnId = target.column_id;
      const targetIds = activeColumnTasks(target.workspace_id, columnId, target.id);
      const insertAt = targetIndex === undefined ? targetIds.length : Math.min(targetIndex, targetIds.length);
      targetIds.splice(insertAt, 0, target);
      targetIds.forEach((item, index) => {
        item.position = (index + 1) * 10;
      });
      target.column_id = columnId;
      if (sourceColumnId !== columnId) {
        activeColumnTasks(target.workspace_id, sourceColumnId).forEach((item, index) => {
          item.position = (index + 1) * 10;
        });
      }
      return jsonResponse({ item: taskView(target) });
    }

    const taskMatch = path.match(/^\/api\/tasks\/(\d+)$/);
    if (taskMatch && method === 'GET') {
      const target = tasks.find((item) => item.id === Number(taskMatch[1]));
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      return jsonResponse({
        item: { ...taskView(target), checklist: [], attachments: [], activities: [] },
      });
    }
    if (taskMatch && method === 'PATCH') {
      const target = tasks.find((item) => item.id === Number(taskMatch[1]));
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      const body = requestBody(init);
      if ('column_id' in body) {
        const columnId = Number(body.column_id);
        const targetColumn = columns.find(
          (item) => item.id === columnId && item.workspace_id === target.workspace_id
        );
        if (!targetColumn) return jsonResponse({ error: 'invalid' }, 400);
        target.column_id = columnId;
        if (body.position === undefined) {
          const existing = activeColumnTasks(target.workspace_id, columnId, target.id);
          target.position = Math.max(0, ...existing.map((item) => item.position)) + 10;
        }
      }
      if ('position' in body) target.position = Number(body.position);
      if (typeof body.priority === 'string') target.priority = body.priority as Task['priority'];
      if (typeof body.title === 'string') target.title = body.title;
      if (typeof body.description === 'string') target.description = body.description;
      if ('start_date' in body) target.start_date = (body.start_date as string | null) ?? null;
      if ('due_date' in body) target.due_date = (body.due_date as string | null) ?? null;
      return jsonResponse({ item: taskView(target) });
    }

    const archiveMatch = path.match(/^\/api\/tasks\/(\d+)\/(archive|restore)$/);
    if (archiveMatch && method === 'POST') {
      const target = tasks.find((item) => item.id === Number(archiveMatch[1]));
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      target.archived_at = archiveMatch[2] === 'archive' ? '2026-12-31T05:00:00Z' : null;
      return jsonResponse({ item: taskView(target) });
    }

    return jsonResponse({ error: 'not found' }, 404);
  });

  return { fetchMock, columns, tasks };
}

const FIVE_COLUMNS: Column[] = [
  column({ id: 1, name: 'Ide', position: 10 }),
  column({ id: 2, name: 'Belum', position: 20 }),
  column({ id: 3, name: 'Jalan', position: 30 }),
  column({ id: 4, name: 'Review', position: 40 }),
  column({ id: 5, name: 'Selesai', position: 50, is_done: true }),
];

describe('kolom dinamis dan urutan kartu 4A', () => {
  beforeEach(() => {
    queryClient.clear();
    setPath('/');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('merender >3 kolom dinamis, pill Selesai hanya pada is_done, tombol + per kolom, dan + Tambah Kolom', async () => {
    createColumnsBackend({
      columns: FIVE_COLUMNS.map((item) => ({ ...item })),
      tasks: [
        task({ id: 1, title: 'Tugas ide', column_id: 1, column_name: 'Ide', position: 10 }),
        task({ id: 2, title: 'Tugas selesai', column_id: 5, column_name: 'Selesai', column_is_done: true, position: 10 }),
      ],
    });

    render(<App />);
    await screen.findByText('Tugas ide');

    for (const name of ['Ide', 'Belum', 'Jalan', 'Review', 'Selesai']) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    }
    expect(document.querySelectorAll('.column')).toHaveLength(5);
    for (const item of FIVE_COLUMNS) {
      const region = screen.getByRole('region', { name: item.name });
      const pill = region.querySelector('.column-done-pill');
      if (item.is_done) {
        expect(pill).toHaveTextContent('Selesai');
      } else {
        expect(pill).toBeNull();
      }
      expect(
        within(region).getByRole('button', { name: `Tambah tugas di kolom ${item.name}` })
      ).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: '+ Tambah Kolom' })).toBeInTheDocument();
    expect(document.querySelector('[draggable]')).toBeNull();
  });

  it('merender 1 kolom dinamis tanpa kolom hardcoded dan mengunci hapus kolom terakhir', async () => {
    const user = userEvent.setup();
    createColumnsBackend({
      columns: [column({ id: 1, name: 'Backlog', position: 10 })],
      tasks: [],
    });

    render(<App />);
    await screen.findByRole('heading', { name: 'Backlog' });

    expect(screen.getByRole('heading', { name: 'Backlog' })).toBeInTheDocument();
    expect(document.querySelectorAll('.column')).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'Belum' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Berjalan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Selesai' })).not.toBeInTheDocument();
    expect(document.querySelector('.column-done-pill')).toBeNull();

    await user.click(screen.getByRole('button', { name: '+ Tambah Kolom' }));
    expect(await screen.findByRole('heading', { name: 'Kelola Kolom' })).toBeInTheDocument();
    const row = document.querySelector('.column-manage-item[data-column-id="1"]') as HTMLElement;
    expect(within(row).getByRole('button', { name: 'Hapus kolom Backlog' })).toBeDisabled();
    expect(
      within(row).getByText('Terkunci: minimal harus ada 1 kolom di workspace.')
    ).toBeInTheDocument();
  });

  it('Kelola Kolom: tambah, ubah nama, toggle is_done, urutkan, hapus kolom kosong, dan kunci hapus kolom terisi', async () => {
    const user = userEvent.setup();
    const backend = createColumnsBackend({
      columns: [
        column({ id: 1, name: 'Belum', position: 10 }),
        column({ id: 2, name: 'Berjalan', position: 20 }),
        column({ id: 3, name: 'Selesai', position: 30, is_done: true }),
        column({ id: 4, name: 'Arsip Ide', position: 40 }),
      ],
      tasks: [
        task({ id: 1, title: 'Aktif satu', column_id: 1, position: 10 }),
        task({
          id: 2,
          title: 'Arsip satu',
          column_id: 1,
          position: 20,
          archived_at: '2026-12-30T02:00:00Z',
        }),
        task({ id: 3, title: 'Aktif dua', column_id: 2, column_name: 'Berjalan', position: 10 }),
      ],
    });

    render(<App />);
    await screen.findByText('Aktif satu');
    await user.click(screen.getAllByRole('button', { name: 'Kelola Kolom' })[0]);
    expect(await screen.findByRole('heading', { name: 'Kelola Kolom' })).toBeInTheDocument();

    const row1 = document.querySelector('.column-manage-item[data-column-id="1"]') as HTMLElement;
    expect(within(row1).getByRole('button', { name: 'Hapus kolom Belum' })).toBeDisabled();
    expect(
      within(row1).getByText('Terkunci: masih ada 1 tugas aktif / 1 terarsip di kolom ini.')
    ).toBeInTheDocument();
    const row2 = document.querySelector('.column-manage-item[data-column-id="2"]') as HTMLElement;
    expect(within(row2).getByRole('button', { name: 'Hapus kolom Berjalan' })).toBeDisabled();
    expect(
      within(row2).getByText('Terkunci: masih ada 1 tugas aktif / 0 terarsip di kolom ini.')
    ).toBeInTheDocument();
    const row4 = document.querySelector('.column-manage-item[data-column-id="4"]') as HTMLElement;
    expect(within(row4).getByRole('button', { name: 'Hapus kolom Arsip Ide' })).toBeEnabled();

    await user.type(screen.getByLabelText('Nama kolom'), 'Ide Baru');
    await user.click(screen.getByRole('checkbox', { name: 'Tandai sebagai kolom selesai' }));
    await user.click(screen.getByRole('button', { name: 'Tambah Kolom' }));
    await waitFor(() => {
      const call = backend.fetchMock.mock.calls.find(
        ([url, init]) => String(url) === '/api/workspaces/1/columns' && init?.method === 'POST'
      );
      expect(call).toBeTruthy();
      expect(requestBody(call?.[1])).toEqual({ name: 'Ide Baru', is_done: true });
    });
    expect((await screen.findAllByText('Ide Baru')).length).toBeGreaterThan(0);

    const rowBelum = document.querySelector('.column-manage-item[data-column-id="1"]') as HTMLElement;
    await user.click(within(rowBelum).getByRole('button', { name: 'Ubah nama kolom Belum' }));
    const renameInput = screen.getByLabelText('Ubah nama kolom Belum', { selector: 'input' });
    await user.clear(renameInput);
    await user.type(renameInput, 'Antrean');
    await user.click(within(rowBelum).getByRole('button', { name: 'Simpan' }));
    await waitFor(() => {
      const call = backend.fetchMock.mock.calls.find(
        ([url, init]) => String(url) === '/api/columns/1' && init?.method === 'PATCH'
      );
      expect(call).toBeTruthy();
      expect(requestBody(call?.[1])).toEqual({ name: 'Antrean' });
    });
    expect((await screen.findAllByText('Antrean')).length).toBeGreaterThan(0);

    const rowBerjalan = document.querySelector('.column-manage-item[data-column-id="2"]') as HTMLElement;
    await user.click(
      within(rowBerjalan).getByRole('checkbox', { name: 'Tandai Berjalan sebagai kolom selesai' })
    );
    await waitFor(() => {
      const call = backend.fetchMock.mock.calls.find(
        ([url, init]) => String(url) === '/api/columns/2' && init?.method === 'PATCH'
      );
      expect(call).toBeTruthy();
      expect(requestBody(call?.[1])).toEqual({ is_done: true });
    });

    const rowAntrean = document.querySelector('.column-manage-item[data-column-id="1"]') as HTMLElement;
    await user.click(within(rowAntrean).getByRole('button', { name: 'Turun urutan kolom Antrean' }));
    await waitFor(() => {
      const call = backend.fetchMock.mock.calls.find(
        ([url, init]) =>
          String(url) === '/api/workspaces/1/columns/reorder' && init?.method === 'POST'
      );
      expect(call).toBeTruthy();
      expect(requestBody(call?.[1])).toEqual({ column_ids: [2, 1, 3, 4, 5] });
    });

    const rowArsip = document.querySelector('.column-manage-item[data-column-id="4"]') as HTMLElement;
    await user.click(within(rowArsip).getByRole('button', { name: 'Hapus kolom Arsip Ide' }));
    await waitFor(() => {
      expect(
        backend.fetchMock.mock.calls.some(
          ([url, init]) => String(url) === '/api/columns/4' && init?.method === 'DELETE'
        )
      ).toBe(true);
    });
    await waitFor(() => expect(document.querySelector('.column-manage-item[data-column-id="4"]')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Tutup kelola kolom' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Kelola Kolom' })).not.toBeInTheDocument());

    expect(await screen.findByRole('heading', { name: 'Antrean' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ide Baru' })).toBeInTheDocument();
    const berjalanRegion = screen.getByRole('region', { name: 'Berjalan' });
    expect(berjalanRegion.querySelector('.column-done-pill')).toHaveTextContent('Selesai');
  });

  it('badge Terlambat/Hari ini mengikuti column_is_done', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-31T05:00:00Z'));
    const user = userEvent.setup();
    createColumnsBackend({
      columns: [
        column({ id: 1, name: 'Aktif', position: 10 }),
        column({ id: 2, name: 'Selesai', position: 20, is_done: true }),
      ],
      tasks: [
        task({ id: 1, title: 'Lewat aktif', column_id: 1, due_date: '2026-12-30', position: 10 }),
        task({ id: 2, title: 'Hari ini aktif', column_id: 1, due_date: '2026-12-31', position: 20 }),
        task({
          id: 3,
          title: 'Lewat selesai',
          column_id: 2,
          column_name: 'Selesai',
          column_is_done: true,
          due_date: '2026-12-30',
          position: 10,
        }),
        task({
          id: 4,
          title: 'Hari ini selesai',
          column_id: 2,
          column_name: 'Selesai',
          column_is_done: true,
          due_date: '2026-12-31',
          position: 20,
        }),
      ],
    });

    render(<App />);
    await screen.findByText('Lewat aktif');

    const card1 = document.querySelector('[data-task-id="1"]') as HTMLElement;
    const card2 = document.querySelector('[data-task-id="2"]') as HTMLElement;
    const card3 = document.querySelector('[data-task-id="3"]') as HTMLElement;
    const card4 = document.querySelector('[data-task-id="4"]') as HTMLElement;
    expect(within(card1).getByText('Terlambat')).toBeInTheDocument();
    expect(within(card2).getByText('Hari ini')).toBeInTheDocument();
    expect(within(card3).queryByText('Terlambat')).not.toBeInTheDocument();
    expect(within(card3).queryByText('Hari ini')).not.toBeInTheDocument();
    expect(within(card4).queryByText('Terlambat')).not.toBeInTheDocument();
    expect(within(card4).queryByText('Hari ini')).not.toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'Kelola Kolom' })[0]);
    await screen.findByRole('heading', { name: 'Kelola Kolom' });
    await user.click(screen.getByRole('checkbox', { name: 'Tandai Aktif sebagai kolom selesai' }));
    await user.click(screen.getByRole('button', { name: 'Tutup kelola kolom' }));
    await waitFor(() => {
      expect(within(card1).queryByText('Terlambat')).not.toBeInTheDocument();
      expect(within(card2).queryByText('Hari ini')).not.toBeInTheDocument();
    });
  });

  it('tombol urutan kartu Naik/Turun, nonaktif di ujung/filter, dan select pindah kolom dinamis', async () => {
    const user = userEvent.setup();
    const backend = createColumnsBackend({
      columns: [
        column({ id: 1, name: 'Belum', position: 10 }),
        column({ id: 2, name: 'Jalan', position: 20 }),
        column({ id: 3, name: 'Selesai', position: 30, is_done: true }),
      ],
      tasks: [
        task({ id: 1, title: 'Satu', column_id: 1, priority: 'tinggi', position: 10 }),
        task({ id: 2, title: 'Dua', column_id: 1, priority: 'sedang', position: 20 }),
        task({ id: 3, title: 'Tiga', column_id: 1, priority: 'rendah', position: 30 }),
      ],
    });

    render(<App />);
    await screen.findByText('Satu');
    const card = (id: number) => document.querySelector(`[data-task-id="${id}"]`) as HTMLElement;

    expect(within(card(1)).getByRole('button', { name: 'Naikkan urutan kartu' })).toBeDisabled();
    expect(within(card(1)).getByRole('button', { name: 'Turunkan urutan kartu' })).toBeEnabled();
    expect(within(card(2)).getByRole('button', { name: 'Naikkan urutan kartu' })).toBeEnabled();
    expect(within(card(2)).getByRole('button', { name: 'Turunkan urutan kartu' })).toBeEnabled();
    expect(within(card(3)).getByRole('button', { name: 'Naikkan urutan kartu' })).toBeEnabled();
    expect(within(card(3)).getByRole('button', { name: 'Turunkan urutan kartu' })).toBeDisabled();

    await user.click(within(card(1)).getByRole('button', { name: 'Turunkan urutan kartu' }));
    await waitFor(() => {
      const call = backend.fetchMock.mock.calls.find(
        ([url, init]) => String(url) === '/api/tasks/1/move' && init?.method === 'POST'
      );
      expect(call).toBeTruthy();
      expect(requestBody(call?.[1])).toEqual({ column_id: 1, target_index: 1 });
    });
    await waitFor(() => {
      const order = Array.from(document.querySelectorAll('.column[data-column-id="1"] [data-task-id]')).map(
        (node) => node.getAttribute('data-task-id')
      );
      expect(order).toEqual(['2', '1', '3']);
    });

    const searchRegion = screen.getByRole('search');
    await user.type(
      within(searchRegion).getByPlaceholderText('Cari judul atau deskripsi...'),
      'Satu'
    );
    await waitFor(() => expect(screen.queryByText('Dua')).not.toBeInTheDocument());
    expect(within(card(1)).getByRole('button', { name: 'Naikkan urutan kartu' })).toBeDisabled();
    expect(within(card(1)).getByRole('button', { name: 'Turunkan urutan kartu' })).toBeDisabled();
    await user.click(within(searchRegion).getByRole('button', { name: 'Hapus pencarian' }));
    await screen.findByText('Dua');

    const selectDua = screen.getByLabelText('Pindah kolom untuk Dua') as HTMLSelectElement;
    expect(Array.from(selectDua.options).map((option) => option.textContent)).toEqual([
      'Belum',
      'Jalan',
      'Selesai',
    ]);
    await user.selectOptions(selectDua, '2');
    await waitFor(() => {
      const call = backend.fetchMock.mock.calls.find(
        ([url, init]) => String(url) === '/api/tasks/2' && init?.method === 'PATCH'
      );
      expect(call).toBeTruthy();
      expect(requestBody(call?.[1])).toEqual({ column_id: 2 });
    });
    await waitFor(() => {
      const jalan = screen.getByRole('region', { name: 'Jalan' });
      expect(within(jalan).getByText('Dua')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Detail Tiga' }));
    await screen.findByLabelText('Judul tugas');
    const detailSelect = screen.getByLabelText('Kolom') as HTMLSelectElement;
    expect(Array.from(detailSelect.options).map((option) => option.textContent)).toEqual([
      'Belum',
      'Jalan',
      'Selesai',
    ]);
    await user.selectOptions(detailSelect, '2');
    await waitFor(() => {
      const calls = backend.fetchMock.mock.calls.filter(
        ([url, init]) => String(url) === '/api/tasks/3' && init?.method === 'PATCH'
      );
      expect(calls.length).toBeGreaterThan(0);
      expect(requestBody(calls[calls.length - 1]?.[1])).toEqual({ column_id: 2 });
    });
  });
});
