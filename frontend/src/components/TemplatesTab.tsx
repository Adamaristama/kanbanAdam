import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ApiError,
  createCardTemplate,
  createWorkspaceTemplate,
  deleteCardTemplate,
  deleteWorkspaceTemplate,
  listCardTemplates,
  listWorkspaceTemplates,
  updateCardTemplate,
  updateWorkspaceTemplate,
} from '../lib/api';
import {
  CUSTOM_FIELD_TYPE_LABEL,
  CUSTOM_FIELD_TYPE_ORDER,
  PRIORITY_LABEL,
  PRIORITY_ORDER,
  type CardTemplate,
  type CustomFieldType,
  type TaskPriority,
  type WorkspaceTemplate,
  type WorkspaceTemplateColumn,
  type WorkspaceTemplateCustomField,
} from '../lib/types';

interface TemplatesTabProps {
  offline: boolean;
  onUseCardTemplate: (template: CardTemplate) => void;
  onUseWorkspaceTemplate: (template: WorkspaceTemplate) => void;
}

type TemplateFormState =
  | { type: 'card'; id: number | null }
  | { type: 'workspace'; id: number | null }
  | null;

function templateErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 409) return 'Nama template sudah dipakai.';
    if (err.status === 400) return 'Data template tidak valid.';
    if (err.status === 403) return 'Template bawaan tidak dapat diubah.';
    if (err.status === 404) return 'Template sudah tidak ada. Daftar telah disegarkan.';
    return err.message;
  }
  return fallback;
}

function parseChecklist(raw: string): { items: string[] } | { error: string } {
  const items = raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (items.length > 50) return { error: 'Checklist maksimal 50 item.' };
  if (items.some((item) => item.length > 200)) return { error: 'Item checklist maksimal 200 karakter.' };
  return { items };
}

function parseColumns(raw: string): { columns: WorkspaceTemplateColumn[] } | { error: string } {
  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length < 1) return { error: 'Tambahkan minimal 1 kolom.' };
  if (parts.length > 20) return { error: 'Maksimal 20 kolom.' };
  const columns: WorkspaceTemplateColumn[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const isDone = /\|done$/i.test(part);
    const name = part.replace(/\|done$/i, '').trim();
    if (!name) return { error: 'Nama kolom wajib diisi.' };
    if (name.length > 40) return { error: 'Nama kolom maksimal 40 karakter.' };
    const key = name.toLocaleLowerCase('id-ID');
    if (seen.has(key)) return { error: 'Nama kolom dalam template tidak boleh duplikat.' };
    seen.add(key);
    columns.push({ name, is_done: isDone });
  }
  return { columns };
}

function columnsToInput(columns: WorkspaceTemplateColumn[]): string {
  return columns.map((column) => `${column.name}${column.is_done ? '|done' : ''}`).join(', ');
}

interface TemplateFieldDraft {
  name: string;
  field_type: CustomFieldType;
  prefix: string;
  optionsInput: string;
  show_on_card: boolean;
}

function blankFieldDraft(): TemplateFieldDraft {
  return { name: '', field_type: 'teks', prefix: '', optionsInput: '', show_on_card: false };
}

function toFieldDraft(field: WorkspaceTemplateCustomField): TemplateFieldDraft {
  return {
    name: field.name,
    field_type: field.field_type,
    prefix: field.prefix,
    optionsInput: field.options.join('\n'),
    show_on_card: field.show_on_card,
  };
}

interface CardTemplateFormProps {
  editing: CardTemplate | null;
  offline: boolean;
  onDone: () => void;
  onCancel: () => void;
}

