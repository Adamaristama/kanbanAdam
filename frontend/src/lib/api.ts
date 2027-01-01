import type {
  ArchiveColumnTasksResponse,
  Attachment,
  AuthResponse,
  CardTemplate,
  CardTemplateInput,
  CardTemplatePatch,
  ChecklistItem,
  Activity,
  Column,
  ColumnInput,
  ColumnPatch,
  CustomField,
  CustomFieldInput,
  CustomFieldPatch,
  CustomFieldValueInput,
  Label,
  LabelInput,
  Task,
  TaskCreateInput,
  TaskCustomFieldValue,
  TaskDetail,
  TaskListResponse,
  TaskPatch,
  TelegramStatusResponse,
  TelegramTestResponse,
  TodayQuery,
  TodayResponse,
  TransferTaskInput,
  TransferTaskResponse,
  Workspace,
  WorkspaceInput,
  WorkspaceResponse,
  WorkspaceTemplate,
  WorkspaceTemplateInput,
  WorkspaceTemplatePatch,
} from './types';

type ApiContext =
  | 'login'
  | 'auth'
  | 'tasks'
  | 'workspaces'
  | 'columns'
  | 'labels'
  | 'templates'
  | 'custom-fields'
  | 'notifications'
  | 'generic';

export class ApiError extends Error {
  status: number;
  sentCount?: number;
  failedCount?: number;
  totalTargets?: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

function friendlyMessage(status: number, context: ApiContext): string {
  if (status === 401) {
    if (context === 'login') return 'Username atau password salah.';
    return 'Sesi berakhir. Silakan masuk kembali.';
  }
  if (status === 429) {
    if (context === 'login') return 'Terlalu banyak percobaan masuk. Coba lagi beberapa saat lagi.';
    return 'Terlalu banyak permintaan. Coba lagi beberapa saat lagi.';
  }
  if (status === 403) return 'Permintaan ditolak server.';
  if (status === 404) {
    if (context === 'tasks') return 'Tugas tidak ditemukan.';
    if (context === 'workspaces') return 'Workspace tidak ditemukan.';
    if (context === 'columns') return 'Kolom tidak ditemukan.';
    if (context === 'labels') return 'Label tidak ditemukan.';
    if (context === 'custom-fields') return 'Custom field tidak ditemukan.';
    if (context === 'templates') return 'Template tidak ditemukan.';
    return 'Data tidak ditemukan.';
  }
  if (status === 400) {
    if (context === 'login') return 'Data login tidak valid.';
    if (context === 'tasks') return 'Data tugas tidak valid.';
    if (context === 'workspaces') return 'Data workspace tidak valid.';
    if (context === 'columns') return 'Data kolom tidak valid.';
    if (context === 'labels') return 'Data label tidak valid.';
    if (context === 'custom-fields') return 'Data custom field tidak valid.';
    if (context === 'templates') return 'Data template tidak valid.';
    if (context === 'notifications') return 'Telegram belum lengkap dikonfigurasi di .env.';
    return 'Permintaan tidak valid.';
  }
  if (status === 502) {
    if (context === 'notifications') return 'Gagal mengirim ringkasan ke Telegram. Coba lagi.';
    return 'Layanan eksternal tidak tersedia. Coba lagi.';
  }
  if (status === 409) return 'Permintaan bertentangan dengan data saat ini.';
  return 'Terjadi kesalahan pada server. Coba lagi.';
}

interface RequestOptions {
  redirectOn401?: boolean;
  context?: ApiContext;
}

async function request<T>(path: string, init: RequestInit = {}, options: RequestOptions = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'Tidak dapat terhubung ke server. Periksa koneksi Anda.');
  }

  if (response.status === 401 && options.redirectOn401 !== false) {
    unauthorizedHandler?.();
  }

  if (!response.ok) {
    const fallback = friendlyMessage(response.status, options.context ?? 'generic');
    // Telegram 502 membawa pesan teredaksi + angka multi-chat; teruskan, jangan timpa generik.
    if (response.status === 502 && (options.context ?? 'generic') === 'notifications') {
      try {
        const body = (await response.json()) as {
          error?: unknown;
          sent_count?: unknown;
          failed_count?: unknown;
          total_targets?: unknown;
        };
        const err = new ApiError(
          502,
          typeof body.error === 'string' && body.error.trim() !== '' ? body.error : fallback
        );
        if (typeof body.sent_count === 'number') err.sentCount = body.sent_count;
        if (typeof body.failed_count === 'number') err.failedCount = body.failed_count;
        if (typeof body.total_targets === 'number') err.totalTargets = body.total_targets;
        throw err;
      } catch (parseErr) {
        if (parseErr instanceof ApiError) throw parseErr;
        throw new ApiError(response.status, fallback);
      }
    }
    throw new ApiError(response.status, fallback);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError(0, 'Respons server tidak valid.');
  }
}

