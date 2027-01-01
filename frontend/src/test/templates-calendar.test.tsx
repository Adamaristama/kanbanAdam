import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { queryClient } from '../lib/queryClient';
import {
  addDays,
  addMonths,
  longDateLabel,
  monthGridDates,
  monthHasTasks,
  monthLabel,
  parseIsoDate,
  tasksOnDate,
  toIsoDate,
  WEEKDAY_SHORT_ID,
} from '../lib/calendar';
import { todayWIB } from '../lib/date';
import type {
  CardTemplate,
  Column,
  Task,
  TaskDetail,
  Workspace,
  WorkspaceTemplate,
} from '../lib/types';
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

interface BackendOptions {
  tasks?: Task[];
  workspaces?: Workspace[];
  columns?: Column[];
  cardTemplates?: CardTemplate[];
  workspaceTemplates?: WorkspaceTemplate[];
}

function builtinWorkspaceTemplates(): WorkspaceTemplate[] {
  return [
    {
      id: 1,
      name: 'Kanban Dasar',
      is_builtin: true,
      columns: [
        { name: 'Belum', is_done: false },
        { name: 'Berjalan', is_done: false },
        { name: 'Selesai', is_done: true },
      ],
      custom_fields: [],
    },
    {
      id: 2,
      name: 'Proyek Klien',
      is_builtin: true,
      columns: [
        { name: 'Masuk', is_done: false },
        { name: 'Dikerjakan', is_done: false },
        { name: 'Menunggu Klien', is_done: false },
        { name: 'Selesai', is_done: true },
      ],
      custom_fields: [
        { name: 'Klien', field_type: 'teks', prefix: '', options: [], show_on_card: true },
        { name: 'Nilai Proyek', field_type: 'angka', prefix: 'Rp', options: [], show_on_card: true },
        {
          name: 'Status Pembayaran',
          field_type: 'pilihan',
          prefix: '',
          options: ['Belum Bayar', 'DP', 'Lunas'],
          show_on_card: true,
        },
        { name: 'Nomor WhatsApp', field_type: 'teks', prefix: '', options: [], show_on_card: false },
        { name: 'Tanggal Kickoff', field_type: 'tanggal', prefix: '', options: [], show_on_card: false },
        { name: 'Kontrak Ditandatangani', field_type: 'checkbox', prefix: '', options: [], show_on_card: false },
      ],
    },
    {
      id: 3,
      name: 'Produksi Konten',
      is_builtin: true,
      columns: [
        { name: 'Ide', is_done: false },
        { name: 'Naskah', is_done: false },
        { name: 'Produksi', is_done: false },
        { name: 'Tayang', is_done: true },
      ],
      custom_fields: [
        {
          name: 'Kanal',
          field_type: 'pilihan',
          prefix: '',
          options: ['Blog', 'Video', 'Media Sosial'],
          show_on_card: true,
        },
        { name: 'Jadwal Tayang', field_type: 'tanggal', prefix: '', options: [], show_on_card: true },
      ],
    },
  ];
}

