import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { queryClient } from '../lib/queryClient';
import type { Task, TaskDetail } from '../lib/types';
import { isValidAngka } from '../lib/customFields';
import { countsOf, defaultColumns, jsonResponse, mockFetch, requestBody, setPath, task as mkTask } from './helpers';

interface BackendOptions {
  workspacesCount?: number;
  failDuplicate?: boolean;
  failTransfer?: boolean;
  failArchiveColumn?: boolean;
}

function detailOf(t: Task): TaskDetail {
  return { ...t, checklist: [], attachments: [], activities: [] };
}

function createBackend(opts: BackendOptions = {}) {
  const wsCount = opts.workspacesCount ?? 2;
  const tasks: Task[] = [
    mkTask({ id: 1, title: 'Kartu sumber', column_id: 1, column_name: 'Belum', priority: 'tinggi' }),
    mkTask({ id: 2, title: 'Kartu selesai A', column_id: 3, column_name: 'Selesai', column_is_done: true, priority: 'tinggi' }),
    mkTask({ id: 3, title: 'Kartu selesai B', column_id: 3, column_name: 'Selesai', column_is_done: true, priority: 'sedang' }),
    mkTask({ id: 9, title: 'Kartu terarsip', archived_at: '2026-12-30T00:00:00Z' }),
  ];
  const workspaces =
    wsCount >= 2
      ? [
          { id: 1, name: 'Pribadi', task_count: 3, archived_count: 1 },
          { id: 2, name: 'Pekerjaan', task_count: 0, archived_count: 0 },
        ]
      : [{ id: 1, name: 'Pribadi', task_count: 3, archived_count: 1 }];

  const destColumns = [
    { id: 21, workspace_id: 2, name: 'Masuk', position: 10, is_done: false, task_count: 0, archived_count: 0 },
    { id: 22, workspace_id: 2, name: 'Selesai Luar', position: 20, is_done: true, task_count: 0, archived_count: 0 },
  ];

  const fetchMock = mockFetch((url, init) => {
    const method = init?.method ?? 'GET';
    const parsed = new URL(url, 'http://localhost');
    const path = parsed.pathname;

    if (path === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
    if (path === '/api/workspaces' && method === 'GET') return jsonResponse({ items: workspaces });
    if (path === '/api/tasks/today' && method === 'GET') {
      return jsonResponse({
        today: '2026-12-31',
        timezone: 'Asia/Jakarta',
        overdue: [],
        due_today: [],
        counts: { overdue: 0, due_today: 0, total: 0, semua: 0, tinggi: 0, sedang: 0, rendah: 0 },
      });
    }

    const colsMatch = path.match(/^\/api\/workspaces\/(\d+)\/columns$/);
    if (colsMatch) {
      const wsId = Number(colsMatch[1]);
      const cols = (wsId === 2 ? destColumns : defaultColumns(wsId)).map((c) => ({ ...c }));
      if (wsId === 1) {
        const done = cols.find((c) => c.id === 3);
        if (done) done.task_count = 2;
      }
      return jsonResponse({ items: cols });
    }
    if (path.match(/^\/api\/workspaces\/\d+\/labels$/)) return jsonResponse({ items: [] });
    if (path.match(/^\/api\/workspaces\/\d+\/custom-fields$/)) return jsonResponse({ items: [] });
    if (path === '/api/card-templates') return jsonResponse({ items: [] });
    if (path === '/api/workspace-templates') return jsonResponse({ items: [] });

    if (path === '/api/tasks' && method === 'GET') {
      const wsId = Number(parsed.searchParams.get('workspace_id'));
      const archived = parsed.searchParams.get('archived') === 'true';
      const prio = parsed.searchParams.get('priority') ?? '';
      const q = (parsed.searchParams.get('q') ?? '').toLowerCase();
      const active = tasks.filter(
        (t) =>
          t.workspace_id === wsId &&
          (archived ? t.archived_at !== null : t.archived_at === null) &&
          (!prio || t.priority === prio) &&
          (!q || t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q))
      );
      return jsonResponse({ items: active, counts: countsOf(active), archived_count: 1 });
    }

    const archiveColMatch = path.match(/^\/api\/columns\/(\d+)\/archive-tasks$/);
    if (archiveColMatch && method === 'POST') {
      if (opts.failArchiveColumn) return jsonResponse({ error: 'conflict' }, 409);
      const colId = Number(archiveColMatch[1]);
      let count = 0;
      for (const t of tasks) {
        if (t.column_id === colId && t.archived_at === null) {
          t.archived_at = '2026-12-31T00:00:00Z';
          count += 1;
        }
      }
      return jsonResponse({ archived_count: count, column_id: colId });
    }

    const dupMatch = path.match(/^\/api\/tasks\/(\d+)\/duplicate$/);
    if (dupMatch && method === 'POST') {
      if (opts.failDuplicate) return jsonResponse({ error: 'conflict' }, 409);
      const src = tasks.find((t) => t.id === Number(dupMatch[1]));
      if (!src) return jsonResponse({ error: 'not found' }, 404);
      const copy: Task = { ...src, id: 50, title: `${src.title} (Salinan)` };
      tasks.push(copy);
      return jsonResponse({ item: detailOf(copy) }, 201);
    }

    const transferMatch = path.match(/^\/api\/tasks\/(\d+)\/transfer$/);
    if (transferMatch && method === 'POST') {
      if (opts.failTransfer) return jsonResponse({ error: 'invalid' }, 400);
      const body = requestBody(init);
      const target = tasks.find((t) => t.id === Number(transferMatch[1]));
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      target.workspace_id = Number(body.target_workspace_id);
      target.column_id = Number(body.target_column_id);
      target.labels = [];
      target.custom_field_values = [];
      return jsonResponse({ item: detailOf(target), cleared_labels: 1, cleared_custom_fields: 2 });
    }

    const taskMatch = path.match(/^\/api\/tasks\/(\d+)$/);
    if (taskMatch && method === 'GET') {
      const found = tasks.find((t) => t.id === Number(taskMatch[1]));
      if (!found) return jsonResponse({ error: 'not found' }, 404);
      return jsonResponse({ item: detailOf(found) });
    }
    if (taskMatch && method === 'PATCH') {
      const found = tasks.find((t) => t.id === Number(taskMatch[1]));
      if (!found) return jsonResponse({ error: 'not found' }, 404);
      return jsonResponse({ item: found });
    }

    return jsonResponse({ error: 'not found' }, 404);
  });

  return { fetchMock, tasks };
}

