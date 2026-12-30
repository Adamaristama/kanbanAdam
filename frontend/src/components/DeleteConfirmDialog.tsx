import * as Dialog from '@radix-ui/react-dialog';
import { AlertTriangle } from 'lucide-react';
import type { Task } from '../lib/types';

interface DeleteConfirmDialogProps {
  task: Task | null;
  offline: boolean;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function DeleteConfirmDialog({ task, offline, pending, onCancel, onConfirm }: DeleteConfirmDialogProps) {
  return (
    <Dialog.Root
      open={task !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !pending) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="modal" aria-modal="true">
          <header className="modal-head">
            <div className="modal-heading">
              <div className="modal-icon" aria-hidden="true">
                <AlertTriangle size={17} strokeWidth={1.9} />
              </div>
              <Dialog.Title className="modal-title">Hapus Tugas?</Dialog.Title>
            </div>
          </header>
          <div className="modal-body">
            <Dialog.Description>
              {task ? `Tugas "${task.title}" akan dihapus permanen.` : ''}
            </Dialog.Description>
          </div>
          <footer className="modal-foot">
            <button type="button" className="btn-secondary" onClick={onCancel} disabled={pending}>
              Batal
            </button>
            <button type="button" className="btn-danger" onClick={onConfirm} disabled={offline || pending}>
              <AlertTriangle size={15} strokeWidth={1.9} aria-hidden="true" />
              {pending ? 'Menghapus...' : 'Ya, Hapus'}
            </button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
