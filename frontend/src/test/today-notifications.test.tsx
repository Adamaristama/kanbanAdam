import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { queryClient } from '../lib/queryClient';
import type { Task, TaskDetail, TodayTaskItem } from '../lib/types';
import { countsOf, defaultColumns, jsonResponse, mockFetch, requestBody, setPath } from './helpers';

interface BackendOptions {
  telegramStatus?: {
    configured: boolean;
    enabled: boolean;
    active: boolean;
    target_count?: number;
    schedule_time: string;
    timezone: string;
    last_run: {
      kind: string;
      status: string;
      overdue_count: number;
      today_count: number;
      sent_count?: number;
      failed_count?: number;
      error_message: string;
      sent_at: string | null;
    } | null;
  };
  telegramTest?: { status: number; body: Record<string, unknown> };
  todayOverdue?: TodayTaskItem[];
  todayDue?: TodayTaskItem[];
  failMove?: boolean;
}

function wsColumns(wsId: number) {
  const base = defaultColumns(wsId);
  base.forEach((c) => {
    c.id = wsId === 1 ? c.id : c.id + 10;
  });
  return base;
}

function todayTask(over: Partial<TodayTaskItem> & Pick<TodayTaskItem, 'id' | 'title'>): TodayTaskItem {
  return {
    workspace_id: 1,
    workspace_name: 'Pribadi',
    description: '',
    column_id: 1,
    column_name: 'Belum',
    column_is_done: false,
    priority: 'sedang',
    start_date: null,
    due_date: '2026-12-30',
    archived_at: null,
    position: 0,
    labels: [],
    checklist_done: 0,
    checklist_total: 0,
    attachment_count: 0,
    comment_count: 0,
    custom_field_values: [],
    done_column_id: 3,
    ...over,
  };
}

function detailOf(t: Task): TaskDetail {
  return { ...t, checklist: [], attachments: [], activities: [] };
}

