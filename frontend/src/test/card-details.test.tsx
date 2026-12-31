import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { queryClient } from '../lib/queryClient';
import { todayWIB } from '../lib/date';
import type { Label, TaskDetail, TaskPriority } from '../lib/types';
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
} from './helpers';

function detail(overrides: Parameters<typeof makeTask>[0]): TaskDetail {
  return { ...makeTask(overrides), checklist: [], attachments: [], activities: [] };
}

function syncTask(item: TaskDetail): void {
  item.checklist_done = item.checklist.filter((entry) => entry.is_done).length;
  item.checklist_total = item.checklist.length;
  item.attachment_count = item.attachments.length;
  item.comment_count = item.activities.filter((entry) => entry.kind === 'comment').length;
}

function createServer(initialTasks: TaskDetail[], initialLabels: Label[]) {
  const tasks = initialTasks;
  const labels = initialLabels;
  let nextChecklistId = 100;
  let nextAttachmentId = 200;
  let nextActivityId = 300;
  let nextLabelId = 50;

  const fetchMock = mockFetch((url, init) => {
    const method = init?.method ?? 'GET';
    const parsed = new URL(url, 'http://localhost');
    const path = parsed.pathname;

    if (path === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
    if (path === '/api/workspaces' && method === 'GET') {
      return jsonResponse({
        items: [
          {
            id: 1,
            name: 'Pribadi',
            task_count: tasks.filter((item) => item.workspace_id === 1 && item.archived_at === null).length,
            archived_count: tasks.filter((item) => item.workspace_id === 1 && item.archived_at !== null).length,
          },
          { id: 2, name: 'Pekerjaan', task_count: 0, archived_count: 0 },
        ],
      });
    }
    if (path === '/api/workspaces/1/labels' && method === 'GET') {
      return jsonResponse({ items: labels });
    }
    const columnsMatch = path.match(/^\/api\/workspaces\/(\d+)\/columns$/);
    if (columnsMatch && method === 'GET') {
      return jsonResponse({ items: defaultColumns(Number(columnsMatch[1])) });
    }
    if (path === '/api/workspaces/1/labels' && method === 'POST') {
      const body = requestBody(init);
      const name = String(body.name);
      if (labels.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
        return jsonResponse({ error: 'duplicate' }, 409);
      }
      const created = makeLabel({
        id: nextLabelId++,
        name,
        color_token: (body.color_token as Label['color_token']) ?? 'blue',
      });
      labels.push(created);
      return jsonResponse({ item: created }, 201);
    }
    const labelMatch = path.match(/^\/api\/labels\/(\d+)$/);
    if (labelMatch && method === 'PATCH') {
      const id = Number(labelMatch[1]);
      const target = labels.find((item) => item.id === id);
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      const body = requestBody(init);
      const name = String(body.name);
      if (labels.some((item) => item.id !== id && item.name.toLowerCase() === name.toLowerCase())) {
        return jsonResponse({ error: 'duplicate' }, 409);
      }
      target.name = name;
      target.color_token = body.color_token as Label['color_token'];
      return jsonResponse({ item: target });
    }
    if (labelMatch && method === 'DELETE') {
      const id = Number(labelMatch[1]);
      const index = labels.findIndex((item) => item.id === id);
      if (index < 0) return jsonResponse({ error: 'not found' }, 404);
      labels.splice(index, 1);
      for (const item of tasks) {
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
      const items = searched.filter((item) => !priority || item.priority === priority);
      return jsonResponse({ items, counts, archived_count: archivedCount });
    }

    const taskMatch = path.match(/^\/api\/tasks\/(\d+)$/);
    if (taskMatch) {
      const id = Number(taskMatch[1]);
      const target = tasks.find((item) => item.id === id);
      if (method === 'GET') {
        if (!target) return jsonResponse({ error: 'not found' }, 404);
        syncTask(target);
        return jsonResponse({ item: target });
      }
      if (method === 'PATCH') {
        if (!target) return jsonResponse({ error: 'not found' }, 404);
        const body = requestBody(init);
        if (Array.isArray(body.label_ids)) {
          const ids = body.label_ids.map(Number);
          target.labels = labels.filter((entry) => ids.includes(entry.id));
        }
        if (typeof body.column_id === 'number' && body.column_id !== target.column_id) {
          const oldName = target.column_name;
          const nextColumn = defaultColumns().find((entry) => entry.id === body.column_id);
          target.column_id = body.column_id;
          target.column_name = nextColumn?.name ?? target.column_name;
          target.column_is_done = nextColumn?.is_done ?? false;
          target.activities.push({
            id: nextActivityId++,
            task_id: target.id,
            kind: 'system',
            body: `Kolom diubah dari ${oldName} ke ${target.column_name}`,
            created_at: '2026-12-31T05:00:00Z',
          });
        }
        if (typeof body.priority === 'string') target.priority = body.priority as TaskPriority;
        if (typeof body.title === 'string') target.title = body.title;
        if (typeof body.description === 'string') target.description = body.description;
        if ('start_date' in body) target.start_date = (body.start_date as string | null) ?? null;
        if ('due_date' in body) target.due_date = (body.due_date as string | null) ?? null;
        syncTask(target);
        return jsonResponse({ item: target });
      }
      if (method === 'DELETE') {
        const index = tasks.findIndex((item) => item.id === id);
        if (index < 0) return jsonResponse({ error: 'not found' }, 404);
        tasks.splice(index, 1);
        return noContentResponse();
      }
    }

    const archiveMatch = path.match(/^\/api\/tasks\/(\d+)\/(archive|restore)$/);
    if (archiveMatch && method === 'POST') {
      const target = tasks.find((item) => item.id === Number(archiveMatch[1]));
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      const archive = archiveMatch[2] === 'archive';
      target.archived_at = archive ? '2026-12-31T05:00:00Z' : null;
      target.activities.push({
        id: nextActivityId++,
        task_id: target.id,
        kind: 'system',
        body: archive ? 'Tugas diarsipkan' : 'Tugas dipulihkan',
        created_at: '2026-12-31T05:00:00Z',
      });
      return jsonResponse({ item: target });
    }

    const checklistMatch = path.match(/^\/api\/tasks\/(\d+)\/checklist(?:\/(\d+))?$/);
    if (checklistMatch) {
      const target = tasks.find((item) => item.id === Number(checklistMatch[1]));
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      const itemId = checklistMatch[2] ? Number(checklistMatch[2]) : null;
      if (method === 'POST') {
        const body = requestBody(init);
        const created = {
          id: nextChecklistId++,
          task_id: target.id,
          title: String(body.title),
          is_done: false,
          position: target.checklist.length,
          created_at: '2026-12-31T05:00:00Z',
        };
        target.checklist.push(created);
        syncTask(target);
        return jsonResponse({ item: created }, 201);
      }
      const existing = target.checklist.find((entry) => entry.id === itemId);
      if (!existing) return jsonResponse({ error: 'not found' }, 404);
      if (method === 'PATCH') {
        const body = requestBody(init);
        if (typeof body.title === 'string') existing.title = body.title;
        if (typeof body.is_done === 'boolean') existing.is_done = body.is_done;
        syncTask(target);
        return jsonResponse({ item: existing });
      }
      if (method === 'DELETE') {
        target.checklist = target.checklist.filter((entry) => entry.id !== itemId);
        syncTask(target);
        return noContentResponse();
      }
    }

    const attachmentMatch = path.match(/^\/api\/tasks\/(\d+)\/attachments(?:\/(\d+))?$/);
    if (attachmentMatch) {
      const target = tasks.find((item) => item.id === Number(attachmentMatch[1]));
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      const attachmentId = attachmentMatch[2] ? Number(attachmentMatch[2]) : null;
      if (method === 'POST') {
        const body = requestBody(init);
        const created = {
          id: nextAttachmentId++,
          task_id: target.id,
          title: String(body.title),
          url: String(body.url),
          created_at: '2026-12-31T05:00:00Z',
        };
        target.attachments.push(created);
        syncTask(target);
        return jsonResponse({ item: created }, 201);
      }
      if (method === 'DELETE') {
        target.attachments = target.attachments.filter((entry) => entry.id !== attachmentId);
        syncTask(target);
        return noContentResponse();
      }
    }

    const activityMatch = path.match(/^\/api\/tasks\/(\d+)\/activities(?:\/(\d+))?$/);
    if (activityMatch) {
      const target = tasks.find((item) => item.id === Number(activityMatch[1]));
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      const activityId = activityMatch[2] ? Number(activityMatch[2]) : null;
      if (method === 'POST') {
        const body = requestBody(init);
        const created = {
          id: nextActivityId++,
          task_id: target.id,
          kind: 'comment' as const,
          body: String(body.body),
          created_at: '2026-12-31T05:00:00Z',
        };
        target.activities.push(created);
        syncTask(target);
        return jsonResponse({ item: created }, 201);
      }
      if (method === 'DELETE') {
        const entry = target.activities.find((item) => item.id === activityId);
        if (!entry) return jsonResponse({ error: 'not found' }, 404);
        if (entry.kind !== 'comment') return jsonResponse({ error: 'system' }, 400);
        target.activities = target.activities.filter((item) => item.id !== activityId);
        syncTask(target);
        return noContentResponse();
      }
    }

    return jsonResponse({ error: 'not found' }, 404);
  });

  return { fetchMock, tasks, labels };
}

describe('detail kartu v1.2', () => {
  beforeEach(() => {
    queryClient.clear();
    setPath('/');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-31T05:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('menghitung hari ini WIB dan kartu board ringkas menampilkan badge yang benar', async () => {
    expect(todayWIB(new Date('2026-12-31T17:30:00Z'))).toBe('2027-01-01');
    const backend = makeLabel({ id: 1, name: 'Backend', color_token: 'blue' });
    const tasks: TaskDetail[] = [
      detail({
        id: 1,
        title: 'Rilis mingguan',
        description: 'Baris satu\nBaris dua',
        column_id: 2,
        column_name: 'Berjalan',
        column_is_done: false,
        priority: 'tinggi',
        start_date: '2026-12-30',
        due_date: '2026-12-31',
        labels: [backend],
        checklist_done: 2,
        checklist_total: 5,
        attachment_count: 1,
        comment_count: 2,
      }),
      detail({ id: 2, title: 'Terlambat satu', column_id: 1, column_name: 'Belum', column_is_done: false, due_date: '2026-12-30' }),
      detail({ id: 3, title: 'Sudah selesai', column_id: 3, column_name: 'Selesai', column_is_done: true, due_date: '2026-12-30' }),
      detail({
        id: 4,
        title: 'Sudah diarsip',
        column_id: 1,
        column_name: 'Belum',
        column_is_done: false,
        due_date: '2026-12-30',
        archived_at: '2026-12-30T03:00:00Z',
      }),
    ];
    createServer(tasks, [backend]);

    render(<App />);
    await screen.findByText('Rilis mingguan');

    const card1 = document.querySelector('[data-task-id="1"]') as HTMLElement;
    expect(within(card1).getByText('Backend')).toBeInTheDocument();
    expect(within(card1).getByText('2026-12-30–2026-12-31')).toBeInTheDocument();
    expect(within(card1).getByText('Hari ini')).toBeInTheDocument();
    expect(within(card1).getByText('2/5')).toBeInTheDocument();
    expect(within(card1).getByText('1')).toBeInTheDocument();
    expect(within(card1).getByText('2')).toBeInTheDocument();

    const card2 = document.querySelector('[data-task-id="2"]') as HTMLElement;
    expect(within(card2).getByText('Terlambat')).toBeInTheDocument();

    const card3 = document.querySelector('[data-task-id="3"]') as HTMLElement;
    expect(within(card3).queryByText('Terlambat')).not.toBeInTheDocument();
    expect(within(card3).queryByText('Hari ini')).not.toBeInTheDocument();

    expect(document.querySelector('[data-task-id="4"]')).toBeNull();
    expect(screen.queryByRole('button', { name: /Hapus Rilis mingguan/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Ubah Rilis mingguan/ })).not.toBeInTheDocument();
  }, 15000);

  it('panel detail: deskripsi multiline, checklist, lampiran link validasi, dan komentar vs system', async () => {
    const user = userEvent.setup();
    const backend = makeLabel({ id: 1, name: 'Backend', color_token: 'blue' });
    const rilis = makeLabel({ id: 2, name: 'Rilis', color_token: 'teal' });
    const tasks: TaskDetail[] = [
      detail({
        id: 1,
        title: 'Rilis mingguan',
        description: 'Baris satu\nBaris dua',
        column_id: 2,
        column_name: 'Berjalan',
        column_is_done: false,
        priority: 'tinggi',
        start_date: '2026-12-30',
        due_date: '2026-12-31',
        labels: [backend],
      }),
    ];
    tasks[0].checklist = [
      { id: 11, task_id: 1, title: 'Siapkan rilis', is_done: true, position: 0, created_at: '2026-12-30T01:00:00Z' },
      { id: 12, task_id: 1, title: 'Cek migrasi', is_done: true, position: 1, created_at: '2026-12-30T01:00:00Z' },
      { id: 13, task_id: 1, title: 'Uji smoke', is_done: false, position: 2, created_at: '2026-12-30T01:00:00Z' },
      { id: 14, task_id: 1, title: 'Catat rilis', is_done: false, position: 3, created_at: '2026-12-30T01:00:00Z' },
      { id: 15, task_id: 1, title: 'Bereskan', is_done: false, position: 4, created_at: '2026-12-30T01:00:00Z' },
    ];
    tasks[0].attachments = [
      { id: 21, task_id: 1, title: '', url: 'https://docs.contoh.id/panduan', created_at: '2026-12-30T01:00:00Z' },
    ];
    tasks[0].activities = [
      { id: 31, task_id: 1, kind: 'comment', body: 'Catatan manual', created_at: '2026-12-30T02:00:00Z' },
      { id: 32, task_id: 1, kind: 'system', body: 'Kolom diubah dari Belum ke Berjalan', created_at: '2026-12-30T03:00:00Z' },
    ];
    syncTask(tasks[0]);
    const { fetchMock } = createServer(tasks, [backend, rilis]);

    render(<App />);
    await screen.findByText('Rilis mingguan');
    await user.click(screen.getByRole('button', { name: 'Buka detail Rilis mingguan' }));
    await screen.findByLabelText('Judul tugas');

    const description = screen.getByLabelText('Deskripsi') as HTMLTextAreaElement;
    expect(description.value).toBe('Baris satu\nBaris dua');
    expect(screen.getByText('20 / 10.000')).toBeInTheDocument();
    fireEvent.change(description, { target: { value: 'Baris satu\nBaris dua\nBaris tiga' } });
    await user.click(screen.getByRole('button', { name: 'Simpan Deskripsi' }));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) => String(url) === '/api/tasks/1' && init?.method === 'PATCH'
      );
      expect(requestBody(call?.[1])).toEqual({ description: 'Baris satu\nBaris dua\nBaris tiga' });
    });

    const checklistSection = screen.getByRole('region', { name: 'Checklist' });
    expect(within(checklistSection).getByText('2/5')).toBeInTheDocument();
    expect(within(checklistSection).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
    await user.click(within(checklistSection).getByLabelText('Tandai Uji smoke'));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url) === '/api/tasks/1/checklist/13' &&
            init?.method === 'PATCH' &&
            requestBody(init).is_done === true
        )
      ).toBe(true);
    });
    await user.type(within(checklistSection).getByLabelText('Item checklist baru'), 'Item baru');
    await user.click(within(checklistSection).getByRole('button', { name: 'Tambah' }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url) === '/api/tasks/1/checklist' &&
            init?.method === 'POST' &&
            requestBody(init).title === 'Item baru'
        )
      ).toBe(true);
    });
    await user.click(within(checklistSection).getByRole('button', { name: 'Ubah item Siapkan rilis' }));
    const editInput = within(checklistSection).getByLabelText('Ubah item checklist');
    await user.clear(editInput);
    await user.type(editInput, 'Siapkan rilis final');
    await user.click(within(checklistSection).getByRole('button', { name: 'Simpan' }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url) === '/api/tasks/1/checklist/11' &&
            init?.method === 'PATCH' &&
            requestBody(init).title === 'Siapkan rilis final'
        )
      ).toBe(true);
    });
    await user.click(within(checklistSection).getByRole('button', { name: 'Hapus item Bereskan' }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => String(url) === '/api/tasks/1/checklist/15' && init?.method === 'DELETE'
        )
      ).toBe(true);
    });

    const attachmentSection = screen.getByRole('region', { name: 'Lampiran Link' });
    const existingLink = within(attachmentSection).getByRole('link', { name: 'docs.contoh.id' });
    expect(existingLink).toHaveAttribute('target', '_blank');
    expect(existingLink).toHaveAttribute('rel', 'noopener noreferrer');
    const urlInput = within(attachmentSection).getByLabelText('URL link');
    await user.type(urlInput, 'javascript:alert(1)');
    await user.click(within(attachmentSection).getByRole('button', { name: 'Tambah Lampiran' }));
    expect(within(attachmentSection).getByText('URL harus diawali http:// atau https://.')).toBeInTheDocument();
    await user.clear(urlInput);
    await user.type(urlInput, 'data:text/html,hi');
    await user.click(within(attachmentSection).getByRole('button', { name: 'Tambah Lampiran' }));
    expect(within(attachmentSection).getByText('URL harus diawali http:// atau https://.')).toBeInTheDocument();
    await user.clear(urlInput);
    await user.type(urlInput, 'file:///etc/passwd');
    await user.click(within(attachmentSection).getByRole('button', { name: 'Tambah Lampiran' }));
    expect(within(attachmentSection).getByText('URL harus diawali http:// atau https://.')).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) => String(url) === '/api/tasks/1/attachments' && init?.method === 'POST'
      )
    ).toHaveLength(0);
    await user.clear(urlInput);
    await user.type(urlInput, 'https://contoh.id/dokumen');
    await user.click(within(attachmentSection).getByRole('button', { name: 'Tambah Lampiran' }));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) => String(url) === '/api/tasks/1/attachments' && init?.method === 'POST'
      );
      expect(requestBody(call?.[1])).toEqual({ title: '', url: 'https://contoh.id/dokumen' });
    });
    expect(await within(attachmentSection).findByRole('link', { name: 'contoh.id' })).toBeInTheDocument();

    const activitySection = screen.getByRole('region', { name: 'Komentar & Aktivitas' });
    const items = activitySection.querySelectorAll('.activity-item');
    expect(items).toHaveLength(2);
    expect(within(items[0] as HTMLElement).getByRole('button', { name: 'Hapus komentar' })).toBeInTheDocument();
    expect(within(items[1] as HTMLElement).queryByRole('button')).not.toBeInTheDocument();
    await user.type(within(activitySection).getByLabelText('Komentar baru'), 'Komentar baru');
    await user.click(within(activitySection).getByRole('button', { name: 'Kirim Komentar' }));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) => String(url) === '/api/tasks/1/activities' && init?.method === 'POST'
      );
      expect(requestBody(call?.[1])).toEqual({ body: 'Komentar baru' });
    });
    const commentDeleteButtons = await within(activitySection).findAllByRole('button', { name: 'Hapus komentar' });
    expect(commentDeleteButtons).toHaveLength(2);
    await user.click(commentDeleteButtons[0]);
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => String(url) === '/api/tasks/1/activities/31' && init?.method === 'DELETE'
        )
      ).toBe(true);
    });
  }, 15000);

  it('panel detail: toggle label, validasi tanggal, auto-log system, dan arsip/pulihkan', async () => {
    const user = userEvent.setup();
    const backend = makeLabel({ id: 1, name: 'Backend', color_token: 'blue' });
    const rilis = makeLabel({ id: 2, name: 'Rilis', color_token: 'teal' });
    const tasks: TaskDetail[] = [
      detail({
        id: 1,
        title: 'Rilis mingguan',
        column_id: 1,
        column_name: 'Belum',
        column_is_done: false,
        priority: 'sedang',
        start_date: '2026-12-30',
        due_date: '2026-12-31',
        labels: [backend],
      }),
    ];
    const { fetchMock } = createServer(tasks, [backend, rilis]);

    render(<App />);
    await screen.findByText('Rilis mingguan');
    await user.click(screen.getByRole('button', { name: 'Detail Rilis mingguan' }));
    await screen.findByLabelText('Judul tugas');

    const labelGroup = screen.getByRole('group', { name: 'Toggle label' });
    expect(within(labelGroup).getByRole('button', { name: 'Backend' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(labelGroup).getByRole('button', { name: 'Rilis' }));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([url, init]) => String(url) === '/api/tasks/1' && init?.method === 'PATCH'
      );
      expect(requestBody(call?.[1])).toEqual({ label_ids: [1, 2] });
    });
    await user.click(within(labelGroup).getByRole('button', { name: 'Backend' }));
    await waitFor(() => {
      const calls = fetchMock.mock.calls.filter(
        ([url, init]) => String(url) === '/api/tasks/1' && init?.method === 'PATCH'
      );
      expect(requestBody(calls[calls.length - 1]?.[1])).toEqual({ label_ids: [2] });
    });

    const startInput = screen.getByLabelText('Tanggal Mulai');
    const dueInput = screen.getByLabelText('Tanggal Target');
    await user.clear(startInput);
    await user.type(startInput, '2027-01-05');
    expect(await screen.findByText('Tanggal mulai tidak boleh lebih besar dari tanggal target.')).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) =>
          String(url) === '/api/tasks/1' &&
          init?.method === 'PATCH' &&
          'start_date' in requestBody(init)
      )
    ).toHaveLength(0);
    await user.clear(dueInput);
    await user.type(dueInput, '2027-01-10');
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url) === '/api/tasks/1' &&
            init?.method === 'PATCH' &&
            requestBody(init).due_date === '2027-01-10'
        )
      ).toBe(true);
    });
    await user.clear(startInput);
    await user.type(startInput, '2027-01-05');
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url) === '/api/tasks/1' &&
            init?.method === 'PATCH' &&
            requestBody(init).start_date === '2027-01-05'
        )
      ).toBe(true);
    });

    await user.selectOptions(screen.getByLabelText('Kolom'), '3');
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url) === '/api/tasks/1' &&
            init?.method === 'PATCH' &&
            requestBody(init).column_id === 3
        )
      ).toBe(true);
    });
    expect(await screen.findByText('Kolom diubah dari Belum ke Selesai')).toBeInTheDocument();
    expect(screen.queryByText('Hari ini')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Arsipkan' }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => String(url) === '/api/tasks/1/archive' && init?.method === 'POST'
        )
      ).toBe(true);
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Arsip (1)' }).length).toBeGreaterThan(0));
  }, 15000);
});
