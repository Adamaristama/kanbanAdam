import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ApiError,
  createCustomField,
  deleteCustomField,
  listCustomFields,
  reorderCustomFields,
  updateCustomField,
} from '../lib/api';
import {
  CUSTOM_FIELD_TYPE_LABEL,
  CUSTOM_FIELD_TYPE_ORDER,
  type CustomField,
  type CustomFieldType,
} from '../lib/types';
import { formatPreviewValue } from '../lib/customFields';
import { AlertIcon, ChevronDownIcon, ChevronUpIcon, EditIcon, TrashIcon } from './Icons';

interface CustomFieldsTabProps {
  workspaceId: number | null;
  workspaceName: string;
  offline: boolean;
}

const FIELD_NAME_ERROR = 'Nama custom field wajib diisi.';
const FIELD_DUPLICATE_ERROR = 'Nama custom field sudah digunakan di workspace ini.';

function parseOptions(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function CustomFieldsTab({ workspaceId, workspaceName, offline }: CustomFieldsTabProps) {
  const queryClient = useQueryClient();
  const fieldsQuery = useQuery({
    queryKey: ['custom-fields', workspaceId],
    queryFn: () => listCustomFields(workspaceId ?? 0),
    enabled: workspaceId !== null,
  });
  const fields = fieldsQuery.data ?? [];

  const [formMode, setFormMode] = useState<'add' | 'edit'>('add');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [fieldType, setFieldType] = useState<CustomFieldType>('teks');
  const [prefix, setPrefix] = useState('');
  const [optionsInput, setOptionsInput] = useState('');
  const [showOnCard, setShowOnCard] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const busy = offline || pending;
  const shownCount = fields.filter((field) => field.show_on_card).length;

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['custom-fields'] }),
      queryClient.invalidateQueries({ queryKey: ['tasks'] }),
      queryClient.invalidateQueries({ queryKey: ['task'] }),
    ]);
  }

  function resetForm() {
    setFormMode('add');
    setEditingId(null);
    setName('');
    setFieldType('teks');
    setPrefix('');
    setOptionsInput('');
    setShowOnCard(false);
  }

  function openEdit(field: CustomField) {
    setError(null);
    setConfirmDeleteId(null);
    setFormMode('edit');
    setEditingId(field.id);
    setName(field.name);
    setFieldType(field.field_type);
    setPrefix(field.prefix);
    setOptionsInput(field.options.join(', '));
    setShowOnCard(field.show_on_card);
  }

  function validateName(raw: string, excludeId: number | null): string | null {
    const trimmed = raw.trim();
    if (!trimmed) return FIELD_NAME_ERROR;
    if (trimmed.length > 40) return 'Nama custom field maksimal 40 karakter.';
    const duplicate = fields.some(
      (field) =>
        field.id !== excludeId &&
        field.name.trim().toLocaleLowerCase('id-ID') === trimmed.toLocaleLowerCase('id-ID')
    );
    return duplicate ? FIELD_DUPLICATE_ERROR : null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (workspaceId === null) return;
    const nameError = validateName(name, editingId);
    if (nameError) {
      setError(nameError);
      return;
    }
    const trimmedName = name.trim();
    const trimmedPrefix = prefix.trim();
    if (fieldType === 'angka' && trimmedPrefix.length > 12) {
      setError('Prefix maksimal 12 karakter.');
      return;
    }
    const options = parseOptions(optionsInput);
    if (fieldType === 'pilihan') {
      if (options.length < 1) {
        setError('Tambahkan minimal 1 opsi pilihan.');
        return;
      }
      if (options.length > 30) {
        setError('Opsi pilihan maksimal 30 item.');
        return;
      }
      if (options.some((option) => option.length > 40)) {
        setError('Opsi pilihan maksimal 40 karakter.');
        return;
      }
      const seen = new Set<string>();
      for (const option of options) {
        const key = option.toLocaleLowerCase('id-ID');
        if (seen.has(key)) {
          setError('Opsi pilihan tidak boleh duplikat.');
          return;
        }
        seen.add(key);
      }
    }

    setError(null);
    setPending(true);
    try {
      if (formMode === 'edit' && editingId !== null) {
        const patch: {
          name?: string;
          prefix?: string;
          options?: string[];
          show_on_card?: boolean;
        } = { name: trimmedName, show_on_card: showOnCard };
        if (fieldType === 'angka') patch.prefix = trimmedPrefix;
        if (fieldType === 'pilihan') patch.options = options;
        await updateCustomField(editingId, patch);
      } else {
        await createCustomField(workspaceId, {
          name: trimmedName,
          field_type: fieldType,
          prefix: fieldType === 'angka' ? trimmedPrefix : '',
          options: fieldType === 'pilihan' ? options : [],
          show_on_card: showOnCard,
        });
      }
      await refresh();
      resetForm();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError(FIELD_DUPLICATE_ERROR);
      } else if (err instanceof ApiError && err.status === 404) {
        setError('Custom field tidak ditemukan.');
        await refresh();
      } else {
        setError(err instanceof ApiError ? err.message : 'Gagal menyimpan custom field. Coba lagi.');
      }
    } finally {
      setPending(false);
    }
  }

  async function handleReorder(field: CustomField, direction: -1 | 1) {
    if (workspaceId === null) return;
    const index = fields.findIndex((item) => item.id === field.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= fields.length) return;
    const ids = fields.map((item) => item.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(target, 0, moved);
    setError(null);
    setPending(true);
    try {
      await reorderCustomFields(workspaceId, ids);
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setError('Custom field atau workspace tidak ditemukan.');
        await refresh();
      } else {
        setError(err instanceof ApiError ? err.message : 'Gagal mengubah urutan custom field.');
      }
    } finally {
      setPending(false);
    }
  }

  async function handleToggleShowOnCard(field: CustomField) {
    setError(null);
    setPending(true);
    try {
      await updateCustomField(field.id, { show_on_card: !field.show_on_card });
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setError('Custom field tidak ditemukan.');
        await refresh();
      } else {
        setError(err instanceof ApiError ? err.message : 'Gagal mengubah pengaturan tampil di kartu.');
      }
    } finally {
      setPending(false);
    }
  }

  async function handleDelete(field: CustomField) {
    setError(null);
    setPending(true);
    try {
      await deleteCustomField(field.id);
      if (editingId === field.id) resetForm();
      setConfirmDeleteId(null);
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setError('Custom field tidak ditemukan.');
        setConfirmDeleteId(null);
        await refresh();
      } else {
        setError(err instanceof ApiError ? err.message : 'Gagal menghapus custom field. Coba lagi.');
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="settings-body custom-fields-tab">
      <p className="settings-hint">
        Berlaku untuk workspace: <strong>{workspaceName}</strong>
      </p>
      <p className="settings-warning">
        <AlertIcon size={12} />
        <span>Maksimal 3 field ditampilkan di kartu agar papan tetap lega</span>
      </p>

      {fieldsQuery.isError && (
        <div className="banner banner-danger" role="alert">
          <p>
            {fieldsQuery.error instanceof ApiError
              ? fieldsQuery.error.message
              : 'Gagal memuat custom field.'}
          </p>
          <button type="button" className="btn-secondary" onClick={() => fieldsQuery.refetch()}>
            Coba Lagi
          </button>
        </div>
      )}

      {shownCount > 3 && (
        <p className="settings-warning" role="status">
          <AlertIcon size={12} />
          <span>Maksimal 3 field pertama yang terisi akan ditampilkan di kartu board.</span>
        </p>
      )}

      {fields.length > 0 && (
        <div className="cf-preview-box">
          <p className="cf-preview-title">Pratinjau Nilai di Panel Detail Kartu</p>
          <div className="cf-preview-grid">
            {fields.map((field) => (
              <span key={field.id} className="cf-preview-row">
                <span className="cf-preview-key">{field.name}</span>
                <span className="cf-preview-val">{formatPreviewValue(field)}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="settings-section-head">
        <h3 className="settings-section-title">Definisi Custom Field ({fields.length})</h3>
        <span className="settings-hint">{shownCount} field tampil di kartu</span>
      </div>
      {fieldsQuery.isPending ? (
        <p className="detail-empty" role="status">
          Memuat custom field...
        </p>
      ) : fields.length === 0 ? (
        <p className="detail-empty">Belum ada custom field di workspace ini.</p>
      ) : (
        <ul className="settings-list custom-field-list">
          {fields.map((field, index) => (
            <li key={field.id} className="manage-row custom-field-item" data-custom-field={field.id}>
              <div className="manage-row-main">
                <span className="manage-row-title">
                  <span className="custom-field-name">{field.name}</span>
                  <span className="cf-type-badge">{CUSTOM_FIELD_TYPE_LABEL[field.field_type]}</span>
                </span>
                <span className="manage-row-meta">
                  {field.field_type === 'angka' && field.prefix && <span>Prefix: {field.prefix}</span>}
                  {field.field_type === 'pilihan' &&
                    (field.options.length > 0 ? (
                      <span>Opsi: {field.options.join(', ')}</span>
                    ) : (
                      <span>Belum ada opsi</span>
                    ))}
                  {field.field_type === 'checkbox' && <span>Nilai: true / false</span>}
                  {field.field_type === 'tanggal' && <span>Format: YYYY-MM-DD</span>}
                  {field.field_type === 'teks' && <span>Teks bebas</span>}
                </span>
              </div>
              <div className="manage-row-actions">
                <button
                  type="button"
                  className="btn-order"
                  aria-label={`Naik urutan custom field ${field.name}`}
                  title="Naik"
                  disabled={busy || index === 0}
                  onClick={() => void handleReorder(field, -1)}
                >
                  <ChevronUpIcon size={13} />
                </button>
                <button
                  type="button"
                  className="btn-order"
                  aria-label={`Turun urutan custom field ${field.name}`}
                  title="Turun"
                  disabled={busy || index === fields.length - 1}
                  onClick={() => void handleReorder(field, 1)}
                >
                  <ChevronDownIcon size={13} />
                </button>
                <label className="toggle-row">
                  <input
                    type="checkbox"
                    className="toggle-input"
                    checked={field.show_on_card}
                    aria-label={`Tampilkan ${field.name} di kartu`}
                    disabled={busy}
                    onChange={() => void handleToggleShowOnCard(field)}
                  />
                  <span className="toggle-switch" aria-hidden="true" />
                  <span>Tampilkan di kartu</span>
                </label>
                <button
                  type="button"
                  className="btn-mini"
                  aria-label={`Ubah custom field ${field.name}`}
                  disabled={busy}
                  onClick={() => openEdit(field)}
                >
                  <EditIcon size={13} />
                  <span className="btn-label">Ubah</span>
                </button>
                {confirmDeleteId === field.id ? (
                  <>
                    <span className="cf-delete-confirm">
                      <span>Hapus field {field.name}?</span>
                      <button
                        type="button"
                        className="btn-mini danger"
                        disabled={busy}
                        onClick={() => void handleDelete(field)}
                      >
                        Ya, Hapus
                      </button>
                      <button
                        type="button"
                        className="btn-mini"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Batal
                      </button>
                    </span>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn-mini danger"
                    aria-label={`Hapus custom field ${field.name}`}
                    disabled={busy}
                    onClick={() => setConfirmDeleteId(field.id)}
                  >
                    <TrashIcon size={13} />
                    <span className="btn-label">Hapus</span>
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <form className="settings-form custom-field-form" onSubmit={handleSubmit} noValidate>
        <div className="settings-section-head">
          <h3 className="settings-section-title">
            {formMode === 'edit' ? 'Ubah Custom Field' : 'Tambah Custom Field'}
          </h3>
        </div>
        <div className="settings-form-grid">
          <div className="field">
            <label htmlFor="cf-new-name">Nama field (1–40 karakter)</label>
            <input
              id="cf-new-name"
              className="input"
              type="text"
              maxLength={40}
              placeholder="Contoh: Kategori Proyek"
              autoComplete="off"
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={busy}
            />
          </div>
          <div className="field">
            <label htmlFor="cf-new-type">Tipe field</label>
            <select
              id="cf-new-type"
              className="select"
              value={fieldType}
              onChange={(event) => setFieldType(event.target.value as CustomFieldType)}
              disabled={busy || formMode === 'edit'}
              aria-label="Tipe custom field"
            >
              {CUSTOM_FIELD_TYPE_ORDER.map((type) => (
                <option key={type} value={type}>
                  {CUSTOM_FIELD_TYPE_LABEL[type]}
                </option>
              ))}
            </select>
            {formMode === 'edit' && (
              <span className="settings-hint">Tipe tidak dapat diubah.</span>
            )}
          </div>
        </div>
        {fieldType === 'angka' && (
          <div className="field">
            <label htmlFor="cf-new-prefix">
              Prefix angka <span className="field-optional">(opsional, untuk tipe Angka)</span>
            </label>
            <input
              id="cf-new-prefix"
              className="input"
              type="text"
              maxLength={12}
              placeholder="mis. Rp"
              autoComplete="off"
              value={prefix}
              onChange={(event) => setPrefix(event.target.value)}
              disabled={busy}
            />
          </div>
        )}
        {fieldType === 'pilihan' && (
          <div className="field">
            <label htmlFor="cf-new-options">
              Opsi pilihan{' '}
              <span className="field-optional">(pisahkan dengan koma, untuk tipe Pilihan)</span>
            </label>
            <input
              id="cf-new-options"
              className="input"
              type="text"
              placeholder="mis. Belum Bayar, DP, Lunas"
              autoComplete="off"
              value={optionsInput}
              onChange={(event) => setOptionsInput(event.target.value)}
              disabled={busy}
            />
            <span className="settings-hint">Satu opsi per baris juga diterima.</span>
          </div>
        )}
        <div className="field">
          <label className="toggle-row">
            <input
              type="checkbox"
              className="toggle-input"
              checked={showOnCard}
              aria-label="Tampilkan di kartu"
              onChange={(event) => setShowOnCard(event.target.checked)}
              disabled={busy}
            />
            <span className="toggle-switch" aria-hidden="true" />
            <span>Tampilkan di kartu</span>
          </label>
        </div>
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="settings-form-actions">
          <span className="settings-hint">
            {formMode === 'edit'
              ? 'Tipe field terkunci saat ubah.'
              : 'Field baru ditambahkan di urutan paling akhir.'}
          </span>
          <span className="template-form-buttons">
            {formMode === 'edit' && (
              <button
                type="button"
                className="btn-mini"
                onClick={resetForm}
                disabled={pending}
              >
                Batal
              </button>
            )}{' '}
            <button type="submit" className="btn-primary btn-sm" disabled={busy}>
              {formMode === 'edit' ? 'Simpan Perubahan' : 'Tambah Field'}
            </button>
          </span>
        </div>
      </form>
    </div>
  );
}