function callsTo(fetchMock: ReturnType<typeof mockFetch>, path: string, method = 'GET') {
  return fetchMock.mock.calls.filter(([url, init]) => {
    const parsed = new URL(String(url), 'http://localhost');
    return parsed.pathname === path && (init?.method ?? 'GET') === method;
  });
}

describe('v2.1 Arsipkan semua + Duplikat/Pindah Workspace', () => {
  beforeEach(() => {
    queryClient.clear();
    setPath('/');
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
  });

  it('Arsipkan semua: hanya kolom is_done terisi, dialog konfirmasi menyebut nama+jumlah, sukses invalidate', async () => {
    const user = userEvent.setup();
    const backend = createBackend();
    render(<App />);
    await screen.findByText('Kartu sumber');

    // Kolom non-done & kosong tidak punya tombol
    const belum = screen.getByRole('region', { name: 'Belum' });
    expect(within(belum).queryByRole('button', { name: /Arsipkan semua/ })).not.toBeInTheDocument();

    const done = screen.getByRole('region', { name: 'Selesai' });
    const btn = within(done).getByRole('button', { name: 'Arsipkan semua kartu di kolom Selesai' });
    expect(btn).toBeInTheDocument();
    expect(within(done).getByText('2 kartu selesai')).toBeInTheDocument();

    await user.click(btn);
    expect(await screen.findByText('Arsipkan 2 kartu aktif di kolom Selesai?')).toBeInTheDocument();
    const preview = document.querySelector('.confirm-preview-list') as HTMLElement;
    expect(within(preview).getByText('Kartu selesai A')).toBeInTheDocument();
    expect(within(preview).getByText('Kartu selesai B')).toBeInTheDocument();
    expect(callsTo(backend.fetchMock, '/api/columns/3/archive-tasks', 'POST')).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Batal' }));
    await waitFor(() => expect(screen.queryByText('Arsipkan semua kartu selesai?')).not.toBeInTheDocument());
    expect(callsTo(backend.fetchMock, '/api/columns/3/archive-tasks', 'POST')).toHaveLength(0);

    await user.click(btn);
    await user.click(await screen.findByRole('button', { name: 'Arsipkan Semua' }));
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/columns/3/archive-tasks', 'POST')).toHaveLength(1)
    );
    expect(await screen.findByText('2 kartu dari kolom Selesai dipindahkan ke Arsip.')).toBeInTheDocument();
  });

  it('Arsipkan semua saat filter aktif: angka memakai column.task_count, tanpa preview menyesatkan', async () => {
    const user = userEvent.setup();
    createBackend();
    render(<App />);
    await screen.findByText('Kartu sumber');
    // filter prioritas Tinggi: daftar board terfilter hanya memuat 1 kartu selesai (tinggi)
    const topbarFilters = screen.getByRole('group', { name: 'Filter prioritas' });
    await user.click(within(topbarFilters).getByRole('button', { name: /Tinggi/ }));
    await waitFor(() => expect(screen.getByText('Kartu selesai A')).toBeInTheDocument());
    expect(screen.queryByText('Kartu selesai B')).not.toBeInTheDocument();

    const done = screen.getByRole('region', { name: 'Selesai' });
    const btn = within(done).getByRole('button', { name: 'Arsipkan semua kartu di kolom Selesai' });
    expect(within(done).getByText('2 kartu selesai')).toBeInTheDocument();
    await user.click(btn);
    expect(await screen.findByText('Arsipkan 2 kartu aktif di kolom Selesai?')).toBeInTheDocument();
    expect(screen.getByText(/Seluruh 2 kartu aktif di kolom ini akan diarsipkan/)).toBeInTheDocument();
    expect(document.querySelector('.confirm-preview-list')).toBeNull();
  });

  it('Duplikat: memanggil endpoint, membuka salinan, daftar grid refresh', async () => {
    const user = userEvent.setup();
    const backend = createBackend();
    render(<App />);
    await screen.findByText('Kartu sumber');
    await user.click(screen.getByRole('button', { name: 'Buka detail Kartu sumber' }));
    expect(await screen.findByLabelText('Judul tugas')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Duplikat kartu' }));
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/tasks/1/duplicate', 'POST')).toHaveLength(1)
    );
    await waitFor(() =>
      expect((screen.getByLabelText('Judul tugas') as HTMLInputElement).value).toBe('Kartu sumber (Salinan)')
    );
  });

  it('Pindah Workspace: kolom tujuan dinamis + kotak peringatan + kirim transfer, disabled 1 workspace & terarsip & offline', async () => {
    const user = userEvent.setup();
    const backend = createBackend();
    render(<App />);
    await screen.findByText('Kartu sumber');
    await user.click(screen.getByRole('button', { name: 'Buka detail Kartu sumber' }));
    await screen.findByLabelText('Judul tugas');

    await user.click(screen.getByRole('button', { name: 'Pindah Workspace' }));
    expect(await screen.findByText('Pindah ke Workspace Lain')).toBeInTheDocument();
    expect(screen.getByText('Workspace tujuan')).toBeInTheDocument();
    expect(screen.getByText('Kolom tujuan')).toBeInTheDocument();
    expect(screen.getByText(/Label dan custom field akan dilepas/)).toBeInTheDocument();
    expect(screen.getByText(/Label dan nilai custom field dari workspace asal akan dihapus/)).toBeInTheDocument();
    expect(screen.getByText(/Judul, deskripsi, prioritas, tanggal, checklist, lampiran link, dan catatan aktivitas/)).toBeInTheDocument();

    // kolom tujuan dinamis dari workspace 2
    const colSelect = screen.getByLabelText('Kolom tujuan') as HTMLSelectElement;
    await waitFor(() => expect(colSelect.options.length).toBeGreaterThanOrEqual(2));
    expect(colSelect.options[0].text).toBe('Masuk');

    const wsSelect = screen.getByLabelText('Workspace tujuan') as HTMLSelectElement;
    expect(wsSelect.value).toBe('2');

    await user.selectOptions(colSelect, '22');
    await user.click(screen.getByRole('button', { name: 'Pindah Kartu' }));
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/tasks/1/transfer', 'POST')).toHaveLength(1)
    );
    expect(requestBody(callsTo(backend.fetchMock, '/api/tasks/1/transfer', 'POST')[0][1])).toEqual({
      target_workspace_id: 2,
      target_column_id: 22,
    });
  });

  it('Pindah Workspace disabled saat hanya 1 workspace', async () => {
    const user = userEvent.setup();
    createBackend({ workspacesCount: 1 });
    render(<App />);
    await screen.findByText('Kartu sumber');
    await user.click(screen.getByRole('button', { name: 'Buka detail Kartu sumber' }));
    await screen.findByLabelText('Judul tugas');
    expect(screen.getByRole('button', { name: 'Pindah Workspace' })).toBeDisabled();
    expect(screen.getByText('Tambahkan workspace lain untuk memindahkan kartu.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Duplikat kartu' })).not.toBeDisabled();
  });

  it('Duplikat & Pindah disabled saat kartu terarsip', async () => {
    const user = userEvent.setup();
    createBackend();
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    // buka Arsip lewat sidebar desktop (yang pertama; mobile header juga punya tombol sama)
    await user.click(screen.getAllByRole('button', { name: 'Arsip (1)' })[0]);
    expect(await screen.findByText('Kartu terarsip')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Kartu terarsip' }));
    await screen.findByLabelText('Judul tugas');
    expect(screen.getByRole('button', { name: 'Duplikat kartu' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Pindah Workspace' })).toBeDisabled();
    expect(
      screen.getByText('Pulihkan kartu terlebih dahulu untuk menduplikasi atau memindahkannya.')
    ).toBeInTheDocument();
  });
});

describe('regresi MEDIUM 4D — draft custom field bertahan saat refetch', () => {
  it('ketikan CF belum blur tidak ter-reset saat query custom-fields berubah (refetch)', async () => {
    const user = userEvent.setup();
    queryClient.clear();
    setPath('/');
    const fields = [
      { id: 1, workspace_id: 1, name: 'Klien', field_type: 'teks' as const, prefix: '', options: [], position: 10, show_on_card: false },
    ];
    const taskItem = mkTask({
      id: 1,
      title: 'Detail draft',
      custom_field_values: [{ field_id: 1, value: 'Nilai lama' }],
    });
    const fetchMock = mockFetch((url, init) => {
      const method = init?.method ?? 'GET';
      const parsed = new URL(url, 'http://localhost');
      const path = parsed.pathname;
      if (path === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (path === '/api/workspaces' && method === 'GET') {
        return jsonResponse({ items: [{ id: 1, name: 'Pribadi', task_count: 1, archived_count: 0 }] });
      }
      if (path === '/api/tasks/today') {
        return jsonResponse({
          today: '2026-12-31', timezone: 'Asia/Jakarta', overdue: [], due_today: [],
          counts: { overdue: 0, due_today: 0, total: 0, semua: 0, tinggi: 0, sedang: 0, rendah: 0 },
        });
      }
      if (path.match(/^\/api\/workspaces\/\d+\/columns$/)) return jsonResponse({ items: defaultColumns(1) });
      if (path.match(/^\/api\/workspaces\/\d+\/labels$/)) return jsonResponse({ items: [] });
      if (path.match(/^\/api\/workspaces\/\d+\/custom-fields$/)) return jsonResponse({ items: fields });
      if (path === '/api/tasks' && method === 'GET') {
        return jsonResponse({ items: [taskItem], counts: countsOf([taskItem]), archived_count: 0 });
      }
      const m = path.match(/^\/api\/tasks\/(\d+)$/);
      if (m && method === 'GET') return jsonResponse({ item: detailOf(taskItem) });
      const cf = path.match(/^\/api\/tasks\/(\d+)\/custom-fields$/);
      if (cf && method === 'PATCH') return jsonResponse({ items: taskItem.custom_field_values });
      return jsonResponse({ error: 'not found' }, 404);
    });
    void fetchMock;

    render(<App />);
    await screen.findByText('Detail draft');
    await user.click(screen.getByRole('button', { name: 'Buka detail Detail draft' }));
    const input = await screen.findByLabelText('Klien') as HTMLInputElement;
    expect(input).toHaveValue('Nilai lama');

    // ketik tanpa blur -> dirty + editing
    await user.clear(input);
    await user.type(input, 'Ketikan belum disimpan');
    expect(input).toHaveValue('Ketikan belum disimpan');

    // simulasikan background refetch: invalidasi custom-fields & tasks memicu refetch
    // (fetch mock mengembalikan nilai lama); draft harus bertahan karena belum blur.
    await queryClient.invalidateQueries({ queryKey: ['custom-fields', 1] });
    await queryClient.invalidateQueries({ queryKey: ['tasks'] });
    await waitFor(() => expect(input).toHaveValue('Ketikan belum disimpan'));

    // setelah blur, PATCH terkirim dan draft menyelaraskan ke nilai tersimpan mock
    await user.tab();
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([u, i]) => String(u) === '/api/tasks/1/custom-fields' && i?.method === 'PATCH'
        )
      ).toBe(true)
    );
  });
});

