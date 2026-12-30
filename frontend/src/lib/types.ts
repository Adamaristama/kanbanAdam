export type TaskStatus = 'belum' | 'berjalan' | 'selesai';
export type TaskPriority = 'rendah' | 'sedang' | 'tinggi';

export interface Task {
  id: number;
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

export interface TaskPatch {
  title?: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  due_date?: string | null;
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