export function login(username: string, password: string): Promise<AuthResponse> {
  return request<AuthResponse>(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ username, password }) },
    { context: 'login', redirectOn401: false }
  );
}

export function logout(): Promise<void> {
  return request<void>('/api/auth/logout', { method: 'POST' }, { context: 'auth' });
}

export function getMe(): Promise<AuthResponse> {
  return request<AuthResponse>('/api/auth/me', {}, { context: 'auth', redirectOn401: false });
}

export async function listWorkspaces(): Promise<Workspace[]> {
  const data = await request<{ items: Workspace[] }>('/api/workspaces', {}, { context: 'workspaces' });
  return data.items;
}

export function createWorkspace(input: WorkspaceInput): Promise<WorkspaceResponse> {
  return request<WorkspaceResponse>(
    '/api/workspaces',
    { method: 'POST', body: JSON.stringify(input) },
    { context: 'workspaces' }
  );
}

export function updateWorkspace(id: number, input: WorkspaceInput): Promise<WorkspaceResponse> {
  return request<WorkspaceResponse>(
    `/api/workspaces/${id}`,
    { method: 'PATCH', body: JSON.stringify(input) },
    { context: 'workspaces' }
  );
}

export function deleteWorkspace(id: number): Promise<void> {
  return request<void>(`/api/workspaces/${id}`, { method: 'DELETE' }, { context: 'workspaces' });
}

export async function listColumns(workspaceId: number): Promise<Column[]> {
  const data = await request<{ items: Column[] }>(
    `/api/workspaces/${workspaceId}/columns`,
    {},
    { context: 'columns' }
  );
  return data.items;
}

export function createColumn(workspaceId: number, input: ColumnInput): Promise<{ item: Column }> {
  return request<{ item: Column }>(
    `/api/workspaces/${workspaceId}/columns`,
    { method: 'POST', body: JSON.stringify(input) },
    { context: 'columns' }
  );
}

export function updateColumn(id: number, patch: ColumnPatch): Promise<{ item: Column }> {
  return request<{ item: Column }>(
    `/api/columns/${id}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
    { context: 'columns' }
  );
}

export function deleteColumn(id: number): Promise<void> {
  return request<void>(`/api/columns/${id}`, { method: 'DELETE' }, { context: 'columns' });
}

export function reorderColumns(workspaceId: number, columnIds: number[]): Promise<{ items: Column[] }> {
  return request<{ items: Column[] }>(
    `/api/workspaces/${workspaceId}/columns/reorder`,
    { method: 'POST', body: JSON.stringify({ column_ids: columnIds }) },
    { context: 'columns' }
  );
}

export function moveTask(
  id: number,
  input: { column_id: number; target_index?: number }
): Promise<{ item: Task }> {
  return request<{ item: Task }>(
    `/api/tasks/${id}/move`,
    { method: 'POST', body: JSON.stringify(input) },
    { context: 'tasks' }
  );
}

export async function listLabels(workspaceId: number): Promise<Label[]> {
  const data = await request<{ items: Label[] }>(
    `/api/workspaces/${workspaceId}/labels`,
    {},
    { context: 'labels' }
  );
  return data.items;
}

export function createLabel(workspaceId: number, input: LabelInput): Promise<{ item: Label }> {
  return request<{ item: Label }>(
    `/api/workspaces/${workspaceId}/labels`,
    { method: 'POST', body: JSON.stringify(input) },
    { context: 'labels' }
  );
}

export function updateLabel(id: number, input: LabelInput): Promise<{ item: Label }> {
  return request<{ item: Label }>(
    `/api/labels/${id}`,
    { method: 'PATCH', body: JSON.stringify(input) },
    { context: 'labels' }
  );
}

export function deleteLabel(id: number): Promise<void> {
  return request<void>(`/api/labels/${id}`, { method: 'DELETE' }, { context: 'labels' });
}

export function listTasks(
  workspaceId: number,
  q: string,
  priority: string,
  labelId: number | null = null,
  archived = false
): Promise<TaskListResponse> {
  const params = new URLSearchParams();
  params.set('workspace_id', String(workspaceId));
  params.set('q', q);
  params.set('priority', priority);
  params.set('label_id', labelId === null ? '' : String(labelId));
  params.set('archived', archived ? 'true' : 'false');
  return request<TaskListResponse>(`/api/tasks?${params.toString()}`, {}, { context: 'tasks' });
}

export function getTask(id: number): Promise<{ item: TaskDetail }> {
  return request<{ item: TaskDetail }>(`/api/tasks/${id}`, {}, { context: 'tasks' });
}

export function createTask(input: TaskCreateInput): Promise<{ item: Task }> {
  return request<{ item: Task }>(
    '/api/tasks',
    { method: 'POST', body: JSON.stringify(input) },
    { context: 'tasks' }
  );
}

export function updateTask(id: number, patch: TaskPatch): Promise<{ item: Task }> {
  return request<{ item: Task }>(
    `/api/tasks/${id}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
    { context: 'tasks' }
  );
}

