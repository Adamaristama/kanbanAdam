import type {
  AuthResponse,
  Task,
  TaskCreateInput,
  TaskListResponse,
  TaskPatch,
  Workspace,
  WorkspaceInput,
  WorkspaceResponse,
} from './types';

type ApiContext = 'login' | 'auth' | 'tasks' | 'workspaces' | 'generic';

export class ApiError extends Error {
  status: number;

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
    return 'Data tidak ditemukan.';
  }
  if (status === 400) {
    if (context === 'login') return 'Data login tidak valid.';
    if (context === 'tasks') return 'Data tugas tidak valid.';
    if (context === 'workspaces') return 'Data workspace tidak valid.';
    return 'Permintaan tidak valid.';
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
    throw new ApiError(response.status, friendlyMessage(response.status, options.context ?? 'generic'));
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

export function listTasks(workspaceId: number, q: string, priority: string): Promise<TaskListResponse> {
  const params = new URLSearchParams();
  params.set('workspace_id', String(workspaceId));
  params.set('q', q);
  params.set('priority', priority);
  return request<TaskListResponse>(`/api/tasks?${params.toString()}`, {}, { context: 'tasks' });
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
