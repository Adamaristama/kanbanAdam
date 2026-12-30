import { useRef, useState, type FormEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ApiError } from '../lib/api';
import { useIsMobile } from '../hooks/useIsMobile';
import {
  PRIORITY_LABEL,
  PRIORITY_ORDER,
  STATUS_LABEL,
  STATUS_ORDER,
  type Label,
  type TaskInput,
  type TaskPriority,
  type TaskStatus,
} from '../lib/types';
import { CheckIcon, CloseIcon, PlusIcon } from './Icons';

interface TaskFormDialogProps {
  open: boolean;
  defaultStatus: TaskStatus;
  workspaceName?: string;
  labels?: Label[];
  offline: boolean;
  onClose: () => void;
  onSubmit: (input: TaskInput) => Promise<void>;
}

export function TaskFormDialog({
  open,
  defaultStatus,
  workspaceName,
  labels = [],
  offline,
  onClose,
  onSubmit,
}: TaskFormDialogProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<TaskStatus>(defaultStatus);
  const [priority, setPriority] = useState<TaskPriority>('sedang');
  const [startDate, setStartDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [labelIds, setLabelIds] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const isMobile = useIsMobile();
  const titleInputRef = useRef<HTMLInputElement>(null);

  function focusTitleInput(event: Event) {
    event.preventDefault();
    titleInputRef.current?.focus();
  }

  function toggleLabel(id: number) {
    setLabelIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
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
    if (description.length > 10000) {
      setError('Deskripsi maksimal 10.000 karakter.');
      return;
    }
    if (startDate && dueDate && startDate > dueDate) {
      setError('Tanggal mulai tidak boleh lebih besar dari tanggal target.');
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
        start_date: startDate ? startDate : null,
        due_date: dueDate ? dueDate : null,
        label_ids: labelIds,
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

  const startInput = (
    <input
      className="input"
      id={isMobile ? 'sheet-task-start' : 'task-start-date'}
      name="start_date"
      type="date"
      value={startDate}
      onChange={(event) => setStartDate(event.target.value)}
      disabled={submitting}
    />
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

  const labelPicker = labels.length > 0 ? (
    <div className="label-picker" role="group" aria-label="Pilih label">
      {labels.map((label) => {
        const active = labelIds.includes(label.id);
        return (
          <button
            key={label.id}
            type="button"
            className="label-pick-chip label-badge"
            data-color={label.color_token}
            aria-pressed={active}
            onClick={() => toggleLabel(label.id)}
            disabled={submitting}
          >
            {label.name}
          </button>
        );
      })}
    </div>
  ) : null;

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
              <Dialog.Title className="sheet-title">Tambah Tugas</Dialog.Title>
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
              Formulir tambah tugas dengan judul, deskripsi, status, prioritas, tanggal mulai, tanggal target, dan label.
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
                  maxLength={10000}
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
                    <label htmlFor="sheet-task-start">Tanggal Mulai</label>
                    {startInput}
                  </div>
                  <div className="sheet-prop">
                    <label htmlFor="sheet-task-due">Tanggal Target</label>
                    {dueInput}
                  </div>
                </div>
                {labelPicker}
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
                  <Dialog.Title className="modal-title">Tambah Tugas</Dialog.Title>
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
              Formulir tambah tugas dengan judul, deskripsi, status, prioritas, tanggal mulai, tanggal target, dan label.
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
                    maxLength={10000}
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
                    <label htmlFor="task-start-date">Tanggal mulai</label>
                    {startInput}
                  </div>
                  <div className="field">
                    <label htmlFor="task-due-date">Tanggal target</label>
                    {dueInput}
                  </div>
                </div>
                {labels.length > 0 && (
                  <div className="field">
                    <span className="field-label">Label</span>
                    {labelPicker}
                  </div>
                )}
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