function CardTemplateForm({ editing, offline, onDone, onCancel }: CardTemplateFormProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(editing?.name ?? '');
  const [defaultTitle, setDefaultTitle] = useState(editing?.default_title ?? '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [priority, setPriority] = useState<TaskPriority>(editing?.priority ?? 'sedang');
  const [checklist, setChecklist] = useState(editing ? editing.checklist_items.join('\n') : '');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedTitle = defaultTitle.trim();
    if (!trimmedName) {
      setError('Nama template wajib diisi.');
      return;
    }
    if (trimmedName.length > 60) {
      setError('Nama template maksimal 60 karakter.');
      return;
    }
    if (!trimmedTitle) {
      setError('Judul default wajib diisi.');
      return;
    }
    if (trimmedTitle.length > 200) {
      setError('Judul default maksimal 200 karakter.');
      return;
    }
    if (description.length > 10000) {
      setError('Deskripsi maksimal 10.000 karakter.');
      return;
    }
    const parsed = parseChecklist(checklist);
    if ('error' in parsed) {
      setError(parsed.error);
      return;
    }
    setError(null);
    setPending(true);
    try {
      const payload = {
        name: trimmedName,
        default_title: trimmedTitle,
        description,
        priority,
        checklist_items: parsed.items,
      };
      if (editing) {
        await updateCardTemplate(editing.id, payload);
      } else {
        await createCardTemplate(payload);
      }
      await queryClient.invalidateQueries({ queryKey: ['card-templates'] });
      onDone();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        await queryClient.invalidateQueries({ queryKey: ['card-templates'] });
      }
      setError(templateErrorMessage(err, 'Gagal menyimpan template kartu. Coba lagi.'));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="settings-form" onSubmit={handleSubmit} noValidate>
      <div className="settings-section-head">
        <h3 className="settings-section-title">
          Template Kartu {editing ? '— Ubah' : '— Baru'}
        </h3>
      </div>
      <div className="settings-form-grid">
        <div className="field">
          <label htmlFor="tpl-card-name">Nama template</label>
          <input
            id="tpl-card-name"
            className="input"
            type="text"
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={offline || pending}
            autoComplete="off"
          />
        </div>
        <div className="field">
          <label htmlFor="tpl-card-title">Judul default</label>
          <input
            id="tpl-card-title"
            className="input"
            type="text"
            maxLength={200}
            value={defaultTitle}
            onChange={(event) => setDefaultTitle(event.target.value)}
            disabled={offline || pending}
            autoComplete="off"
          />
        </div>
        <div className="field">
          <label htmlFor="tpl-card-priority">Prioritas</label>
          <select
            id="tpl-card-priority"
            className="select"
            value={priority}
            onChange={(event) => setPriority(event.target.value as TaskPriority)}
            disabled={offline || pending}
          >
            {PRIORITY_ORDER.map((value) => (
              <option key={value} value={value}>
                {PRIORITY_LABEL[value]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="tpl-card-desc">Deskripsi</label>
          <textarea
            id="tpl-card-desc"
            className="textarea"
            rows={3}
            maxLength={10000}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            disabled={offline || pending}
          />
        </div>
      </div>
      <div className="field">
        <label htmlFor="tpl-card-checklist">Checklist (satu item per baris)</label>
        <textarea
          id="tpl-card-checklist"
          className="textarea"
          value={checklist}
          onChange={(event) => setChecklist(event.target.value)}
          disabled={offline || pending}
          rows={4}
        />
      </div>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="settings-form-actions">
        <span className="settings-hint">Template kartu berlaku lintas workspace.</span>
        <span className="template-form-buttons">
          <button type="button" className="btn-mini" onClick={onCancel} disabled={pending}>
            Batal
          </button>{' '}
          <button type="submit" className="btn-primary btn-sm" disabled={offline || pending}>
            {pending ? 'Menyimpan...' : 'Simpan Template'}
          </button>
        </span>
      </div>
    </form>
  );
}

interface WorkspaceTemplateFormProps {
  editing: WorkspaceTemplate | null;
  offline: boolean;
  onDone: () => void;
  onCancel: () => void;
}

function WorkspaceTemplateForm({ editing, offline, onDone, onCancel }: WorkspaceTemplateFormProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(editing?.name ?? '');
  const [columnsInput, setColumnsInput] = useState(
    editing ? columnsToInput(editing.columns) : 'Backlog, Berjalan, Selesai|done'
  );
  const [fieldDrafts, setFieldDrafts] = useState<TemplateFieldDraft[]>(
    () => (editing?.custom_fields ?? []).map(toFieldDraft)
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function updateDraft(index: number, patch: Partial<TemplateFieldDraft>) {
    setFieldDrafts((prev) => prev.map((draft, i) => (i === index ? { ...draft, ...patch } : draft)));
  }

  function parseFieldDrafts(): { customFields: WorkspaceTemplateCustomField[] } | { error: string } {
    if (fieldDrafts.length > 30) return { error: 'Custom field maksimal 30 item.' };
    const seen = new Set<string>();
    const customFields: WorkspaceTemplateCustomField[] = [];
    for (const draft of fieldDrafts) {
      const fieldName = draft.name.trim();
      if (!fieldName) return { error: 'Nama custom field wajib diisi.' };
      if (fieldName.length > 40) return { error: 'Nama custom field maksimal 40 karakter.' };
      const key = fieldName.toLocaleLowerCase('id-ID');
      if (seen.has(key)) return { error: 'Nama custom field dalam template tidak boleh duplikat.' };
      seen.add(key);
      const trimmedPrefix = draft.prefix.trim();
      if (draft.field_type === 'angka' && trimmedPrefix.length > 12) {
        return { error: 'Prefix maksimal 12 karakter.' };
      }
      let options: string[] = [];
      if (draft.field_type === 'pilihan') {
        options = draft.optionsInput
          .split(/[\n,]+/)
          .map((item) => item.trim())
          .filter((item) => item.length > 0);
        if (options.length < 1) return { error: 'Tambahkan minimal 1 opsi pilihan.' };
        if (options.length > 30) return { error: 'Opsi pilihan maksimal 30 item.' };
        if (options.some((option) => option.length > 40)) {
          return { error: 'Opsi pilihan maksimal 40 karakter.' };
        }
        const optionSeen = new Set<string>();
        for (const option of options) {
          const optionKey = option.toLocaleLowerCase('id-ID');
          if (optionSeen.has(optionKey)) return { error: 'Opsi pilihan tidak boleh duplikat.' };
          optionSeen.add(optionKey);
        }
      }
      customFields.push({
        name: fieldName,
        field_type: draft.field_type,
        prefix: draft.field_type === 'angka' ? trimmedPrefix : '',
        options,
        show_on_card: draft.show_on_card,
      });
    }
    return { customFields };
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Nama template wajib diisi.');
      return;
    }
    if (trimmedName.length > 60) {
      setError('Nama template maksimal 60 karakter.');
      return;
    }
    const parsed = parseColumns(columnsInput);
    if ('error' in parsed) {
      setError(parsed.error);
      return;
    }
    const parsedFields = parseFieldDrafts();
    if ('error' in parsedFields) {
      setError(parsedFields.error);
      return;
    }
    setError(null);
    setPending(true);
    try {
      if (editing) {
        await updateWorkspaceTemplate(editing.id, {
          name: trimmedName,
          columns: parsed.columns,
          custom_fields: parsedFields.customFields,
        });
      } else {
        await createWorkspaceTemplate({
          name: trimmedName,
          columns: parsed.columns,
          custom_fields: parsedFields.customFields,
        });
      }
      await queryClient.invalidateQueries({ queryKey: ['workspace-templates'] });
      onDone();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        await queryClient.invalidateQueries({ queryKey: ['workspace-templates'] });
      }
      setError(templateErrorMessage(err, 'Gagal menyimpan template workspace. Coba lagi.'));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="settings-form" onSubmit={handleSubmit} noValidate>
      <div className="settings-section-head">
        <h3 className="settings-section-title">
          Template Workspace {editing ? '— Ubah' : '— Baru'}
        </h3>
      </div>
      <div className="settings-form-grid">
        <div className="field">
          <label htmlFor="tpl-ws-name">Nama template</label>
          <input
            id="tpl-ws-name"
            className="input"
            type="text"
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={offline || pending}
            autoComplete="off"
          />
        </div>
        <div className="field">
          <label htmlFor="tpl-ws-columns">
            Kolom (pisahkan dengan koma, akhiri |done untuk kolom selesai)
          </label>
          <input
            id="tpl-ws-columns"
            className="input"
            type="text"
            value={columnsInput}
            onChange={(event) => setColumnsInput(event.target.value)}
            disabled={offline || pending}
            autoComplete="off"
          />
        </div>
      </div>
      <div className="field">
        <span className="field-label">Custom field opsional (maksimal 30)</span>
        {fieldDrafts.length === 0 ? (
          <p className="settings-hint">Belum ada custom field pada template ini.</p>
        ) : (
          fieldDrafts.map((draft, index) => (
            <div key={index} className="template-field-draft">
              <div className="settings-form-grid">
                <div className="field">
                  <label htmlFor={`tpl-ws-field-name-${index}`}>Nama field {index + 1}</label>
                  <input
                    id={`tpl-ws-field-name-${index}`}
                    className="input"
                    type="text"
                    maxLength={40}
                    value={draft.name}
                    onChange={(event) => updateDraft(index, { name: event.target.value })}
                    disabled={offline || pending}
                    autoComplete="off"
                  />
                </div>
                <div className="field">
                  <label htmlFor={`tpl-ws-field-type-${index}`}>Tipe field {index + 1}</label>
                  <select
                    id={`tpl-ws-field-type-${index}`}
                    className="select"
                    value={draft.field_type}
                    onChange={(event) =>
                      updateDraft(index, { field_type: event.target.value as CustomFieldType })
                    }
                    disabled={offline || pending}
                  >
                    {CUSTOM_FIELD_TYPE_ORDER.map((type) => (
                      <option key={type} value={type}>
                        {CUSTOM_FIELD_TYPE_LABEL[type]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {draft.field_type === 'angka' && (
                <div className="field">
                  <label htmlFor={`tpl-ws-field-prefix-${index}`}>Prefix/Satuan (opsional)</label>
                  <input
                    id={`tpl-ws-field-prefix-${index}`}
                    className="input"
                    type="text"
                    maxLength={12}
                    value={draft.prefix}
                    onChange={(event) => updateDraft(index, { prefix: event.target.value })}
                    disabled={offline || pending}
                    autoComplete="off"
                  />
                </div>
              )}
              {draft.field_type === 'pilihan' && (
                <div className="field">
                  <label htmlFor={`tpl-ws-field-options-${index}`}>
                    Opsi pilihan (satu opsi per baris atau pisahkan dengan koma)
                  </label>
                  <textarea
                    id={`tpl-ws-field-options-${index}`}
                    className="textarea"
                    rows={2}
                    value={draft.optionsInput}
                    onChange={(event) => updateDraft(index, { optionsInput: event.target.value })}
                    disabled={offline || pending}
                  />
                </div>
              )}
              <label className="toggle-row">
                <input
                  type="checkbox"
                  className="toggle-input"
                  checked={draft.show_on_card}
                  aria-label={`Tampilkan ${draft.name || `field ${index + 1}`} di kartu`}
                  onChange={(event) => updateDraft(index, { show_on_card: event.target.checked })}
                  disabled={offline || pending}
                />
                <span className="toggle-switch" aria-hidden="true" />
                <span>Tampilkan di kartu</span>
              </label>{' '}
              <button
                type="button"
                className="btn-mini danger"
                aria-label={`Hapus field ${index + 1}`}
                disabled={offline || pending}
                onClick={() =>
                  setFieldDrafts((prev) => prev.filter((_, i) => i !== index))
                }
              >
                Hapus Field
              </button>
            </div>
          ))
        )}
        <button
          type="button"
          className="btn-mini primary"
          disabled={offline || pending}
          onClick={() => setFieldDrafts((prev) => [...prev, blankFieldDraft()])}
        >
          + Tambah Custom Field
        </button>
      </div>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="settings-form-actions">
        <span className="settings-hint">Template buatan pemilik dapat diubah dan dihapus.</span>
        <span className="template-form-buttons">
          <button type="button" className="btn-mini" onClick={onCancel} disabled={pending}>
            Batal
          </button>{' '}
          <button type="submit" className="btn-primary btn-sm" disabled={offline || pending}>
            {pending ? 'Menyimpan...' : 'Simpan Template'}
          </button>
        </span>
      </div>
    </form>
  );
}

export function TemplatesTab({ offline, onUseCardTemplate, onUseWorkspaceTemplate }: TemplatesTabProps) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<TemplateFormState>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const cardTemplatesQuery = useQuery({
    queryKey: ['card-templates'],
    queryFn: listCardTemplates,
  });
  const workspaceTemplatesQuery = useQuery({
    queryKey: ['workspace-templates'],
    queryFn: listWorkspaceTemplates,
  });

  const cardTemplates = cardTemplatesQuery.data ?? [];
  const workspaceTemplates = workspaceTemplatesQuery.data ?? [];

  async function handleDeleteCard(template: CardTemplate) {
    setError(null);
    setPending(true);
    try {
      await deleteCardTemplate(template.id);
      if (form?.type === 'card' && form.id === template.id) setForm(null);
      await queryClient.invalidateQueries({ queryKey: ['card-templates'] });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        await queryClient.invalidateQueries({ queryKey: ['card-templates'] });
      }
      setError(templateErrorMessage(err, 'Gagal menghapus template kartu. Coba lagi.'));
    } finally {
      setPending(false);
    }
  }

  async function handleDeleteWorkspace(template: WorkspaceTemplate) {
    setError(null);
    setPending(true);
    try {
      await deleteWorkspaceTemplate(template.id);
      if (form?.type === 'workspace' && form.id === template.id) setForm(null);
      await queryClient.invalidateQueries({ queryKey: ['workspace-templates'] });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        await queryClient.invalidateQueries({ queryKey: ['workspace-templates'] });
      }
      setError(templateErrorMessage(err, 'Gagal menghapus template workspace. Coba lagi.'));
    } finally {
      setPending(false);
    }
  }

  const editingCard =
    form?.type === 'card' && form.id !== null
      ? cardTemplates.find((template) => template.id === form.id) ?? null
      : null;
  const editingWorkspace =
    form?.type === 'workspace' && form.id !== null
      ? workspaceTemplates.find((template) => template.id === form.id) ?? null
      : null;

  return (
    <div className="settings-body templates-tab">
      {form?.type === 'card' && (
        <CardTemplateForm
          key={`card-${form.id ?? 'new'}`}
          editing={editingCard}
          offline={offline}
          onDone={() => setForm(null)}
          onCancel={() => setForm(null)}
        />
      )}
      {form?.type === 'workspace' && (
        <WorkspaceTemplateForm
          key={`workspace-${form.id ?? 'new'}`}
          editing={editingWorkspace}
          offline={offline}
          onDone={() => setForm(null)}
          onCancel={() => setForm(null)}
        />
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}

      <div className="settings-section-head">
        <h3 className="settings-section-title">Template Kartu (Global)</h3>
        <button
          type="button"
          className="btn-mini primary"
          onClick={() => {
            setError(null);
            setForm({ type: 'card', id: null });
          }}
          disabled={offline || pending}
        >
          + Buat Template Kartu
        </button>
      </div>
      {cardTemplatesQuery.isError && (
        <div className="banner banner-danger" role="alert">
          <p>
            {cardTemplatesQuery.error instanceof ApiError
              ? cardTemplatesQuery.error.message
              : 'Gagal memuat template kartu.'}
          </p>
          <button type="button" className="btn-secondary" onClick={() => cardTemplatesQuery.refetch()}>
            Coba Lagi
          </button>
        </div>
      )}
      {cardTemplatesQuery.isPending ? (
        <p className="detail-empty" role="status">
          Memuat template kartu...
        </p>
      ) : cardTemplates.length === 0 ? (
        <p className="detail-empty">
          Belum ada template kartu. Buat template untuk mempercepat input tugas berulang.
        </p>
      ) : (
        <div className="template-grid">
          {cardTemplates.map((template) => (
            <article key={template.id} className="template-card" data-card-template={template.id}>
              <div className="template-card-head">
                <h4 className="template-card-name">{template.name}</h4>
                <span className="priority-badge" data-priority={template.priority}>
                  <span className="badge-dot" aria-hidden="true" />
                  {PRIORITY_LABEL[template.priority]}
                </span>
              </div>
              <p className="template-card-desc">Judul default: {template.default_title}</p>
              {template.description && (
                <p className="template-card-desc">{template.description}</p>
              )}
              <div className="template-meta">
                <span>{template.checklist_items.length} item checklist</span>
              </div>
              <div className="template-actions">
                <button
                  type="button"
                  className="btn-mini primary"
                  disabled={offline}
                  onClick={() => onUseCardTemplate(template)}
                >
                  Pakai
                </button>
                <button
                  type="button"
                  className="btn-mini"
                  disabled={offline || pending}
                  onClick={() => {
                    setError(null);
                    setForm({ type: 'card', id: template.id });
                  }}
                >
                  Ubah
                </button>
                <button
                  type="button"
                  className="btn-mini danger"
                  disabled={offline || pending}
                  onClick={() => void handleDeleteCard(template)}
                >
                  Hapus
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <div className="settings-section-head">
        <h3 className="settings-section-title">Template Workspace</h3>
        <button
          type="button"
          className="btn-mini primary"
          onClick={() => {
            setError(null);
            setForm({ type: 'workspace', id: null });
          }}
          disabled={offline || pending}
        >
          + Buat Template Workspace
        </button>
      </div>
      {workspaceTemplatesQuery.isError && (
        <div className="banner banner-danger" role="alert">
          <p>
            {workspaceTemplatesQuery.error instanceof ApiError
              ? workspaceTemplatesQuery.error.message
              : 'Gagal memuat template workspace.'}
          </p>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => workspaceTemplatesQuery.refetch()}
          >
            Coba Lagi
          </button>
        </div>
      )}
      {workspaceTemplatesQuery.isPending ? (
        <p className="detail-empty" role="status">
          Memuat template workspace...
        </p>
      ) : (
        <div className="template-grid">
          {workspaceTemplates.map((template) => (
            <article key={template.id} className="template-card" data-ws-template={template.id}>
              <div className="template-card-head">
                <h4 className="template-card-name">{template.name}</h4>
                {template.is_builtin ? (
                  <span className="template-preset-pill">Preset Bawaan</span>
                ) : (
                  <span className="cf-type-badge">Buatan Pemilik</span>
                )}
              </div>
              <div className="template-col-chips">
                {template.columns.map((column, index) => (
                  <span
                    key={`${column.name}-${index}`}
                    className={`template-col-chip${column.is_done ? ' is-done' : ''}`}
                  >
                    {column.name}
                  </span>
                ))}
              </div>
              <div className="template-meta">
                <span>{template.custom_fields?.length ?? 0} custom field</span>
                {!template.is_builtin && <span>· milik pemilik</span>}
              </div>
              <div className="template-actions">
                <button
                  type="button"
                  className="btn-mini primary"
                  disabled={offline}
                  onClick={() => onUseWorkspaceTemplate(template)}
                >
                  Pakai Template
                </button>
                {!template.is_builtin && (
                  <>
                    <button
                      type="button"
                      className="btn-mini"
                      disabled={offline || pending}
                      onClick={() => {
                        setError(null);
                        setForm({ type: 'workspace', id: template.id });
                      }}
                    >
                      Ubah
                    </button>
                    <button
                      type="button"
                      className="btn-mini danger"
                      disabled={offline || pending}
                      onClick={() => void handleDeleteWorkspace(template)}
                    >
                      Hapus
                    </button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
