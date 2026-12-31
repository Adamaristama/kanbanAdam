import { useEffect, useState, type FormEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useQueryClient } from '@tanstack/react-query';
import {
  ApiError,
  createColumn,
  deleteColumn,
  reorderColumns,
  updateColumn,
} from '../lib/api';
import type { Column } from '../lib/types';
import { useIsMobile } from '../hooks/useIsMobile';
import {
  BoardIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  EditIcon,
  LockIcon,
  TrashIcon,
} from './Icons';

interface ColumnManagerDialogProps {
  open: boolean;
  workspaceId: number | null;
  workspaceName: string;
  columns: Column[];
  offline: boolean;
  onClose: () => void;
}

const COLUMN_NAME_ERROR = 'Nama kolom wajib diisi.';
const COLUMN_DUPLICATE_ERROR = 'Nama kolom sudah digunakan di workspace ini.';

export function ColumnManagerDialog({
  open,
  workspaceId,
  workspaceName,
  columns,
  offline,
  onClose,
}: ColumnManagerDialogProps) {
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const [newName, setNewName] = useState('');
  const [newIsDone, setNewIsDone] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!open) return;
    setNewName('');
    setNewIsDone(false);
    setEditingId(null);
    setEditName('');
    setError(null);
    setPending(false);
  }, [open]);

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['columns'] }),
      queryClient.invalidateQueries({ queryKey: ['tasks'] }),
      queryClient.invalidateQueries({ queryKey: ['task'] }),
      queryClient.invalidateQueries({ queryKey: ['workspaces'] }),
    ]);
  }

  function validateName(raw: string, excludeId: number | null): string | null {
    const name = raw.trim();
    if (!name) return COLUMN_NAME_ERROR;
    if (name.length > 40) return 'Nama kolom maksimal 40 karakter.';
    const duplicate = columns.some(
      (column) =>
        column.id !== excludeId &&
        column.name.trim().toLocaleLowerCase('id-ID') === name.toLocaleLowerCase('id-ID')
    );
    return duplicate ? COLUMN_DUPLICATE_ERROR : null;
  }

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (workspaceId === null) return;
    const nameError = validateName(newName, null);
    if (nameError) {
      setError(nameError);
      return;
    }
    setError(null);
    setPending(true);
    try {
      await createColumn(workspaceId, { name: newName.trim(), is_done: newIsDone });
      await refresh();
      setNewName('');
      setNewIsDone(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError(COLUMN_DUPLICATE_ERROR);
      } else if (err instanceof ApiError && err.status === 404) {
        setError('Workspace tidak ditemukan.');
        await refresh();
      } else {
        setError(err instanceof ApiError ? err.message : 'Gagal menambah kolom. Coba lagi.');
      }
    } finally {
      setPending(false);
    }
  }

  async function handleRename(event: FormEvent<HTMLFormElement>, column: Column) {
    event.preventDefault();
    const nameError = validateName(editName, column.id);
    if (nameError) {
      setError(nameError);
      return;
    }
    const name = editName.trim();
    if (name === column.name) {
      setEditingId(null);
      setError(null);
      return;
    }
    setError(null);
    setPending(true);
    try {
      await updateColumn(column.id, { name });
      await refresh();
      setEditingId(null);
      setEditName('');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError(COLUMN_DUPLICATE_ERROR);
      } else if (err instanceof ApiError && err.status === 404) {
        setError('Kolom tidak ditemukan.');
        setEditingId(null);
        await refresh();
      } else {
        setError(err instanceof ApiError ? err.message : 'Gagal mengubah nama kolom. Coba lagi.');
      }
    } finally {
      setPending(false);
    }
  }

  async function handleToggleDone(column: Column) {
    setError(null);
    setPending(true);
    try {
      await updateColumn(column.id, { is_done: !column.is_done });
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setError('Kolom tidak ditemukan.');
        await refresh();
      } else {
        setError(err instanceof ApiError ? err.message : 'Gagal mengubah tanda kolom selesai.');
      }
    } finally {
      setPending(false);
    }
  }

  async function handleReorder(column: Column, direction: -1 | 1) {
    if (workspaceId === null) return;
    const index = columns.findIndex((item) => item.id === column.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= columns.length) return;
    const ids = columns.map((item) => item.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(target, 0, moved);
    setError(null);
    setPending(true);
    try {
      await reorderColumns(workspaceId, ids);
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setError('Kolom atau workspace tidak ditemukan.');
        await refresh();
      } else {
        setError(err instanceof ApiError ? err.message : 'Gagal mengubah urutan kolom.');
      }
    } finally {
      setPending(false);
    }
  }

  async function handleDelete(column: Column) {
    setError(null);
    setPending(true);
    try {
      await deleteColumn(column.id);
      if (editingId === column.id) {
        setEditingId(null);
        setEditName('');
      }
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError('Kolom tidak dapat dihapus karena masih berisi tugas atau merupakan kolom terakhir.');
        await refresh();
      } else if (err instanceof ApiError && err.status === 404) {
        setError('Kolom tidak ditemukan.');
        await refresh();
      } else {
        setError(err instanceof ApiError ? err.message : 'Gagal menghapus kolom. Coba lagi.');
      }
    } finally {
      setPending(false);
    }
  }

  const content = (
    <>
      <header className="settings-head">
        <div className="settings-head-row">
          <div className="modal-heading">
            {!isMobile && (
              <div className="modal-icon" aria-hidden="true">
                <BoardIcon size={17} />
              </div>
            )}
            <div>
              <Dialog.Title className="modal-title">Kelola Kolom</Dialog.Title>
              {workspaceName && <p className="modal-sub">{workspaceName}</p>}
            </div>
          </div>
          <Dialog.Close asChild>
            <button
              type="button"
              className="modal-close"
              aria-label="Tutup kelola kolom"
              disabled={pending}
            >
              <CloseIcon size={17} />
            </button>
          </Dialog.Close>
        </div>
      </header>
      <Dialog.Description className="sr-only">
        Kelola kolom papan: tambah, ubah nama, tandai selesai, urutkan, dan hapus kolom kosong.
      </Dialog.Description>
      <div className="settings-body column-manager-body">
        <form className="settings-form column-form" onSubmit={handleAdd} noValidate>
          <div className="settings-section-head">
            <h3 className="settings-section-title">Tambah Kolom</h3>
            <span className="settings-hint">Nama 1–40 karakter, unik per workspace</span>
          </div>
          <div className="settings-form-grid">
            <div className="field">
              <label htmlFor="column-new-name">Nama kolom (1–40 karakter)</label>
              <input
                id="column-new-name"
                className="input"
                type="text"
                maxLength={40}
                aria-label="Nama kolom"
                placeholder="Contoh: Tahap Review"
                autoComplete="off"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                disabled={offline || pending}
              />
            </div>
            <div className="field">
              <span className="field-label">Jenis kolom</span>
              <label className="toggle-row">
                <input
                  type="checkbox"
                  className="toggle-input"
                  checked={newIsDone}
                  aria-label="Tandai sebagai kolom selesai"
                  onChange={(event) => setNewIsDone(event.target.checked)}
                  disabled={offline || pending}
                />
                <span className="toggle-switch" aria-hidden="true" />
                <span>Tandai sebagai kolom selesai</span>
              </label>
            </div>
          </div>
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          <div className="settings-form-actions">
            <span className="settings-hint">Kolom baru ditambahkan di urutan paling akhir.</span>
            <button type="submit" className="btn-primary btn-sm" disabled={offline || pending}>
              Tambah Kolom
            </button>
          </div>
        </form>

        <div className="settings-section-head">
          <h3 className="settings-section-title">Daftar Kolom ({columns.length})</h3>
          <span className="settings-hint">Urutan tampil di papan</span>
        </div>
        <ul className="settings-list column-manage-list">
          {columns.map((column, index) => {
            const hasTasks = column.task_count > 0 || column.archived_count > 0;
            const isLast = columns.length <= 1;
            const lockReason = isLast
              ? 'Terkunci: minimal harus ada 1 kolom di workspace.'
              : hasTasks
                ? `Terkunci: masih ada ${column.task_count} tugas aktif / ${column.archived_count} terarsip di kolom ini.`
                : null;
            const deleteDisabled = hasTasks || isLast || offline || pending;
            const reorderDisabled = offline || pending;
            const editing = editingId === column.id;
            return (
              <li
                key={column.id}
                className="manage-row column-manage-item"
                data-column-id={column.id}
              >
                <div className="manage-row-main column-manage-main">
                  {editing ? (
                    <form
                      className="column-edit-form"
                      onSubmit={(event) => void handleRename(event, column)}
                      noValidate
                    >
                      <input
                        className="input"
                        type="text"
                        maxLength={40}
                        aria-label={`Ubah nama kolom ${column.name}`}
                        value={editName}
                        onChange={(event) => setEditName(event.target.value)}
                        disabled={offline || pending}
                      />
                      <button type="submit" className="btn-mini primary" disabled={offline || pending}>
                        Simpan
                      </button>
                      <button
                        type="button"
                        className="btn-mini"
                        onClick={() => {
                          setEditingId(null);
                          setEditName('');
                          setError(null);
                        }}
                        disabled={pending}
                      >
                        Batal
                      </button>
                    </form>
                  ) : (
                    <span className="manage-row-title column-manage-title">
                      <span className="column-manage-name">{column.name}</span>
                      {column.is_done && (
                        <span className="column-done-pill">
                          <CheckIcon size={11} />
                          Selesai
                        </span>
                      )}
                    </span>
                  )}
                  <span className="manage-row-meta column-manage-meta tabular-nums">
                    {column.task_count} aktif · {column.archived_count} arsip
                  </span>
                  {lockReason && (
                    <span className="lock-reason">
                      <LockIcon size={12} />
                      <span>{lockReason}</span>
                    </span>
                  )}
                </div>
                <div className="manage-row-actions column-manage-actions">
                  <button
                    type="button"
                    className="btn-order"
                    aria-label={`Naik urutan kolom ${column.name}`}
                    title="Naik"
                    disabled={reorderDisabled || index === 0}
                    onClick={() => void handleReorder(column, -1)}
                  >
                    <ChevronUpIcon size={13} />
                  </button>
                  <button
                    type="button"
                    className="btn-order"
                    aria-label={`Turun urutan kolom ${column.name}`}
                    title="Turun"
                    disabled={reorderDisabled || index === columns.length - 1}
                    onClick={() => void handleReorder(column, 1)}
                  >
                    <ChevronDownIcon size={13} />
                  </button>
                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      className="toggle-input"
                      checked={column.is_done}
                      aria-label={`Tandai ${column.name} sebagai kolom selesai`}
                      disabled={offline || pending}
                      onChange={() => void handleToggleDone(column)}
                    />
                    <span className="toggle-switch" aria-hidden="true" />
                    <span>Tandai sebagai kolom selesai</span>
                  </label>
                  <button
                    type="button"
                    className="btn-mini"
                    aria-label={`Ubah nama kolom ${column.name}`}
                    disabled={offline || pending}
                    onClick={() => {
                      setEditingId(column.id);
                      setEditName(column.name);
                      setError(null);
                    }}
                  >
                    <EditIcon size={13} />
                    <span className="btn-label">Ubah Nama</span>
                  </button>
                  <button
                    type="button"
                    className="btn-mini danger"
                    aria-label={`Hapus kolom ${column.name}`}
                    title={lockReason ?? 'Hapus kolom'}
                    disabled={deleteDisabled}
                    onClick={() => void handleDelete(column)}
                  >
                    <TrashIcon size={13} />
                    <span className="btn-label">Hapus</span>
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !pending) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        {isMobile ? (
          <Dialog.Content className="sheet columns-modal" aria-modal="true">
            <div className="sheet-handle-wrap" aria-hidden="true">
              <div className="sheet-handle" />
            </div>
            {content}
          </Dialog.Content>
        ) : (
          <Dialog.Content className="modal columns-modal" aria-modal="true">
            {content}
          </Dialog.Content>
        )}
      </Dialog.Portal>
    </Dialog.Root>
  );
}
