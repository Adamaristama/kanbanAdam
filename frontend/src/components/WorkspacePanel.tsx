import { Fragment, useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listWorkspaceTemplates } from '../lib/api';
import type { Workspace, WorkspaceTemplate } from '../lib/types';
import { ArchiveIcon, EditIcon, FolderIcon, TagIcon, TrashIcon } from './Icons';

interface WorkspacePanelProps {
  variant: 'desktop' | 'sheet';
  workspaces: Workspace[];
  activeId: number | null;
  archivedCount?: number;
  offline: boolean;
  busy: boolean;
  onSelect: (workspace: Workspace) => void;
  onAdd: (name: string, templateId?: number) => Promise<void>;
  onRename: (id: number, name: string) => Promise<void>;
  onDelete: (workspace: Workspace) => void;
  onOpenArchive?: () => void;
  onOpenLabels?: () => void;
  onOpenColumns?: () => void;
  onOpenTemplates?: () => void;
  onOpenCustomFields?: () => void;
  onOpenNotifications?: () => void;
  addTemplate?: WorkspaceTemplate | null;
  onAddTemplateConsumed?: () => void;
}

type FormState = { mode: 'add' } | { mode: 'rename'; workspace: Workspace } | null;

function validateName(
  raw: string,
  workspaces: Workspace[],
  excludeId: number | null
): { name: string } | { error: string } {
  const name = raw.trim();
  if (!name) return { error: 'Nama workspace wajib diisi.' };
  if (name.length > 60) return { error: 'Nama workspace maksimal 60 karakter.' };
  const duplicate = workspaces.some(
    (workspace) =>
      workspace.id !== excludeId && workspace.name.trim().toLocaleLowerCase('id-ID') === name.toLocaleLowerCase('id-ID')
  );
  if (duplicate) return { error: 'Nama workspace sudah digunakan.' };
  return { name };
}