export function deleteTask(id: number): Promise<void> {
  return request<void>(`/api/tasks/${id}`, { method: 'DELETE' }, { context: 'tasks' });
}

export function archiveTask(id: number): Promise<{ item: Task }> {
  return request<{ item: Task }>(`/api/tasks/${id}/archive`, { method: 'POST' }, { context: 'tasks' });
}

export function restoreTask(id: number): Promise<{ item: Task }> {
  return request<{ item: Task }>(`/api/tasks/${id}/restore`, { method: 'POST' }, { context: 'tasks' });
}

export function createChecklistItem(taskId: number, title: string): Promise<{ item: ChecklistItem }> {
  return request<{ item: ChecklistItem }>(
    `/api/tasks/${taskId}/checklist`,
    { method: 'POST', body: JSON.stringify({ title }) },
    { context: 'tasks' }
  );
}

export function updateChecklistItem(
  taskId: number,
  itemId: number,
  patch: { title?: string; is_done?: boolean }
): Promise<{ item: ChecklistItem }> {
  return request<{ item: ChecklistItem }>(
    `/api/tasks/${taskId}/checklist/${itemId}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
    { context: 'tasks' }
  );
}

export function deleteChecklistItem(taskId: number, itemId: number): Promise<void> {
  return request<void>(
    `/api/tasks/${taskId}/checklist/${itemId}`,
    { method: 'DELETE' },
    { context: 'tasks' }
  );
}

export function createAttachment(
  taskId: number,
  input: { title: string; url: string }
): Promise<{ item: Attachment }> {
  return request<{ item: Attachment }>(
    `/api/tasks/${taskId}/attachments`,
    { method: 'POST', body: JSON.stringify(input) },
    { context: 'tasks' }
  );
}

export function deleteAttachment(taskId: number, attachmentId: number): Promise<void> {
  return request<void>(
    `/api/tasks/${taskId}/attachments/${attachmentId}`,
    { method: 'DELETE' },
    { context: 'tasks' }
  );
}

export function createActivity(taskId: number, body: string): Promise<{ item: Activity }> {
  return request<{ item: Activity }>(
    `/api/tasks/${taskId}/activities`,
    { method: 'POST', body: JSON.stringify({ body }) },
    { context: 'tasks' }
  );
}

export function deleteActivity(taskId: number, activityId: number): Promise<void> {
  return request<void>(
    `/api/tasks/${taskId}/activities/${activityId}`,
    { method: 'DELETE' },
    { context: 'tasks' }
  );
}

export async function listCardTemplates(): Promise<CardTemplate[]> {
  const data = await request<{ items: CardTemplate[] }>('/api/card-templates', {}, { context: 'templates' });
  return data.items;
}

export function createCardTemplate(input: CardTemplateInput): Promise<{ item: CardTemplate }> {
  return request<{ item: CardTemplate }>(
    '/api/card-templates',
    { method: 'POST', body: JSON.stringify(input) },
    { context: 'templates' }
  );
}

export function updateCardTemplate(id: number, patch: CardTemplatePatch): Promise<{ item: CardTemplate }> {
  return request<{ item: CardTemplate }>(
    `/api/card-templates/${id}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
    { context: 'templates' }
  );
}

export function deleteCardTemplate(id: number): Promise<void> {
  return request<void>(`/api/card-templates/${id}`, { method: 'DELETE' }, { context: 'templates' });
}

export async function listWorkspaceTemplates(): Promise<WorkspaceTemplate[]> {
  const data = await request<{ items: WorkspaceTemplate[] }>(
    '/api/workspace-templates',
    {},
    { context: 'templates' }
  );
  return data.items;
}

