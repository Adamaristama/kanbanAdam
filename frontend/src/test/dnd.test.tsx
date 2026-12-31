import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { queryClient } from '../lib/queryClient';
import type { Column, Label, Task, Workspace } from '../lib/types';
import {
  column,
  countsOf,
  jsonResponse,
  label as makeLabel,
  mockFetch,
  requestBody,
  setPath,
  task,
  workspace,
} from './helpers';
// @ts-expect-error frontend tidak memuat @types/node; fs hanya untuk membaca CSS sumber.
import { readFileSync } from 'node:fs';
const cssSource: string = readFileSync('src/index.css', 'utf8') as string;

interface BackendOptions {
  columns?: Column[];
  tasks?: Task[];
  labels?: Label[];
  moveResponse?: (
    id: number,
    body: Record<string, unknown>,
    apply: () => Response
  ) => Response | Promise<Response>;
}

function createBackend(options: BackendOptions = {}) {
  const columns = options.columns ?? [
    column({ id: 1, name: 'Belum', position: 10 }),
    column({ id: 2, name: 'Jalan', position: 20 }),
    column({ id: 3, name: 'Selesai', position: 30, is_done: true }),
  ];
  const tasks = options.tasks ?? [];
  const labels = options.labels ?? [];
  const workspaces: Workspace[] = [workspace({ id: 1, name: 'Pribadi' })];

  function taskView(item: Task): Task {
    const col = columns.find((entry) => entry.id === item.column_id);
    return { ...item, column_name: col?.name ?? item.column_name, column_is_done: col?.is_done ?? false };
  }

  function columnView(item: Column): Column {
    const active = tasks.filter((entry) => entry.column_id === item.id && entry.archived_at === null).length;
    const archived = tasks.filter((entry) => entry.column_id === item.id && entry.archived_at !== null).length;
    return { ...item, task_count: active, archived_count: archived };
  }

  function activeColumnTasks(columnId: number, excludeId?: number): Task[] {
    return tasks
      .filter((entry) => entry.column_id === columnId && entry.archived_at === null && entry.id !== excludeId)
      .sort((a, b) => a.position - b.position || a.id - b.id);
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
          task_count: tasks.filter((entry) => entry.archived_at === null).length,
          archived_count: tasks.filter((entry) => entry.archived_at !== null).length,
        })),
      });
    }
    if (path === '/api/workspaces/1/labels' && method === 'GET') {
      return jsonResponse({ items: labels });
    }
    if (path === '/api/workspaces/1/columns' && method === 'GET') {
      return jsonResponse({ items: columns.map(columnView) });
    }
    if (path === '/api/tasks' && method === 'GET') {
      const q = (parsed.searchParams.get('q') ?? '').toLowerCase();
      const priority = parsed.searchParams.get('priority') ?? '';
      const labelId = parsed.searchParams.get('label_id') ?? '';
      const searched = tasks.filter(
        (item) =>
          item.archived_at === null &&
          (!q || item.title.toLowerCase().includes(q) || item.description.toLowerCase().includes(q)) &&
          (!labelId || item.labels.some((entry) => entry.id === Number(labelId)))
      );
      const counts = countsOf(searched);
      const columnOrder = new Map(columns.map((item, index) => [item.id, index]));
      const items = searched
        .filter((item) => !priority || item.priority === priority)
        .sort(
          (a, b) =>
            (columnOrder.get(a.column_id) ?? 999) - (columnOrder.get(b.column_id) ?? 999) ||
            a.position - b.position ||
            a.id - b.id
        )
        .map(taskView);
      return jsonResponse({ items, counts, archived_count: 0 });
    }

    const moveMatch = path.match(/^\/api\/tasks\/(\d+)\/move$/);
    if (moveMatch && method === 'POST') {
      const id = Number(moveMatch[1]);
      const body = requestBody(init);
      const apply = () => {
        const target = tasks.find((item) => item.id === id);
        if (!target) return jsonResponse({ error: 'not found' }, 404);
        if (target.archived_at) return jsonResponse({ error: 'archived' }, 409);
        const columnId = Number(body.column_id);
        const targetColumn = columns.find((item) => item.id === columnId);
        if (!targetColumn) return jsonResponse({ error: 'invalid' }, 400);
        const targetIndex = body.target_index === undefined ? undefined : Number(body.target_index);
        if (targetIndex !== undefined && (!Number.isInteger(targetIndex) || targetIndex < 0)) {
          return jsonResponse({ error: 'invalid' }, 400);
        }
        const sourceColumnId = target.column_id;
        const targetIds = activeColumnTasks(columnId, target.id);
        const insertAt = targetIndex === undefined ? targetIds.length : Math.min(targetIndex, targetIds.length);
        targetIds.splice(insertAt, 0, target);
        targetIds.forEach((item, index) => {
          item.position = (index + 1) * 10;
        });
        target.column_id = columnId;
        if (sourceColumnId !== columnId) {
          activeColumnTasks(sourceColumnId).forEach((item, index) => {
            item.position = (index + 1) * 10;
          });
        }
        return jsonResponse({ item: taskView(target) });
      };
      if (options.moveResponse) return options.moveResponse(id, body, apply);
      return apply();
    }

    const detailMatch = path.match(/^\/api\/tasks\/(\d+)$/);
    if (detailMatch && method === 'GET') {
      const target = tasks.find((item) => item.id === Number(detailMatch[1]));
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      return jsonResponse({ item: { ...taskView(target), checklist: [], attachments: [], activities: [] } });
    }
    if (detailMatch && method === 'PATCH') {
      const target = tasks.find((item) => item.id === Number(detailMatch[1]));
      if (!target) return jsonResponse({ error: 'not found' }, 404);
      const body = requestBody(init);
      if (typeof body.column_id === 'number') target.column_id = body.column_id;
      if (typeof body.title === 'string') target.title = body.title;
      return jsonResponse({ item: taskView(target) });
    }

    return jsonResponse({ error: 'not found' }, 404);
  });

  return { fetchMock, tasks, columns, labels };
}

