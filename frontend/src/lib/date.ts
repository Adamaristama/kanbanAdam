import type { Task } from './types';

export function todayWIB(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export type DueBadge = 'Terlambat' | 'Hari ini' | null;

export function dueBadge(task: Pick<Task, 'due_date' | 'column_is_done' | 'archived_at'>, today = todayWIB()): DueBadge {
  if (!task.due_date || task.column_is_done || task.archived_at) return null;
  if (task.due_date < today) return 'Terlambat';
  if (task.due_date === today) return 'Hari ini';
  return null;
}

export function formatDateTimeWIB(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
