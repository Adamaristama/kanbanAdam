import { AlertTriangle } from 'lucide-react';
import { formatDateTimeWIB } from '../lib/date';
import { PRIORITY_LABEL, type Task } from '../lib/types';
import { ArchiveIcon, RestoreIcon, TrashIcon } from './Icons';

interface ArchiveViewProps {
  workspaceName: string;
  tasks: Task[];
  loading: boolean;
  error: string | null;
  offline: boolean;
  busy: boolean;
  onBack: () => void;
  onRetry: () => void;
  onOpenDetail: (task: Task) => void;
  onRestore: (task: Task) => void;
  onDelete: (task: Task) => void;
}

export function ArchiveView({
  workspaceName,
  tasks,
  loading,
  error,
  offline,
  busy,
  onBack,
  onRetry,
  onOpenDetail,
  onRestore,
  onDelete,
}: ArchiveViewProps) {
  return (
    <section className="archive-view" aria-label={`Arsip ${workspaceName}`}>
      <div className="archive-banner">
        <div className="archive-banner-text">
          <h2>Arsip Tugas</h2>
          <p>Tugas terarsip tidak tampil di papan utama.</p>
        </div>
        <button type="button" className="btn-secondary btn-compact" onClick={onBack}>
          Kembali ke Papan
        </button>
      </div>

      {error && (
        <div className="banner banner-danger" role="alert">
          <AlertTriangle size={16} strokeWidth={1.9} aria-hidden="true" />
          <p>{error}</p>
          <button type="button" className="btn-secondary" onClick={onRetry}>
            Coba Lagi
          </button>
        </div>
      )}

      {loading ? (
        <div className="archive-list" aria-busy="true" data-testid="archive-loading">
          <div className="skeleton-card" />
          <div className="skeleton-card" />
        </div>
      ) : tasks.length === 0 && !error ? (
        <div className="board-empty archive-empty">
          <h2>Belum ada tugas yang diarsipkan di workspace ini.</h2>
          <button type="button" className="btn-secondary" onClick={onBack}>
            Kembali ke Papan
          </button>
        </div>
      ) : (
        <div className="archive-list">
          {tasks.map((task) => (
            <article key={task.id} className="archive-card" data-task-id={task.id}>
              <div className="archive-card-main">
                <button
                  type="button"
                  className="archive-title-btn"
                  onClick={() => onOpenDetail(task)}
                >
                  {task.title}
                </button>
                <div className="card-meta-strip archive-meta">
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
                  <span className="priority-badge" data-priority={task.priority}>
                    <span className="badge-dot" aria-hidden="true" />
                    {PRIORITY_LABEL[task.priority]}
                  </span>
                  {task.archived_at && (
                    <span className="meta-pill tabular-nums">
                      <ArchiveIcon size={12} />
                      <span>Diarsipkan {formatDateTimeWIB(task.archived_at)}</span>
                    </span>
                  )}
                </div>
              </div>
              <div className="archive-actions archive-card-actions">
                <button
                  type="button"
                  className="btn-restore"
                  disabled={offline || busy}
                  onClick={() => onRestore(task)}
                >
                  <RestoreIcon size={14} />
                  <span>Pulihkan</span>
                </button>
                <button
                  type="button"
                  className="btn-danger-outline"
                  disabled={offline || busy}
                  onClick={() => onDelete(task)}
                >
                  <TrashIcon size={14} />
                  <span>Hapus Permanen</span>
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
