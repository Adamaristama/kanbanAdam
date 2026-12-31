import { useRef, useState, type FormEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useQuery } from '@tanstack/react-query';
import { ApiError, listCardTemplates } from '../lib/api';
import { useIsMobile } from '../hooks/useIsMobile';
import {
  PRIORITY_LABEL,
  PRIORITY_ORDER,
  type CardTemplate,
  type Column,
  type Label,
  type TaskInput,
  type TaskPriority,
} from '../lib/types';
import { CheckIcon, CloseIcon, PlusIcon } from './Icons';

interface TaskFormDialogProps {
  open: boolean;
  defaultColumnId: number;
  columns: Column[];
  workspaceName?: string;
  labels?: Label[];
  offline: boolean;
  initialTemplate?: CardTemplate | null;
  defaultDueDate?: string;
  onClose: () => void;
  onSubmit: (input: TaskInput) => Promise<void>;
}

const TASK_TITLE_MAX = 160;
const CHECKLIST_ITEM_MAX = 200;
const CHECKLIST_MAX = 50;

function truncatedTemplateTitle(template: CardTemplate): { title: string; truncated: boolean } {
  if (template.default_title.length <= TASK_TITLE_MAX) {
    return { title: template.default_title, truncated: false };
  }
  return { title: template.default_title.slice(0, TASK_TITLE_MAX), truncated: true };
}

