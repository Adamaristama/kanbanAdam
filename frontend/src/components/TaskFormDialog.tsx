import { useEffect, useRef, useState, type FormEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ApiError } from '../lib/api';
import {
  PRIORITY_LABEL,
  PRIORITY_ORDER,
  STATUS_LABEL,
  STATUS_ORDER,
  type Task,
  type TaskInput,
  type TaskPriority,
  type TaskStatus,
} from '../lib/types';
import { CheckIcon, CloseIcon, PlusIcon } from './Icons';

interface TaskFormDialogProps {
  open: boolean;
  task: Task | null;
  defaultStatus: TaskStatus;
  workspaceName?: string;
  offline: boolean;
  onClose: () => void;
  onSubmit: (input: TaskInput) => Promise<void>;
}

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches
  );

  useEffect(() => {
    const mql = window.matchMedia('(max-width: 767px)');
    const handleChange = () => setIsMobile(mql.matches);
    handleChange();
    mql.addEventListener('change', handleChange);
    return () => mql.removeEventListener('change', handleChange);
  }, []);

  return isMobile;
}

export function TaskFormDialog({
  open,
  task,
  defaultStatus,
  workspaceName,
  offline,
  onClose,
  onSubmit,
}: TaskFormDialogProps) {
  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? defaultStatus);
  const [priority, setPriority] = useState<TaskPriority>(task?.priority ?? 'sedang');
  const [dueDate, setDueDate] = useState(task?.due_date ?? '');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const isMobile = useIsMobile();
  const titleInputRef = useRef<HTMLInputElement>(null);

  const isEdit = task !== null;
  const dialogTitle = isEdit ? 'Ubah Tugas' : 'Tambah Tugas';

  function focusTitleInput(event: Event) {
    event.preventDefault();
    titleInputRef.current?.focus();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError('Judul tugas wajib diisi.');
      return;
    }
    if (trimmed.length > 160) {
      setError('Judul tugas maksimal 160 karakter.');
      return;
    }
    if (description.length > 2000) {
      setError('Deskripsi maksimal 2000 karakter.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onSubmit({
        title: trimmed,
        description,
        status,
        priority,
        due_date: dueDate ? dueDate : null,
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal menyimpan tugas. Coba lagi.');
    } finally {
      setSubmitting(false);
    }
  }

  const statusSelect = (
    <select
      className="select"
      id={isMobile ? 'sheet-task-status' : 'task-status'}
      name="status"
      value={status}
      onChange={(event) => setStatus(event.target.value as TaskStatus)}
      disabled={submitting}
    >
      {STATUS_ORDER.map((value) => (
        <option key={value} value={value}>
          {STATUS_LABEL[value]}
        </option>
      ))}
    </select>
  );

  const prioritySelect = (
    <select
      className="select"
      id={isMobile ? 'sheet-task-priority' : 'task-priority'}
      name="priority"
      value={priority}
      onChange={(event) => setPriority(event.target.value as TaskPriority)}
      disabled={submitting}
    >
      {PRIORITY_ORDER.map((value) => (
        <option key={value} value={value}>
          {PRIORITY_LABEL[value]}
        </option>
      ))}
    </select>
  );

  const dueInput = (
    <input
      className="input"
      id={isMobile ? 'sheet-task-due' : 'task-due-date'}
      name="due_date"
      type="date"
      value={dueDate}
      onChange={(event) => setDueDate(event.target.value)}
      disabled={submitting}
    />
  );

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !submitting) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        {isMobile ? (
          <Dialog.Content className="sheet sheet-task" aria-modal="true" onOpenAutoFocus={focusTitleInput}>
            <div className="sheet-handle-wrap" aria-hidden="true">
              <div className="sheet-handle" />
            </div>
            <header className="sheet-head">
              <Dialog.Close asChild>
                <button type="button" className="sheet-close" aria-label="Tutup formulir" disabled={submitting}>
                  <CloseIcon size={18} />
                </button>
              </Dialog.Close>
              <Dialog.Title className="sheet-title">{dialogTitle}</Dialog.Title>
              <button
                type="submit"
                form="sheet-task-form"
                className="sheet-save"
                aria-label="Simpan tugas"
                disabled={offline || submitting}
              >
                <CheckIcon size={18} />
              </button>
            </header>
            <Dialog.Description className="sr-only">
              Formulir {isEdit ? 'ubah' : 'tambah'} tugas dengan judul, deskripsi, status, prioritas, dan tanggal target.
            </Dialog.Description>
            <form id="sheet-task-form" onSubmit={handleSubmit} noValidate>
              <div className="sheet-body">
                <label className="sr-only" htmlFor="sheet-task-title">
                  Judul tugas
                </label>
                <input
                  ref={titleInputRef}
                  className="sheet-title-input"
                  id="sheet-task-title"
                  name="title"
                  type="text"
                  maxLength={160}
                  required
                  autoComplete="off"
                  placeholder="Judul tugas"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  disabled={submitting}
                />
                <label className="sr-only" htmlFor="sheet-task-desc">
                  Deskripsi
                </label>
                <textarea
                  className="sheet-desc"
                  id="sheet-task-desc"
                  name="description"
                  maxLength={2000}
                  placeholder="Tambah deskripsi singkat..."
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  disabled={submitting}
                />
                <div className="sheet-props">
                  <div className="sheet-prop">
                    <label htmlFor="sheet-task-status">Status</label>
                    {statusSelect}
                  </div>
                  <div className="sheet-prop">
                    <label htmlFor="sheet-task-priority">Prioritas</label>
                    {prioritySelect}
                  </div>
                  <div className="sheet-prop">
                    <label htmlFor="sheet-task-due">Tanggal Target</label>
                    {dueInput}
                  </div>
                </div>
                {error && (
                  <p className="field-error" role="alert">
                    {error}
                  </p>
                )}
              </div>
            </form>
          </Dialog.Content>
        ) : (
          <Dialog.Content className="modal" aria-modal="true" onOpenAutoFocus={focusTitleInput}>
            <header className="modal-head">
              <div className="modal-heading">
                <div className="modal-icon" aria-hidden="true">
                  <PlusIcon size={17} />
                </div>
                <div>
                  <Dialog.Title className="modal-title">{dialogTitle}</Dialog.Title>
                  {workspaceName ? <p className="modal-sub">{workspaceName}</p> : null}
                </div>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="modal-close" aria-label="Tutup dialog" disabled={submitting}>
                  <CloseIcon size={17} />
                </button>
              </Dialog.Close>
            </header>
            <Dialog.Description className="sr-only">
              Formulir {isEdit ? 'ubah' : 'tambah'} tugas dengan judul, deskripsi, status, prioritas, dan tanggal target.
            </Dialog.Description>
            <form id="modal-task-form" onSubmit={handleSubmit} noValidate>
              <div className="modal-body">
                <div className="field">
                  <label htmlFor="task-title">Judul tugas</label>
                  <input
                    ref={titleInputRef}
                    className="input"
                    id="task-title"
                    name="title"
                    type="text"
                    maxLength={160}
                    required
                    autoComplete="off"
                    placeholder="Contoh: Susun rencana mingguan"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    disabled={submitting}
                  />
                </div>
                <div className="field">
                  <label htmlFor="task-description">
                    Deskripsi <span className="field-optional">(opsional)</span>
                  </label>
                  <textarea
                    className="textarea"
                    id="task-description"
                    name="description"
                    maxLength={2000}
                    placeholder="Tambahkan detail singkat tugas..."
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    disabled={submitting}
                  />
                </div>
                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="task-status">Status</label>
                    {statusSelect}
                  </div>
                  <div className="field">
                    <label htmlFor="task-priority">Prioritas</label>
                    {prioritySelect}
                  </div>
                  <div className="field">
                    <label htmlFor="task-due-date">Tanggal target</label>
                    {dueInput}
                  </div>
                </div>
                {error && (
                  <p className="field-error" role="alert">
                    {error}
                  </p>
                )}
              </div>
              <footer className="modal-foot">
                <button type="button" className="btn-secondary" onClick={onClose} disabled={submitting}>
                  Batal
                </button>
                <button type="submit" className="btn-primary" disabled={offline || submitting}>
                  {submitting ? 'Menyimpan...' : 'Simpan Tugas'}
                </button>
              </footer>
            </form>
          </Dialog.Content>
        )}
      </Dialog.Portal>
    </Dialog.Root>
  );
}
