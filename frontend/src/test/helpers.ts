import { vi } from 'vitest';
import type {
  Column,
  CustomField,
  Label,
  Task,
  TaskCounts,
  Workspace,
} from '../lib/types';

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function noContentResponse(): Response {
  return new Response(null, { status: 204 });
}

export type FetchHandler = (url: string, init?: RequestInit) => Response | Promise<Response>;

export function mockFetch(handler: FetchHandler) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => handler(String(input), init));
  vi.stubGlobal('fetch', fn);
  return fn;
}

export function requestBody(init?: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
}

export function column(overrides: Partial<Column> & Pick<Column, 'id' | 'name'>): Column {
  return {
    workspace_id: 1,
    position: 10,
    is_done: false,
    task_count: 0,
    archived_count: 0,
    ...overrides,
  };
}

export function defaultColumns(workspaceId = 1): Column[] {
  return [
    column({ id: 1, workspace_id: workspaceId, name: 'Belum', position: 10 }),
    column({ id: 2, workspace_id: workspaceId, name: 'Berjalan', position: 20 }),
    column({ id: 3, workspace_id: workspaceId, name: 'Selesai', position: 30, is_done: true }),
  ];
}

export function task(overrides: Partial<Task> & Pick<Task, 'id' | 'title'>): Task {
  return {
    workspace_id: 1,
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
    ...overrides,
  };
}

export function customField(
  overrides: Partial<CustomField> & Pick<CustomField, 'id' | 'name' | 'field_type'>
): CustomField {
  return {
    workspace_id: 1,
    prefix: '',
    options: [],
    position: 10,
    show_on_card: false,
    ...overrides,
  };
}

export function workspace(overrides: Partial<Workspace> & Pick<Workspace, 'id' | 'name'>): Workspace {
  return {
    task_count: 0,
    archived_count: 0,
    ...overrides,
  };
}

export function label(overrides: Partial<Label> & Pick<Label, 'id' | 'name'>): Label {
  return {
    workspace_id: 1,
    color_token: 'blue',
    ...overrides,
  };
}

export function countsOf(tasks: Task[]): TaskCounts {
  const counts: TaskCounts = { semua: tasks.length, tinggi: 0, sedang: 0, rendah: 0 };
  for (const item of tasks) {
    counts[item.priority] += 1;
  }
  return counts;
}

export function setPath(path: string): void {
  window.history.replaceState({}, '', path);
}
