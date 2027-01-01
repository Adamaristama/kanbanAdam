import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import type { CardTemplate, Column, WorkspaceTemplate } from '../lib/types';
import { ColumnManagerTab } from './ColumnManagerTab';
import { TemplatesTab } from './TemplatesTab';
import { CustomFieldsTab } from './CustomFieldsTab';
import { NotificationsTab } from './NotificationsTab';
import { CloseIcon, SettingsIcon } from './Icons';

export type BoardSettingsTab = 'columns' | 'templates' | 'custom-fields' | 'notifications';

interface BoardSettingsDialogProps {
  open: boolean;
  initialTab: BoardSettingsTab;
  workspaceId: number | null;
  workspaceName: string;
  columns: Column[];
  offline: boolean;
  onClose: () => void;
  onUseCardTemplate: (template: CardTemplate) => void;
  onUseWorkspaceTemplate: (template: WorkspaceTemplate) => void;
}

export function BoardSettingsDialog({
  open,
  initialTab,
  workspaceId,
  workspaceName,
  columns,
  offline,
  onClose,
  onUseCardTemplate,
  onUseWorkspaceTemplate,
}: BoardSettingsDialogProps) {
  const [tab, setTab] = useState<BoardSettingsTab>(initialTab);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="settings-modal" aria-modal="true">
          <header className="settings-head">
            <div className="settings-head-row">
              <div className="modal-heading">
                <div className="modal-icon" aria-hidden="true">
                  <SettingsIcon size={17} />
                </div>
                <div>
                  <Dialog.Title className="modal-title">Atur Papan</Dialog.Title>
                  {workspaceName && <p className="modal-sub">{workspaceName}</p>}
                </div>
              </div>
              <Dialog.Close asChild>
                <button type="button" className="modal-close" aria-label="Tutup atur papan">
                  <CloseIcon size={17} />
                </button>
              </Dialog.Close>
            </div>
            <div className="settings-tabs" role="tablist" aria-label="Tab pengaturan papan">
              <button
                type="button"
                className="settings-tab"
                role="tab"
                aria-selected={tab === 'columns'}
                onClick={() => setTab('columns')}
              >
                Kelola Kolom
              </button>
              <button
                type="button"
                className="settings-tab"
                role="tab"
                aria-selected={tab === 'templates'}
                onClick={() => setTab('templates')}
              >
                Template
              </button>
              <button
                type="button"
                className="settings-tab"
                role="tab"
                aria-selected={tab === 'custom-fields'}
                onClick={() => setTab('custom-fields')}
              >
                Custom Field
              </button>
              <button
                type="button"
                className="settings-tab"
                role="tab"
                aria-selected={tab === 'notifications'}
                onClick={() => setTab('notifications')}
              >
                Notifikasi
              </button>
            </div>
          </header>
          <Dialog.Description className="sr-only">
            Atur papan: kelola kolom workspace, template kartu atau workspace, custom field, dan notifikasi.
          </Dialog.Description>
          {tab === 'columns' ? (
            <ColumnManagerTab workspaceId={workspaceId} columns={columns} offline={offline} />
          ) : tab === 'templates' ? (
            <TemplatesTab
              offline={offline}
              onUseCardTemplate={onUseCardTemplate}
              onUseWorkspaceTemplate={onUseWorkspaceTemplate}
            />
          ) : tab === 'notifications' ? (
            <NotificationsTab offline={offline} />
          ) : (
            <CustomFieldsTab workspaceId={workspaceId} workspaceName={workspaceName} offline={offline} />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