let hitElement: Element | null = null;

function pointer(type: string, target: EventTarget, x: number, y: number, pointerId = 1) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
  });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  act(() => {
    target.dispatchEvent(event);
  });
}

function moveCalls(backend: ReturnType<typeof createBackend>) {
  return backend.fetchMock.mock.calls.filter(
    ([url, init]) => /^\/api\/tasks\/\d+\/move$/.test(String(url)) && init?.method === 'POST'
  );
}

function setNavigatorOnline(value: boolean): void {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value });
}

function card(id: number): HTMLElement {
  return document.querySelector(`[data-task-id="${id}"]`) as HTMLElement;
}

function handleFor(title: string): HTMLElement {
  return screen.getByRole('button', { name: `Geser kartu ${title}` });
}

function dragStart(title: string, x = 100, y = 100, pointerId = 1) {
  pointer('pointerdown', handleFor(title), x, y, pointerId);
}

function dragMove(x: number, y: number, hit: Element | null, pointerId = 1) {
  hitElement = hit;
  pointer('pointermove', window, x, y, pointerId);
}

function dragEnd(x: number, y: number, hit: Element | null, pointerId = 1) {
  hitElement = hit;
  pointer('pointerup', window, x, y, pointerId);
}

describe('drag-and-drop kartu 4B', () => {
  beforeEach(() => {
    queryClient.clear();
    setPath('/');
    setNavigatorOnline(true);
    hitElement = null;
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => hitElement,
    });
  });

  afterEach(() => {
    setNavigatorOnline(true);
    window.dispatchEvent(new Event('online'));
    hitElement = null;
  });

  it('handle Geser kartu memakai ikon 6 lingkaran dan touch-action none hanya pada handle', async () => {
    createBackend({
      tasks: [task({ id: 1, title: 'Satu', column_id: 1, position: 10 })],
    });
    render(<App />);
    await screen.findByText('Satu');

    const handle = handleFor('Satu');
    expect(handle).toHaveClass('card-drag-handle');
    expect(handle).toHaveAttribute('type', 'button');
    const svg = handle.querySelector('svg') as SVGSVGElement;
    expect(svg).toBeTruthy();
    expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
    expect(svg.getAttribute('fill')).toBe('currentColor');
    const circles = Array.from(svg.querySelectorAll('circle'));
    expect(circles).toHaveLength(6);
    for (const circle of circles) expect(circle.getAttribute('r')).toBe('1.35');

    const touchRules = Array.from(cssSource.matchAll(/([^{}]+)\{([^{}]*)\}/g)).filter((match) =>
      /touch-action\s*:\s*none/.test(match[2])
    );
    expect(touchRules).toHaveLength(1);
    expect(touchRules[0][1]).toContain('.card-drag-handle');
    for (const match of cssSource.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selectors = match[1].split(',').map((selector) => selector.trim());
      if (selectors.includes('.task-card')) {
        expect(match[2]).not.toMatch(/touch-action\s*:\s*none/);
      }
    }
  });

  it('ambang gerak < 6px tidak memulai drag dan tidak memanggil API', async () => {
    const backend = createBackend({
      tasks: [task({ id: 1, title: 'Satu', column_id: 1, position: 10 })],
    });
    render(<App />);
    await screen.findByText('Satu');

    dragStart('Satu', 100, 100);
    hitElement = document.querySelector('.column[data-column-id="2"]');
    pointer('pointermove', window, 104, 103);
    expect(document.querySelector('.board')?.classList.contains('is-dragging')).toBe(false);
    expect(document.querySelector('.dnd-placeholder')).toBeNull();
    dragEnd(104, 103, hitElement);
    expect(moveCalls(backend)).toHaveLength(0);
  });

  it('drag ke kolom kosong dan kolom berisi mengirim { column_id, target_index } tepat', async () => {
    const backend = createBackend({
      tasks: [
        task({ id: 1, title: 'Satu', column_id: 1, position: 10 }),
        task({ id: 2, title: 'Dua', column_id: 1, position: 20 }),
        task({ id: 3, title: 'Tiga', column_id: 2, position: 10 }),
      ],
    });
    render(<App />);
    await screen.findByText('Satu');

    const emptyColumn = document.querySelector('.column[data-column-id="3"]') as HTMLElement;
    dragStart('Satu', 100, 100);
    dragMove(600, 200, emptyColumn);

    expect(document.querySelector('.board')?.classList.contains('is-dragging')).toBe(true);
    expect(emptyColumn).toHaveClass('is-drop-target');
    expect(within(emptyColumn).getByText('Target kolom')).toBeInTheDocument();
    expect(within(emptyColumn).getByText('Lepas di sini untuk memindahkan ke Selesai')).toBeInTheDocument();
    expect(screen.getByText('Posisi asal')).toBeInTheDocument();
    expect(document.querySelector('.task-card.is-drag-preview')).toBeTruthy();
    expect(document.querySelector('.dnd-status-pill')?.textContent).toContain('Satu');
    expect(document.querySelector('.dnd-status-pill')?.textContent).toContain('Selesai');

    dragEnd(600, 200, emptyColumn);
    await waitFor(() => expect(moveCalls(backend)).toHaveLength(1));
    expect(requestBody(moveCalls(backend)[0]?.[1])).toEqual({ column_id: 3, target_index: 0 });
    await waitFor(() => {
      expect(within(screen.getByRole('region', { name: 'Selesai' })).getByText('Satu')).toBeInTheDocument();
    });

    const targetCard = card(3);
    dragStart('Dua', 120, 120);
    dragMove(350, 180, targetCard);
    const columnTwo = document.querySelector('.column[data-column-id="2"]') as HTMLElement;
    expect(columnTwo).toHaveClass('is-drop-target');
    expect(columnTwo.querySelector('.dnd-drop-line-tag')?.textContent).toBe('Lepas di sini');
    dragEnd(350, 180, targetCard);
    await waitFor(() => expect(moveCalls(backend)).toHaveLength(2));
    expect(requestBody(moveCalls(backend)[1]?.[1])).toEqual({ column_id: 2, target_index: 0 });
  });

  it('reorder dalam kolom naik dan turun menghitung target_index setelah kartu dikeluarkan', async () => {
    const backend = createBackend({
      tasks: [
        task({ id: 1, title: 'Satu', column_id: 1, position: 10 }),
        task({ id: 2, title: 'Dua', column_id: 1, position: 20 }),
        task({ id: 3, title: 'Tiga', column_id: 1, position: 30 }),
      ],
    });
    render(<App />);
    await screen.findByText('Satu');

    dragStart('Tiga', 100, 260);
    dragMove(100, 110, card(1));
    expect(document.querySelector('.dnd-placeholder')?.textContent).toBe('Posisi asal');
    expect(document.querySelector('.dnd-drop-line-tag')?.textContent).toBe('Lepas di sini');
    dragEnd(100, 110, card(1));
    await waitFor(() => expect(moveCalls(backend)).toHaveLength(1));
    expect(requestBody(moveCalls(backend)[0]?.[1])).toEqual({ column_id: 1, target_index: 0 });
    await waitFor(() => {
      const order = Array.from(document.querySelectorAll('.column[data-column-id="1"] [data-task-id]')).map(
        (node) => node.getAttribute('data-task-id')
      );
      expect(order).toEqual(['3', '1', '2']);
    });

    dragStart('Tiga', 100, 110);
    dragMove(100, 220, card(2));
    dragEnd(100, 220, card(2));
    await waitFor(() => expect(moveCalls(backend)).toHaveLength(2));
    expect(requestBody(moveCalls(backend)[1]?.[1])).toEqual({ column_id: 1, target_index: 1 });
    await waitFor(() => {
      const order = Array.from(document.querySelectorAll('.column[data-column-id="1"] [data-task-id]')).map(
        (node) => node.getAttribute('data-task-id')
      );
      expect(order).toEqual(['1', '3', '2']);
    });
  });

  it('drop no-op, Esc, dan pointercancel tidak mengirim mutasi API', async () => {
    const backend = createBackend({
      tasks: [
        task({ id: 1, title: 'Satu', column_id: 1, position: 10 }),
        task({ id: 2, title: 'Dua', column_id: 1, position: 20 }),
      ],
    });
    render(<App />);
    await screen.findByText('Satu');

    dragStart('Satu', 100, 100);
    dragMove(100, 120, card(2));
    dragEnd(100, 120, card(2));
    await waitFor(() => expect(document.querySelector('.board')?.classList.contains('is-dragging')).toBe(false));
    expect(moveCalls(backend)).toHaveLength(0);

    dragStart('Satu', 100, 100);
    dragMove(350, 160, document.querySelector('.column[data-column-id="2"]'));
    expect(document.querySelector('.board')?.classList.contains('is-dragging')).toBe(true);
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('.board')?.classList.contains('is-dragging')).toBe(false);
    expect(moveCalls(backend)).toHaveLength(0);

    dragStart('Satu', 100, 100);
    dragMove(350, 160, document.querySelector('.column[data-column-id="2"]'));
    pointer('pointercancel', window, 350, 160);
    expect(document.querySelector('.board')?.classList.contains('is-dragging')).toBe(false);
    expect(moveCalls(backend)).toHaveLength(0);
  });

  it('optimistic update, rollback ke snapshot, dan banner error role alert saat API gagal', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const backend = createBackend({
      tasks: [
        task({ id: 1, title: 'Satu', column_id: 1, position: 10 }),
        task({ id: 2, title: 'Dua', column_id: 1, position: 20 }),
      ],
      moveResponse: async () => {
        await gate;
        return jsonResponse({ error: 'gagal' }, 500);
      },
    });
    render(<App />);
    await screen.findByText('Satu');

    const columnTwo = document.querySelector('.column[data-column-id="2"]') as HTMLElement;
    dragStart('Satu', 100, 100);
    dragMove(350, 160, columnTwo);
    dragEnd(350, 160, columnTwo);

    await waitFor(() => {
      expect(within(columnTwo).getByText('Satu')).toBeInTheDocument();
    });
    expect(handleFor('Satu')).toBeDisabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    act(() => {
      release();
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Terjadi kesalahan pada server');
    await waitFor(() => {
      expect(within(screen.getByRole('region', { name: 'Belum' })).getByText('Satu')).toBeInTheDocument();
    });
    expect(moveCalls(backend)).toHaveLength(1);
  });

  it('fallback select kartu dan Panel Detail tetap berfungsi saat pencarian aktif', async () => {
    const user = userEvent.setup();
    const backend = createBackend({
      tasks: [
        task({ id: 1, title: 'Satu', column_id: 1, position: 10 }),
        task({ id: 2, title: 'Dua', column_id: 1, position: 20 }),
      ],
    });
    render(<App />);
    await screen.findByText('Satu');

    const search = screen.getByRole('search');
    await user.type(within(search).getByPlaceholderText('Cari judul atau deskripsi...'), 'Dua');
    await waitFor(() => expect(screen.queryByText('Satu')).not.toBeInTheDocument());
    expect(handleFor('Dua')).toBeDisabled();
    const select = screen.getByLabelText('Pindah kolom untuk Dua') as HTMLSelectElement;
    expect(select).toBeEnabled();
    await user.selectOptions(select, '2');
    await waitFor(() => {
      const call = backend.fetchMock.mock.calls.find(
        ([url, init]) => String(url) === '/api/tasks/2' && init?.method === 'PATCH'
      );
      expect(call).toBeTruthy();
      expect(requestBody(call?.[1])).toEqual({ column_id: 2 });
    });

    await user.click(screen.getByRole('button', { name: 'Detail Dua' }));
    await screen.findByLabelText('Judul tugas');
    const detailSelect = screen.getByLabelText('Kolom') as HTMLSelectElement;
    await user.selectOptions(detailSelect, '3');
    await waitFor(() => {
      const calls = backend.fetchMock.mock.calls.filter(
        ([url, init]) => String(url) === '/api/tasks/2' && init?.method === 'PATCH'
      );
      expect(calls.length).toBeGreaterThan(1);
      expect(requestBody(calls[calls.length - 1]?.[1])).toEqual({ column_id: 3 });
    });
  });

  it('keyboard ArrowUp/ArrowDown pada handle mengirim target_index benar dan abaikan batas', async () => {
    const user = userEvent.setup();
    const backend = createBackend({
      tasks: [
        task({ id: 1, title: 'Satu', column_id: 1, position: 10 }),
        task({ id: 2, title: 'Dua', column_id: 1, position: 20 }),
        task({ id: 3, title: 'Tiga', column_id: 1, position: 30 }),
      ],
    });
    render(<App />);
    await screen.findByText('Satu');

    handleFor('Satu').focus();
    await user.keyboard('{ArrowUp}');
    expect(moveCalls(backend)).toHaveLength(0);

    handleFor('Dua').focus();
    await user.keyboard('{ArrowUp}');
    await waitFor(() => expect(moveCalls(backend)).toHaveLength(1));
    expect(requestBody(moveCalls(backend)[0]?.[1])).toEqual({ column_id: 1, target_index: 0 });
    await waitFor(() => {
      const order = Array.from(document.querySelectorAll('.column[data-column-id="1"] [data-task-id]')).map(
        (node) => node.getAttribute('data-task-id')
      );
      expect(order).toEqual(['2', '1', '3']);
    });

    handleFor('Satu').focus();
    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(moveCalls(backend)).toHaveLength(2));
    expect(requestBody(moveCalls(backend)[1]?.[1])).toEqual({ column_id: 1, target_index: 2 });
    await waitFor(() => {
      const order = Array.from(document.querySelectorAll('.column[data-column-id="1"] [data-task-id]')).map(
        (node) => node.getAttribute('data-task-id')
      );
      expect(order).toEqual(['2', '3', '1']);
    });

    handleFor('Dua').focus();
    await user.keyboard('{ArrowUp}');
    handleFor('Satu').focus();
    await user.keyboard('{ArrowDown}');
    expect(moveCalls(backend)).toHaveLength(2);
  });

  it('pasca ArrowUp/ArrowDown fokus kembali ke handle kartu yang dipindahkan setelah disabled lepas', async () => {
    const user = userEvent.setup();
    let releaseMove: (() => void) | null = null;
    createBackend({
      tasks: [
        task({ id: 1, title: 'Satu', column_id: 1, position: 10 }),
        task({ id: 2, title: 'Dua', column_id: 1, position: 20 }),
        task({ id: 3, title: 'Tiga', column_id: 1, position: 30 }),
      ],
      moveResponse: (_id, _body, apply) =>
        new Promise<Response>((resolve) => {
          releaseMove = () => resolve(apply());
        }),
    });
    render(<App />);
    await screen.findByText('Satu');
    const prevTabIndex = document.body.getAttribute('tabindex');
    try {
      handleFor('Dua').focus();
      await user.keyboard('{ArrowUp}');
      await waitFor(() => expect(handleFor('Dua')).toBeDisabled());
      // Browser menghilangkan fokus dari tombol disabled; jsdom tidak mensimulasikannya.
      document.body.tabIndex = -1;
      document.body.focus();
      expect(document.activeElement).toBe(document.body);
      await act(async () => {
        releaseMove?.();
      });

      await waitFor(() => expect(handleFor('Dua')).toBeEnabled());
      const order = Array.from(document.querySelectorAll('.column[data-column-id="1"] [data-task-id]')).map(
        (node) => node.getAttribute('data-task-id')
      );
      expect(order).toEqual(['2', '1', '3']);
      await waitFor(() => expect(document.activeElement).toBe(handleFor('Dua')));
    } finally {
      if (prevTabIndex === null) document.body.removeAttribute('tabindex');
      else document.body.setAttribute('tabindex', prevTabIndex);
    }
  });

  it('pasca ArrowUp fokus tidak dicuri bila pengguna sudah memfokuskan elemen lain selama mutasi', async () => {
    const user = userEvent.setup();
    let releaseMove: (() => void) | null = null;
    createBackend({
      tasks: [
        task({ id: 1, title: 'Satu', column_id: 1, position: 10 }),
        task({ id: 2, title: 'Dua', column_id: 1, position: 20 }),
      ],
      moveResponse: (_id, _body, apply) =>
        new Promise<Response>((resolve) => {
          releaseMove = () => resolve(apply());
        }),
    });
    render(<App />);
    await screen.findByText('Satu');
    const prevTabIndex = document.body.getAttribute('tabindex');
    try {
      handleFor('Dua').focus();
      await user.keyboard('{ArrowUp}');
      await waitFor(() => expect(handleFor('Dua')).toBeDisabled());
      const search = screen.getAllByLabelText('Cari judul atau deskripsi')[0] as HTMLInputElement;
      search.focus();
      await act(async () => {
        releaseMove?.();
      });

      await waitFor(() => expect(handleFor('Dua')).toBeEnabled());
      await waitFor(() => expect(document.activeElement).toBe(search));
      expect(document.activeElement).not.toBe(handleFor('Dua'));
    } finally {
      if (prevTabIndex === null) document.body.removeAttribute('tabindex');
      else document.body.setAttribute('tabindex', prevTabIndex);
    }
  });

  it('handle disabled saat filter prioritas, filter label, pencarian, dan offline', async () => {
    const user = userEvent.setup();
    const urgent = makeLabel({ id: 7, workspace_id: 1, name: 'Urgent', color_token: 'red' });
    createBackend({
      labels: [urgent],
      tasks: [
        task({ id: 1, title: 'Satu', column_id: 1, priority: 'tinggi', labels: [urgent], position: 10 }),
        task({ id: 2, title: 'Dua', column_id: 1, priority: 'rendah', position: 20 }),
      ],
    });
    render(<App />);
    await screen.findByText('Satu');
    expect(handleFor('Satu')).toBeEnabled();

    const priorityGroup = screen.getByRole('group', { name: 'Filter prioritas' });
    await user.click(within(priorityGroup).getByRole('button', { name: /Tinggi/ }));
    await waitFor(() => expect(handleFor('Satu')).toBeDisabled());
    expect(handleFor('Satu')).toHaveAttribute('title', expect.stringContaining('pilihan kolom'));
    await user.click(within(priorityGroup).getByRole('button', { name: /Semua/ }));
    await waitFor(() => expect(handleFor('Satu')).toBeEnabled());

    const labelGroup = screen.getByRole('group', { name: 'Filter label' });
    await user.click(within(labelGroup).getByRole('button', { name: /Urgent/ }));
    await waitFor(() => expect(handleFor('Satu')).toBeDisabled());
    await user.click(within(labelGroup).getByRole('button', { name: 'Semua' }));
    await waitFor(() => expect(handleFor('Satu')).toBeEnabled());

    const search = screen.getByRole('search');
    await user.type(within(search).getByPlaceholderText('Cari judul atau deskripsi...'), 'Satu');
    await waitFor(() => expect(handleFor('Satu')).toBeDisabled());
    await user.click(within(search).getByRole('button', { name: 'Hapus pencarian' }));
    await waitFor(() => expect(handleFor('Satu')).toBeEnabled());

    act(() => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event('offline'));
    });
    await waitFor(() => expect(handleFor('Satu')).toBeDisabled());
    expect(screen.getByLabelText('Pindah kolom untuk Satu')).toBeDisabled();
  });

  it('pointerId berbeda diabaikan: tidak menggeser target dan tidak memicu drop', async () => {
    const backend = createBackend({
      tasks: [task({ id: 1, title: 'Satu', column_id: 1, position: 10 })],
    });
    render(<App />);
    await screen.findByText('Satu');

    const colTwo = document.querySelector('.column[data-column-id="2"]') as HTMLElement;
    const colThree = document.querySelector('.column[data-column-id="3"]') as HTMLElement;
    dragStart('Satu', 100, 100, 1);
    dragMove(350, 160, colTwo, 1);
    expect(colTwo).toHaveClass('is-drop-target');

    dragMove(600, 160, colThree, 2);
    expect(colTwo).toHaveClass('is-drop-target');
    expect(colThree).not.toHaveClass('is-drop-target');

    dragEnd(600, 160, colThree, 2);
    expect(document.querySelector('.board')?.classList.contains('is-dragging')).toBe(true);
    expect(moveCalls(backend)).toHaveLength(0);

    dragEnd(350, 160, colTwo, 1);
    await waitFor(() => expect(moveCalls(backend)).toHaveLength(1));
    expect(requestBody(moveCalls(backend)[0]?.[1])).toEqual({ column_id: 2, target_index: 0 });
  });

  it('window blur saat drag aktif membatalkan drag tanpa API', async () => {
    const backend = createBackend({
      tasks: [task({ id: 1, title: 'Satu', column_id: 1, position: 10 })],
    });
    render(<App />);
    await screen.findByText('Satu');

    dragStart('Satu', 100, 100);
    dragMove(350, 160, document.querySelector('.column[data-column-id="2"]'));
    expect(document.querySelector('.board')?.classList.contains('is-dragging')).toBe(true);

    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(document.querySelector('.board')?.classList.contains('is-dragging')).toBe(false);
    expect(moveCalls(backend)).toHaveLength(0);
  });

  it('setPointerCapture dipanggil pada .board, bukan pada handle', async () => {
    createBackend({
      tasks: [task({ id: 1, title: 'Satu', column_id: 1, position: 10 })],
    });
    render(<App />);
    await screen.findByText('Satu');

    const board = document.querySelector('.board') as HTMLElement;
    const handle = handleFor('Satu');
    const boardCapture = vi.fn();
    const boardRelease = vi.fn();
    const handleCapture = vi.fn();
    board.setPointerCapture = boardCapture;
    board.releasePointerCapture = boardRelease;
    handle.setPointerCapture = handleCapture;

    dragStart('Satu', 100, 100);
    expect(boardCapture).toHaveBeenCalledWith(1);
    expect(handleCapture).not.toHaveBeenCalled();

    dragMove(350, 160, document.querySelector('.column[data-column-id="2"]'));
    dragEnd(350, 160, document.querySelector('.column[data-column-id="2"]'));
    expect(boardRelease).toHaveBeenCalledWith(1);
  });

  it('drop di luar semua kolom (body/null) tidak memicu API move', async () => {
    const backend = createBackend({
      tasks: [task({ id: 1, title: 'Satu', column_id: 1, position: 10 })],
    });
    render(<App />);
    await screen.findByText('Satu');

    const colTwo = document.querySelector('.column[data-column-id="2"]') as HTMLElement;
    dragStart('Satu', 100, 100);
    dragMove(350, 160, colTwo);
    expect(colTwo).toHaveClass('is-drop-target');
    dragEnd(350, 160, document.body);
    expect(document.querySelector('.board')?.classList.contains('is-dragging')).toBe(false);
    expect(moveCalls(backend)).toHaveLength(0);

    dragStart('Satu', 100, 100);
    dragMove(350, 160, colTwo);
    dragEnd(350, 160, null);
    expect(document.querySelector('.board')?.classList.contains('is-dragging')).toBe(false);
    expect(moveCalls(backend)).toHaveLength(0);
  });
});
