import { useEffect, useState, type FormEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, createLabel, deleteLabel, updateLabel } from '../lib/api';
import {
  LABEL_COLOR_LABEL,
  LABEL_COLOR_ORDER,
  type Label,
  type LabelColorToken,
} from '../lib/types';
import { useIsMobile } from '../hooks/useIsMobile';
import { CloseIcon, EditIcon, TagIcon, TrashIcon } from './Icons';

interface LabelManagerDialogProps {
  open: boolean;
  workspaceId: number | null;
  workspaceName: string;
  labels: Label[];
  offline: boolean;
  onClose: () => void;
  onDeleted: (labelId: number) => void;
}

export function LabelManagerDialog({
  open,
  workspaceId,
  workspaceName,
  labels,
  offline,
  onClose,
  onDeleted,
}: LabelManagerDialogProps) {
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const [name, setName] = useState('');
  const [colorToken, setColorToken] = useState<LabelColorToken>('blue');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName('');
    setColorToken('blue');
    setEditingId(null);
    setError(null);
  }, [open]);

  function resetForm() {
    setName('');
    setColorToken('blue');
    setEditingId(null);
    setError(null);
  }

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['labels', workspaceId] }),
      queryClient.invalidateQueries({ queryKey: ['tasks'] }),
      queryClient.invalidateQueries({ queryKey: ['task'] }),
    ]);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (workspaceId === null) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Nama label wajib diisi.');
      return;
    }
    if (trimmed.length > 40) {
      setError('Nama label maksimal 40 karakter.');
      return;
    }
    const duplicate = labels.some(
      (label) =>
        label.id !== editingId &&
        label.name.trim().toLocaleLowerCase('id-ID') === trimmed.toLocaleLowerCase('id-ID')
    );
    if (duplicate) {
      setError('Nama label sudah digunakan di workspace ini.');
      return;
    }
    setError(null);
    setPending(true);
    try {
      if (editingId !== null) {
        await updateLabel(editingId, { name: trimmed, color_token: colorToken });
      } else {
        await createLabel(workspaceId, { name: trimmed, color_token: colorToken });
      }
      await refresh();
      resetForm();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError('Nama label sudah digunakan di workspace ini.');
      } else if (err instanceof ApiError && err.status === 404) {
        setError('Label atau workspace tidak ditemukan.');
        await refresh();
      } else {
        setError(err instanceof ApiError ? err.message : 'Gagal menyimpan label. Coba lagi.');
      }
    } finally {
      setPending(false);
    }
  }

  async function handleDelete(label: Label) {
    setPending(true);
    setError(null);
    try {
      await deleteLabel(label.id);
      if (editingId === label.id) resetForm();
      onDeleted(label.id);
      await refresh();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        onDeleted(label.id);
        await refresh();
      } else {
        setError(err instanceof ApiError ? err.message : 'Gagal menghapus label. Coba lagi.');
      }
    } finally {
      setPending(false);
    }
  }

  const content = (
    <>
      <header className={isMobile ? 'sheet-head-simple' : 'modal-head'}>
        <div className="modal-heading">
          {!isMobile && (
            <div className="modal-icon" aria-hidden="true">
              <TagIcon size={17} />
            </div>
          )}
          <div>
            <Dialog.Title className={isMobile ? 'sheet-title' : 'modal-title'}>Kelola Label</Dialog.Title>
            {workspaceName && <p className="modal-sub">{workspaceName}</p>}
          </div>
        </div>
        <Dialog.Close asChild>
          <button
            type="button"
            className={isMobile ? 'sheet-close' : 'modal-close'}
            aria-label="Tutup kelola label"
            disabled={pending}
          >
            <CloseIcon size={17} />
          </button>
        </Dialog.Close>
      </header>
      <Dialog.Description className="sr-only">
        Kelola label berwarna workspace dengan 8 preset warna.
      </Dialog.Description>
      <div className={isMobile ? 'sheet-list label-manager-body' : 'modal-body label-manager-body'}>
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <ul className="label-manage-list">
          {labels.length === 0 ? (
            <li className="detail-empty">Belum ada label di workspace ini.</li>
          ) : (
            labels.map((label) => (
              <li key={label.id} className="label-manage-item">
                <span className="label-badge" data-color={label.color_token}>
                  <span className="label-dot" aria-hidden="true" />
                  <span>{label.name}</span>
                </span>
                <div className="label-manage-actions">
                  <button
                    type="button"
                    className="ws-action-btn"
                    aria-label={`Ubah label ${label.name}`}
                    disabled={offline || pending}
                    onClick={() => {
                      setEditingId(label.id);
                      setName(label.name);
                      setColorToken(label.color_token);
                      setError(null);
                    }}
                  >
                    <EditIcon size={14} />
                  </button>
                  <button
                    type="button"
                    className="ws-action-btn danger"
                    aria-label={`Hapus label ${label.name}`}
                    disabled={offline || pending}
                    onClick={() => void handleDelete(label)}
                  >
                    <TrashIcon size={14} />
                  </button>
                </div>
              </li>
            ))
          )}
        </ul>

        <form className="label-form" onSubmit={handleSubmit} noValidate>
          <p className="label-form-title">{editingId !== null ? 'Ubah Label' : 'Tambah Label'}</p>
          <div className="field">
            <label htmlFor="label-name">Nama label</label>
            <input
              id="label-name"
              className="input"
              type="text"
              maxLength={40}
              placeholder="Nama label"
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={offline || pending}
            />
          </div>
          <div className="field">
            <span className="field-label">Warna label</span>
            <div className="label-swatch-grid" role="group" aria-label="Pilih warna label">
              {LABEL_COLOR_ORDER.map((token) => (
                <button
                  key={token}
                  type="button"
                  className="label-swatch-btn"
                  data-color={token}
                  aria-label={LABEL_COLOR_LABEL[token]}
                  aria-pressed={colorToken === token}
                  disabled={offline || pending}
                  onClick={() => setColorToken(token)}
                >
                  <span className="label-dot" aria-hidden="true" />
                  <span>{LABEL_COLOR_LABEL[token]}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="label-form-actions">
            {editingId !== null && (
              <button type="button" className="btn-secondary btn-compact" onClick={resetForm} disabled={pending}>
                Batal
              </button>
            )}
            <button type="submit" className="btn-primary btn-compact" disabled={offline || pending}>
              {editingId !== null ? 'Simpan Perubahan' : 'Tambah Label'}
            </button>
          </div>
        </form>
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
          <Dialog.Content className="sheet sheet-compact sheet-labels labels-modal" aria-modal="true">
            <div className="sheet-handle-wrap" aria-hidden="true">
              <div className="sheet-handle" />
            </div>
            {content}
          </Dialog.Content>
        ) : (
          <Dialog.Content className="modal modal-labels labels-modal" aria-modal="true">
            {content}
          </Dialog.Content>
        )}
      </Dialog.Portal>
    </Dialog.Root>
  );
}