function createBackend(options: BackendOptions = {}) {
  const tasks = options.tasks ?? [];
  const workspaces = options.workspaces ?? [workspace({ id: 1, name: 'Pribadi' })];
  const columns = options.columns ?? defaultColumns(1);
  const cardTemplates = options.cardTemplates ?? [];
  const workspaceTemplates = options.workspaceTemplates ?? builtinWorkspaceTemplates();
  let nextTaskId = Math.max(0, ...tasks.map((item) => item.id)) + 1;
  let nextColumnId = Math.max(0, ...columns.map((item) => item.id)) + 1;
  let nextWorkspaceId = Math.max(0, ...workspaces.map((item) => item.id)) + 1;
  let nextCardTemplateId = Math.max(0, ...cardTemplates.map((item) => item.id)) + 1;
  let nextWorkspaceTemplateId = Math.max(0, ...workspaceTemplates.map((item) => item.id)) + 1;

  function workspaceViews(): Workspace[] {
    return workspaces.map((item) => ({
      ...item,
      task_count: tasks.filter((entry) => entry.workspace_id === item.id && entry.archived_at === null).length,
      archived_count: tasks.filter((entry) => entry.workspace_id === item.id && entry.archived_at !== null).length,
    }));
  }

  function columnViews(workspaceId: number): Column[] {
    return columns
      .filter((item) => item.workspace_id === workspaceId)
      .sort((a, b) => a.position - b.position || a.id - b.id)
      .map((item) => ({
        ...item,
        task_count: tasks.filter(
          (entry) => entry.workspace_id === workspaceId && entry.column_id === item.id && entry.archived_at === null
        ).length,
        archived_count: tasks.filter(
          (entry) => entry.workspace_id === workspaceId && entry.column_id === item.id && entry.archived_at !== null
        ).length,
      }));
  }

  function taskDetail(item: Task): TaskDetail {
    const checklist = Array.from({ length: item.checklist_total }, (_, index) => ({
      id: index + 1,
      task_id: item.id,
      title: `Item ${index + 1}`,
      is_done: false,
      position: (index + 1) * 10,
      created_at: '2026-12-31T00:00:00Z',
    }));
    return { ...item, checklist, attachments: [], activities: [] };
  }

  const fetchMock = mockFetch((url, init) => {
    const method = init?.method ?? 'GET';
    const parsed = new URL(url, 'http://localhost');
    const path = parsed.pathname;

    if (path === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
    if (path === '/api/workspaces' && method === 'GET') {
      return jsonResponse({ items: workspaceViews() });
    }
    if (path === '/api/workspaces' && method === 'POST') {
      const body = requestBody(init);
      const name = String(body.name ?? '').trim();
      if (!name || name.length > 60) return jsonResponse({ error: 'invalid' }, 400);
      if (workspaces.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
        return jsonResponse({ error: 'duplicate' }, 409);
      }
      const templateId = body.template_id === undefined ? null : Number(body.template_id);
      let template: WorkspaceTemplate | undefined;
      if (templateId !== null) {
        template = workspaceTemplates.find((item) => item.id === templateId);
        if (!template) return jsonResponse({ error: 'not found' }, 404);
      }
      const created = workspace({ id: nextWorkspaceId++, name });
      workspaces.push(created);
      const templateColumns = template
        ? template.columns
        : [
            { name: 'Belum', is_done: false },
            { name: 'Berjalan', is_done: false },
            { name: 'Selesai', is_done: true },
          ];
      templateColumns.forEach((col, index) => {
        columns.push({
          id: nextColumnId++,
          workspace_id: created.id,
          name: col.name,
          position: (index + 1) * 10,
          is_done: col.is_done,
          task_count: 0,
          archived_count: 0,
        });
      });
      return jsonResponse({ item: workspaceViews().find((item) => item.id === created.id) }, 201);
    }

    const labelsMatch = path.match(/^\/api\/workspaces\/(\d+)\/labels$/);
    if (labelsMatch && method === 'GET') return jsonResponse({ items: [] });

    const customFieldsMatch = path.match(/^\/api\/workspaces\/(\d+)\/custom-fields$/);
    if (customFieldsMatch && method === 'GET') return jsonResponse({ items: [] });

    const columnsMatch = path.match(/^\/api\/workspaces\/(\d+)\/columns$/);
    if (columnsMatch && method === 'GET') {
      return jsonResponse({ items: columnViews(Number(columnsMatch[1])) });
    }

    if (path === '/api/tasks' && method === 'GET') {
      const workspaceId = Number(parsed.searchParams.get('workspace_id'));
      const q = (parsed.searchParams.get('q') ?? '').toLowerCase();
      const priority = parsed.searchParams.get('priority') ?? '';
      const archived = parsed.searchParams.get('archived') === 'true';
      const workspaceTasks = tasks.filter((item) => item.workspace_id === workspaceId);
      const archivedCount = workspaceTasks.filter((item) => item.archived_at !== null).length;
      const active = workspaceTasks.filter((item) =>
        archived ? item.archived_at !== null : item.archived_at === null
      );
      const searched = active.filter(
        (item) => !q || item.title.toLowerCase().includes(q) || item.description.toLowerCase().includes(q)
      );
      const counts = countsOf(searched);
      const items = searched.filter((item) => !priority || item.priority === priority);
      return jsonResponse({ items, counts, archived_count: archivedCount });
    }
    if (path === '/api/tasks' && method === 'POST') {
      const body = requestBody(init);
      const workspaceId = Number(body.workspace_id);
      const columnId = Number(body.column_id);
      const col = columns.find((item) => item.id === columnId);
      const checklistItems = Array.isArray(body.checklist_items) ? (body.checklist_items as string[]) : [];
      const created = task({
        id: nextTaskId++,
        workspace_id: workspaceId,
        title: String(body.title),
        description: String(body.description ?? ''),
        column_id: columnId,
        column_name: col?.name ?? 'Belum',
        column_is_done: col?.is_done ?? false,
        priority: (body.priority as Task['priority']) ?? 'sedang',
        start_date: (body.start_date as string | null) ?? null,
        due_date: (body.due_date as string | null) ?? null,
        checklist_total: checklistItems.length,
      });
      tasks.push(created);
      return jsonResponse({ item: created }, 201);
    }

    const taskMatch = path.match(/^\/api\/tasks\/(\d+)$/);
    if (taskMatch) {
      const id = Number(taskMatch[1]);
      const target = tasks.find((item) => item.id === id);
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      if (method === 'GET') return jsonResponse({ item: taskDetail(target) });
      if (method === 'PATCH') {
        const body = requestBody(init);
        if (typeof body.title === 'string') target.title = body.title;
        if (typeof body.description === 'string') target.description = body.description;
        if (typeof body.priority === 'string') target.priority = body.priority as Task['priority'];
        if (body.start_date !== undefined) target.start_date = body.start_date as string | null;
        if (body.due_date !== undefined) target.due_date = body.due_date as string | null;
        if (body.column_id !== undefined) {
          const col = columns.find((item) => item.id === Number(body.column_id));
          target.column_id = Number(body.column_id);
          target.column_name = col?.name ?? target.column_name;
          target.column_is_done = col?.is_done ?? target.column_is_done;
        }
        return jsonResponse({ item: target });
      }
    }

    if (path === '/api/card-templates' && method === 'GET') {
      return jsonResponse({ items: cardTemplates });
    }
    if (path === '/api/card-templates' && method === 'POST') {
      const body = requestBody(init);
      const created: CardTemplate = {
        id: nextCardTemplateId++,
        name: String(body.name),
        default_title: String(body.default_title),
        description: String(body.description ?? ''),
        priority: (body.priority as Task['priority']) ?? 'sedang',
        checklist_items: Array.isArray(body.checklist_items) ? (body.checklist_items as string[]) : [],
      };
      cardTemplates.push(created);
      return jsonResponse({ item: created }, 201);
    }
    const cardTemplateMatch = path.match(/^\/api\/card-templates\/(\d+)$/);
    if (cardTemplateMatch) {
      const id = Number(cardTemplateMatch[1]);
      const target = cardTemplates.find((item) => item.id === id);
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      if (method === 'PATCH') {
        const body = requestBody(init);
        if (typeof body.name === 'string') target.name = body.name;
        if (typeof body.default_title === 'string') target.default_title = body.default_title;
        if (typeof body.description === 'string') target.description = body.description;
        if (typeof body.priority === 'string') target.priority = body.priority as Task['priority'];
        if (Array.isArray(body.checklist_items)) target.checklist_items = body.checklist_items as string[];
        return jsonResponse({ item: target });
      }
      if (method === 'DELETE') {
        cardTemplates.splice(cardTemplates.indexOf(target), 1);
        return noContentResponse();
      }
    }

    if (path === '/api/workspace-templates' && method === 'GET') {
      return jsonResponse({ items: workspaceTemplates });
    }
    if (path === '/api/workspace-templates' && method === 'POST') {
      const body = requestBody(init);
      const created: WorkspaceTemplate = {
        id: nextWorkspaceTemplateId++,
        name: String(body.name),
        is_builtin: false,
        columns: (body.columns as WorkspaceTemplate['columns']) ?? [],
        custom_fields: (body.custom_fields as WorkspaceTemplate['custom_fields']) ?? [],
      };
      workspaceTemplates.push(created);
      return jsonResponse({ item: created }, 201);
    }
    const workspaceTemplateMatch = path.match(/^\/api\/workspace-templates\/(\d+)$/);
    if (workspaceTemplateMatch) {
      const id = Number(workspaceTemplateMatch[1]);
      const target = workspaceTemplates.find((item) => item.id === id);
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      if (target.is_builtin) return jsonResponse({ error: 'forbidden' }, 403);
      if (method === 'PATCH') {
        const body = requestBody(init);
        if (typeof body.name === 'string') target.name = body.name;
        if (Array.isArray(body.columns)) target.columns = body.columns as WorkspaceTemplate['columns'];
        if (Array.isArray(body.custom_fields)) {
          target.custom_fields = body.custom_fields as WorkspaceTemplate['custom_fields'];
        }
        return jsonResponse({ item: target });
      }
      if (method === 'DELETE') {
        workspaceTemplates.splice(workspaceTemplates.indexOf(target), 1);
        return noContentResponse();
      }
    }

    return jsonResponse({ error: 'not found' }, 404);
  });

  return { fetchMock, tasks, workspaces, columns, cardTemplates, workspaceTemplates };
}

function setMobile(matches: boolean): () => void {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) =>
    ({
      matches,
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

function callsTo(fetchMock: ReturnType<typeof mockFetch>, path: string, method = 'GET') {
  return fetchMock.mock.calls.filter(([url, init]) => {
    const parsed = new URL(String(url), 'http://localhost');
    return parsed.pathname === path && (init?.method ?? 'GET') === method;
  });
}

describe('template kartu & workspace 4C', () => {
  beforeEach(() => {
    queryClient.clear();
    setPath('/');
  });

  it('Atur Papan punya 4 tab penuh (v2.1 +Notifikasi); preset read-only; CRUD template kartu', async () => {
    const user = userEvent.setup();
    const backend = createBackend({
      cardTemplates: [
        {
          id: 1,
          name: 'Onboarding Klien Baru',
          default_title: 'Siapkan onboarding klien',
          description: 'Langkah awal klien baru',
          priority: 'tinggi',
          checklist_items: ['Kumpulkan data', 'Jadwalkan kickoff'],
        },
      ],
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });

    await user.click(screen.getAllByRole('button', { name: 'Atur Papan' })[0]);
    expect(await screen.findByRole('heading', { name: 'Atur Papan' })).toBeInTheDocument();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Kelola Kolom', 'Template', 'Custom Field', 'Notifikasi']);

    await user.click(screen.getByRole('tab', { name: 'Template' }));
    expect(await screen.findByText('Template Kartu (Global)')).toBeInTheDocument();
    expect(screen.getByText('Template Workspace')).toBeInTheDocument();
    expect(document.querySelector('.sidebar-settings-sub')?.textContent).toBe(
      'Kolom, Template, Field, Notifikasi'
    );

    const presetCard = document.querySelector('[data-ws-template="1"]') as HTMLElement;
    expect(within(presetCard).getByText('Preset Bawaan')).toBeInTheDocument();
    expect(within(presetCard).queryByRole('button', { name: 'Ubah' })).not.toBeInTheDocument();
    expect(within(presetCard).queryByRole('button', { name: 'Hapus' })).not.toBeInTheDocument();
    expect(within(presetCard).getByRole('button', { name: 'Pakai Template' })).toBeInTheDocument();
    expect(within(presetCard).getByText('Selesai')).toHaveClass('is-done');

    const card = document.querySelector('[data-card-template="1"]') as HTMLElement;
    expect(within(card).getByText('Judul default: Siapkan onboarding klien')).toBeInTheDocument();
    expect(within(card).getByText('2 item checklist')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Buat Template Kartu' }));
    await user.type(screen.getByLabelText('Nama template'), 'Rilis Fitur');
    await user.type(screen.getByLabelText('Judul default'), 'Siapkan rilis fitur');
    await user.selectOptions(screen.getByLabelText('Prioritas'), 'tinggi');
    await user.type(screen.getByLabelText('Deskripsi'), 'Daftar periksa rilis');
    await user.type(screen.getByLabelText('Checklist (satu item per baris)'), 'Uji regresi{enter}Tulis catatan rilis');
    await user.click(screen.getByRole('button', { name: 'Simpan Template' }));

    await waitFor(() => expect(callsTo(backend.fetchMock, '/api/card-templates', 'POST')).toHaveLength(1));
    const createBody = requestBody(callsTo(backend.fetchMock, '/api/card-templates', 'POST')[0][1]);
    expect(createBody).toEqual({
      name: 'Rilis Fitur',
      default_title: 'Siapkan rilis fitur',
      description: 'Daftar periksa rilis',
      priority: 'tinggi',
      checklist_items: ['Uji regresi', 'Tulis catatan rilis'],
    });
    expect(await screen.findByText('Rilis Fitur')).toBeInTheDocument();

    const createdCard = document.querySelector('[data-card-template="2"]') as HTMLElement;
    await user.click(within(createdCard).getByRole('button', { name: 'Ubah' }));
    const nameInput = screen.getByLabelText('Nama template');
    await user.clear(nameInput);
    await user.type(nameInput, 'Rilis Fitur v2');
    await user.click(screen.getByRole('button', { name: 'Simpan Template' }));
    await waitFor(() => expect(callsTo(backend.fetchMock, '/api/card-templates/2', 'PATCH')).toHaveLength(1));
    expect(requestBody(callsTo(backend.fetchMock, '/api/card-templates/2', 'PATCH')[0][1])).toMatchObject({
      name: 'Rilis Fitur v2',
    });
    expect(await screen.findByText('Rilis Fitur v2')).toBeInTheDocument();

    const editedCard = document.querySelector('[data-card-template="2"]') as HTMLElement;
    await user.click(within(editedCard).getByRole('button', { name: 'Hapus' }));
    await waitFor(() => expect(callsTo(backend.fetchMock, '/api/card-templates/2', 'DELETE')).toHaveLength(1));
    await waitFor(() => expect(document.querySelector('[data-card-template="2"]')).toBeNull());
  });

  it('CRUD template workspace buatan pemilik dan preset bawaan tetap read-only', async () => {
    const user = userEvent.setup();
    const backend = createBackend({
      workspaceTemplates: [
        ...builtinWorkspaceTemplates(),
        {
          id: 4,
          name: 'Alur Konten',
          is_builtin: false,
          columns: [
            { name: 'Ide', is_done: false },
            { name: 'Tayang', is_done: true },
          ],
          custom_fields: [],
        },
      ],
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    await user.click(screen.getAllByRole('button', { name: 'Atur Papan' })[0]);
    await user.click(await screen.findByRole('tab', { name: 'Template' }));
    await screen.findByText('Alur Konten');

    const builtin = document.querySelector('[data-ws-template="2"]') as HTMLElement;
    expect(within(builtin).queryByRole('button', { name: 'Ubah' })).not.toBeInTheDocument();
    expect(within(builtin).queryByRole('button', { name: 'Hapus' })).not.toBeInTheDocument();
    const custom = document.querySelector('[data-ws-template="4"]') as HTMLElement;
    expect(within(custom).getByText('Buatan Pemilik')).toBeInTheDocument();
    expect(within(custom).getByRole('button', { name: 'Ubah' })).toBeInTheDocument();
    expect(within(custom).getByRole('button', { name: 'Hapus' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Buat Template Workspace' }));
    await user.type(screen.getByLabelText('Nama template'), 'Template Studio');
    const columnsInput = screen.getByLabelText(/Kolom \(pisahkan dengan koma/);
    await user.clear(columnsInput);
    await user.type(columnsInput, 'Masuk, Dikerjakan, Selesai|done');
    await user.click(screen.getByRole('button', { name: 'Simpan Template' }));

    await waitFor(() => expect(callsTo(backend.fetchMock, '/api/workspace-templates', 'POST')).toHaveLength(1));
    expect(requestBody(callsTo(backend.fetchMock, '/api/workspace-templates', 'POST')[0][1])).toEqual({
      name: 'Template Studio',
      columns: [
        { name: 'Masuk', is_done: false },
        { name: 'Dikerjakan', is_done: false },
        { name: 'Selesai', is_done: true },
      ],
      custom_fields: [],
    });
    expect(await screen.findByText('Template Studio')).toBeInTheDocument();

    const created = document.querySelector('[data-ws-template="5"]') as HTMLElement;
    await user.click(within(created).getByRole('button', { name: 'Ubah' }));
    const editName = screen.getByLabelText('Nama template');
    await user.clear(editName);
    await user.type(editName, 'Template Studio v2');
    await user.click(screen.getByRole('button', { name: 'Simpan Template' }));
    await waitFor(() => expect(callsTo(backend.fetchMock, '/api/workspace-templates/5', 'PATCH')).toHaveLength(1));
    expect(await screen.findByText('Template Studio v2')).toBeInTheDocument();

    const edited = document.querySelector('[data-ws-template="5"]') as HTMLElement;
    await user.click(within(edited).getByRole('button', { name: 'Hapus' }));
    await waitFor(() => expect(callsTo(backend.fetchMock, '/api/workspace-templates/5', 'DELETE')).toHaveLength(1));
    await waitFor(() => expect(document.querySelector('[data-ws-template="5"]')).toBeNull());
  });

  it('Pakai Template Kartu mengisi Tambah Tugas, memotong judul >160, dan mengirim checklist_items yang disesuaikan', async () => {
    const user = userEvent.setup();
    const longTitle = `Judul panjang ${'x'.repeat(180)}`;
    const backend = createBackend({
      cardTemplates: [
        {
          id: 7,
          name: 'Checklist Rilis Fitur',
          default_title: longTitle,
          description: 'Deskripsi dari template',
          priority: 'tinggi',
          checklist_items: ['Item A', 'Item B'],
        },
      ],
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });

    await user.click(screen.getAllByRole('button', { name: 'Atur Papan' })[0]);
    await user.click(await screen.findByRole('tab', { name: 'Template' }));
    const card = await waitFor(() => {
      const node = document.querySelector('[data-card-template="7"]') as HTMLElement;
      expect(node).not.toBeNull();
      return node;
    });
    await user.click(within(card).getByRole('button', { name: 'Pakai' }));

    expect(await screen.findByRole('heading', { name: 'Tambah Tugas' })).toBeInTheDocument();
    const titleInput = screen.getByLabelText('Judul tugas') as HTMLInputElement;
    expect(titleInput.value).toHaveLength(160);
    expect(titleInput.value).toBe(longTitle.slice(0, 160));
    expect(screen.getByLabelText(/Deskripsi/)).toHaveValue('Deskripsi dari template');
    expect(screen.getByLabelText('Prioritas')).toHaveValue('tinggi');
    expect(
      screen.getByText('Judul default template dipotong menjadi 160 karakter karena batas judul tugas.')
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Item checklist 1')).toHaveValue('Item A');
    expect(screen.getByLabelText('Item checklist 2')).toHaveValue('Item B');

    const secondItem = screen.getByLabelText('Item checklist 2');
    await user.clear(secondItem);
    await user.type(secondItem, 'Item B diubah');
    await user.click(screen.getByRole('button', { name: '+ Tambah Item Checklist' }));
    await user.type(screen.getByLabelText('Item checklist 3'), 'Item C baru');
    await user.click(screen.getByRole('button', { name: 'Simpan Tugas' }));

    await waitFor(() => expect(callsTo(backend.fetchMock, '/api/tasks', 'POST')).toHaveLength(1));
    const body = requestBody(callsTo(backend.fetchMock, '/api/tasks', 'POST')[0][1]);
    expect(body).toMatchObject({
      workspace_id: 1,
      title: longTitle.slice(0, 160),
      description: 'Deskripsi dari template',
      priority: 'tinggi',
      checklist_items: ['Item A', 'Item B diubah', 'Item C baru'],
    });
  });

  it('shortcut Pakai Template di Tambah Tugas dan Tambah Workspace mengirim checklist_items & template_id', async () => {
    const user = userEvent.setup();
    const backend = createBackend({
      cardTemplates: [
        {
          id: 3,
          name: 'Tindak Lanjut Tagihan',
          default_title: 'Tindak lanjut tagihan',
          description: 'Hubungi klien',
          priority: 'sedang',
          checklist_items: ['Kirim pengingat'],
        },
      ],
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });

    await user.click(screen.getByRole('button', { name: 'Tambah Tugas' }));
    const shortcutSelect = await screen.findByLabelText('Pakai Template Kartu');
    await waitFor(() => expect(within(shortcutSelect).getByText('Tindak Lanjut Tagihan')).toBeInTheDocument());
    await user.selectOptions(shortcutSelect, '3');
    expect(screen.getByLabelText('Judul tugas')).toHaveValue('Tindak lanjut tagihan');
    expect(screen.getByLabelText('Item checklist 1')).toHaveValue('Kirim pengingat');
    await user.click(screen.getByRole('button', { name: 'Simpan Tugas' }));
    await waitFor(() => expect(callsTo(backend.fetchMock, '/api/tasks', 'POST')).toHaveLength(1));
    expect(requestBody(callsTo(backend.fetchMock, '/api/tasks', 'POST')[0][1])).toMatchObject({
      checklist_items: ['Kirim pengingat'],
    });

    await user.click(screen.getByRole('button', { name: '+ Baru' }));
    const wsTemplateSelect = screen.getByLabelText('Pakai Template');
    await waitFor(() => expect(within(wsTemplateSelect).getByText('Proyek Klien (Preset)')).toBeInTheDocument());
    await user.selectOptions(wsTemplateSelect, '2');
    const preview = document.querySelector('.template-preview') as HTMLElement;
    expect(within(preview).getByText('Masuk')).toBeInTheDocument();
    expect(within(preview).getByText('Selesai')).toHaveClass('is-done');
    await user.type(screen.getByLabelText('Nama workspace baru'), 'Klien Baru');
    await user.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(callsTo(backend.fetchMock, '/api/workspaces', 'POST')).toHaveLength(1));
    expect(requestBody(callsTo(backend.fetchMock, '/api/workspaces', 'POST')[0][1])).toEqual({
      name: 'Klien Baru',
      template_id: 2,
    });
    expect(await screen.findByRole('heading', { name: 'Klien Baru' })).toBeInTheDocument();
  });

  it('Pakai Template Workspace dari Atur Papan membuka form Tambah Workspace dengan template terpilih', async () => {
    const user = userEvent.setup();
    const backend = createBackend();
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });

    await user.click(screen.getAllByRole('button', { name: 'Atur Papan' })[0]);
    await user.click(await screen.findByRole('tab', { name: 'Template' }));
    const preset = await waitFor(() => {
      const node = document.querySelector('[data-ws-template="3"]') as HTMLElement;
      expect(node).not.toBeNull();
      return node;
    });
    await user.click(within(preset).getByRole('button', { name: 'Pakai Template' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Atur Papan' })).not.toBeInTheDocument());

    const select = screen.getByLabelText('Pakai Template') as HTMLSelectElement;
    expect(select.value).toBe('3');
    expect(screen.getByText('Produksi')).toBeInTheDocument();
    expect(screen.getByText('Tayang')).toHaveClass('is-done');
    await user.type(screen.getByLabelText('Nama workspace baru'), 'Konten Bulanan');
    await user.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(callsTo(backend.fetchMock, '/api/workspaces', 'POST')).toHaveLength(1));
    expect(requestBody(callsTo(backend.fetchMock, '/api/workspaces', 'POST')[0][1])).toEqual({
      name: 'Konten Bulanan',
      template_id: 3,
    });
  });
});

describe('kalender deadline 4C', () => {
  beforeEach(() => {
    queryClient.clear();
    setPath('/');
    // Tanggal tetap di tengah bulan: fixture rentang memakai tgl 1–3 bulan berjalan,
    // dan "Hari Ini"/"Terlambat" mengasumsikan today terpisah dari rentang itu.
    // Pakai pola sama seperti card-details.test.tsx (hanya Date yang dipalsukan,
    // timer asli tetap jalan agar user-event/waitFor bekerja).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-15T05:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function calendarTasks(): Task[] {
    const today = todayWIB();
    const date = parseIsoDate(today);
    const ym = today.slice(0, 7);
    const yesterday = toIsoDate(addDays(date, -1));
    const tomorrow = toIsoDate(addDays(date, 1));
    return [
      task({
        id: 1,
        title: 'Rentang Proyek',
        start_date: `${ym}-01`,
        due_date: `${ym}-03`,
        priority: 'sedang',
        column_id: 2,
        column_name: 'Berjalan',
      }),
      task({
        id: 2,
        title: 'Hari Ini',
        due_date: today,
        priority: 'tinggi',
        column_id: 1,
        column_name: 'Belum',
      }),
      task({
        id: 3,
        title: 'Terlambat Satu',
        due_date: yesterday,
        priority: 'tinggi',
        column_id: 1,
        column_name: 'Belum',
      }),
      task({
        id: 4,
        title: 'Selesai Hari Ini',
        due_date: today,
        priority: 'tinggi',
        column_id: 3,
        column_name: 'Selesai',
        column_is_done: true,
      }),
      task({
        id: 5,
        title: 'Mulai Saja',
        start_date: tomorrow,
        priority: 'rendah',
        column_id: 1,
        column_name: 'Belum',
      }),
      task({ id: 6, title: 'Tanpa Tanggal', priority: 'sedang', column_id: 1, column_name: 'Belum' }),
      task({ id: 7, title: 'Ekstra 1', due_date: today, priority: 'sedang', column_id: 1, column_name: 'Belum' }),
      task({ id: 8, title: 'Ekstra 2', due_date: today, priority: 'sedang', column_id: 1, column_name: 'Belum' }),
      task({ id: 9, title: 'Ekstra 3', due_date: today, priority: 'rendah', column_id: 1, column_name: 'Belum' }),
      task({ id: 10, title: 'Ekstra 4', due_date: today, priority: 'rendah', column_id: 1, column_name: 'Belum' }),
    ];
  }

  it('desktop: grid Sen–Min, navigasi bulan, bar rentang, badge hormati is_done, +n lainnya, Tanpa tanggal, bulan kosong, klik buka detail', async () => {
    const user = userEvent.setup();
    const today = todayWIB();
    const ym = today.slice(0, 7);
    const yesterday = toIsoDate(addDays(parseIsoDate(today), -1));
    const tomorrow = toIsoDate(addDays(parseIsoDate(today), 1));
    const tasks = calendarTasks();
    const backend = createBackend({ tasks });

    render(<App />);
    await screen.findByText('Rentang Proyek');

    const desktopHeader = document.querySelector('.topbar-desktop') as HTMLElement;
    await user.click(within(desktopHeader).getByRole('tab', { name: 'Kalender' }));
    await waitFor(() => expect(window.location.search).toContain('tab=calendar'));
    expect(screen.getByText('Kalender Deadline')).toBeInTheDocument();

    const weekdays = Array.from(document.querySelectorAll('.cal-weekday')).map((node) => node.textContent);
    expect(weekdays).toEqual(WEEKDAY_SHORT_ID);
    expect(screen.getByText(monthLabel(ym))).toBeInTheDocument();

    const day1 = document.querySelector(`[data-cal-date="${ym}-01"]`) as HTMLElement;
    const day2 = document.querySelector(`[data-cal-date="${ym}-02"]`) as HTMLElement;
    const day3 = document.querySelector(`[data-cal-date="${ym}-03"]`) as HTMLElement;
    expect(day1.querySelector('.cal-event-pill.is-span-start')).toHaveTextContent('Rentang Proyek');
    expect(day2.querySelector('.cal-event-pill.is-span-mid')).toHaveTextContent('Rentang Proyek');
    expect(day3.querySelector('.cal-event-pill.is-span-end')).toHaveTextContent('Rentang Proyek');

    const todayCell = document.querySelector(`[data-cal-date="${today}"]`) as HTMLElement;
    const todayPill = within(todayCell).getByTitle('Hari Ini');
    expect(todayPill).toHaveAttribute('data-priority', 'tinggi');
    expect(within(todayPill).getByText('Hari ini')).toBeInTheDocument();
    expect(todayCell.querySelectorAll('.cal-event-pill')).toHaveLength(3);
    expect(within(todayCell).getByRole('button', { name: '+3 lainnya' })).toBeInTheDocument();
    expect(within(todayCell).getByText('Selesai Hari Ini')).toBeInTheDocument();
    const donePill = within(todayCell).getByTitle('Selesai Hari Ini');
    expect(within(donePill).queryByText('Hari ini')).not.toBeInTheDocument();

    const yesterdayCell = document.querySelector(`[data-cal-date="${yesterday}"]`) as HTMLElement;
    const overduePill = within(yesterdayCell).getByTitle('Terlambat Satu');
    expect(within(overduePill).getByText('Terlambat')).toBeInTheDocument();

    const tomorrowCell = document.querySelector(`[data-cal-date="${tomorrow}"]`) as HTMLElement;
    expect(within(tomorrowCell).getByTitle('Mulai Saja')).toBeInTheDocument();

    expect(screen.getByText('Tanpa tanggal (1)')).toBeInTheDocument();
    expect(within(document.querySelector('.calendar-unscheduled') as HTMLElement).getByText('Tanpa Tanggal')).toBeInTheDocument();

    await user.click(within(todayCell).getByTitle('Ekstra 1'));
    expect(await screen.findByLabelText('Judul tugas')).toHaveValue('Ekstra 1');
    await user.selectOptions(screen.getByLabelText('Prioritas'), 'tinggi');
    await waitFor(() => expect(callsTo(backend.fetchMock, '/api/tasks/7', 'PATCH')).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'Tutup detail kartu' }));
    await waitFor(() =>
      expect(
        (document.querySelector(`[data-cal-date="${today}"] [title="Ekstra 1"]`) as HTMLElement).getAttribute('data-priority')
      ).toBe('tinggi')
    );

    await user.click(within(todayCell).getByRole('button', { name: '+3 lainnya' }));
    expect(within(todayCell).getByTitle('Ekstra 2')).toBeInTheDocument();
    await user.click(within(todayCell).getByTitle('Ekstra 2'));
    expect(await screen.findByLabelText('Judul tugas')).toHaveValue('Ekstra 2');
    await user.click(screen.getByRole('button', { name: 'Tutup detail kartu' }));
    await user.click(within(todayCell).getByRole('button', { name: 'Sembunyikan' }));
    expect(within(todayCell).queryByTitle('Ekstra 2')).not.toBeInTheDocument();

    await user.click(within(document.querySelector('.calendar-unscheduled') as HTMLElement).getByRole('button', { name: /Tanpa Tanggal/ }));
    expect(await screen.findByLabelText('Judul tugas')).toHaveValue('Tanpa Tanggal');
    await user.click(screen.getByRole('button', { name: 'Tutup detail kartu' }));

    await user.click(screen.getByRole('button', { name: 'Bulan berikutnya' }));
    expect(screen.getByText(monthLabel(addMonths(ym, 1)))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Bulan sebelumnya' }));
    expect(screen.getByText(monthLabel(ym))).toBeInTheDocument();

    let emptyYm = ym;
    for (let i = 0; i < 24 && monthHasTasks(tasks, emptyYm); i += 1) {
      emptyYm = addMonths(emptyYm, 1);
    }
    expect(monthHasTasks(tasks, emptyYm)).toBe(false);
    let currentYm = ym;
    while (currentYm !== emptyYm) {
      await user.click(screen.getByRole('button', { name: 'Bulan berikutnya' }));
      currentYm = addMonths(currentYm, 1);
    }
    expect(
      await screen.findByText(`Tidak ada tugas terjadwal pada bulan ${monthLabel(emptyYm)}.`)
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hari ini' }));
    expect(screen.getByText(monthLabel(ym))).toBeInTheDocument();
  });

  it('desktop: +2 lainnya menampilkan tugas ke-4 & ke-5, keduanya bisa dibuka, Sembunyikan bekerja', async () => {
    const user = userEvent.setup();
    const today = todayWIB();
    const tasks: Task[] = [
      task({ id: 1, title: 'Tugas Satu', due_date: today, priority: 'tinggi', column_id: 1, column_name: 'Belum' }),
      task({ id: 2, title: 'Tugas Dua', due_date: today, priority: 'tinggi', column_id: 1, column_name: 'Belum' }),
      task({ id: 3, title: 'Tugas Tiga', due_date: today, priority: 'sedang', column_id: 1, column_name: 'Belum' }),
      task({ id: 4, title: 'Tugas Empat', due_date: today, priority: 'sedang', column_id: 1, column_name: 'Belum' }),
      task({ id: 5, title: 'Tugas Lima', due_date: today, priority: 'rendah', column_id: 1, column_name: 'Belum' }),
    ];
    createBackend({ tasks });
    render(<App />);
    await screen.findByText('Tugas Satu');

    const desktopHeader = document.querySelector('.topbar-desktop') as HTMLElement;
    await user.click(within(desktopHeader).getByRole('tab', { name: 'Kalender' }));
    await screen.findByText('Kalender Deadline');

    const todayCell = document.querySelector(`[data-cal-date="${today}"]`) as HTMLElement;
    expect(within(todayCell).queryByTitle('Tugas Empat')).not.toBeInTheDocument();
    expect(within(todayCell).queryByTitle('Tugas Lima')).not.toBeInTheDocument();
    expect(within(todayCell).queryByRole('button', { name: 'Tugas Empat' })).not.toBeInTheDocument();

    await user.click(within(todayCell).getByRole('button', { name: '+2 lainnya' }));
    expect(within(todayCell).getByTitle('Tugas Empat')).toBeInTheDocument();
    expect(within(todayCell).getByTitle('Tugas Lima')).toBeInTheDocument();

    await user.click(within(todayCell).getByTitle('Tugas Empat'));
    expect(await screen.findByLabelText('Judul tugas')).toHaveValue('Tugas Empat');
    await user.click(screen.getByRole('button', { name: 'Tutup detail kartu' }));

    await user.click(within(todayCell).getByTitle('Tugas Lima'));
    expect(await screen.findByLabelText('Judul tugas')).toHaveValue('Tugas Lima');
    await user.click(screen.getByRole('button', { name: 'Tutup detail kartu' }));

    await user.click(within(todayCell).getByRole('button', { name: 'Sembunyikan' }));
    expect(within(todayCell).queryByTitle('Tugas Empat')).not.toBeInTheDocument();
    expect(within(todayCell).queryByTitle('Tugas Lima')).not.toBeInTheDocument();
    expect(within(todayCell).getByRole('button', { name: '+2 lainnya' })).toBeInTheDocument();
  });

  it('mobile: mini kalender dot, ganti tanggal perbarui agenda, empty state + Tambah Tugas isi due_date, klik buka detail, bottom nav kembali ke Papan', async () => {
    const restore = setMobile(true);
    try {
      const user = userEvent.setup();
      const today = todayWIB();
      const tomorrow = toIsoDate(addDays(parseIsoDate(today), 1));
      const tasks: Task[] = [
        task({ id: 1, title: 'Agenda Pertama', due_date: today, priority: 'tinggi', column_id: 1, column_name: 'Belum' }),
        task({ id: 2, title: 'Agenda Kedua', due_date: today, priority: 'sedang', column_id: 2, column_name: 'Berjalan' }),
        task({ id: 3, title: 'Agenda Besok', due_date: tomorrow, priority: 'rendah', column_id: 1, column_name: 'Belum' }),
        task({ id: 4, title: 'Belum Dijadwalkan', column_id: 1, column_name: 'Belum' }),
      ];
      createBackend({ tasks });
      render(<App />);
      await screen.findByText('Agenda Pertama');

      const mobileHeader = document.querySelector('.mobile-header') as HTMLElement;
      await user.click(within(mobileHeader).getByRole('tab', { name: 'Kalender' }));
      await screen.findByText('Kalender Deadline');

      const dayButtons = document.querySelectorAll('.cal-mini-day');
      expect(dayButtons.length).toBeGreaterThanOrEqual(35);
      const todayButton = document.querySelector(`.cal-mini-day[aria-label="${longDateLabel(today)}"]`) as HTMLElement;
      expect(todayButton).toHaveAttribute('aria-selected', 'true');
      expect(todayButton.querySelectorAll('.cal-mini-dot')).toHaveLength(2);
      expect(todayButton.querySelector('.cal-mini-dot[data-priority="tinggi"]')).not.toBeNull();
      expect(todayButton.querySelector('.cal-mini-dot[data-priority="sedang"]')).not.toBeNull();

      expect(screen.getByText(`${longDateLabel(today)} · 2 tugas`)).toBeInTheDocument();
      expect(document.querySelectorAll('.cal-agenda-card')).toHaveLength(2);

      await user.click(screen.getByRole('button', { name: /Agenda Pertama/ }));
      expect(await screen.findByLabelText('Judul tugas')).toHaveValue('Agenda Pertama');
      await user.click(screen.getByRole('button', { name: 'Tutup detail kartu' }));

      const tomorrowButton = document.querySelector(
        `.cal-mini-day[aria-label="${longDateLabel(tomorrow)}"]`
      ) as HTMLElement;
      await user.click(tomorrowButton);
      expect(tomorrowButton).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByText(`${longDateLabel(tomorrow)} · 1 tugas`)).toBeInTheDocument();

      const shownYm = tomorrow.slice(0, 7);
      const emptyIso = monthGridDates(shownYm).find(
        (iso) =>
          iso.startsWith(`${shownYm}-`) &&
          iso !== today &&
          iso !== tomorrow &&
          tasksOnDate(tasks, iso).length === 0
      ) as string;
      const emptyButton = document.querySelector(
        `.cal-mini-day[aria-label="${longDateLabel(emptyIso)}"]`
      ) as HTMLElement;
      await user.click(emptyButton);
      expect(
        document.querySelector(`.cal-mini-day[aria-label="${longDateLabel(emptyIso)}"]`)
      ).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByText(`Tidak ada agenda tugas pada ${longDateLabel(emptyIso)}.`)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: '+ Tambah Tugas' }));
      expect(await screen.findByRole('heading', { name: 'Tambah Tugas' })).toBeInTheDocument();
      expect(screen.getByLabelText('Tanggal Target')).toHaveValue(emptyIso);
      await user.click(screen.getByRole('button', { name: 'Tutup formulir' }));
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Tambah Tugas' })).not.toBeInTheDocument());

      expect(screen.getByText('Tanpa tanggal (1)')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Belum Dijadwalkan/ }));
      expect(await screen.findByLabelText('Judul tugas')).toHaveValue('Belum Dijadwalkan');
      await user.click(screen.getByRole('button', { name: 'Tutup detail kartu' }));

      const nav = screen.getByRole('navigation', { name: 'Navigasi mobile' });
      expect(
        within(nav)
          .getAllByRole('button')
          .map((button) => button.textContent?.trim())
      ).toEqual(['Papan', 'Workspace', 'Tambah', 'Filter', 'Keluar']);
      await user.click(within(nav).getByRole('button', { name: 'Papan' }));
      await waitFor(() => expect(window.location.search).not.toContain('tab=calendar'));
      expect(screen.getByText('Papan Tugas')).toBeInTheDocument();
      expect(document.querySelector('.calendar-view')).toBeNull();
    } finally {
      restore();
    }
  });

  it('mobile: shortcut Workspace Sheet membuka Atur Papan tab Kelola Kolom, Template, dan Custom Field', async () => {
    const restore = setMobile(true);
    try {
      const user = userEvent.setup();
      createBackend();
      render(<App />);
      await screen.findByRole('heading', { name: 'Pribadi' });

      const nav = screen.getByRole('navigation', { name: 'Navigasi mobile' });
      await user.click(within(nav).getByRole('button', { name: 'Workspace' }));
      await screen.findByRole('heading', { name: 'Workspace' });
      await user.click(screen.getByRole('button', { name: 'Kelola Kolom' }));
      expect(await screen.findByRole('heading', { name: 'Atur Papan' })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Kelola Kolom' })).toHaveAttribute('aria-selected', 'true');
      await user.click(screen.getByRole('button', { name: 'Tutup atur papan' }));

      await user.click(within(nav).getByRole('button', { name: 'Workspace' }));
      await screen.findByRole('heading', { name: 'Workspace' });
      await user.click(screen.getByRole('button', { name: 'Template' }));
      expect(await screen.findByRole('heading', { name: 'Atur Papan' })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Template' })).toHaveAttribute('aria-selected', 'true');
      await user.click(screen.getByRole('button', { name: 'Tutup atur papan' }));

      await user.click(within(nav).getByRole('button', { name: 'Workspace' }));
      await screen.findByRole('heading', { name: 'Workspace' });
      await user.click(screen.getByRole('button', { name: 'Custom Field' }));
      expect(await screen.findByRole('heading', { name: 'Atur Papan' })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Custom Field' })).toHaveAttribute('aria-selected', 'true');
    } finally {
      restore();
    }
  });
});
