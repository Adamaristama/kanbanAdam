import { AlertTriangle, Clock } from 'lucide-react';
import { PRIORITY_LABEL, STATUS_LABEL, STATUS_ORDER, type Task, type TaskStatus } from '../lib/types';
import { dueBadge } from '../lib/date';
import {
  CalendarIcon,
  ChecklistIcon,
  ChevronDownIcon,
  LinkIcon,
  MessageIcon,
  OpenIcon,
} from './Icons';

interface TaskCardProps {
  task: Task;
  disabled: boolean;
  onMove: (task: Task, status: TaskStatus) => void;
  onOpenDetail: (task: Task) => void;
}

function dateLabel(task: Task): string {
  if (task.start_date && task.due_date) return `${task.start_date}–${task.due_date}`;
  return task.due_date ?? task.start_date ?? 'Tanpa tanggal';
}

export function TaskCard({ task, disabled, onMove, onOpenDetail }: TaskCardProps) {
  const badge = dueBadge(task);
  const checklistFull = task.checklist_total > 0 && task.checklist_done === task.checklist_total;

  return (
    <article className="task-card" data-task-id={task.id}>
      <button
        type="button"
        className="card-body-trigger"
        aria-label={`Buka detail ${task.title}`}
        onClick={() => onOpenDetail(task)}
      >
        {task.labels.length > 0 && (
          <span className="card-labels">
            {task.labels.map((label) => (
              <span key={label.id} className="label-badge" data-color={label.color_token}>
                <span className="label-dot" aria-hidden="true" />
                <span>{label.name}</span>
              </span>
            ))}
          </span>
        )}
        <span className="task-title">{task.title}</span>
        <span className="card-meta-strip">
          <span className="priority-badge" data-priority={task.priority}>
            <span className="badge-dot" aria-hidden="true" />
            {PRIORITY_LABEL[task.priority]}
          </span>
          <span className={`meta-pill meta-date${task.due_date || task.start_date ? '' : ' is-empty'}`}>
            <CalendarIcon size={12} />
            <span>{dateLabel(task)}</span>
          </span>
          {badge && (
            <span
              className="due-badge"
              data-tone={badge === 'Terlambat' ? 'danger' : 'warning'}
              data-urgency={badge === 'Terlambat' ? 'overdue' : 'today'}
            >
              {badge === 'Terlambat' ? (
                <AlertTriangle size={12} strokeWidth={1.9} aria-hidden="true" />
              ) : (
                <Clock size={12} strokeWidth={1.9} aria-hidden="true" />
              )}
              {badge}
            </span>
          )}
          {task.checklist_total > 0 && (
            <span className={`meta-pill${checklistFull ? ' done' : ''}`}>
              <ChecklistIcon size={12} />
              <span className="tabular-nums">
                {task.checklist_done}/{task.checklist_total}
              </span>
            </span>
          )}
          {task.attachment_count > 0 && (
            <span className="meta-pill">
              <LinkIcon size={12} />
              <span className="tabular-nums">{task.attachment_count}</span>
            </span>
          )}
          {task.comment_count > 0 && (
            <span className="meta-pill">
              <MessageIcon size={12} />
              <span className="tabular-nums">{task.comment_count}</span>
            </span>
          )}
        </span>
      </button>
      <div className="task-actions card-footer">
        <label className="move-wrap">
          <span className="sr-only">Pindah status</span>
          <select
            className="move-select"
            aria-label={`Pindah status untuk ${task.title}`}
            value={task.status}
            disabled={disabled}
            onChange={(event) => onMove(task, event.target.value as TaskStatus)}
          >
            {STATUS_ORDER.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABEL[status]}
              </option>
            ))}
          </select>
          <ChevronDownIcon size={12} />
        </label>
        <button
          type="button"
          className="card-detail-link"
          aria-label={`Detail ${task.title}`}
          onClick={() => onOpenDetail(task)}
        >
          <OpenIcon size={13} />
          <span>Detail</span>
        </button>
      </div>
    </article>
  );
}
