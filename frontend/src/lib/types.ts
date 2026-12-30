export type TaskStatus = 'belum' | 'berjalan' | 'selesai';
export type TaskPriority = 'rendah' | 'sedang' | 'tinggi';

export interface Workspace {
  id: number;
  name: string;
  task_count: number;
}

export interface Task {
  id: number;
  workspace_id: number;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  due_date: string | null;
  position: number;
}

export interface TaskInput {
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  due_date: string | null;
}

export interface TaskCreateInput extends TaskInput {
  workspace_id: number;
}

export interface TaskPatch {
  title?: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  due_date?: string | null;
}

export interface TaskCounts {
  semua: number;
  tinggi: number;
  sedang: number;
  rendah: number;
}

export interface TaskListResponse {
  items: Task[];
  counts: TaskCounts;
}

export interface WorkspaceInput {
  name: string;
}

export interface WorkspaceResponse {
  item: Workspace;
}

export interface AuthResponse {
  authenticated: boolean;
  username: string;
}

export const STATUS_ORDER: TaskStatus[] = ['belum', 'berjalan', 'selesai'];
export const STATUS_LABEL: Record<TaskStatus, string> = {
  belum: 'Belum',
  berjalan: 'Berjalan',
  selesai: 'Selesai',
};

export const PRIORITY_ORDER: TaskPriority[] = ['rendah', 'sedang', 'tinggi'];
export const PRIORITY_LABEL: Record<TaskPriority, string> = {
  rendah: 'Rendah',
  sedang: 'Sedang',
  tinggi: 'Tinggi',
};

export const FILTER_ORDER: Array<{ value: '' | TaskPriority; label: string }> = [
  { value: '', label: 'Semua' },
  { value: 'tinggi', label: 'Tinggi' },
  { value: 'sedang', label: 'Sedang' },
  { value: 'rendah', label: 'Rendah' },
];
