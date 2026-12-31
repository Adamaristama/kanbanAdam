import type { Task } from './types';

export const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export const DAY_NAMES_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

export const WEEKDAY_SHORT_ID = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

export function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

export function toIsoDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(date: Date, amount: number): Date {
  const copy = new Date(date.getTime());
  copy.setUTCDate(copy.getUTCDate() + amount);
  return copy;
}

export function addMonths(ym: string, amount: number): string {
  const [year, month] = ym.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + amount, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function monthLabel(ym: string): string {
  const [year, month] = ym.split('-').map(Number);
  return `${MONTH_NAMES_ID[month - 1] ?? ''} ${year}`;
}

export function longDateLabel(iso: string): string {
  const date = parseIsoDate(iso);
  return `${DAY_NAMES_ID[date.getUTCDay()]}, ${date.getUTCDate()} ${
    MONTH_NAMES_ID[date.getUTCMonth()]
  } ${date.getUTCFullYear()}`;
}

export function monthGridDates(ym: string): string[] {
  const [year, month] = ym.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cellCount = Math.ceil((offset + daysInMonth) / 7) * 7;
  const gridStart = addDays(first, -offset);
  const cells: string[] = [];
  for (let i = 0; i < cellCount; i += 1) {
    cells.push(toIsoDate(addDays(gridStart, i)));
  }
  return cells;
}

export function taskRange(task: Pick<Task, 'start_date' | 'due_date'>): { from: string; to: string } | null {
  if (!task.start_date && !task.due_date) return null;
  const from = task.start_date || (task.due_date as string);
  const to = task.due_date || (task.start_date as string);
  return from <= to ? { from, to } : { from: to, to: from };
}

export function taskHasDate(task: Pick<Task, 'start_date' | 'due_date'>): boolean {
  return taskRange(task) !== null;
}

const PRIORITY_RANK: Record<Task['priority'], number> = { tinggi: 0, sedang: 1, rendah: 2 };

export function tasksOnDate(tasks: Task[], iso: string): Task[] {
  return tasks
    .filter((task) => {
      const range = taskRange(task);
      return range !== null && range.from <= iso && iso <= range.to;
    })
    .sort((a, b) => {
      const aDue = a.due_date === iso ? 0 : 1;
      const bDue = b.due_date === iso ? 0 : 1;
      if (aDue !== bDue) return aDue - bDue;
      if (PRIORITY_RANK[a.priority] !== PRIORITY_RANK[b.priority]) {
        return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      }
      return a.id - b.id;
    });
}

export function spanClassFor(task: Pick<Task, 'start_date' | 'due_date'>, iso: string): string {
  const range = taskRange(task);
  if (!range || range.from === range.to) return '';
  if (iso === range.from) return ' is-span-start';
  if (iso === range.to) return ' is-span-end';
  return ' is-span-mid';
}

export function monthHasTasks(tasks: Task[], ym: string): boolean {
  const monthStart = `${ym}-01`;
  const monthEnd = `${ym}-31`;
  return tasks.some((task) => {
    const range = taskRange(task);
    return range !== null && range.from <= monthEnd && range.to >= monthStart;
  });
}