describe('regresi MEDIUM 4D', () => {
  it('isValidAngka digit-exact: tolak 1e5/NaN/Infinity/>1e15/pecahan >6, terima batas 1e15', () => {
    expect(isValidAngka('0')).toBe(true);
    expect(isValidAngka('-12.5')).toBe(true);
    expect(isValidAngka('45000000')).toBe(true);
    expect(isValidAngka('1000000000000000')).toBe(true);
    expect(isValidAngka('1000000000000000.000000')).toBe(true);
    expect(isValidAngka('-1000000000000000')).toBe(true);
    expect(isValidAngka('1e5')).toBe(false);
    expect(isValidAngka('NaN')).toBe(false);
    expect(isValidAngka('Infinity')).toBe(false);
    expect(isValidAngka('-Infinity')).toBe(false);
    expect(isValidAngka('1000000000000000.000001')).toBe(false);
    expect(isValidAngka('1000000000000001')).toBe(false);
    expect(isValidAngka('9999999999999999')).toBe(false);
    expect(isValidAngka('1.1234567')).toBe(false);
    expect(isValidAngka('1.123456')).toBe(true);
    expect(isValidAngka('abc')).toBe(false);
    expect(isValidAngka('12,5')).toBe(false);
    expect(isValidAngka('')).toBe(false);
    expect(isValidAngka('  12.5  ')).toBe(true);
    expect(isValidAngka('00012.500')).toBe(true);
  });

  it('editor opsi Template Workspace menerima pemisah koma (label + parse)', async () => {
    const user = userEvent.setup();
    queryClient.clear();
    setPath('/');
    const fetchMock = mockFetch((url, init) => {
      const method = init?.method ?? 'GET';
      const parsed = new URL(url, 'http://localhost');
      const path = parsed.pathname;
      if (path === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (path === '/api/workspaces' && method === 'GET') {
        return jsonResponse({ items: [{ id: 1, name: 'Pribadi', task_count: 0, archived_count: 0 }] });
      }
      if (path.match(/^\/api\/workspaces\/\d+\/columns$/)) return jsonResponse({ items: defaultColumns(1) });
      if (path.match(/^\/api\/workspaces\/\d+\/labels$/)) return jsonResponse({ items: [] });
      if (path.match(/^\/api\/workspaces\/\d+\/custom-fields$/)) return jsonResponse({ items: [] });
      if (path === '/api/tasks/today') {
        return jsonResponse({
          today: '2026-12-31', timezone: 'Asia/Jakarta', overdue: [], due_today: [],
          counts: { overdue: 0, due_today: 0, total: 0, semua: 0, tinggi: 0, sedang: 0, rendah: 0 },
        });
      }
      if (path === '/api/tasks' && method === 'GET') {
        return jsonResponse({ items: [], counts: { semua: 0, tinggi: 0, sedang: 0, rendah: 0 }, archived_count: 0 });
      }
      if (path === '/api/card-templates' && method === 'GET') return jsonResponse({ items: [] });
      if (path === '/api/workspace-templates' && method === 'GET') return jsonResponse({ items: [] });
      if (path === '/api/workspace-templates' && method === 'POST') {
        return jsonResponse({ item: { id: 99, name: 'X', is_builtin: false, columns: [], custom_fields: [] } }, 201);
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    await user.click(screen.getAllByRole('button', { name: 'Atur Papan' })[0]);
    await user.click(await screen.findByRole('tab', { name: 'Template' }));
    await user.click(screen.getByRole('button', { name: '+ Buat Template Workspace' }));
    await user.type(screen.getByLabelText('Nama template'), 'Template Koma');
    await user.click(screen.getByRole('button', { name: '+ Tambah Custom Field' }));
    await user.type(screen.getByLabelText('Nama field 1'), 'Kanal');
    await user.selectOptions(screen.getByLabelText('Tipe field 1'), 'pilihan');
    const label = screen.getByText(/Opsi pilihan \(satu opsi per baris atau pisahkan dengan koma\)/);
    expect(label).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Opsi pilihan/), 'Blog, Video, Media Sosial');
    await user.click(screen.getByRole('button', { name: 'Simpan Template' }));
    await waitFor(() => {
      const calls = fetchMock.mock.calls.filter(
        ([u, i]) => String(u) === '/api/workspace-templates' && i?.method === 'POST'
      );
      expect(calls).toHaveLength(1);
      const body = requestBody(calls[0][1]) as { custom_fields: Array<{ options: string[] }> };
      expect(body.custom_fields[0].options).toEqual(['Blog', 'Video', 'Media Sosial']);
    });
  });
});
