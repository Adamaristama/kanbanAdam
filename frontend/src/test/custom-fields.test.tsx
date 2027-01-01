import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { queryClient } from '../lib/queryClient';
import type {
  CustomField,
  Task,
  TaskDetail,
  WorkspaceTemplate,
} from '../lib/types';
import {
  countsOf,
  customField,
  defaultColumns,
  jsonResponse,
  mockFetch,
  noContentResponse,
  requestBody,
  setPath,
  workspace,
} from './helpers';

interface BackendOptions {
  tasks?: Task[];
  customFields?: CustomField[];
  workspaceTemplates?: WorkspaceTemplate[];
  failTaskCustomFieldsPatch?: boolean;
}

function builtinTemplates(): WorkspaceTemplate[] {
  return [
    {
      id: 1,
      name: 'Kanban Dasar',
      is_builtin: true,
      columns: [{ name: 'Belum', is_done: false }],
      custom_fields: [],
    },
    {
      id: 2,
      name: 'Proyek Klien',
      is_builtin: true,
      columns: [{ name: 'Masuk', is_done: false }],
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
        {
          name: 'Kontrak Ditandatangani',
          field_type: 'checkbox',
          prefix: '',
          options: [],
          show_on_card: false,
        },
      ],
    },
  ];
}

function createBackend(options: BackendOptions = {}) {
  const tasks = options.tasks ?? [];
  const customFields = options.customFields ?? [];
  const workspaceTemplates = options.workspaceTemplates ?? builtinTemplates();
  const workspaces = [workspace({ id: 1, name: 'Pribadi' })];
  const columns = defaultColumns(1);
  let nextFieldId = Math.max(0, ...customFields.map((field) => field.id)) + 1;
  let nextTemplateId = Math.max(0, ...workspaceTemplates.map((item) => item.id)) + 1;

  function sortedFields(): CustomField[] {
    return [...customFields].sort((a, b) => a.position - b.position || a.id - b.id);
  }

  function taskDetail(item: Task): TaskDetail {
    return { ...item, checklist: [], attachments: [], activities: [] };
  }

  const fetchMock = mockFetch((url, init) => {
    const method = init?.method ?? 'GET';
    const parsed = new URL(url, 'http://localhost');
    const path = parsed.pathname;

    if (path === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
    if (path === '/api/workspaces' && method === 'GET') {
      return jsonResponse({
        items: workspaces.map((item) => ({
          ...item,
          task_count: tasks.filter(
            (entry) => entry.workspace_id === item.id && entry.archived_at === null
          ).length,
          archived_count: tasks.filter(
            (entry) => entry.workspace_id === item.id && entry.archived_at !== null
          ).length,
        })),
      });
    }
    if (path === '/api/workspaces' && method === 'POST') {
      const body = requestBody(init);
      const created = workspace({ id: 99, name: String(body.name ?? 'Baru') });
      workspaces.push(created);
      return jsonResponse({ item: created }, 201);
    }

    const labelsMatch = path.match(/^\/api\/workspaces\/(\d+)\/labels$/);
    if (labelsMatch && method === 'GET') return jsonResponse({ items: [] });

    const columnsMatch = path.match(/^\/api\/workspaces\/(\d+)\/columns$/);
    if (columnsMatch && method === 'GET') return jsonResponse({ items: columns });

    const listFieldsMatch = path.match(/^\/api\/workspaces\/(\d+)\/custom-fields$/);
    if (listFieldsMatch && method === 'GET') return jsonResponse({ items: sortedFields() });
    if (listFieldsMatch && method === 'POST') {
      const body = requestBody(init) as {
        name: string;
        field_type: CustomField['field_type'];
        prefix?: string;
        options?: string[];
        show_on_card?: boolean;
      };
      const name = String(body.name ?? '').trim();
      if (!name || name.length > 40) return jsonResponse({ error: 'invalid' }, 400);
      if (
        customFields.some(
          (field) => field.name.toLowerCase() === name.toLowerCase()
        )
      ) {
        return jsonResponse({ error: 'duplicate' }, 409);
      }
      const created: CustomField = {
        id: nextFieldId++,
        workspace_id: Number(listFieldsMatch[1]),
        name,
        field_type: body.field_type,
        prefix: body.field_type === 'angka' ? String(body.prefix ?? '') : '',
        options: body.field_type === 'pilihan' ? (body.options ?? []) : [],
        position: (customFields.reduce((max, field) => Math.max(max, field.position), 0) || 0) + 10,
        show_on_card: body.show_on_card ?? false,
      };
      customFields.push(created);
      return jsonResponse({ item: created }, 201);
    }

    const reorderMatch = path.match(
      /^\/api\/workspaces\/(\d+)\/custom-fields\/reorder$/
    );
    if (reorderMatch && method === 'POST') {
      const body = requestBody(init);
      const ids = (body.field_ids as number[]) ?? [];
      ids.forEach((id, index) => {
        const target = customFields.find((field) => field.id === id);
        if (target) target.position = (index + 1) * 10;
      });
      return jsonResponse({ items: sortedFields() });
    }

    if (path === '/api/card-templates' && method === 'GET') {
      return jsonResponse({ items: [] });
    }
    if (path === '/api/workspace-templates' && method === 'GET') {
      return jsonResponse({ items: workspaceTemplates });
    }
    if (path === '/api/workspace-templates' && method === 'POST') {
      const body = requestBody(init);
      const created: WorkspaceTemplate = {
        id: nextTemplateId++,
        name: String(body.name),
        is_builtin: false,
        columns: (body.columns as WorkspaceTemplate['columns']) ?? [],
        custom_fields: (body.custom_fields as WorkspaceTemplate['custom_fields']) ?? [],
      };
      workspaceTemplates.push(created);
      return jsonResponse({ item: created }, 201);
    }
    const wsTemplateMatch = path.match(/^\/api\/workspace-templates\/(\d+)$/);
    if (wsTemplateMatch && method === 'PATCH') {
      const id = Number(wsTemplateMatch[1]);
      const target = workspaceTemplates.find((item) => item.id === id);
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      if (target.is_builtin) return jsonResponse({ error: 'forbidden' }, 403);
      const body = requestBody(init);
      if (typeof body.name === 'string') target.name = body.name;
      if (Array.isArray(body.columns)) target.columns = body.columns as WorkspaceTemplate['columns'];
      if (Array.isArray(body.custom_fields)) {
        target.custom_fields = body.custom_fields as WorkspaceTemplate['custom_fields'];
      }
      return jsonResponse({ item: target });
    }

    const fieldMatch = path.match(/^\/api\/custom-fields\/(\d+)$/);
    if (fieldMatch) {
      const id = Number(fieldMatch[1]);
      const target = customFields.find((field) => field.id === id);
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      if (method === 'PATCH') {
        const body = requestBody(init);
        if ('field_type' in body) return jsonResponse({ error: 'immutable' }, 400);
        if (typeof body.name === 'string') {
          const name = body.name.trim();
          if (
            customFields.some(
              (field) => field.id !== id && field.name.toLowerCase() === name.toLowerCase()
            )
          ) {
            return jsonResponse({ error: 'duplicate' }, 409);
          }
          target.name = name;
        }
        if (typeof body.prefix === 'string') {
          target.prefix = target.field_type === 'angka' ? body.prefix.trim() : '';
        }
        if (Array.isArray(body.options)) {
          target.options =
            target.field_type === 'pilihan' ? (body.options as string[]) : [];
        }
        if (typeof body.show_on_card === 'boolean') target.show_on_card = body.show_on_card;
        return jsonResponse({ item: target });
      }
      if (method === 'DELETE') {
        customFields.splice(customFields.indexOf(target), 1);
        for (const item of tasks) {
          item.custom_field_values = item.custom_field_values.filter(
            (value) => value.field_id !== id
          );
        }
        return noContentResponse();
      }
    }

    if (path === '/api/tasks' && method === 'GET') {
      const workspaceId = Number(parsed.searchParams.get('workspace_id'));
      const archived = parsed.searchParams.get('archived') === 'true';
      const active = tasks.filter(
        (item) =>
          item.workspace_id === workspaceId &&
          (archived ? item.archived_at !== null : item.archived_at === null)
      );
      return jsonResponse({
        items: active,
        counts: countsOf(active),
        archived_count: tasks.filter(
          (entry) => entry.workspace_id === workspaceId && entry.archived_at !== null
        ).length,
      });
    }

    const taskCfMatch = path.match(/^\/api\/tasks\/(\d+)\/custom-fields$/);
    if (taskCfMatch && method === 'PATCH') {
      if (options.failTaskCustomFieldsPatch) {
        return jsonResponse({ error: 'Gagal menyimpan nilai custom field.' }, 400);
      }
      const id = Number(taskCfMatch[1]);
      const target = tasks.find((item) => item.id === id);
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      const body = requestBody(init);
      const values = (body.values as Array<{ field_id: number; value: unknown }>) ?? [];
      for (const entry of values) {
        const field = customFields.find((item) => item.id === entry.field_id);
        if (!field) return jsonResponse({ error: 'invalid' }, 400);
        const canonical = canonicalValue(field, entry.value);
        if (canonical === null) return jsonResponse({ error: 'invalid value' }, 400);
        target.custom_field_values = target.custom_field_values.filter(
          (value) => value.field_id !== entry.field_id
        );
        if (canonical !== '') {
          target.custom_field_values.push({ field_id: entry.field_id, value: canonical });
        }
      }
      target.custom_field_values.sort(
        (a, b) =>
          (customFields.find((f) => f.id === a.field_id)?.position ?? 0) -
          (customFields.find((f) => f.id === b.field_id)?.position ?? 0)
      );
      return jsonResponse({ items: target.custom_field_values });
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
        if (typeof body.priority === 'string') target.priority = body.priority as Task['priority'];
        return jsonResponse({ item: target });
      }
    }

    return jsonResponse({ error: 'not found' }, 404);
  });

  return { fetchMock, tasks, customFields, workspaceTemplates };
}

