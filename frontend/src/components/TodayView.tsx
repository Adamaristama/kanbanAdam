import { AlertTriangle, Clock } from 'lucide-react';
import { LockIcon } from './Icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, listTodayTasks, moveTask } from '../lib/api';
import type { TodayTaskItem, Workspace } from '../lib/types';
import { PRIORITY_LABEL } from '../lib/types';
import { formatTanggalRingkas } from '../lib/customFields';
import { CheckIcon } from './Icons';

interface TodayViewProps {
  q: string;
  priority: '' | string;
  workspaceId: number | null;
  workspaces: Workspace[];
  offline: boolean;
  onWorkspaceFilterChange: (workspaceId: number | null) => void;
  onOpenTask: (taskId: number) => void;
  onGoToBoard: () => void;
  onAddTask?: () => void;
  onActionError?: (message: string) => void;
  onResetFilters?: () => void;
}

function TodayItem({
  item,
  overdue,
  offline,
  busy,
  onOpenTask,
  onMarkDone,
}: {
  item: TodayTaskItem;
  overdue: boolean;
  offline: boolean;
  busy: boolean;
  onOpenTask: (taskId: number) => void;
  onMarkDone: (item: TodayTaskItem) => void;
}) {
  const markDoneDisabled = offline || busy || item.done_column_id === null;
  const markDoneTitle =
    item.done_column_id === null
      ? 'Workspace belum punya kolom selesai'
      : offline
        ? 'Tandai Selesai dinonaktifkan saat offline.'
        : 'Tandai selesai';
  return (
    <article
      className={`today-item-card ${overdue ? 'is-overdue' : 'is-due-today'}`}
      data-today-task={item.id}
    >
      <button
        type="button"
        className="today-item-main"
        aria-label={`Buka detail ${item.title}`}
        onClick={() => onOpenTask(item.id)}
      >
        <span className="today-item-origin">
          <span className="today-ws-badge">{item.workspace_name}</span>
          <span className="today-col-badge">{item.column_name}</span>
        </span>
        <span className="today-item-title">{item.title}</span>
        <span className="today-item-meta">
          <span className="priority-badge" data-priority={item.priority}>
            <span className="badge-dot" aria-hidden="true" />
            {PRIORITY_LABEL[item.priority]}
          </span>
          <span
            className="due-badge"
            data-tone={overdue ? 'danger' : 'warning'}
            data-urgency={overdue ? 'overdue' : 'today'}
          >
            {overdue ? (
              <AlertTriangle size={12} strokeWidth={1.9} aria-hidden="true" />
            ) : (
              <Clock size={12} strokeWidth={1.9} aria-hidden="true" />
            )}
            <span>{overdue ? 'Terlambat' : 'Hari ini'}</span>
            {item.due_date && <span>{` · ${formatTanggalRingkas(item.due_date)}`}</span>}
          </span>
          {item.checklist_total > 0 && (
            <span
              className={`meta-pill tabular-nums${item.checklist_done === item.checklist_total ? ' done' : ''}`}
            >
              <CheckIcon size={12} />
              {item.checklist_done}/{item.checklist_total}
            </span>
          )}
          {item.labels.length > 0 &&
            item.labels.slice(0, 3).map((label) => (
              <span key={label.id} className="label-badge" data-color={label.color_token}>
                <span className="label-dot" aria-hidden="true" />
                <span>{label.name}</span>
              </span>
            ))}
          {item.labels.length > 3 && (
            <span className="meta-pill tabular-nums">+{item.labels.length - 3}</span>
          )}
        </span>
      </button>
      <div className="today-item-actions">
        <button
          type="button"
          className="btn-mark-done"
          aria-label={`Tandai Selesai ${item.title}`}
          disabled={markDoneDisabled}
          title={markDoneTitle}
          onClick={() => onMarkDone(item)}
        >
          <CheckIcon size={14} />
          <span>{busy ? 'Menandai...' : 'Tandai Selesai'}</span>
        </button>
        {item.done_column_id === null && !offline && (
          <span className="lock-reason">
            <LockIcon size={12} />
            <span>Workspace belum punya kolom selesai</span>
          </span>
        )}
      </div>
    </article>
  );
}