export function createWorkspaceTemplate(input: WorkspaceTemplateInput): Promise<{ item: WorkspaceTemplate }> {
  return request<{ item: WorkspaceTemplate }>(
    '/api/workspace-templates',
    { method: 'POST', body: JSON.stringify(input) },
    { context: 'templates' }
  );
}

export function updateWorkspaceTemplate(
  id: number,
  patch: WorkspaceTemplatePatch
): Promise<{ item: WorkspaceTemplate }> {
  return request<{ item: WorkspaceTemplate }>(
    `/api/workspace-templates/${id}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
    { context: 'templates' }
  );
}

export function deleteWorkspaceTemplate(id: number): Promise<void> {
  return request<void>(`/api/workspace-templates/${id}`, { method: 'DELETE' }, { context: 'templates' });
}

export async function listCustomFields(workspaceId: number): Promise<CustomField[]> {
  const data = await request<{ items: CustomField[] }>(
    `/api/workspaces/${workspaceId}/custom-fields`,
    {},
    { context: 'custom-fields' }
  );
  return data.items;
}

export function createCustomField(workspaceId: number, input: CustomFieldInput): Promise<{ item: CustomField }> {
  return request<{ item: CustomField }>(
    `/api/workspaces/${workspaceId}/custom-fields`,
    { method: 'POST', body: JSON.stringify(input) },
    { context: 'custom-fields' }
  );
}

export function updateCustomField(id: number, patch: CustomFieldPatch): Promise<{ item: CustomField }> {
  return request<{ item: CustomField }>(
    `/api/custom-fields/${id}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
    { context: 'custom-fields' }
  );
}

export function reorderCustomFields(workspaceId: number, fieldIds: number[]): Promise<{ items: CustomField[] }> {
  return request<{ items: CustomField[] }>(
    `/api/workspaces/${workspaceId}/custom-fields/reorder`,
    { method: 'POST', body: JSON.stringify({ field_ids: fieldIds }) },
    { context: 'custom-fields' }
  );
}

export function deleteCustomField(id: number): Promise<void> {
  return request<void>(`/api/custom-fields/${id}`, { method: 'DELETE' }, { context: 'custom-fields' });
}

export function patchTaskCustomFields(
  taskId: number,
  values: CustomFieldValueInput[]
): Promise<{ items: TaskCustomFieldValue[] }> {
  return request<{ items: TaskCustomFieldValue[] }>(
    `/api/tasks/${taskId}/custom-fields`,
    { method: 'PATCH', body: JSON.stringify({ values }) },
    { context: 'tasks' }
  );
}

// Paket Produktivitas Harian v2.1 (D-24..D-27)
export function listTodayTasks(query: TodayQuery = {}): Promise<TodayResponse> {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  if (query.priority) params.set('priority', query.priority);
  if (query.workspaceId !== null && query.workspaceId !== undefined) {
    params.set('workspace_id', String(query.workspaceId));
  }
  const suffix = params.toString();
  return request<TodayResponse>(
    suffix ? `/api/tasks/today?${suffix}` : '/api/tasks/today',
    {},
    { context: 'tasks' }
  );
}

export function getTelegramStatus(): Promise<TelegramStatusResponse> {
  return request<TelegramStatusResponse>(
    '/api/notifications/telegram/status',
    {},
    { context: 'notifications' }
  );
}

export function sendTelegramTest(): Promise<TelegramTestResponse> {
  return request<TelegramTestResponse>(
    '/api/notifications/telegram/test',
    { method: 'POST' },
    { context: 'notifications' }
  );
}

export function archiveColumnTasks(columnId: number): Promise<ArchiveColumnTasksResponse> {
  return request<ArchiveColumnTasksResponse>(
    `/api/columns/${columnId}/archive-tasks`,
    { method: 'POST' },
    { context: 'columns' }
  );
}

export function duplicateTask(id: number): Promise<{ item: TaskDetail }> {
  return request<{ item: TaskDetail }>(
    `/api/tasks/${id}/duplicate`,
    { method: 'POST' },
    { context: 'tasks' }
  );
}

export function transferTask(id: number, input: TransferTaskInput): Promise<TransferTaskResponse> {
  return request<TransferTaskResponse>(
    `/api/tasks/${id}/transfer`,
    { method: 'POST', body: JSON.stringify(input) },
    { context: 'tasks' }
  );
}