export function WorkspacePanel({
  variant,
  workspaces,
  activeId,
  archivedCount = 0,
  offline,
  busy,
  onSelect,
  onAdd,
  onRename,
  onDelete,
  onOpenArchive,
  onOpenLabels,
  onOpenColumns,
  onOpenTemplates,
  onOpenCustomFields,
  onOpenNotifications,
  addTemplate = null,
  onAddTemplateConsumed,
}: WorkspacePanelProps) {
  const [form, setForm] = useState<FormState>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [templateId, setTemplateId] = useState('');
  const templatesQuery = useQuery({
    queryKey: ['workspace-templates'],
    queryFn: listWorkspaceTemplates,
    enabled: form?.mode === 'add' || addTemplate !== null,
  });
  const templates = templatesQuery.data ?? [];

  useEffect(() => {
    if (!addTemplate) return;
    setForm({ mode: 'add' });
    setName('');
    setError(null);
    setTemplateId(String(addTemplate.id));
    onAddTemplateConsumed?.();
  }, [addTemplate, onAddTemplateConsumed]);

  const canMutate = !offline && !busy && !submitting;
  const isDesktop = variant === 'desktop';

  function openAdd() {
    setForm({ mode: 'add' });
    setName('');
    setError(null);
    setTemplateId('');
  }

  function openRename(workspace: Workspace) {
    setForm({ mode: 'rename', workspace });
    setName(workspace.name);
    setError(null);
  }

  function closeForm() {
    setForm(null);
    setName('');
    setError(null);
    setTemplateId('');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form) return;
    const excludeId = form.mode === 'rename' ? form.workspace.id : null;
    const result = validateName(name, workspaces, excludeId);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      if (form.mode === 'add') {
        const parsedTemplateId = templateId ? Number(templateId) : undefined;
        await onAdd(result.name, parsedTemplateId);
      } else {
        await onRename(form.workspace.id, result.name);
      }
      closeForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan workspace. Coba lagi.');
    } finally {
      setSubmitting(false);
    }
  }

  const inputId = `ws-name-${variant}-${form?.mode === 'rename' ? form.workspace.id : 'new'}`;
  const inputLabel = form?.mode === 'rename' ? 'Ubah nama workspace' : 'Nama workspace baru';
  const selectedTemplate =
    templateId !== '' ? templates.find((template) => String(template.id) === templateId) ?? null : null;
  const templatePreview = selectedTemplate ? (
    <div className="template-preview">
      <span>
        Kolom:{' '}
        <span className="template-col-chips">
          {selectedTemplate.columns.map((column, index) => (
            <span
              key={`${column.name}-${index}`}
              className={`template-col-chip${column.is_done ? ' is-done' : ''}`}
            >
              {column.name}
            </span>
          ))}
        </span>
      </span>
      <span>
        {selectedTemplate.custom_fields?.length ?? 0} custom field akan dibuat.
      </span>
    </div>
  ) : (
    <div className="template-preview">
      <span>
        Workspace kosong: 3 kolom awal (Belum, Berjalan, Selesai) tanpa custom field.
      </span>
    </div>
  );

  const formElement = form ? (
    <form className="ws-inline-form" onSubmit={handleSubmit} noValidate>
      {form.mode === 'add' && (
        <>
          <div className="template-shortcut-bar">
            <label className="template-shortcut-label" htmlFor={`ws-template-${variant}`}>
              Pakai Template
            </label>
            <select
              className="select template-shortcut-select"
              id={`ws-template-${variant}`}
              value={templateId}
              onChange={(event) => setTemplateId(event.target.value)}
              disabled={submitting || offline}
            >
              <option value="">Workspace kosong (3 kolom awal)</option>
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                  {template.is_builtin ? ' (Preset)' : ''}
                </option>
              ))}
            </select>
          </div>
          {templatePreview}
        </>
      )}
      <label className="sr-only" htmlFor={inputId}>
        {inputLabel}
      </label>
      <input
        className="input"
        id={inputId}
        name="name"
        type="text"
        maxLength={60}
        placeholder="Nama workspace"
        autoComplete="off"
        value={name}
        onChange={(event) => setName(event.target.value)}
        disabled={submitting}
        autoFocus
      />
      {error && (
        <p className="ws-inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="ws-inline-actions">
        <button type="button" className="ws-form-btn" onClick={closeForm} disabled={submitting}>
          Batal
        </button>
        <button type="submit" className="ws-form-btn primary" disabled={!canMutate}>
          {submitting ? 'Menyimpan...' : 'Simpan'}
        </button>
      </div>
    </form>
  ) : null;

  const items = workspaces.map((workspace) => {
    const active = workspace.id === activeId;
    const isLast = workspaces.length <= 1;
    const hasTasks = workspace.task_count > 0 || workspace.archived_count > 0;
    const deleteDisabled = hasTasks || isLast;
    const deleteTitle = hasTasks
      ? 'Workspace masih memiliki tugas.'
      : isLast
        ? 'Workspace terakhir tidak dapat dihapus.'
        : 'Hapus workspace';
    const renaming = form?.mode === 'rename' && form.workspace.id === workspace.id;

    return (
      <Fragment key={workspace.id}>
        <div
          className={`${isDesktop ? 'ws-item' : 'sheet-ws-item'}${active ? ' active' : ''}`}
          data-ws-item={workspace.id}
        >
          <button
            type="button"
            className={isDesktop ? 'ws-select' : 'sheet-ws-select'}
            aria-current={active ? 'true' : undefined}
            onClick={() => onSelect(workspace)}
          >
            <FolderIcon size={16} />
            <span className="ws-name">{workspace.name}</span>
          </button>
          <span className="ws-count tabular-nums">{workspace.task_count}</span>
          <div className={isDesktop ? 'ws-actions' : 'sheet-ws-actions'}>
            <button
              type="button"
              className={isDesktop ? 'ws-action-btn' : 'sheet-ws-btn'}
              aria-label={`Ubah nama workspace ${workspace.name}`}
              title="Ubah nama"
              disabled={!canMutate}
              onClick={() => openRename(workspace)}
            >
              <EditIcon size={14} />
            </button>
            <button
              type="button"
              className={`${isDesktop ? 'ws-action-btn' : 'sheet-ws-btn'} danger`}
              aria-label={`Hapus workspace ${workspace.name}`}
              title={deleteTitle}
              disabled={deleteDisabled || !canMutate}
              onClick={() => onDelete(workspace)}
            >
              <TrashIcon size={14} />
            </button>
          </div>
        </div>
        {renaming ? formElement : null}
      </Fragment>
    );
  });

  if (isDesktop) {
    return (
      <section className="ws-section" aria-label="Workspace">
        <div className="ws-section-head">
          <p className="ws-label">WORKSPACE</p>
          <button type="button" className="ws-add-btn" onClick={openAdd} disabled={!canMutate}>
            + Baru
          </button>
        </div>
        <div className="ws-list">
          {items}
          {form?.mode === 'add' ? formElement : null}
        </div>
      </section>
    );
  }

  return (
    <div className="sheet-ws-panel">
      {items}
      {form?.mode === 'add' ? (
        formElement
      ) : (
        <button type="button" className="sheet-add-btn" onClick={openAdd} disabled={!canMutate}>
          + Tambah Workspace
        </button>
      )}
      <div className="sheet-divider" aria-hidden="true" />
      <p className="filter-sheet-section-label">Atur Papan</p>
      <div className="ws-settings-grid">
        <button
          type="button"
          className="sheet-add-btn"
          onClick={onOpenColumns}
          disabled={!onOpenColumns || activeId === null}
        >
          <span>Kelola Kolom</span>
        </button>
        <button
          type="button"
          className="sheet-add-btn"
          onClick={onOpenTemplates}
          disabled={!onOpenTemplates || activeId === null}
        >
          <span>Template</span>
        </button>
        <button
          type="button"
          className="sheet-add-btn"
          onClick={onOpenCustomFields}
          disabled={!onOpenCustomFields || activeId === null}
        >
          <span>Custom Field</span>
        </button>
        <button
          type="button"
          className="sheet-add-btn"
          onClick={onOpenNotifications}
          disabled={!onOpenNotifications || activeId === null}
        >
          <span>Notifikasi</span>
        </button>
      </div>
      <button
        type="button"
        className="sheet-add-btn"
        onClick={onOpenArchive}
        disabled={!onOpenArchive}
      >
        <ArchiveIcon size={16} />
        <span>Lihat Arsip ({archivedCount})</span>
      </button>
      <button
        type="button"
        className="sheet-add-btn"
        onClick={onOpenLabels}
        disabled={!onOpenLabels}
      >
        <TagIcon size={16} />
        <span>Kelola Label</span>
      </button>
    </div>
  );
}
