import { useEffect, useRef, useState, type FormEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Clock } from 'lucide-react';
import {
  ApiError,
  archiveTask,
  createActivity,
  createAttachment,
  createChecklistItem,
  deleteActivity,
  deleteAttachment,
  deleteChecklistItem,
  getTask,
  patchTaskCustomFields,
  restoreTask,
  updateChecklistItem,
  updateTask,
} from '../lib/api';
import { dueBadge, formatDateTimeWIB } from '../lib/date';
import { isValidAngka } from '../lib/customFields';
import {
  CUSTOM_FIELD_TYPE_LABEL,
  PRIORITY_LABEL,
  PRIORITY_ORDER,
  type Attachment,
  type Column,
  type CustomField,
  type Label,
  type Task,
  type TaskPriority,
} from '../lib/types';
import { useIsMobile } from '../hooks/useIsMobile';
import { ArchiveIcon, CloseIcon, LinkIcon, RestoreIcon, TrashIcon } from './Icons';

interface TaskDetailPanelProps {
  taskId: number | null;
  workspaceName: string;
  columns: Column[];
  labels: Label[];
  customFields?: CustomField[];
  offline: boolean;
  onClose: () => void;
  onNotFound: () => void;
  onRequestDelete: (task: Task) => void;
  onOpenLabels: () => void;
  onOpenCustomFields?: () => void;
}

function attachmentLabel(attachment: Attachment): string {
  if (attachment.title.trim()) return attachment.title;
  try {
    return new URL(attachment.url).host;
  } catch {
    return attachment.url;
  }
}

export function validateAttachmentUrl(raw: string): string | null {
  const value = raw.trim();
  if (/\s/.test(value)) return 'URL harus diawali http:// atau https://.';
  if (!/^https?:\/\//i.test(value)) return 'URL harus diawali http:// atau https://.';
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'URL harus diawali http:// atau https://.';
    }
  } catch {
    return 'URL harus diawali http:// atau https://.';
  }
  return null;
}