function canonicalValue(field: CustomField, value: unknown): string | null {
  if (value === null || value === undefined) return '';
  if (field.field_type === 'checkbox') {
    return value === true || value === 'true' ? 'true' : '';
  }
  if (field.field_type === 'angka') {
    const text = String(value).trim();
    if (text === '') return '';
    if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
    return text;
  }
  const text = String(value).trim();
  if (text === '') return '';
  if (field.field_type === 'tanggal' && !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  if (field.field_type === 'pilihan' && !field.options.includes(text)) return null;
  return text;
}

function callsTo(fetchMock: ReturnType<typeof mockFetch>, path: string, method = 'GET') {
  return fetchMock.mock.calls.filter(([url, init]) => {
    const parsed = new URL(String(url), 'http://localhost');
    return parsed.pathname === path && (init?.method ?? 'GET') === method;
  });
}

function sixFields(): CustomField[] {
  return [
    customField({ id: 1, name: 'Klien', field_type: 'teks', position: 10, show_on_card: true }),
    customField({
      id: 2,
      name: 'Nilai Proyek',
      field_type: 'angka',
      prefix: 'Rp',
      position: 20,
      show_on_card: true,
    }),
    customField({
      id: 3,
      name: 'Status Pembayaran',
      field_type: 'pilihan',
      options: ['Belum Bayar', 'DP', 'Lunas'],
      position: 30,
      show_on_card: true,
    }),
    customField({
      id: 4,
      name: 'Nomor WhatsApp',
      field_type: 'teks',
      position: 40,
      show_on_card: false,
    }),
    customField({
      id: 5,
      name: 'Tanggal Kickoff',
      field_type: 'tanggal',
      position: 50,
      show_on_card: false,
    }),
    customField({
      id: 6,
      name: 'Kontrak Ditandatangani',
      field_type: 'checkbox',
      position: 60,
      show_on_card: false,
    }),
  ];
}

describe('custom field 4D', () => {
  beforeEach(() => {
    queryClient.clear();
    setPath('/');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => true,
    });
  });

  it('tab Custom Field: header konteks, empty state, CRUD 5 tipe, reorder, toggle, warning >3, hapus konfirmasi', async () => {
    const user = userEvent.setup();
    const backend = createBackend({ customFields: [] });
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });

    await user.click(screen.getAllByRole('button', { name: 'Atur Papan' })[0]);
    await user.click(await screen.findByRole('tab', { name: 'Custom Field' }));
    expect(screen.getByText(/Berlaku untuk workspace:/)).toBeInTheDocument();
    expect(document.querySelector('.settings-hint strong')?.textContent).toBe('Pribadi');
    expect(
      screen.getByText('Maksimal 3 field ditampilkan di kartu agar papan tetap lega')
    ).toBeInTheDocument();
    expect(await screen.findByText('Belum ada custom field di workspace ini.')).toBeInTheDocument();

    // Tambah field teks + tampil di kartu
    await user.type(screen.getByLabelText('Nama field (1–40 karakter)'), 'Klien');
    await user.click(
      within(document.querySelector('.custom-field-form') as HTMLElement).getByLabelText(
        'Tampilkan di kartu'
      )
    );
    await user.click(screen.getByRole('button', { name: 'Tambah Field' }));
    await waitFor(() =>
      expect(
        callsTo(backend.fetchMock, '/api/workspaces/1/custom-fields', 'POST')
      ).toHaveLength(1)
    );
    expect(
      requestBody(
        callsTo(backend.fetchMock, '/api/workspaces/1/custom-fields', 'POST')[0][1]
      )
    ).toEqual({
      name: 'Klien',
      field_type: 'teks',
      prefix: '',
      options: [],
      show_on_card: true,
    });
    await waitFor(() =>
      expect(document.querySelector('[data-custom-field="1"] .custom-field-name')?.textContent).toBe(
        'Klien'
      )
    );
    expect(document.querySelector('.cf-type-badge')?.textContent).toBe('Teks');

    // Tambah field angka dengan prefix
    await user.type(screen.getByLabelText('Nama field (1–40 karakter)'), 'Nilai Proyek');
    await user.selectOptions(screen.getByLabelText('Tipe custom field'), 'angka');
    await user.type(screen.getByLabelText(/Prefix angka/), 'Rp');
    await user.click(
      within(document.querySelector('.custom-field-form') as HTMLElement).getByLabelText(
        'Tampilkan di kartu'
      )
    );
    await user.click(screen.getByRole('button', { name: 'Tambah Field' }));
    await waitFor(() =>
      expect(
        callsTo(backend.fetchMock, '/api/workspaces/1/custom-fields', 'POST')
      ).toHaveLength(2)
    );
    expect(await screen.findByText('Prefix: Rp')).toBeInTheDocument();

    // Tambah pilihan tanpa opsi -> error lokal, tanpa request
    await user.type(screen.getByLabelText('Nama field (1–40 karakter)'), 'Status');
    await user.selectOptions(screen.getByLabelText('Tipe custom field'), 'pilihan');
    await user.click(screen.getByRole('button', { name: 'Tambah Field' }));
    expect(
      await screen.findByText('Tambahkan minimal 1 opsi pilihan.')
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        callsTo(backend.fetchMock, '/api/workspaces/1/custom-fields', 'POST')
      ).toHaveLength(2)
    );

    await user.type(screen.getByLabelText(/Opsi pilihan/), 'DP, Lunas');
    await user.click(
      within(document.querySelector('.custom-field-form') as HTMLElement).getByLabelText(
        'Tampilkan di kartu'
      )
    );
    await user.click(screen.getByRole('button', { name: 'Tambah Field' }));
    await waitFor(() =>
      expect(
        callsTo(backend.fetchMock, '/api/workspaces/1/custom-fields', 'POST')
      ).toHaveLength(3)
    );
    expect(await screen.findByText('Opsi: DP, Lunas')).toBeInTheDocument();

    // Tambah field ke-4 tampil di kartu -> warning non-blokir muncul
    await user.type(screen.getByLabelText('Nama field (1–40 karakter)'), 'Kanal');
    await user.selectOptions(screen.getByLabelText('Tipe custom field'), 'tanggal');
    await user.click(
      within(document.querySelector('.custom-field-form') as HTMLElement).getByLabelText(
        'Tampilkan di kartu'
      )
    );
    await user.click(screen.getByRole('button', { name: 'Tambah Field' }));
    expect(
      await screen.findByText(
        'Maksimal 3 field pertama yang terisi akan ditampilkan di kartu board.'
      )
    ).toBeInTheDocument();

    // Reorder Naik pada field kedua mengirim permutasi penuh
    const secondRow = document.querySelector('[data-custom-field="2"]') as HTMLElement;
    await user.click(within(secondRow).getByRole('button', { name: 'Naik urutan custom field Nilai Proyek' }));
    await waitFor(() =>
      expect(
        callsTo(backend.fetchMock, '/api/workspaces/1/custom-fields/reorder', 'POST')
      ).toHaveLength(1)
    );
    expect(
      requestBody(
        callsTo(backend.fetchMock, '/api/workspaces/1/custom-fields/reorder', 'POST')[0][1]
      )
    ).toEqual({ field_ids: [2, 1, 3, 4] });

    // Toggle tampil di kartu pada baris pertama (Nilai Proyek setelah reorder)
    const firstRow = document.querySelector('[data-custom-field="2"]') as HTMLElement;
    await user.click(within(firstRow).getByRole('checkbox', { name: 'Tampilkan Nilai Proyek di kartu' }));
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/custom-fields/2', 'PATCH')).toHaveLength(1)
    );
    expect(requestBody(callsTo(backend.fetchMock, '/api/custom-fields/2', 'PATCH')[0][1])).toEqual({
      show_on_card: false,
    });

    // Ubah: tipe terkunci, field_type tidak dikirim
    const editRow = document.querySelector('[data-custom-field="1"]') as HTMLElement;
    await user.click(within(editRow).getByRole('button', { name: 'Ubah custom field Klien' }));
    const typeSelect = screen.getByLabelText('Tipe custom field') as HTMLSelectElement;
    expect(typeSelect).toBeDisabled();
    expect(screen.getByText('Tipe tidak dapat diubah.')).toBeInTheDocument();
    const nameInput = screen.getByLabelText('Nama field (1–40 karakter)');
    await user.clear(nameInput);
    await user.type(nameInput, 'Klien Utama');
    await user.click(screen.getByRole('button', { name: 'Simpan Perubahan' }));
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/custom-fields/1', 'PATCH')).toHaveLength(1)
    );
    const editBody = requestBody(callsTo(backend.fetchMock, '/api/custom-fields/1', 'PATCH')[0][1]);
    expect(editBody).not.toHaveProperty('field_type');
    expect(editBody).toMatchObject({ name: 'Klien Utama' });
    await waitFor(() =>
      expect(
        document.querySelector('[data-custom-field="1"] .custom-field-name')?.textContent
      ).toBe('Klien Utama')
    );

    // Hapus dengan konfirmasi
    const delRow = document.querySelector('[data-custom-field="4"]') as HTMLElement;
    await user.click(within(delRow).getByRole('button', { name: 'Hapus custom field Kanal' }));
    expect(within(delRow).getByText('Hapus field Kanal?')).toBeInTheDocument();
    expect(callsTo(backend.fetchMock, '/api/custom-fields/4', 'DELETE')).toHaveLength(0);
    await user.click(within(delRow).getByRole('button', { name: 'Ya, Hapus' }));
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/custom-fields/4', 'DELETE')).toHaveLength(1)
    );
    await waitFor(() => expect(document.querySelector('[data-custom-field="4"]')).toBeNull());
  });

  it('TaskCard menampilkan tepat maks 3 chip terisi dengan format angka/tanggal/checkbox benar', async () => {
    createBackend({
      customFields: [
        ...sixFields(),
        customField({
          id: 7,
          name: 'Kontrak Selesai',
          field_type: 'checkbox',
          position: 70,
          show_on_card: true,
        }),
        customField({
          id: 8,
          name: 'Deadline Lagi',
          field_type: 'tanggal',
          position: 80,
          show_on_card: true,
        }),
      ],
      tasks: [
        {
          id: 1,
          workspace_id: 1,
          title: 'Kartu Uji',
          description: '',
          column_id: 1,
          column_name: 'Belum',
          column_is_done: false,
          priority: 'sedang',
          start_date: null,
          due_date: null,
          archived_at: null,
          position: 0,
          labels: [],
          checklist_done: 0,
          checklist_total: 0,
          attachment_count: 0,
          comment_count: 0,
          custom_field_values: [
            { field_id: 1, value: 'PT Nusantara Digital' },
            { field_id: 2, value: '45000000' },
            { field_id: 3, value: 'DP' },
            { field_id: 4, value: '0800-0000-0123' },
            { field_id: 5, value: '2026-12-10' },
            { field_id: 6, value: 'true' },
            { field_id: 7, value: 'true' },
            { field_id: 8, value: '2026-12-31' },
          ],
        },
      ],
    });
    render(<App />);
    await screen.findByText('Kartu Uji');

    const card = document.querySelector('[data-task-id="1"]') as HTMLElement;
    const chips = card.querySelectorAll('.card-cf-chip');
    expect(chips).toHaveLength(3);
    expect(card.querySelector('.card-custom-fields')).not.toBeNull();
    const metaStrip = card.querySelector('.card-meta-strip') as HTMLElement;
    const cfBox = card.querySelector('.card-custom-fields') as HTMLElement;
    expect(metaStrip.compareDocumentPosition(cfBox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chips[0]).toHaveTextContent('KlienPT Nusantara Digital');
    expect(chips[1]).toHaveTextContent('Nilai ProyekRp 45.000.000');
    expect(within(card as HTMLElement).getByText('Rp 45.000.000')).toBeInTheDocument();
    expect(chips[2]).toHaveTextContent('Status PembayaranDP');
    expect(within(card as HTMLElement).queryByText('Kontrak Ditandatangani')).not.toBeInTheDocument();
  });

  it('TaskCard checkbox tampil Ya dan tanggal ringkas lokal', async () => {
    createBackend({
      customFields: [
        customField({
          id: 1,
          name: 'Kontrak Ditandatangani',
          field_type: 'checkbox',
          position: 10,
          show_on_card: true,
        }),
        customField({
          id: 2,
          name: 'Tanggal Kickoff',
          field_type: 'tanggal',
          position: 20,
          show_on_card: true,
        }),
      ],
      tasks: [
        {
          id: 5,
          workspace_id: 1,
          title: 'Kartu Kedua',
          description: '',
          column_id: 1,
          column_name: 'Belum',
          column_is_done: false,
          priority: 'rendah',
          start_date: null,
          due_date: null,
          archived_at: null,
          position: 0,
          labels: [],
          checklist_done: 0,
          checklist_total: 0,
          attachment_count: 0,
          comment_count: 0,
          custom_field_values: [
            { field_id: 1, value: 'true' },
            { field_id: 2, value: '2026-12-10' },
          ],
        },
      ],
    });
    render(<App />);
    await screen.findByText('Kartu Kedua');
    const card = document.querySelector('[data-task-id="5"]') as HTMLElement;
    const chips = card.querySelectorAll('.card-cf-chip');
    expect(chips).toHaveLength(2);
    expect(chips[0]).toHaveClass('is-checked');
    expect(chips[0]).toHaveTextContent('Ya');
    expect(chips[1]).toHaveTextContent('10 Des 2026');
  });

  it('panel detail: edit 5 tipe tersimpan dengan value eksplisit, angka invalid diblokir, refresh kartu', async () => {
    const user = userEvent.setup();
    const backend = createBackend({
      customFields: sixFields(),
      tasks: [
        {
          id: 1,
          workspace_id: 1,
          title: 'Detail Uji',
          description: '',
          column_id: 1,
          column_name: 'Belum',
          column_is_done: false,
          priority: 'sedang',
          start_date: null,
          due_date: null,
          archived_at: null,
          position: 0,
          labels: [],
          checklist_done: 0,
          checklist_total: 0,
          attachment_count: 0,
          comment_count: 0,
          custom_field_values: [{ field_id: 1, value: 'PT Lama' }],
        },
      ],
    });
    render(<App />);
    await screen.findByText('Detail Uji');
    await user.click(screen.getByRole('button', { name: 'Buka detail Detail Uji' }));
    expect(await screen.findByRole('heading', { name: 'Custom Field' })).toBeInTheDocument();

    const grid = document.querySelector('.detail-cf-grid') as HTMLElement;
    expect(grid).not.toBeNull();
    expect(within(grid).getByLabelText('Klien')).toHaveValue('PT Lama');

    // teks: blur simpan dengan value string
    const teksInput = within(grid).getByLabelText('Klien');
    await user.clear(teksInput);
    await user.type(teksInput, 'PT Nusantara Digital');
    await user.tab();
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')).toHaveLength(1)
    );
    expect(
      requestBody(callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')[0][1])
    ).toEqual({ values: [{ field_id: 1, value: 'PT Nusantara Digital' }] });

    // angka invalid: error lokal, tanpa request baru
    const angkaInput = within(grid).getByLabelText('Nilai Proyek');
    await user.type(angkaInput, 'abc');
    fireEvent.blur(angkaInput);
    expect(
      await within(grid).findByText('Masukkan angka yang valid.')
    ).toBeInTheDocument();
    expect(angkaInput).toHaveAttribute('aria-invalid', 'true');
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')).toHaveLength(1)
    );

    await user.clear(angkaInput);
    await user.type(angkaInput, '45000000');
    await user.tab();
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')).toHaveLength(2)
    );
    expect(
      requestBody(callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')[1][1])
    ).toEqual({ values: [{ field_id: 2, value: '45000000' }] });

    // pilihan: onChange langsung simpan
    await user.selectOptions(within(grid).getByLabelText('Status Pembayaran'), 'Lunas');
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')).toHaveLength(3)
    );
    expect(
      requestBody(callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')[2][1])
    ).toEqual({ values: [{ field_id: 3, value: 'Lunas' }] });

    // tanggal: onChange langsung simpan
    await user.type(within(grid).getByLabelText('Tanggal Kickoff'), '2026-12-10');
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')).toHaveLength(4)
    );
    expect(
      requestBody(callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')[3][1])
    ).toEqual({ values: [{ field_id: 5, value: '2026-12-10' }] });

    // checkbox: true lalu false (clear dengan value false eksplisit)
    const checkbox = within(grid).getByLabelText(/Kontrak Ditandatangani/) as HTMLInputElement;
    await user.click(checkbox);
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')).toHaveLength(5)
    );
    expect(
      requestBody(callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')[4][1])
    ).toEqual({ values: [{ field_id: 6, value: true }] });
    await user.click(checkbox);
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')).toHaveLength(6)
    );
    expect(
      requestBody(callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')[5][1])
    ).toEqual({ values: [{ field_id: 6, value: false }] });

    // clear teks dengan null eksplisit, kunci value selalu ada
    await user.clear(teksInput);
    await user.tab();
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')).toHaveLength(7)
    );
    const clearBody = requestBody(
      callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')[6][1]
    ) as { values: Array<Record<string, unknown>> };
    expect(clearBody.values[0]).toHaveProperty('value');
    expect(clearBody).toEqual({ values: [{ field_id: 1, value: null }] });

    await user.click(screen.getByRole('button', { name: 'Tutup detail kartu' }));
    await waitFor(() => expect(screen.queryByLabelText('Judul tugas')).not.toBeInTheDocument());
    const card = document.querySelector('[data-task-id="1"]') as HTMLElement;
    expect(within(card).getByText('Rp 45.000.000')).toBeInTheDocument();
    expect(within(card).getByText('Lunas')).toBeInTheDocument();
  });

  it('panel detail: PATCH custom field gagal mengembalikan draft ke nilai tersimpan', async () => {
    const user = userEvent.setup();
    const backend = createBackend({
      failTaskCustomFieldsPatch: true,
      customFields: [customField({ id: 1, name: 'Klien', field_type: 'teks', position: 10 })],
      tasks: [
        {
          id: 1,
          workspace_id: 1,
          title: 'Gagal Simpan',
          description: '',
          column_id: 1,
          column_name: 'Belum',
          column_is_done: false,
          priority: 'sedang',
          start_date: null,
          due_date: null,
          archived_at: null,
          position: 0,
          labels: [],
          checklist_done: 0,
          checklist_total: 0,
          attachment_count: 0,
          comment_count: 0,
          custom_field_values: [{ field_id: 1, value: 'PT Lama' }],
        },
      ],
    });
    render(<App />);
    await screen.findByText('Gagal Simpan');
    await user.click(screen.getByRole('button', { name: 'Buka detail Gagal Simpan' }));
    const grid = (await waitFor(() => {
      const node = document.querySelector('.detail-cf-grid') as HTMLElement;
      expect(node).not.toBeNull();
      return node;
    })) as HTMLElement;
    const teksInput = within(grid).getByLabelText('Klien') as HTMLInputElement;
    expect(teksInput).toHaveValue('PT Lama');
    await user.clear(teksInput);
    await user.type(teksInput, 'PT Baru');
    await user.tab();
    await waitFor(() =>
      expect(
        callsTo(backend.fetchMock, '/api/tasks/1/custom-fields', 'PATCH')
      ).toHaveLength(1)
    );
    await waitFor(() => expect(teksInput).toHaveValue('PT Lama'));
  });

  it('panel detail: empty state + Atur Custom Field membuka tab Custom Field; offline menonaktifkan input', async () => {
    const user = userEvent.setup();
    createBackend({
      customFields: [],
      tasks: [
        {
          id: 1,
          workspace_id: 1,
          title: 'Tanpa Field',
          description: '',
          column_id: 1,
          column_name: 'Belum',
          column_is_done: false,
          priority: 'sedang',
          start_date: null,
          due_date: null,
          archived_at: null,
          position: 0,
          labels: [],
          checklist_done: 0,
          checklist_total: 0,
          attachment_count: 0,
          comment_count: 0,
          custom_field_values: [],
        },
      ],
    });
    render(<App />);
    await screen.findByText('Tanpa Field');
    await user.click(screen.getByRole('button', { name: 'Buka detail Tanpa Field' }));
    expect(await screen.findByText('Belum ada custom field.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Atur Custom Field' }));
    expect(await screen.findByRole('heading', { name: 'Atur Papan' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Custom Field' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByText('Belum ada custom field di workspace ini.')).toBeInTheDocument();
  });

  it('panel detail offline: input custom field dinonaktifkan', async () => {
    const user = userEvent.setup();
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      get: () => false,
    });
    createBackend({
      customFields: sixFields(),
      tasks: [
        {
          id: 1,
          workspace_id: 1,
          title: 'Offline Uji',
          description: '',
          column_id: 1,
          column_name: 'Belum',
          column_is_done: false,
          priority: 'sedang',
          start_date: null,
          due_date: null,
          archived_at: null,
          position: 0,
          labels: [],
          checklist_done: 0,
          checklist_total: 0,
          attachment_count: 0,
          comment_count: 0,
          custom_field_values: [],
        },
      ],
    });
    render(<App />);
    await screen.findByText('Offline Uji');
    await user.click(screen.getByRole('button', { name: 'Buka detail Offline Uji' }));
    const grid = await waitFor(() => {
      const node = document.querySelector('.detail-cf-grid') as HTMLElement;
      expect(node).not.toBeNull();
      return node;
    });
    expect(within(grid).getByLabelText('Klien')).toBeDisabled();
    expect(within(grid).getByLabelText('Nilai Proyek')).toBeDisabled();
    expect(within(grid).getByLabelText('Tanggal Kickoff')).toBeDisabled();
    expect(within(grid).getByLabelText('Status Pembayaran')).toBeDisabled();
    expect(within(grid).getByLabelText(/Kontrak Ditandatangani/)).toBeDisabled();
  });

  it('template workspace: jumlah & ringkasan field, form buatan pemilik kelola custom_fields, preset read-only', async () => {
    const user = userEvent.setup();
    const backend = createBackend();
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });

    await user.click(screen.getAllByRole('button', { name: 'Atur Papan' })[0]);
    await user.click(await screen.findByRole('tab', { name: 'Template' }));

    const proyek = document.querySelector('[data-ws-template="2"]') as HTMLElement;
    expect(within(proyek).getByText('6 custom field')).toBeInTheDocument();
    expect(within(proyek).queryByText('Nilai Proyek')).not.toBeInTheDocument();
    expect(within(proyek).queryByRole('button', { name: 'Ubah' })).not.toBeInTheDocument();
    expect(within(proyek).queryByRole('button', { name: 'Hapus' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Buat Template Workspace' }));
    await user.type(screen.getByLabelText('Nama template'), 'Studio Proyek');
    await user.click(screen.getByRole('button', { name: '+ Tambah Custom Field' }));
    await user.type(screen.getByLabelText('Nama field 1'), 'Estimasi Jam');
    await user.selectOptions(screen.getByLabelText('Tipe field 1'), 'angka');
    await user.type(screen.getByLabelText(/Prefix\/Satuan \(opsional\)/), 'jam');
    await user.click(screen.getByLabelText('Tampilkan Estimasi Jam di kartu'));
    await user.click(screen.getByRole('button', { name: '+ Tambah Custom Field' }));
    await user.type(screen.getByLabelText('Nama field 2'), 'Kanal');
    await user.selectOptions(screen.getByLabelText('Tipe field 2'), 'pilihan');
    await user.type(screen.getByLabelText(/Opsi pilihan \(satu opsi per baris atau pisahkan dengan koma\)/), 'Blog{enter}Video');
    await user.click(screen.getByRole('button', { name: 'Simpan Template' }));

    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/workspace-templates', 'POST')).toHaveLength(1)
    );
    expect(
      requestBody(callsTo(backend.fetchMock, '/api/workspace-templates', 'POST')[0][1])
    ).toEqual({
      name: 'Studio Proyek',
      columns: [
        { name: 'Backlog', is_done: false },
        { name: 'Berjalan', is_done: false },
        { name: 'Selesai', is_done: true },
      ],
      custom_fields: [
        { name: 'Estimasi Jam', field_type: 'angka', prefix: 'jam', options: [], show_on_card: true },
        {
          name: 'Kanal',
          field_type: 'pilihan',
          prefix: '',
          options: ['Blog', 'Video'],
          show_on_card: false,
        },
      ],
    });

    const created = document.querySelector('[data-ws-template="3"]') as HTMLElement;
    expect(within(created).getByText('2 custom field')).toBeInTheDocument();
    await user.click(within(created).getByRole('button', { name: 'Ubah' }));
    expect(screen.getByLabelText('Nama field 1')).toHaveValue('Estimasi Jam');
    await user.click(screen.getByRole('button', { name: 'Hapus field 2' }));
    await user.click(screen.getByRole('button', { name: 'Simpan Template' }));
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/workspace-templates/3', 'PATCH')).toHaveLength(1)
    );
    expect(
      requestBody(callsTo(backend.fetchMock, '/api/workspace-templates/3', 'PATCH')[0][1])
    ).toMatchObject({
      custom_fields: [
        { name: 'Estimasi Jam', field_type: 'angka', prefix: 'jam', options: [], show_on_card: true },
      ],
    });
  });

  it('Tambah Workspace memakai preset Proyek Klien menampilkan pratinjau kolom & 6 custom field', async () => {
    const user = userEvent.setup();
    createBackend();
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });

    await user.click(screen.getByRole('button', { name: '+ Baru' }));
    const select = await screen.findByLabelText('Pakai Template');
    await waitFor(() => expect(within(select).getByText('Proyek Klien (Preset)')).toBeInTheDocument());
    await user.selectOptions(select, '2');
    const preview = document.querySelector('.template-preview') as HTMLElement;
    expect(within(preview).getByText('Masuk')).toBeInTheDocument();
    expect(within(preview).getByText('6 custom field akan dibuat.')).toBeInTheDocument();
    expect(within(preview).queryByText('Kontrak Ditandatangani')).not.toBeInTheDocument();
    expect(within(preview).queryByText('Status Pembayaran')).not.toBeInTheDocument();
  });
});
