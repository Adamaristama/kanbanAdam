import type { PointerEvent as ReactPointerEvent } from 'react';
import { AlertTriangle, Clock } from 'lucide-react';
import { PRIORITY_LABEL, type Column, type CustomField, type Task } from '../lib/types';
import { dueBadge } from '../lib/date';
import { formatAngka, formatTanggalRingkas } from '../lib/customFields';
import {
  CalendarIcon,
  ChecklistIcon,
  ChevronDownIcon,
  DragHandleIcon,
  LinkIcon,
  MessageIcon,
  OpenIcon,
} from './Icons';

interface TaskCardProps {
  task: Task;
  columns: Column[];
  customFields?: CustomField[];
  disabled: boolean;
  dragDisabled: boolean;
  orderIndex: number;
  isFirst: boolean;
  isLast: boolean;
  onMoveColumn: (task: Task, columnId: number) => void;
  onReorder: (task: Task, columnId: number, targetIndex: number) => void;
  onDragStart: (task: Task, index: number, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onOpenDetail: (task: Task) => void;
}

function dateLabel(task: Task): string {
  if (task.start_date && task.due_date) return `${task.start_date}–${task.due_date}`;
  return task.due_date ?? task.start_date ?? 'Tanpa tanggal';
}

export function TaskCard({
  task,
  columns,
  customFields = [],
  disabled,
  dragDisabled,
  orderIndex,
  isFirst,
  isLast,
  onMoveColumn,
  onReorder,
  onDragStart,
  onOpenDetail,
}: TaskCardProps) {
  const badge = dueBadge(task);
  const checklistFull = task.checklist_total > 0 && task.checklist_done === task.checklist_total;
  const valueByFieldId = new Map(task.custom_field_values.map((value) => [value.field_id, value.value]));
  const cardFields = customFields
    .filter((field) => field.show_on_card && valueByFieldId.has(field.id))
    .slice(0, 3)
    .map((field) => ({
      field,
      raw: valueByFieldId.get(field.id) ?? '',
    }));

  function chipValue(field: CustomField, raw: string): string {
    if (field.field_type === 'angka') {
      const formatted = formatAngka(raw);
      return field.prefix ? `${field.prefix} ${formatted}` : formatted;
    }
    if (field.field_type === 'tanggal') return formatTanggalRingkas(raw);
    if (field.field_type === 'checkbox') return 'Ya';
    return raw;
  }

  return (
    <article className="task-card" data-task-id={task.id}>
      <div className="card-top-row">
        <button
          type="button"
          className="card-drag-handle"
          aria-label={`Geser kartu ${task.title}`}
          title={
            dragDisabled
              ? 'Geser kartu dinonaktifkan. Gunakan pilihan kolom untuk memindahkan kartu.'
              : 'Geser kartu atau tekan panah atas/bawah untuk mengubah urutan'
          }
          disabled={dragDisabled}
          onPointerDown={(event) => onDragStart(task, orderIndex, event)}
          onKeyDown={(event) => {
            if (dragDisabled) return;
            if (event.key === 'ArrowUp') {
              if (isFirst) return;
              event.preventDefault();
              onReorder(task, task.column_id, orderIndex - 1);
            } else if (event.key === 'ArrowDown') {
              if (isLast) return;
              event.preventDefault();
              onReorder(task, task.column_id, orderIndex + 1);
            }
          }}
        >
          <DragHandleIcon size={16} />
        </button>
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
        {cardFields.length > 0 && (
          <span className="card-custom-fields">
            {cardFields.map(({ field, raw }) => (
              <span
                key={field.id}
                className={`card-cf-chip${field.field_type === 'checkbox' ? ' is-checked' : ''}`}
              >
                <span className="card-cf-key">{field.name}</span>
                <span className="card-cf-val">{chipValue(field, raw)}</span>
              </span>
            ))}
          </span>
        )}
      </button>
      </div>
      <div className="task-actions card-footer">
        <div className="card-footer-main">
          <label className="move-wrap">
            <span className="sr-only">Pindah kolom</span>
            <select
              className="move-select"
              aria-label={`Pindah kolom untuk ${task.title}`}
              value={task.column_id}
              disabled={disabled}
              onChange={(event) => onMoveColumn(task, Number(event.target.value))}
            >
              {columns.map((column) => (
                <option key={column.id} value={column.id}>
                  {column.name}
                </option>
              ))}
            </select>
            <ChevronDownIcon size={12} />
          </label>
        </div>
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