export function TaskDetailPanel({
  taskId,
  workspaceName,
  columns,
  labels,
  customFields = [],
  offline,
  onClose,
  onNotFound,
  onRequestDelete,
  onOpenLabels,
  onOpenCustomFields,
}: TaskDetailPanelProps) {
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const detailQuery = useQuery({
    queryKey: ['task', taskId],
    queryFn: () => getTask(taskId ?? 0),
    enabled: taskId !== null,
  });
  const item = detailQuery.data?.item ?? null;

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startDate, setStartDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [checklistTitle, setChecklistTitle] = useState('');
  const [editingItemId, setEditingItemId] = useState<number | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [attachmentTitle, setAttachmentTitle] = useState('');
  const [attachmentUrl, setAttachmentUrl] = useState('');
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [commentBody, setCommentBody] = useState('');
  const [dateError, setDateError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [cfDrafts, setCfDrafts] = useState<Record<number, string>>({});
  const [cfErrors, setCfErrors] = useState<Record<number, string>>({});
  const notFoundRef = useRef<number | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!item) return;
    setTitle(item.title);
    setDescription(item.description);
    setStartDate(item.start_date ?? '');
    setDueDate(item.due_date ?? '');
    setDateError(null);
    setError(null);
    setEditingItemId(null);
    setAttachmentError(null);
    const drafts: Record<number, string> = {};
    for (const field of customFields) {
      const saved = item.custom_field_values.find((value) => value.field_id === field.id);
      drafts[field.id] = saved?.value ?? '';
    }
    setCfDrafts(drafts);
    setCfErrors({});
  }, [item?.id, item?.title, item?.description, item?.start_date, item?.due_date, customFields]);

  useEffect(() => {
    const err = detailQuery.error;
    if (!(err instanceof ApiError) || err.status !== 404 || taskId === null) return;
    if (notFoundRef.current === taskId) return;
    notFoundRef.current = taskId;
    onNotFound();
  }, [detailQuery.error, taskId, onNotFound]);

  async function invalidateAll() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['task', taskId] }),
      queryClient.invalidateQueries({ queryKey: ['tasks'] }),
      queryClient.invalidateQueries({ queryKey: ['columns'] }),
      queryClient.invalidateQueries({ queryKey: ['workspaces'] }),
    ]);
  }

  async function run(key: string, action: () => Promise<unknown>): Promise<boolean> {
    setPending(key);
    setError(null);
    try {
      await action();
      await invalidateAll();
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal menyimpan perubahan. Coba lagi.');
      return false;
    } finally {
      setPending(null);
    }
  }

  async function handleTitleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item) return;
    const trimmed = title.trim();
    if (!trimmed) {
      setError('Judul tugas wajib diisi.');
      return;
    }
    if (trimmed.length > 160) {
      setError('Judul tugas maksimal 160 karakter.');
      return;
    }
    if (trimmed === item.title) return;
    await run('title', () => updateTask(item.id, { title: trimmed }));
  }

  async function handleDescriptionSave() {
    if (!item) return;
    if (description.length > 10000) {
      setError('Deskripsi maksimal 10.000 karakter.');
      return;
    }
    if (description === item.description) return;
    await run('description', () => updateTask(item.id, { description }));
  }

  async function patchMeta(patch: Record<string, unknown>, key: string) {
    if (!item) return;
    await run(key, () => updateTask(item.id, patch));
  }

  function revertDates() {
    if (!item) return;
    setStartDate(item.start_date ?? '');
    setDueDate(item.due_date ?? '');
  }

  function handleStartDateChange(value: string) {
    setStartDate(value);
    if (value && dueDate && value > dueDate) {
      setDateError('Tanggal mulai tidak boleh lebih besar dari tanggal target.');
      return;
    }
    setDateError(null);
    if (item && value && (value !== (item.start_date ?? '') || dueDate !== (item.due_date ?? ''))) {
      void run('start_date', () =>
        updateTask(item.id, { start_date: value, due_date: dueDate || null })
      ).then((ok) => {
        if (!ok) revertDates();
      });
    }
  }

  function handleDueDateChange(value: string) {
    setDueDate(value);
    if (startDate && value && startDate > value) {
      setDateError('Tanggal mulai tidak boleh lebih besar dari tanggal target.');
      return;
    }
    setDateError(null);
    if (item && value && (value !== (item.due_date ?? '') || startDate !== (item.start_date ?? ''))) {
      void run('due_date', () =>
        updateTask(item.id, { start_date: startDate || null, due_date: value })
      ).then((ok) => {
        if (!ok) revertDates();
      });
    }
  }

  function handleStartDateBlur() {
    if (!item || startDate !== '' || item.start_date === null) return;
    void run('start_date', () =>
      updateTask(item.id, { start_date: null, due_date: dueDate || null })
    ).then((ok) => {
      if (!ok) revertDates();
    });
  }

  function handleDueDateBlur() {
    if (!item || dueDate !== '' || item.due_date === null) return;
    void run('due_date', () =>
      updateTask(item.id, { start_date: startDate || null, due_date: null })
    ).then((ok) => {
      if (!ok) revertDates();
    });
  }

  async function handleAddChecklist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item) return;
    const trimmed = checklistTitle.trim();
    if (!trimmed) {
      setError('Item checklist wajib diisi.');
      return;
    }
    if (trimmed.length > 200) {
      setError('Item checklist maksimal 200 karakter.');
      return;
    }
    const ok = await run('checklist-add', () => createChecklistItem(item.id, trimmed));
    if (ok) setChecklistTitle('');
  }

  async function handleAddAttachment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item) return;
    const trimmedTitle = attachmentTitle.trim();
    const trimmedUrl = attachmentUrl.trim();
    if (trimmedTitle.length > 160) {
      setAttachmentError('Judul lampiran maksimal 160 karakter.');
      return;
    }
    const urlError = validateAttachmentUrl(trimmedUrl);
    if (urlError) {
      setAttachmentError(urlError);
      return;
    }
    setAttachmentError(null);
    const ok = await run('attachment-add', () =>
      createAttachment(item.id, { title: trimmedTitle, url: trimmedUrl })
    );
    if (ok) {
      setAttachmentTitle('');
      setAttachmentUrl('');
    }
  }

  async function handleAddComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item) return;
    const trimmed = commentBody.trim();
    if (!trimmed) {
      setError('Komentar wajib diisi.');
      return;
    }
    if (trimmed.length > 2000) {
      setError('Komentar maksimal 2.000 karakter.');
      return;
    }
    const ok = await run('comment-add', () => createActivity(item.id, trimmed));
    if (ok) setCommentBody('');
  }

  async function handleArchiveOrRestore() {
    if (!item) return;
    const archived = item.archived_at !== null;
    const ok = await run('archive', () => (archived ? restoreTask(item.id) : archiveTask(item.id)));
    if (ok) onClose();
  }

  function savedCfValue(field: CustomField): string {
    if (!item) return '';
    return item.custom_field_values.find((value) => value.field_id === field.id)?.value ?? '';
  }

  function cfValue(field: CustomField): string {
    return cfDrafts[field.id] ?? savedCfValue(field);
  }

  async function saveCustomField(field: CustomField, overrideValue?: string) {
    if (!item) return;
    const key = `cf-${field.id}`;
    const raw = overrideValue ?? cfDrafts[field.id] ?? savedCfValue(field);
    if (field.field_type === 'angka') {
      const trimmed = raw.trim();
      if (trimmed !== '' && !isValidAngka(trimmed)) {
        setCfErrors((prev) => ({ ...prev, [field.id]: 'Masukkan angka yang valid.' }));
        return;
      }
    }
    if (field.field_type === 'teks' && raw.trim().length > 500) {
      setCfErrors((prev) => ({ ...prev, [field.id]: 'Nilai teks maksimal 500 karakter.' }));
      return;
    }
    setCfErrors((prev) => ({ ...prev, [field.id]: '' }));
    const value: string | boolean | null =
      field.field_type === 'checkbox' ? raw === 'true' : raw.trim() === '' ? null : raw;
    const ok = await run(key, () => patchTaskCustomFields(item.id, [{ field_id: field.id, value }]));
    if (!ok) {
      setCfDrafts((prev) => ({ ...prev, [field.id]: savedCfValue(field) }));
    }
  }

  function handleCfChange(field: CustomField, value: string) {
    setCfDrafts((prev) => ({ ...prev, [field.id]: value }));
    if (field.field_type === 'angka') {
      const trimmed = value.trim();
      if (trimmed !== '' && !isValidAngka(trimmed)) {
        setCfErrors((prev) => ({ ...prev, [field.id]: 'Masukkan angka yang valid.' }));
      } else {
        setCfErrors((prev) => ({ ...prev, [field.id]: '' }));
      }
    }
  }

  function handleCfBlur(field: CustomField) {
    if (cfErrors[field.id]) return;
    if (cfDrafts[field.id] === undefined) return;
    if (cfDrafts[field.id] === savedCfValue(field)) return;
    void saveCustomField(field);
  }

  const activeLabelIds = new Set(item?.labels.map((label) => label.id) ?? []);
  const checklist = item?.checklist ?? [];
  const doneCount = checklist.filter((entry) => entry.is_done).length;
  const totalCount = checklist.length;
  const progressPercent = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const badge = item
    ? dueBadge({
        due_date: dueDate || null,
        column_is_done: item.column_is_done,
        archived_at: item.archived_at,
      })
    : null;
  const titleDirty = item ? title.trim() !== item.title.trim() : false;

  const header = (
    <header className="detail-head">
      <div className="detail-head-main">
        <Dialog.Title className="detail-breadcrumb detail-crumb">
          {workspaceName}
          {item ? ` · ${item.column_name}${item.archived_at ? ' · Diarsipkan' : ''}` : ''}
        </Dialog.Title>
        <Dialog.Description className="sr-only">
          Panel detail kartu tugas dengan deskripsi, checklist, lampiran, komentar, metadata, label, dan aksi arsip.
        </Dialog.Description>
        {item && (
          <form className="detail-title-form" onSubmit={handleTitleSubmit} noValidate>
            <label className="sr-only" htmlFor="detail-title">
              Judul tugas
            </label>
            <input
              id="detail-title"
              className="detail-title-input"
              type="text"
              maxLength={160}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              disabled={offline || pending !== null}
            />
            {titleDirty && (
              <button
                type="submit"
                className="btn-secondary btn-sm"
                disabled={offline || pending !== null}
              >
                Simpan Judul
              </button>
            )}
          </form>
        )}
      </div>
      <Dialog.Close asChild>
        <button
          ref={closeButtonRef}
          type="button"
          className="modal-close"
          aria-label="Tutup detail kartu"
          disabled={pending !== null}
        >
          <CloseIcon size={17} />
        </button>
      </Dialog.Close>
    </header>
  );

  const dangerZone = item ? (
    <div
      className={`detail-danger-zone ${isMobile ? 'detail-danger-mobile' : 'detail-danger-desktop'}`}
      aria-label="Aksi tugas"
    >
      <p className="detail-section-title">Aksi</p>
      <div className="detail-actions-row">
        {item.archived_at ? (
          <button
            type="button"
            className="btn-restore"
            onClick={() => void handleArchiveOrRestore()}
            disabled={offline || pending !== null}
          >
            <RestoreIcon size={14} />
            <span>{pending === 'archive' ? 'Memulihkan...' : 'Pulihkan'}</span>
          </button>
        ) : (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void handleArchiveOrRestore()}
            disabled={offline || pending !== null}
          >
            <ArchiveIcon size={15} />
            <span>{pending === 'archive' ? 'Mengarsipkan...' : 'Arsipkan'}</span>
          </button>
        )}
        <button
          type="button"
          className="btn-danger-outline"
          onClick={() => onRequestDelete(item)}
          disabled={offline || pending !== null}
        >
          <TrashIcon size={14} />
          <span>Hapus Permanen</span>
        </button>
      </div>
    </div>
  ) : null;

  const body = !item ? (
    detailQuery.isError ? (
      <div className="detail-body detail-loading">
        <div className="banner banner-danger" role="alert">
          <AlertTriangle size={16} strokeWidth={1.9} aria-hidden="true" />
          <p>{detailQuery.error instanceof ApiError ? detailQuery.error.message : 'Gagal memuat detail tugas.'}</p>
          <button type="button" className="btn-secondary" onClick={() => detailQuery.refetch()}>
            Coba Lagi
          </button>
        </div>
      </div>
    ) : (
      <div className="detail-body detail-loading" aria-busy="true" role="status">
        <div className="skeleton-line" />
        <div className="skeleton-line" />
        <div className="skeleton-line short" />
      </div>
    )
  ) : (
    <div className="detail-body">
      <div className="detail-main">
        {error && (
          <div className="banner banner-danger" role="alert">
            <AlertTriangle size={16} strokeWidth={1.9} aria-hidden="true" />
            <p>{error}</p>
          </div>
        )}

        <section className="detail-section">
          <div className="detail-section-head">
            <h3 className="detail-section-title">Deskripsi</h3>
          </div>
          <label className="sr-only" htmlFor="detail-description">
            Deskripsi
          </label>
          <textarea
            id="detail-description"
            className="detail-desc-input detail-description"
            maxLength={10000}
            rows={5}
            placeholder="Tambah deskripsi..."
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            disabled={offline || pending !== null}
          />
          <div className="detail-desc-actions">
            <span className="char-counter tabular-nums">{description.length} / 10.000</span>
            <button
              type="button"
              className="btn-primary btn-inline"
              onClick={() => void handleDescriptionSave()}
              disabled={offline || pending !== null || description === item.description}
            >
              Simpan Deskripsi
            </button>
          </div>
        </section>

        <section className="detail-section" aria-label="Custom Field">
          <div className="detail-section-head">
            <h3 className="detail-section-title">Custom Field</h3>
            <span className="char-counter">{workspaceName}</span>
          </div>
          {customFields.length === 0 ? (
            <div className="detail-cf-empty">
              <span>Belum ada custom field.</span>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={onOpenCustomFields}
                disabled={!onOpenCustomFields}
              >
                Atur Custom Field
              </button>
            </div>
          ) : (
            <div className="detail-cf-grid">
              {customFields.map((field) => {
                const inputId = `detail-cf-${field.id}`;
                const current = cfValue(field);
                const fieldError = cfErrors[field.id] ?? '';
                const disabled = offline || pending !== null;
                return (
                  <div key={field.id} className="detail-cf-field" data-custom-field-input={field.id}>
                    <label className="detail-cf-label" htmlFor={inputId}>
                      <span>{field.name}</span>
                      <span className="cf-type-badge">{CUSTOM_FIELD_TYPE_LABEL[field.field_type]}</span>
                    </label>
                    {field.field_type === 'teks' && (
                      <input
                        id={inputId}
                        className="input"
                        type="text"
                        maxLength={500}
                        aria-label={field.name}
                        value={current}
                        disabled={disabled}
                        onChange={(event) => handleCfChange(field, event.target.value)}
                        onBlur={() => handleCfBlur(field)}
                      />
                    )}
                    {field.field_type === 'angka' && (
                      <div className="cf-input-prefix-wrap">
                        {field.prefix && <span className="cf-prefix">{field.prefix}</span>}
                        <input
                          id={inputId}
                          className="input tabular-nums"
                          type="text"
                          inputMode="decimal"
                          aria-label={field.name}
                          aria-invalid={fieldError ? true : undefined}
                          value={current}
                          disabled={disabled}
                          onChange={(event) => handleCfChange(field, event.target.value)}
                          onBlur={() => handleCfBlur(field)}
                        />
                      </div>
                    )}
                    {field.field_type === 'tanggal' && (
                      <input
                        id={inputId}
                        className="input"
                        type="date"
                        aria-label={field.name}
                        value={current}
                        disabled={disabled}
                        onChange={(event) => {
                          setCfDrafts((prev) => ({ ...prev, [field.id]: event.target.value }));
                          void saveCustomField(field, event.target.value);
                        }}
                      />
                    )}
                    {field.field_type === 'pilihan' && (
                      <select
                        id={inputId}
                        className="select"
                        aria-label={field.name}
                        value={current}
                        disabled={disabled}
                        onChange={(event) => {
                          setCfDrafts((prev) => ({ ...prev, [field.id]: event.target.value }));
                          void saveCustomField(field, event.target.value);
                        }}
                      >
                        <option value="">Pilih...</option>
                        {field.options.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </select>
                    )}
                    {field.field_type === 'checkbox' && (
                      <label className="detail-cf-check" htmlFor={inputId}>
                        <input
                          id={inputId}
                          type="checkbox"
                          checked={current === 'true'}
                          disabled={disabled}
                          onChange={(event) => {
                            const next = event.target.checked ? 'true' : '';
                            setCfDrafts((prev) => ({ ...prev, [field.id]: next }));
                            void saveCustomField(field, next);
                          }}
                        />
                        <span>{field.name}</span>
                      </label>
                    )}
                    {fieldError && (
                      <p className="inline-error" role="alert">
                        {fieldError}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="detail-section" aria-label="Checklist">
          <div className="detail-section-head">
            <h3 className="detail-section-title">Checklist</h3>
            {totalCount > 0 && (
              <span className={`char-counter checklist-progress-count tabular-nums${doneCount === totalCount ? ' is-done' : ''}`}>
                {doneCount}/{totalCount}
              </span>
            )}
          </div>
          {totalCount > 0 && (
            <div
              className="checklist-progress-track"
              role="progressbar"
              aria-label="Progress checklist"
              aria-valuemin={0}
              aria-valuemax={totalCount}
              aria-valuenow={doneCount}
            >
              <span
                className={`checklist-progress-fill${doneCount === totalCount ? ' complete' : ''}`}
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          )}
          {totalCount === 0 ? (
            <p className="detail-empty">Belum ada item checklist.</p>
          ) : (
            <ul className="checklist-list">
              {checklist.map((entry) => (
                <li key={entry.id} className={`checklist-item${entry.is_done ? ' is-done' : ''}`}>
                  <input
                    type="checkbox"
                    aria-label={`Tandai ${entry.title}`}
                    checked={entry.is_done}
                    disabled={offline || pending !== null}
                    onChange={() =>
                      void run(`checklist-toggle-${entry.id}`, () =>
                        updateChecklistItem(item.id, entry.id, { is_done: !entry.is_done })
                      )
                    }
                  />
                  {editingItemId === entry.id ? (
                    <div className="checklist-edit">
                      <label className="sr-only" htmlFor={`checklist-edit-${entry.id}`}>
                        Ubah item checklist
                      </label>
                      <input
                        id={`checklist-edit-${entry.id}`}
                        className="input"
                        type="text"
                        maxLength={200}
                        value={editingTitle}
                        onChange={(event) => setEditingTitle(event.target.value)}
                        disabled={offline || pending !== null}
                      />
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        disabled={offline || pending !== null}
                        onClick={() => {
                          const trimmed = editingTitle.trim();
                          if (!trimmed) {
                            setError('Item checklist wajib diisi.');
                            return;
                          }
                          void run(`checklist-edit-${entry.id}`, () =>
                            updateChecklistItem(item.id, entry.id, { title: trimmed })
                          ).then((ok) => {
                            if (ok) setEditingItemId(null);
                          });
                        }}
                      >
                        Simpan
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => setEditingItemId(null)}
                        disabled={pending !== null}
                      >
                        Batal
                      </button>
                    </div>
                  ) : (
                    <>
                      <span className={`checklist-text checklist-label${entry.is_done ? ' is-done' : ''}`}>{entry.title}</span>
                      <div className="checklist-actions">
                        <button
                          type="button"
                          className="text-btn"
                          aria-label={`Ubah item ${entry.title}`}
                          disabled={offline || pending !== null}
                          onClick={() => {
                            setEditingItemId(entry.id);
                            setEditingTitle(entry.title);
                          }}
                        >
                          Ubah
                        </button>
                        <button
                          type="button"
                          className="text-btn danger"
                          aria-label={`Hapus item ${entry.title}`}
                          disabled={offline || pending !== null}
                          onClick={() =>
                            void run(`checklist-delete-${entry.id}`, () => deleteChecklistItem(item.id, entry.id))
                          }
                        >
                          <TrashIcon size={13} />
                        </button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          <form className="inline-add-form checklist-add-form" onSubmit={handleAddChecklist} noValidate>
            <label className="sr-only" htmlFor="checklist-new">
              Item checklist baru
            </label>
            <input
              id="checklist-new"
              className="input"
              type="text"
              maxLength={200}
              placeholder="Tambah item checklist"
              value={checklistTitle}
              onChange={(event) => setChecklistTitle(event.target.value)}
              disabled={offline || pending !== null}
            />
            <button type="submit" className="btn-secondary" disabled={offline || pending !== null}>
              Tambah
            </button>
          </form>
        </section>

        <section className="detail-section" aria-label="Lampiran Link">
          <div className="detail-section-head">
            <h3 className="detail-section-title">Lampiran Link</h3>
          </div>
          {item.attachments.length === 0 ? (
            <p className="detail-empty">Belum ada lampiran link.</p>
          ) : (
            <ul className="attachment-list">
              {item.attachments.map((attachment) => (
                <li key={attachment.id} className="attachment-item">
                  <LinkIcon size={14} />
                  <div className="attachment-main">
                    {validateAttachmentUrl(attachment.url) === null ? (
                      <a
                        className="attachment-link-title"
                        href={attachment.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {attachmentLabel(attachment)}
                      </a>
                    ) : (
                      <span className="attachment-link-title">{attachmentLabel(attachment)}</span>
                    )}
                    <span className="attachment-link-url">{attachment.url}</span>
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Hapus lampiran ${attachmentLabel(attachment)}`}
                    disabled={offline || pending !== null}
                    onClick={() =>
                      void run(`attachment-delete-${attachment.id}`, () => deleteAttachment(item.id, attachment.id))
                    }
                  >
                    <TrashIcon size={13} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form className="attachment-form attachment-add-form" onSubmit={handleAddAttachment} noValidate>
            <label className="sr-only" htmlFor="attachment-title">
              Judul link (opsional)
            </label>
            <input
              id="attachment-title"
              className="input"
              type="text"
              maxLength={160}
              placeholder="Judul link (opsional)"
              value={attachmentTitle}
              onChange={(event) => setAttachmentTitle(event.target.value)}
              disabled={offline || pending !== null}
            />
            <label className="sr-only" htmlFor="attachment-url">
              URL link
            </label>
            <input
              id="attachment-url"
              className="input"
              type="url"
              maxLength={2048}
              placeholder="https://contoh.id/dokumen"
              value={attachmentUrl}
              onChange={(event) => setAttachmentUrl(event.target.value)}
              disabled={offline || pending !== null}
            />
            <button type="submit" className="btn-secondary" disabled={offline || pending !== null}>
              Tambah Lampiran
            </button>
          </form>
          {attachmentError && (
            <p className="inline-error" role="alert">
              {attachmentError}
            </p>
          )}
        </section>

        <section className="detail-section" aria-label="Komentar & Aktivitas">
          <div className="detail-section-head">
            <h3 className="detail-section-title">Komentar &amp; Aktivitas</h3>
          </div>
          <form className="comment-form" onSubmit={handleAddComment} noValidate>
            <label className="sr-only" htmlFor="comment-new">
              Komentar baru
            </label>
            <textarea
              id="comment-new"
              className="textarea"
              rows={2}
              maxLength={2000}
              placeholder="Tulis komentar..."
              value={commentBody}
              onChange={(event) => setCommentBody(event.target.value)}
              disabled={offline || pending !== null}
            />
            <div className="comment-form-actions">
              <span className="char-counter tabular-nums">{commentBody.length} / 2.000</span>
              <button type="submit" className="btn-primary btn-inline" disabled={offline || pending !== null}>
                Kirim Komentar
              </button>
            </div>
          </form>
          {item.activities.length === 0 ? (
            <p className="detail-empty">Belum ada komentar atau aktivitas.</p>
          ) : (
            <ul className="activity-list activity-feed">
              {item.activities.map((activity) =>
                activity.kind === 'system' ? (
                  <li key={activity.id} className="activity-item activity-system">
                    <span className="activity-body">{activity.body}</span>
                    <span className="activity-time tabular-nums">{formatDateTimeWIB(activity.created_at)}</span>
                  </li>
                ) : (
                  <li key={activity.id} className="activity-item activity-comment">
                    <div className="activity-comment-head">
                      <span className="activity-time tabular-nums">{formatDateTimeWIB(activity.created_at)}</span>
                      <button
                        type="button"
                        className="icon-btn activity-del"
                        aria-label="Hapus komentar"
                        disabled={offline || pending !== null}
                        onClick={() =>
                          void run(`activity-delete-${activity.id}`, () => deleteActivity(item.id, activity.id))
                        }
                      >
                        <TrashIcon size={13} />
                      </button>
                    </div>
                    <div className="activity-comment-body">{activity.body}</div>
                  </li>
                )
              )}
            </ul>
          )}
        </section>

        {isMobile && dangerZone}
      </div>

      <aside className="detail-sidebar" aria-label="Metadata dan label">
        <div className="field">
          <label htmlFor="detail-column">Kolom</label>
          <select
            id="detail-column"
            className="select"
            value={item.column_id}
            disabled={offline || pending !== null}
            onChange={(event) =>
              void patchMeta({ column_id: Number(event.target.value) }, 'column_id')
            }
          >
            {columns.map((column) => (
              <option key={column.id} value={column.id}>
                {column.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="detail-priority">Prioritas</label>
          <select
            id="detail-priority"
            className="select"
            value={item.priority}
            disabled={offline || pending !== null}
            onChange={(event) =>
              void patchMeta({ priority: event.target.value as TaskPriority }, 'priority')
            }
          >
            {PRIORITY_ORDER.map((value) => (
              <option key={value} value={value}>
                {PRIORITY_LABEL[value]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="detail-start">Tanggal Mulai</label>
          <input
            id="detail-start"
            className="input"
            type="date"
            value={startDate}
            disabled={offline || pending !== null}
            onChange={(event) => handleStartDateChange(event.target.value)}
            onBlur={handleStartDateBlur}
          />
        </div>
        <div className="field">
          <label htmlFor="detail-due">Tanggal Target</label>
          <input
            id="detail-due"
            className="input"
            type="date"
            value={dueDate}
            disabled={offline || pending !== null}
            onChange={(event) => handleDueDateChange(event.target.value)}
            onBlur={handleDueDateBlur}
          />
        </div>
        {dateError && (
          <p className="inline-error" role="alert">
            {dateError}
          </p>
        )}
        {badge && (
          <div className="detail-due-badge" data-detail-due-badge>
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
          </div>
        )}
        <div className="field detail-field-wide">
          <span className="field-label">Label</span>
          {labels.length === 0 ? (
            <p className="detail-empty">Belum ada label di workspace ini.</p>
          ) : (
            <div className="detail-label-list label-picker" role="group" aria-label="Toggle label">
              {labels.map((label) => {
                const active = activeLabelIds.has(label.id);
                return (
                  <button
                    key={label.id}
                    type="button"
                    className="label-filter-chip"
                    data-color={label.color_token}
                    aria-pressed={active}
                    disabled={offline || pending !== null}
                    onClick={() => {
                      const nextIds = active
                        ? item.labels.filter((entry) => entry.id !== label.id).map((entry) => entry.id)
                        : [...item.labels.map((entry) => entry.id), label.id];
                      void patchMeta({ label_ids: nextIds }, 'labels');
                    }}
                  >
                    <span className="label-dot" aria-hidden="true" />
                    <span>{label.name}</span>
                  </button>
                );
              })}
            </div>
          )}
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={onOpenLabels}
            disabled={offline}
          >
            Kelola Label
          </button>
        </div>
        {!isMobile && dangerZone}
      </aside>
    </div>
  );

  return (
    <Dialog.Root
      open={taskId !== null}
      onOpenChange={(open) => {
        if (!open && pending === null) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content
          className={
            isMobile
              ? 'sheet sheet-detail detail-modal'
              : 'modal modal-detail detail-modal'
          }
          aria-modal="true"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            closeButtonRef.current?.focus();
          }}
        >
          {isMobile && (
            <div className="sheet-handle-wrap" aria-hidden="true">
              <div className="sheet-handle" />
            </div>
          )}
          {header}
          {body}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
