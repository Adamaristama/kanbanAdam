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
        <Dialog.Content className="modal modal-confirm" aria-modal="true" role="alertdialog">
          <div className="modal-body confirm-body">
            <div className="modal-icon danger" aria-hidden="true">
              <AlertTriangle size={17} strokeWidth={1.9} />
            </div>
            <Dialog.Title className="modal-title">Hapus tugas permanen?</Dialog.Title>
            <Dialog.Description className="confirm-desc">
              {task ? `Tugas "${task.title}" akan dihapus permanen dan tidak dapat dikembalikan.` : ''}
            </Dialog.Description>
          </div>
          <footer className="modal-foot">
            <button type="button" className="btn-secondary" onClick={onCancel} disabled={pending}>
              Batal
            </button>
            <button type="button" className="btn-danger" onClick={onConfirm} disabled={offline || pending}>
              <AlertTriangle size={15} strokeWidth={1.9} aria-hidden="true" />
              {pending ? 'Menghapus...' : 'Hapus Permanen'}
            </button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