export function TodayView({
  q,
  priority,
  workspaceId,
  workspaces,
  offline,
  onWorkspaceFilterChange,
  onOpenTask,
  onGoToBoard,
  onAddTask,
  onActionError,
  onResetFilters,
}: TodayViewProps) {
  const queryClient = useQueryClient();
  const todayQuery = useQuery({
    queryKey: ['today', q, priority, workspaceId],
    queryFn: () => listTodayTasks({ q, priority, workspaceId }),
  });
  const data = todayQuery.data;
  const overdue = data?.overdue ?? [];
  const dueToday = data?.due_today ?? [];
  const counts = data?.counts;
  const isFiltered = q.trim() !== '' || priority !== '' || workspaceId !== null;

  const markDoneMutation = useMutation({
    mutationFn: (item: TodayTaskItem) =>
      moveTask(item.id, { column_id: item.done_column_id as number }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['today'] }),
        queryClient.invalidateQueries({ queryKey: ['tasks'] }),
        queryClient.invalidateQueries({ queryKey: ['task'] }),
        queryClient.invalidateQueries({ queryKey: ['columns'] }),
        queryClient.invalidateQueries({ queryKey: ['workspaces'] }),
      ]);
    },
    onError: (err) => {
      onActionError?.(
        err instanceof ApiError ? err.message : 'Gagal menandai tugas selesai. Coba lagi.'
      );
    },
  });

  function handleMarkDone(item: TodayTaskItem) {
    if (item.done_column_id === null || offline) return;
    markDoneMutation.mutate(item);
  }

  if (todayQuery.isPending) {
    return (
      <div className="today-view" aria-busy="true" role="status">
        <div className="skeleton-line" />
        <div className="skeleton-line" />
        <div className="skeleton-line short" />
      </div>
    );
  }

  if (todayQuery.isError) {
    return (
      <div className="today-view">
        <div className="banner banner-danger" role="alert">
          <AlertTriangle size={16} strokeWidth={1.9} aria-hidden="true" />
          <p>
            {todayQuery.error instanceof ApiError
              ? todayQuery.error.message
              : 'Gagal memuat tugas Hari Ini. Coba lagi.'}
          </p>
          <button type="button" className="btn-secondary" onClick={() => todayQuery.refetch()}>
            Coba Lagi
          </button>
        </div>
      </div>
    );
  }

  const bothEmpty = overdue.length === 0 && dueToday.length === 0;
  const todayLabel = data?.today
    ? new Intl.DateTimeFormat('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(`${data.today}T00:00:00Z`))
    : '';

  return (
    <div className="today-view">
      <div className="today-summary-bar">
        <div className="today-summary-stats">
          {todayLabel && <span className="today-summary-date">{todayLabel}</span>}
          <span className="today-stat-pill is-overdue tabular-nums">
            <AlertTriangle size={12} strokeWidth={1.9} aria-hidden="true" />
            Terlambat: {counts?.overdue ?? overdue.length}
          </span>
          <span className="today-stat-pill is-due-today tabular-nums">
            <Clock size={12} strokeWidth={1.9} aria-hidden="true" />
            Hari ini: {counts?.due_today ?? dueToday.length}
          </span>
        </div>
        <label className="today-ws-filter" htmlFor="today-ws-filter">
          <span>Workspace</span>
          <select
            id="today-ws-filter"
            className="today-ws-select select"
            aria-label="Filter workspace Hari Ini"
            value={workspaceId === null ? '' : String(workspaceId)}
            disabled={offline}
            onChange={(event) =>
              onWorkspaceFilterChange(event.target.value === '' ? null : Number(event.target.value))
            }
          >
            <option value="">Semua Workspace</option>
            {workspaces.map((ws) => (
              <option key={ws.id} value={ws.id}>
                {ws.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {bothEmpty && isFiltered ? (
        <div className="today-empty-state" role="status">
          <h2>Tidak ada tugas Hari Ini yang cocok dengan filter aktif.</h2>
          <div className="today-empty-actions">
            {onResetFilters && (
              <button type="button" className="btn-secondary" onClick={onResetFilters}>
                Reset Filter
              </button>
            )}
            {onAddTask && (
              <button type="button" className="btn-primary btn-inline" onClick={onAddTask} disabled={offline}>
                <span aria-hidden="true">+</span>
                <span>Tambah Tugas</span>
              </button>
            )}
          </div>
        </div>
      ) : bothEmpty ? (
        <div className="today-empty-state" role="status">
          <h2>Semua tugas hari ini sudah terkendali</h2>
          <p>Tidak ada tugas terlambat atau jatuh tempo hari ini di seluruh workspace.</p>
          <div className="today-empty-actions">
            <button type="button" className="btn-secondary" onClick={onGoToBoard}>
              Buka Papan
            </button>
            {onAddTask && (
              <button type="button" className="btn-primary btn-inline" onClick={onAddTask} disabled={offline}>
                <span aria-hidden="true">+</span>
                <span>Tambah Tugas</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <section className="today-section is-overdue" aria-label={`Terlambat (${overdue.length})`}>
            <div className="today-section-head">
              <h2 className="today-section-title">
                <AlertTriangle size={15} strokeWidth={1.9} aria-hidden="true" />
                <span>Terlambat ({overdue.length})</span>
              </h2>
              <p className="today-section-sub">melewati tenggat</p>
            </div>
            {overdue.length === 0 ? (
              <p className="today-section-empty">Tidak ada tugas yang terlambat.</p>
            ) : (
              <div className="today-list">
                {overdue.map((item) => (
                  <TodayItem
                    key={item.id}
                    item={item}
                    overdue
                    offline={offline}
                    busy={markDoneMutation.isPending && markDoneMutation.variables?.id === item.id}
                    onOpenTask={onOpenTask}
                    onMarkDone={handleMarkDone}
                  />
                ))}
              </div>
            )}
          </section>

          <section className="today-section is-due-today" aria-label={`Hari ini (${dueToday.length})`}>
            <div className="today-section-head">
              <h2 className="today-section-title">
                <Clock size={15} strokeWidth={1.9} aria-hidden="true" />
                <span>Hari ini ({dueToday.length})</span>
              </h2>
              <p className="today-section-sub">jatuh tempo hari ini</p>
            </div>
            {dueToday.length === 0 ? (
              <p className="today-section-empty">Tidak ada tugas jatuh tempo hari ini.</p>
            ) : (
              <div className="today-list">
                {dueToday.map((item) => (
                  <TodayItem
                    key={item.id}
                    item={item}
                    overdue={false}
                    offline={offline}
                    busy={markDoneMutation.isPending && markDoneMutation.variables?.id === item.id}
                    onOpenTask={onOpenTask}
                    onMarkDone={handleMarkDone}
                  />
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