function createBackend(opts: BackendOptions = {}) {
  const moved: Array<{ id: number; column_id: number }> = [];
  const overdue = opts.todayOverdue ?? [
    todayTask({ id: 101, title: 'Laporan keuangan terlambat', workspace_id: 2, workspace_name: 'Pekerjaan', priority: 'tinggi', due_date: '2026-12-29', checklist_done: 1, checklist_total: 3, labels: [{ id: 5, workspace_id: 2, name: 'Keuangan', color_token: 'red' }] }),
  ];
  const dueToday = opts.todayDue ?? [
    todayTask({ id: 102, title: 'Rapat koordinasi hari ini', due_date: '2026-12-31', priority: 'sedang' }),
    todayTask({ id: 103, title: 'Tanpa kolom selesai', workspace_id: 2, workspace_name: 'Pekerjaan', due_date: '2026-12-31', priority: 'rendah', done_column_id: null }),
  ];
  const tasks: Task[] = [
    {
      id: 1, workspace_id: 1, title: 'Kartu aktif', description: '', column_id: 1, column_name: 'Belum',
      column_is_done: false, priority: 'sedang', start_date: null, due_date: null, archived_at: null,
      position: 0, labels: [], checklist_done: 0, checklist_total: 0, attachment_count: 0, comment_count: 0,
      custom_field_values: [],
    },
    {
      id: 2, workspace_id: 1, title: 'Kartu selesai satu', description: '', column_id: 3, column_name: 'Selesai',
      column_is_done: true, priority: 'tinggi', start_date: null, due_date: '2026-12-31', archived_at: null,
      position: 0, labels: [], checklist_done: 0, checklist_total: 0, attachment_count: 0, comment_count: 0,
      custom_field_values: [],
    },
    {
      id: 3, workspace_id: 1, title: 'Kartu selesai dua', description: '', column_id: 3, column_name: 'Selesai',
      column_is_done: true, priority: 'rendah', start_date: null, due_date: null, archived_at: null,
      position: 10, labels: [], checklist_done: 0, checklist_total: 0, attachment_count: 0, comment_count: 0,
      custom_field_values: [],
    },
    {
      id: 102, workspace_id: 1, title: 'Rapat koordinasi hari ini', description: '', column_id: 1, column_name: 'Belum',
      column_is_done: false, priority: 'sedang', start_date: null, due_date: '2026-12-31', archived_at: null,
      position: 20, labels: [], checklist_done: 0, checklist_total: 0, attachment_count: 0, comment_count: 0,
      custom_field_values: [],
    },
    {
      id: 101, workspace_id: 2, title: 'Laporan keuangan terlambat', description: '', column_id: 12, column_name: 'Berjalan',
      column_is_done: false, priority: 'tinggi', start_date: null, due_date: '2026-12-29', archived_at: null,
      position: 0, labels: [], checklist_done: 1, checklist_total: 3, attachment_count: 0, comment_count: 0,
      custom_field_values: [],
    },
  ];
  const workspaces = [
    { id: 1, name: 'Pribadi', task_count: 4, archived_count: 0 },
    { id: 2, name: 'Pekerjaan', task_count: 2, archived_count: 0 },
  ];

  const fetchMock = mockFetch((url, init) => {
    const method = init?.method ?? 'GET';
    const parsed = new URL(url, 'http://localhost');
    const path = parsed.pathname;

    if (path === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
    if (path === '/api/workspaces' && method === 'GET') return jsonResponse({ items: workspaces });

    const colsMatch = path.match(/^\/api\/workspaces\/(\d+)\/columns$/);
    if (colsMatch) return jsonResponse({ items: wsColumns(Number(colsMatch[1])) });
    if (path.match(/^\/api\/workspaces\/\d+\/labels$/)) return jsonResponse({ items: [] });
    if (path.match(/^\/api\/workspaces\/\d+\/custom-fields$/)) return jsonResponse({ items: [] });

    if (path === '/api/tasks/today' && method === 'GET') {
      const wsFilter = parsed.searchParams.get('workspace_id');
      const prio = parsed.searchParams.get('priority');
      const q = parsed.searchParams.get('q') ?? '';
      let od = overdue;
      let dt = dueToday;
      if (wsFilter) {
        od = od.filter((t) => t.workspace_id === Number(wsFilter));
        dt = dt.filter((t) => t.workspace_id === Number(wsFilter));
      }
      if (prio) {
        od = od.filter((t) => t.priority === prio);
        dt = dt.filter((t) => t.priority === prio);
      }
      if (q) {
        od = od.filter((t) => t.title.includes(q));
        dt = dt.filter((t) => t.title.includes(q));
      }
      return jsonResponse({
        today: '2026-12-31',
        timezone: 'Asia/Jakarta',
        overdue: od,
        due_today: dt,
        counts: {
          overdue: od.length,
          due_today: dt.length,
          total: od.length + dt.length,
          semua: overdue.length + dueToday.length,
          tinggi: overdue.filter((t) => t.priority === 'tinggi').length + dueToday.filter((t) => t.priority === 'tinggi').length,
          sedang: overdue.filter((t) => t.priority === 'sedang').length + dueToday.filter((t) => t.priority === 'sedang').length,
          rendah: overdue.filter((t) => t.priority === 'rendah').length + dueToday.filter((t) => t.priority === 'rendah').length,
        },
      });
    }

    if (path === '/api/tasks' && method === 'GET') {
      const archived = parsed.searchParams.get('archived') === 'true';
      const active = tasks.filter((t) => (archived ? t.archived_at !== null : t.archived_at === null));
      return jsonResponse({ items: active, counts: countsOf(active), archived_count: 0 });
    }
    if (path === '/api/tasks' && method === 'POST') {
      const body = requestBody(init);
      return jsonResponse(
        {
          item: {
            id: 900,
            workspace_id: Number(body.workspace_id ?? 1),
            title: String(body.title ?? ''),
            description: '',
            column_id: Number(body.column_id ?? 1),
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
        },
        201
      );
    }

    if (path === '/api/notifications/telegram/status' && method === 'GET') {
      return jsonResponse(
        opts.telegramStatus ?? {
          configured: true,
          enabled: true,
          active: true,
          target_count: 2,
          schedule_time: '07:00',
          timezone: 'Asia/Jakarta',
          last_run: {
            kind: 'scheduled',
            status: 'sent',
            overdue_count: 1,
            today_count: 2,
            sent_count: 2,
            failed_count: 0,
            error_message: '',
            sent_at: '2026-12-31T00:00:00Z',
          },
        }
      );
    }
    if (path === '/api/notifications/telegram/test' && method === 'POST') {
      const cfg = opts.telegramTest ?? {
        status: 200,
        body: {
          sent: true,
          status: 'sent',
          overdue_count: 1,
          today_count: 2,
          sent_count: 2,
          failed_count: 0,
          total_targets: 2,
          sent_at: '2026-12-31T01:00:00Z',
          last_run: null,
        },
      };
      return jsonResponse(cfg.body, cfg.status);
    }

    const moveMatch = path.match(/^\/api\/tasks\/(\d+)\/move$/);
    if (moveMatch && method === 'POST') {
      if (opts.failMove) return jsonResponse({ error: 'conflict' }, 409);
      const body = requestBody(init);
      moved.push({ id: Number(moveMatch[1]), column_id: Number(body.column_id) });
      const target = tasks.find((t) => t.id === Number(moveMatch[1]));
      if (target) {
        target.column_id = Number(body.column_id);
        target.column_is_done = Number(body.column_id) === 3;
      }
      return jsonResponse({ item: target ?? detailOf(tasks[0]) });
    }

    const taskMatch = path.match(/^\/api\/tasks\/(\d+)$/);
    if (taskMatch && method === 'GET') {
      const found = tasks.find((t) => t.id === Number(taskMatch[1]));
      if (!found) return jsonResponse({ error: 'not found' }, 404);
      return jsonResponse({ item: detailOf(found) });
    }

    return jsonResponse({ error: 'not found' }, 404);
  });

  return { fetchMock, moved, tasks };
}

function callsTo(fetchMock: ReturnType<typeof mockFetch>, path: string, method = 'GET') {
  return fetchMock.mock.calls.filter(([url, init]) => {
    const parsed = new URL(String(url), 'http://localhost');
    return parsed.pathname === path && (init?.method ?? 'GET') === method;
  });
}

describe('v2.1 Today + Notifikasi', () => {
  beforeEach(() => {
    queryClient.clear();
    setPath('/');
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => true });
  });

  it('segmented 3 tab exact Hari Ini | Papan | Kalender (desktop & mobile) + bottom nav 5 item', async () => {
    const user = userEvent.setup();
    createBackend();
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });

    const desktop = document.querySelector('.topbar-desktop') as HTMLElement;
    expect(within(desktop).getByRole('tab', { name: /Hari Ini/ })).toBeInTheDocument();
    expect(within(desktop).getByRole('tab', { name: 'Papan' })).toBeInTheDocument();
    expect(within(desktop).getByRole('tab', { name: 'Kalender' })).toBeInTheDocument();

    const mobile = document.querySelector('.mobile-header') as HTMLElement;
    expect(within(mobile).getByRole('tab', { name: /Hari Ini/ })).toBeInTheDocument();
    expect(within(mobile).getByRole('tab', { name: 'Papan' })).toBeInTheDocument();
    expect(within(mobile).getByRole('tab', { name: 'Kalender' })).toBeInTheDocument();

    const nav = screen.getByRole('navigation', { name: 'Navigasi mobile' });
    const labels = within(nav).getAllByRole('button').map((b) => b.textContent?.trim());
    expect(labels).toEqual(['Papan', 'Workspace', 'Tambah', 'Filter', 'Keluar']);

    // klik Hari Ini desktop -> TodayView tampil
    await user.click(within(desktop).getByRole('tab', { name: /Hari Ini/ }));
    expect(await screen.findByRole('heading', { name: /Terlambat/ })).toHaveTextContent('Terlambat (1)');
    expect(screen.getByRole('heading', { name: /Hari ini/ })).toHaveTextContent('Hari ini (2)');
  });

  it('TodayView: seksi Terlambat & Hari ini lintas workspace, badge ws/kolom, Tandai Selesai, klik detail, done_column null', async () => {
    const user = userEvent.setup();
    const backend = createBackend();
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    const desktop = document.querySelector('.topbar-desktop') as HTMLElement;
    await user.click(within(desktop).getByRole('tab', { name: /Hari Ini/ }));

    expect(await screen.findByText('Laporan keuangan terlambat')).toBeInTheDocument();
    expect(document.querySelectorAll('.today-ws-badge').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Rapat koordinasi hari ini')).toBeInTheDocument();
    expect(screen.getAllByText('Terlambat').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Hari ini').length).toBeGreaterThan(0);
    // checklist progress 1/3 terlihat di item terlambat
    expect(screen.getByText('1/3')).toBeInTheDocument();
    expect(screen.getByText('Keuangan')).toBeInTheDocument();

    // Tandai Selesai pada Tanpa kolom selesai harus disabled
    expect(screen.getByRole('button', { name: 'Tandai Selesai Tanpa kolom selesai' })).toBeDisabled();
    expect(screen.getByText('Workspace belum punya kolom selesai')).toBeInTheDocument();

    // Tandai Selesai pada item valid memanggil move ke done_column_id
    await user.click(screen.getByRole('button', { name: 'Tandai Selesai Laporan keuangan terlambat' }));
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/tasks/101/move', 'POST')).toHaveLength(1)
    );
    expect(requestBody(callsTo(backend.fetchMock, '/api/tasks/101/move', 'POST')[0][1])).toEqual({
      column_id: 3,
    });

    // klik item membuka TaskDetailPanel (task 102 ada di daftar board mock)
    await user.click(screen.getByRole('button', { name: 'Buka detail Rapat koordinasi hari ini' }));
    expect(await screen.findByLabelText('Judul tugas')).toHaveValue('Rapat koordinasi hari ini');
  });

  it('detail kartu lintas workspace dari Today memakai konteks workspace asal (nama, kolom, transfer)', async () => {
    const user = userEvent.setup();
    createBackend();
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    const desktop = document.querySelector('.topbar-desktop') as HTMLElement;
    await user.click(within(desktop).getByRole('tab', { name: /Hari Ini/ }));
    expect(await screen.findByText('Laporan keuangan terlambat')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Buka detail Laporan keuangan terlambat' }));
    expect(await screen.findByLabelText('Judul tugas')).toHaveValue('Laporan keuangan terlambat');
    // header panel harus workspace asal Pekerjaan, bukan workspace aktif Pribadi
    expect(screen.getByText(/Pekerjaan · Berjalan/)).toBeInTheDocument();

    const columnSelect = screen.getByLabelText('Kolom') as HTMLSelectElement;
    await waitFor(() => expect(columnSelect.options.length).toBeGreaterThanOrEqual(3));
    // kolom ws2 (id 11/12/13 dari wsColumns) punya nama sama generik; pastikan nilai terpilih milik ws2
    expect(columnSelect.value).toBe('12');

    await user.click(screen.getByRole('button', { name: 'Pindah Workspace' }));
    expect(await screen.findByText('Pindah ke Workspace Lain')).toBeInTheDocument();
    expect(screen.getByText(/Asal: Pekerjaan \/ Berjalan/)).toBeInTheDocument();
  });

  it('Tambah Tugas dari Today mengikuti filter workspace terpilih', async () => {
    const user = userEvent.setup();
    const backend = createBackend({ todayOverdue: [], todayDue: [] });
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    const desktop = document.querySelector('.topbar-desktop') as HTMLElement;
    await user.click(within(desktop).getByRole('tab', { name: /Hari Ini/ }));
    expect(await screen.findByText('Semua tugas hari ini sudah terkendali')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Filter workspace Hari Ini'), '2');
    const emptyState = document.querySelector('.today-empty-state') as HTMLElement;
    await user.click(within(emptyState).getByRole('button', { name: 'Tambah Tugas' }));

    expect(await screen.findByRole('heading', { name: 'Tambah Tugas' })).toBeInTheDocument();
    const titleInput = screen.getByLabelText('Judul tugas');
    await user.type(titleInput, 'Tugas dari Hari Ini Pekerjaan');
    await user.click(screen.getByRole('button', { name: 'Simpan Tugas' }));

    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/tasks', 'POST')).toHaveLength(1)
    );
    const body = requestBody(callsTo(backend.fetchMock, '/api/tasks', 'POST')[0][1]);
    expect(body.workspace_id).toBe(2);
    expect(body.column_id).toBe(11);
  });

  it('TodayView filter q/prioritas/workspace + empty state tenang & filter kosong', async () => {
    const user = userEvent.setup();
    createBackend({ todayOverdue: [], todayDue: [] });
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    const desktop = document.querySelector('.topbar-desktop') as HTMLElement;
    await user.click(within(desktop).getByRole('tab', { name: /Hari Ini/ }));
    expect(await screen.findByText('Semua tugas hari ini sudah terkendali')).toBeInTheDocument();
    expect(screen.getByText('Tidak ada tugas terlambat atau jatuh tempo hari ini di seluruh workspace.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Buka Papan' })).toBeInTheDocument();

    // filter workspace: pilih Pekerjaan saat data kosong tetap empty; reset filter muncul saat filter aktif & kosong
    await user.selectOptions(screen.getByLabelText('Filter workspace Hari Ini'), '2');
    expect(await screen.findByText('Tidak ada tugas Hari Ini yang cocok dengan filter aktif.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset Filter' }));
    expect(await screen.findByText('Semua tugas hari ini sudah terkendali')).toBeInTheDocument();
  });

  it('TodayView offline: Tandai Selesai disabled', async () => {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
    const user = userEvent.setup();
    createBackend();
    // useOnline membaca navigator.onLine saat mount; render setelah set offline
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    const desktop = document.querySelector('.topbar-desktop') as HTMLElement;
    await user.click(within(desktop).getByRole('tab', { name: /Hari Ini/ }));
    expect(await screen.findByText('Laporan keuangan terlambat')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tandai Selesai Laporan keuangan terlambat' })).toBeDisabled();
  });

  it('NotificationsTab aktif: status .env, nol input rahasia, pratinjau, last_run, Kirim Ringkasan Sekarang sukses', async () => {
    const user = userEvent.setup();
    const backend = createBackend();
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    await user.click(screen.getAllByRole('button', { name: 'Atur Papan' })[0]);
    await user.click(await screen.findByRole('tab', { name: 'Notifikasi' }));

    expect(document.querySelector('.notif-status-pill')).toHaveTextContent('Aktif · 07:00 WIB');
    expect(screen.getByText('TELEGRAM_DIGEST_ENABLED')).toBeInTheDocument();
    expect(screen.getByText('TELEGRAM_DIGEST_TIME')).toBeInTheDocument();
    expect(screen.getByText('TELEGRAM_BOT_TOKEN')).toBeInTheDocument();
    expect(screen.getByText('TELEGRAM_CHAT_ID')).toBeInTheDocument();
    expect(screen.getByText(/Pratinjau Format Pesan/)).toBeInTheDocument();
    // pill status terakhir eksak (ringkasan Berhasil/Gagal dicek terpisah di bawah)
    const deliveryPills = document.querySelectorAll('.notif-delivery-card .notif-status-pill');
    expect(deliveryPills).toHaveLength(1);
    expect(deliveryPills[0]).toHaveTextContent('Berhasil');
    // target_count aman: hitung tujuan, tanpa nilai chat ID/token
    expect(screen.getByText(/Terkonfigurasi · 2 tujuan \(rahasia disembunyikan\)/)).toBeInTheDocument();
    expect(screen.getByText(/Berhasil 2 · Gagal 0/)).toBeInTheDocument();
    expect(screen.getByText(/dipisahkan koma/)).toBeInTheDocument();
    expect(screen.getByText(/chat_id:topic_id/)).toBeInTheDocument();
    expect(screen.getByText(/chat_id maupun chat_id:topic_id/)).toBeInTheDocument();
    expect(screen.queryByText(/bot\d+:/i)).not.toBeInTheDocument();
    const securityNote = document.querySelector('.notif-security-note');
    expect(securityNote).not.toBeNull();
    expect(securityNote).toHaveTextContent(/token, chat ID, dan topic ID tidak pernah ditampilkan atau diinput di UI/i);
    expect(screen.queryByText(/123456789/)).not.toBeInTheDocument();
    expect(screen.queryByText(/-987654321/)).not.toBeInTheDocument();

    // nol input untuk token/chat id di seluruh dialog
    const dialog = screen.getByRole('dialog');
    const inputs = dialog.querySelectorAll('input');
    expect(inputs.length).toBe(0);

    await user.click(screen.getByRole('button', { name: 'Kirim Ringkasan Sekarang' }));
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/notifications/telegram/test', 'POST')).toHaveLength(1)
    );
    const successBanner = await screen.findByText(/Ringkasan terkirim\. Berhasil 2 · Gagal 0/);
    expect(successBanner).toHaveTextContent('Terlambat 1 · Hari ini 2');
  });

  it('NotificationsTab partial: pill Sebagian berhasil + angka Berhasil/Gagal', async () => {
    const user = userEvent.setup();
    createBackend({
      telegramStatus: {
        configured: true,
        enabled: true,
        active: true,
        target_count: 2,
        schedule_time: '07:00',
        timezone: 'Asia/Jakarta',
        last_run: {
          kind: 'scheduled',
          status: 'partial',
          overdue_count: 1,
          today_count: 2,
          sent_count: 1,
          failed_count: 1,
          error_message: 'Sebagian pengiriman gagal: 1 berhasil, 1 gagal.',
          sent_at: '2026-12-31T00:00:00Z',
        },
      },
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    await user.click(screen.getAllByRole('button', { name: 'Atur Papan' })[0]);
    await user.click(await screen.findByRole('tab', { name: 'Notifikasi' }));
    expect(await screen.findByText('Sebagian berhasil')).toBeInTheDocument();
    expect(screen.getByText(/Terlambat 1 · Hari ini 2 · Berhasil 1 · Gagal 1/)).toBeInTheDocument();
    expect(screen.getByText(/Sebagian pengiriman gagal: 1 berhasil, 1 gagal\./)).toBeInTheDocument();
  });

  it('NotificationsTab Kirim Ringkasan parsial 200: umpan balik Sebagian + Berhasil/Gagal', async () => {
    const user = userEvent.setup();
    createBackend({
      telegramTest: {
        status: 200,
        body: {
          sent: true,
          status: 'partial',
          overdue_count: 1,
          today_count: 2,
          sent_count: 1,
          failed_count: 1,
          total_targets: 2,
          sent_at: '2026-12-31T01:00:00Z',
          last_run: null,
        },
      },
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    await user.click(screen.getAllByRole('button', { name: 'Atur Papan' })[0]);
    await user.click(await screen.findByRole('tab', { name: 'Notifikasi' }));
    await user.click(await screen.findByRole('button', { name: 'Kirim Ringkasan Sekarang' }));
    expect(
      await screen.findByText(/Sebagian ringkasan terkirim\. Berhasil 1 · Gagal 1/)
    ).toBeInTheDocument();
  });

  it('NotificationsTab belum dikonfigurasi: pill Belum dikonfigurasi di .env + tombol disabled + lock reason', async () => {
    const user = userEvent.setup();
    createBackend({
      telegramStatus: {
        configured: false,
        enabled: false,
        active: false,
        schedule_time: '07:00',
        timezone: 'Asia/Jakarta',
        last_run: null,
      },
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    await user.click(screen.getAllByRole('button', { name: 'Atur Papan' })[0]);
    await user.click(await screen.findByRole('tab', { name: 'Notifikasi' }));
    await waitFor(() =>
      expect(document.querySelector('.notif-status-pill')).toHaveTextContent('Belum dikonfigurasi di .env')
    );
    expect(screen.getByRole('button', { name: 'Kirim Ringkasan Sekarang' })).toBeDisabled();
    expect(
      screen.getByText('Lengkapi variabel Telegram di .env mesin target untuk mengaktifkan pengiriman.')
    ).toBeInTheDocument();
    expect(screen.getByText('Belum pernah')).toBeInTheDocument();
  });

  it('NotificationsTab enabled tanpa token lengkap: pill Belum lengkap di .env + error teredaksi', async () => {
    const user = userEvent.setup();
    createBackend({
      telegramStatus: {
        configured: true,
        enabled: true,
        active: false,
        schedule_time: '07:00',
        timezone: 'Asia/Jakarta',
        last_run: {
          kind: 'scheduled',
          status: 'failed',
          overdue_count: 0,
          today_count: 0,
          error_message: 'gagal kirim bot123456789:AAE-xyz_token ke chat',
          sent_at: null,
        },
      },
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    await user.click(screen.getAllByRole('button', { name: 'Atur Papan' })[0]);
    await user.click(await screen.findByRole('tab', { name: 'Notifikasi' }));
    await waitFor(() =>
      expect(document.querySelector('.notif-status-pill')).toHaveTextContent('Belum lengkap di .env')
    );
    expect(screen.queryByText(/AAE-xyz_token/)).not.toBeInTheDocument();
    expect(screen.getByText(/\[token disembunyikan\]/)).toBeInTheDocument();
    expect(screen.getByText('Gagal')).toBeInTheDocument();
    expect(screen.getByText(/Berhasil 0 · Gagal 0/)).toBeInTheDocument();
  });

  it('invalidasi today: create dari Papan memicu refetch /api/tasks/today (badge Hari Ini sinkron)', async () => {
    const user = userEvent.setup();
    const backend = createBackend();
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    await screen.findByText('Kartu aktif');
    const before = callsTo(backend.fetchMock, '/api/tasks/today', 'GET').length;

    await user.click(screen.getByRole('button', { name: 'Tambah Tugas' }));
    expect(await screen.findByRole('heading', { name: 'Tambah Tugas' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Judul tugas'), 'Tugas sinkron Hari Ini');
    await user.click(screen.getByRole('button', { name: 'Simpan Tugas' }));

    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/tasks', 'POST')).toHaveLength(1)
    );
    await waitFor(() =>
      expect(callsTo(backend.fetchMock, '/api/tasks/today', 'GET').length).toBeGreaterThan(before)
    );
  });

  it('filterCount tab Hari Ini memakai TodayResponse.counts, bukan counts workspace aktif', async () => {
    const user = userEvent.setup();
    createBackend();
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    const desktop = document.querySelector('.topbar-desktop') as HTMLElement;
    await user.click(within(desktop).getByRole('tab', { name: /Hari Ini/ }));
    expect(await screen.findByText('Laporan keuangan terlambat')).toBeInTheDocument();

    const filters = screen.getByRole('group', { name: 'Filter prioritas' });
    // TodayCounts mock: semua 3, tinggi 1, sedang 1, rendah 1 (lintas workspace)
    expect(within(filters).getByRole('button', { name: /Semua/ })).toHaveTextContent('Semua 3');
    expect(within(filters).getByRole('button', { name: /Tinggi/ })).toHaveTextContent('Tinggi 1');
    expect(within(filters).getByRole('button', { name: /Sedang/ })).toHaveTextContent('Sedang 1');
    expect(within(filters).getByRole('button', { name: /Rendah/ })).toHaveTextContent('Rendah 1');
  });

  it('NotificationsTab error kirim teredaksi (502) tampil tanpa dialog tertutup', async () => {
    const user = userEvent.setup();
    createBackend({
      telegramTest: {
        status: 502,
        body: {
          error: 'Semua pengiriman gagal: 0 berhasil, 2 gagal.',
          sent: false,
          status: 'failed',
          overdue_count: 1,
          today_count: 2,
          sent_count: 0,
          failed_count: 2,
          total_targets: 2,
          sent_at: '2026-12-31T01:00:00Z',
          last_run: null,
        },
      },
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Pribadi' });
    await user.click(screen.getAllByRole('button', { name: 'Atur Papan' })[0]);
    await user.click(await screen.findByRole('tab', { name: 'Notifikasi' }));
    await user.click(await screen.findByRole('button', { name: 'Kirim Ringkasan Sekarang' }));
    // pesan 502 server teredaksi diteruskan + angka berhasil/gagal, bukan generik tanpa angka
    expect(await screen.findByText(/Semua pengiriman gagal: 0 berhasil, 2 gagal\. Berhasil 0 · Gagal 2/)).toBeInTheDocument();
    expect(screen.queryByText('Gagal mengirim ringkasan ke Telegram. Coba lagi.')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    // nol bocoran chat ID/token lebih luas: contoh panduan koma tidak ikut tampil sebagai nilai
    expect(screen.queryByText(/bot\d+:/i)).not.toBeInTheDocument();
  });
});