export function TaskFormDialog({
  open,
  defaultColumnId,
  columns,
  workspaceName,
  labels = [],
  offline,
  initialTemplate = null,
  defaultDueDate = '',
  onClose,
  onSubmit,
}: TaskFormDialogProps) {
  const initialTitle = initialTemplate ? truncatedTemplateTitle(initialTemplate) : null;
  const [title, setTitle] = useState(initialTitle?.title ?? '');
  const [description, setDescription] = useState(initialTemplate?.description ?? '');
  const [columnId, setColumnId] = useState(defaultColumnId);
  const [priority, setPriority] = useState<TaskPriority>(initialTemplate?.priority ?? 'sedang');
  const [startDate, setStartDate] = useState('');
  const [dueDate, setDueDate] = useState(defaultDueDate);
  const [labelIds, setLabelIds] = useState<number[]>([]);
  const [checklist, setChecklist] = useState<string[]>(() =>
    initialTemplate ? [...initialTemplate.checklist_items] : []
  );
  const [templateId, setTemplateId] = useState(initialTemplate ? String(initialTemplate.id) : '');
  const [templateNotice, setTemplateNotice] = useState<string | null>(
    initialTitle?.truncated
      ? 'Judul default template dipotong menjadi 160 karakter karena batas judul tugas.'
      : null
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const isMobile = useIsMobile();
  const titleInputRef = useRef<HTMLInputElement>(null);
  const templatesQuery = useQuery({
    queryKey: ['card-templates'],
    queryFn: listCardTemplates,
    enabled: open,
  });
  const templates = templatesQuery.data ?? [];

  function focusTitleInput(event: Event) {
    event.preventDefault();
    titleInputRef.current?.focus();
  }

  function applyTemplate(template: CardTemplate | null) {
    if (!template) {
      setTemplateId('');
      setTemplateNotice(null);
      return;
    }
    const nextTitle = truncatedTemplateTitle(template);
    setTemplateId(String(template.id));
    setTitle(nextTitle.title);
    setDescription(template.description);
    setPriority(template.priority);
    setChecklist([...template.checklist_items]);
    setTemplateNotice(
      nextTitle.truncated
        ? 'Judul default template dipotong menjadi 160 karakter karena batas judul tugas.'
        : null
    );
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
    const checklistItems = checklist.map((item) => item.trim()).filter((item) => item.length > 0);
    if (checklistItems.length > CHECKLIST_MAX) {
      setError('Checklist awal maksimal 50 item.');
      return;
    }
    if (checklistItems.some((item) => item.length > CHECKLIST_ITEM_MAX)) {
      setError('Item checklist maksimal 200 karakter.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onSubmit({
        title: trimmed,
        description,
        column_id: columnId,
        priority,
        start_date: startDate ? startDate : null,
        due_date: dueDate ? dueDate : null,
        label_ids: labelIds,
        ...(checklistItems.length > 0 ? { checklist_items: checklistItems } : {}),
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal menyimpan tugas. Coba lagi.');
    } finally {
      setSubmitting(false);
    }
  }

  const columnSelect = (
    <select
      className="select"
      id={isMobile ? 'sheet-task-column' : 'task-column'}
      name="column_id"
      value={columnId}
      onChange={(event) => setColumnId(Number(event.target.value))}
      disabled={submitting}
    >
      {columns.map((column) => (
        <option key={column.id} value={column.id}>
          {column.name}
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

  const templateShortcut = (
    <div className="template-shortcut-bar">
      <label className="template-shortcut-label" htmlFor={isMobile ? 'sheet-template-select' : 'modal-template-select'}>
        Pakai Template
      </label>
      <select
        className="select template-shortcut-select"
        id={isMobile ? 'sheet-template-select' : 'modal-template-select'}
        aria-label="Pakai Template Kartu"
        value={templateId}
        onChange={(event) => {
          const selected = templates.find((template) => String(template.id) === event.target.value) ?? null;
          applyTemplate(selected);
        }}
        disabled={submitting || offline}
      >
        <option value="">Pilih template kartu...</option>
        {templates.map((template) => (
          <option key={template.id} value={template.id}>
            {template.name}
          </option>
        ))}
      </select>
    </div>
  );

  const templateNoticeNode = templateNotice ? (
    <p className="template-preview" role="status">
      {templateNotice}
    </p>
  ) : null;

  const checklistEditor = checklist.length > 0 ? (
    <div className="template-checklist-editor">
      <span className="field-label">Checklist Awal</span>
      <div className="template-checklist-rows">
        {checklist.map((item, index) => (
          <div className="template-checklist-row" key={index}>
            <input
              className="input"
              type="text"
              maxLength={CHECKLIST_ITEM_MAX}
              aria-label={`Item checklist ${index + 1}`}
              value={item}
              onChange={(event) =>
                setChecklist((current) =>
                  current.map((entry, entryIndex) => (entryIndex === index ? event.target.value : entry))
                )
              }
              disabled={submitting}
            />
            <button
              type="button"
              className="btn-mini danger"
              aria-label={`Hapus item checklist ${index + 1}`}
              onClick={() => setChecklist((current) => current.filter((_, entryIndex) => entryIndex !== index))}
              disabled={submitting}
            >
              Hapus
            </button>
          </div>
        ))}
      </div>
      {checklist.length < CHECKLIST_MAX && (
        <button
          type="button"
          className="btn-mini"
          onClick={() => setChecklist((current) => [...current, ''])}
          disabled={submitting}
        >
          + Tambah Item Checklist
        </button>
      )}
    </div>
  ) : null;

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
              Formulir tambah tugas dengan judul, deskripsi, kolom, prioritas, tanggal mulai, tanggal target, dan label.
            </Dialog.Description>
            <form id="sheet-task-form" onSubmit={handleSubmit} noValidate>
              <div className="sheet-body">
                {templateShortcut}
                {templateNoticeNode}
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
                    <label htmlFor="sheet-task-column">Kolom</label>
                    {columnSelect}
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
                {checklistEditor}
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
              Formulir tambah tugas dengan judul, deskripsi, kolom, prioritas, tanggal mulai, tanggal target, dan label.
            </Dialog.Description>
            <form id="modal-task-form" onSubmit={handleSubmit} noValidate>
              <div className="modal-body">
                {templateShortcut}
                {templateNoticeNode}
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
                    <label htmlFor="task-column">Kolom</label>
                    {columnSelect}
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
                {checklistEditor && <div className="field">{checklistEditor}</div>}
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
