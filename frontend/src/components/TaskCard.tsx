import { PRIORITY_LABEL, STATUS_LABEL, STATUS_ORDER, type Task, type TaskStatus } from '../lib/types';
import { CalendarIcon, ChevronDownIcon, EditIcon, TrashIcon } from './Icons';

interface TaskCardProps {
  task: Task;
  disabled: boolean;
  onMove: (task: Task, status: TaskStatus) => void;
  onEdit: (task: Task) => void;
  onDelete: (task: Task) => void;
}

export function TaskCard({ task, disabled, onMove, onEdit, onDelete }: TaskCardProps) {
  return (
    <article className="task-card" data-task-id={task.id}>
      <h3 className="task-title">{task.title}</h3>
      {task.description ? <p className="task-desc">{task.description}</p> : null}
      <div className="task-meta">
        <span className="priority-badge" data-priority={task.priority}>
          <span className="badge-dot" aria-hidden="true" />
          {PRIORITY_LABEL[task.priority]}
        </span>
        <span className={`task-due${task.due_date ? '' : ' is-empty'}`}>
          <CalendarIcon size={14} />
          <span>{task.due_date ?? 'Tanpa tanggal'}</span>
        </span>
      </div>
      <div className="task-actions">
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
        <div className="task-action-buttons">
          <button
            type="button"
            className="card-btn"
            aria-label={`Ubah ${task.title}`}
            onClick={() => onEdit(task)}
            disabled={disabled}
          >
            <EditIcon size={13} />
            <span>Ubah</span>
          </button>
          <button
            type="button"
            className="card-btn danger"
            aria-label={`Hapus ${task.title}`}
            onClick={() => onDelete(task)}
            disabled={disabled}
          >
            <TrashIcon size={13} />
            <span>Hapus</span>
          </button>
        </div>
      </div>
    </article>
  );
}
