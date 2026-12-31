import { useEffect, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, WifiOff } from 'lucide-react';
import {
  ApiError,
  createTask,
  createWorkspace,
  deleteTask,
  deleteWorkspace,
  listColumns,
  listLabels,
  listTasks,
  listWorkspaces,
  moveTask,
  restoreTask,
  updateTask,
  updateWorkspace,
} from '../lib/api';
import {
  FILTER_ORDER,
  PRIORITY_LABEL,
  type Task,
  type TaskCounts,
  type TaskInput,
  type TaskPatch,
  type TaskPriority,
  type Workspace,
} from '../lib/types';
import { useOnline } from '../hooks/useOnline';
import { TaskCard } from './TaskCard';
import { TaskFormDialog } from './TaskFormDialog';
import { TaskDetailPanel } from './TaskDetailPanel';
import { LabelManagerDialog } from './LabelManagerDialog';
import { ColumnManagerDialog } from './ColumnManagerDialog';
import { ArchiveView } from './ArchiveView';
import { DeleteConfirmDialog } from './DeleteConfirmDialog';
import { WorkspacePanel } from './WorkspacePanel';
import {
  ArchiveIcon,
  BoardIcon,
  BrandMarkIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  FilterIcon,
  FolderIcon,
  LockIcon,
  LogoutIcon,
  PlusIcon,
  SearchEmptyIcon,
  SearchIcon,
  TagIcon,
  TrashIcon,
} from './Icons';

type CreateDialogState = { columnId: number } | null;
type ViewMode = 'board' | 'archive';

const EMPTY_COUNTS: TaskCounts = { semua: 0, tinggi: 0, sedang: 0, rendah: 0 };
const WS_DELETE_ERROR =
  'Workspace tidak dapat dihapus karena masih memiliki tugas atau merupakan workspace terakhir.';

function workspaceErrorMessage(err: unknown, mode: 'save' | 'delete'): string {
  if (err instanceof ApiError) {
    if (mode === 'delete') {
      if (err.status === 409) return WS_DELETE_ERROR;
      if (err.status === 404) return 'Workspace sudah tidak ada. Daftar telah disegarkan.';
    } else {
      if (err.status === 409) return 'Nama workspace sudah digunakan.';
      if (err.status === 404) return 'Workspace tidak ditemukan.';
      if (err.status === 400) return 'Data workspace tidak valid.';
    }
    return err.message;
  }
  return mode === 'delete' ? 'Gagal menghapus workspace. Coba lagi.' : 'Gagal menyimpan workspace. Coba lagi.';
}

interface BoardPageProps {
  onLogout: () => void;
  logoutError?: string | null;
  loggingOut?: boolean;
}

export function BoardPage({ onLogout, logoutError, loggingOut = false }: BoardPageProps) {
  const queryClient = useQueryClient();
  const online = useOnline();
  const [q, setQ] = useState('');
  const [priority, setPriority] = useState<'' | TaskPriority>('');
  const [labelId, setLabelId] = useState<number | null>(null);
  const [view, setView] = useState<ViewMode>('board');
  const [dialogState, setDialogState] = useState<CreateDialogState>(null);
  const [detailTaskId, setDetailTaskId] = useState<number | null>(null);
  const [labelManagerOpen, setLabelManagerOpen] = useState(false);
  const [columnManagerOpen, setColumnManagerOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [workspaceParam, setWorkspaceParam] = useState<string | null>(
    () => new URLSearchParams(window.location.search).get('workspace')
  );
  const [workspaceSheetOpen, setWorkspaceSheetOpen] = useState(false);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [deleteWorkspaceTarget, setDeleteWorkspaceTarget] = useState<Workspace | null>(null);
  const [workspaceSheetError, setWorkspaceSheetError] = useState<string | null>(null);

  const workspacesQuery = useQuery({
    queryKey: ['workspaces'],
    queryFn: listWorkspaces,
  });
  const workspaces = workspacesQuery.data ?? [];

  const activeWorkspace = useMemo(() => {
    if (workspaces.length === 0) return null;
    const requested = Number(workspaceParam);
    if (Number.isInteger(requested) && requested > 0) {
      const found = workspaces.find((workspace) => workspace.id === requested);
      if (found) return found;
    }
    return workspaces[0];
  }, [workspaces, workspaceParam]);
  const activeWorkspaceId = activeWorkspace?.id ?? null;

  const columnsQuery = useQuery({
    queryKey: ['columns', activeWorkspaceId],
    queryFn: () => listColumns(activeWorkspaceId ?? 0),
    enabled: activeWorkspaceId !== null,
  });
  const columns = columnsQuery.data ?? [];

  useEffect(() => {
    if (!activeWorkspace) return;
    const current = new URLSearchParams(window.location.search).get('workspace');
    if (current !== String(activeWorkspace.id)) {
      const url = new URL(window.location.href);
      url.searchParams.set('workspace', String(activeWorkspace.id));
      window.history.replaceState({}, '', url.toString());
      setWorkspaceParam(String(activeWorkspace.id));
    }
  }, [activeWorkspace]);

  useEffect(() => {
    const sync = () => {
      setWorkspaceParam(new URLSearchParams(window.location.search).get('workspace'));
      setQ('');
      setPriority('');
      setLabelId(null);
      setView('board');
      setActionMessage(null);
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  const labelsQuery = useQuery({
    queryKey: ['labels', activeWorkspaceId],
    queryFn: () => listLabels(activeWorkspaceId ?? 0),
    enabled: activeWorkspaceId !== null,
  });
  const labels = labelsQuery.data ?? [];

  useEffect(() => {
    if (labelId === null || !labelsQuery.isSuccess) return;
    if (!labels.some((label) => label.id === labelId)) {
      setLabelId(null);
    }
  }, [labelId, labels, labelsQuery.isSuccess]);

  const trimmedQ = q.trim();
  const tasksQuery = useQuery({
    queryKey: ['tasks', activeWorkspaceId, trimmedQ, priority, labelId],
    queryFn: () => listTasks(activeWorkspaceId ?? 0, trimmedQ, priority, labelId, false),
    enabled: activeWorkspaceId !== null && view === 'board',
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === activeWorkspaceId ? previousData : undefined,
  });

  const archiveQuery = useQuery({
    queryKey: ['tasks', 'archive', activeWorkspaceId],
    queryFn: () => listTasks(activeWorkspaceId ?? 0, '', '', null, true),
    enabled: activeWorkspaceId !== null && view === 'archive',
  });

  const createMutation = useMutation({
    mutationFn: createTask,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['tasks'] }),
        queryClient.invalidateQueries({ queryKey: ['columns'] }),
        queryClient.invalidateQueries({ queryKey: ['workspaces'] }),
      ]);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: TaskPatch }) => updateTask(id, patch),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['tasks'] }),
        queryClient.invalidateQueries({ queryKey: ['task'] }),
        queryClient.invalidateQueries({ queryKey: ['columns'] }),
        queryClient.invalidateQueries({ queryKey: ['workspaces'] }),
      ]);
    },
  });

  const orderMutation = useMutation({
    mutationFn: ({
      id,
      columnId,
      targetIndex,
    }: {
      id: number;
      columnId: number;
      targetIndex: number;
    }) => moveTask(id, { column_id: columnId, target_index: targetIndex }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['tasks'] }),
        queryClient.invalidateQueries({ queryKey: ['task'] }),
        queryClient.invalidateQueries({ queryKey: ['columns'] }),
        queryClient.invalidateQueries({ queryKey: ['workspaces'] }),
      ]);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteTask(id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['tasks'] }),
        queryClient.invalidateQueries({ queryKey: ['task'] }),
        queryClient.invalidateQueries({ queryKey: ['columns'] }),
        queryClient.invalidateQueries({ queryKey: ['workspaces'] }),
      ]);
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (id: number) => restoreTask(id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['tasks'] }),
        queryClient.invalidateQueries({ queryKey: ['task'] }),
        queryClient.invalidateQueries({ queryKey: ['columns'] }),
        queryClient.invalidateQueries({ queryKey: ['workspaces'] }),
      ]);
    },
  });

  const createWorkspaceMutation = useMutation({ mutationFn: createWorkspace });
  const updateWorkspaceMutation = useMutation({
    mutationFn: ({ id, name }: { id: number; name: string }) => updateWorkspace(id, { name }),
  });
  const deleteWorkspaceMutation = useMutation({ mutationFn: (id: number) => deleteWorkspace(id) });

  const fallback404Ref = useRef<number | null>(null);
  useEffect(() => {
    const err = tasksQuery.error;
    if (!(err instanceof ApiError) || err.status !== 404 || activeWorkspaceId === null) return;
    if (fallback404Ref.current === activeWorkspaceId) return;
    fallback404Ref.current = activeWorkspaceId;
    setQ('');
    setPriority('');
    setLabelId(null);
    void queryClient.invalidateQueries({ queryKey: ['workspaces'] });
  }, [tasksQuery.error, activeWorkspaceId, queryClient]);

  const tasksData = tasksQuery.data;
  const items = tasksData?.items ?? [];
  const serverCounts = tasksData?.counts ?? EMPTY_COUNTS;
  const archivedCount = activeWorkspace?.archived_count ?? tasksData?.archived_count ?? 0;

  const columnTasks = useMemo(() => {
    const result = new Map<number, Task[]>();
    for (const column of columns) result.set(column.id, []);
    for (const task of items) {
      const bucket = result.get(task.column_id);
      if (bucket) {
        bucket.push(task);
      } else {
        console.warn('Tugas dengan kolom tidak dikenal diabaikan.');
      }
    }
    return result;
  }, [columns, items]);

  const isFiltered = trimmedQ !== '' || priority !== '' || labelId !== null;
  const mutationBusy =
    createMutation.isPending ||
    updateMutation.isPending ||
    orderMutation.isPending ||
    deleteMutation.isPending;
  const workspaceBusy =
    createWorkspaceMutation.isPending || updateWorkspaceMutation.isPending || deleteWorkspaceMutation.isPending;
  const controlsDisabled = !online || mutationBusy;
  const anySheetOpen =
    workspaceSheetOpen || filterSheetOpen || labelManagerOpen || columnManagerOpen || detailTaskId !== null;
  const firstColumnId = columns[0]?.id ?? null;
  const totalTasks = activeWorkspace?.task_count ?? 0;
  const activeLabel = labelId !== null ? labels.find((label) => label.id === labelId) ?? null : null;

  function filterCount(value: '' | TaskPriority): number {
    return serverCounts[value === '' ? 'semua' : value];
  }

  function selectWorkspace(id: number) {
    setQ('');
    setPriority('');
    setLabelId(null);
    setView('board');
    setActionMessage(null);
    setWorkspaceSheetError(null);
    setWorkspaceParam(String(id));
    const url = new URL(window.location.href);
    url.searchParams.set('workspace', String(id));
    window.history.replaceState({}, '', url.toString());
    setWorkspaceSheetOpen(false);
  }

  function resetFilters() {
    setQ('');
    setPriority('');
    setLabelId(null);
    setActionMessage(null);
  }

  function openArchive() {
    setView('archive');
    setWorkspaceSheetOpen(false);
    setFilterSheetOpen(false);
    setActionMessage(null);
  }

  function openLabels() {
    setWorkspaceSheetOpen(false);
    setFilterSheetOpen(false);
    setLabelManagerOpen(true);
  }

  function openColumns() {
    setWorkspaceSheetOpen(false);
    setFilterSheetOpen(false);
    setColumnManagerOpen(true);
  }

  async function refreshAfter404() {
    setActionMessage('Tugas sudah tidak ada. Daftar telah disegarkan.');
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['tasks'] }),
      queryClient.invalidateQueries({ queryKey: ['columns'] }),
      queryClient.invalidateQueries({ queryKey: ['workspaces'] }),
    ]);
  }

  async function handleFormSubmit(input: TaskInput) {
    try {
      if (activeWorkspaceId === null) {
        throw new Error('Workspace aktif belum siap.');
      }
      await createMutation.mutateAsync({ ...input, workspace_id: activeWorkspaceId });
      setDialogState(null);
      setActionMessage(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        await refreshAfter404();
      }
      throw err;
    }
  }

  async function handleAddWorkspace(name: string) {
    try {
      const result = await createWorkspaceMutation.mutateAsync({ name });
      await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
      selectWorkspace(result.item.id);
    } catch (err) {
      throw new Error(workspaceErrorMessage(err, 'save'));
    }
  }

  async function handleRenameWorkspace(id: number, name: string) {
    try {
      await updateWorkspaceMutation.mutateAsync({ id, name });
      await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
      }
      throw new Error(workspaceErrorMessage(err, 'save'));
    }
  }

  async function handleDeleteWorkspace() {
    if (!deleteWorkspaceTarget) return;
    const target = deleteWorkspaceTarget;
    setActionMessage(null);
    setWorkspaceSheetError(null);
    try {
      await deleteWorkspaceMutation.mutateAsync(target.id);
      setDeleteWorkspaceTarget(null);
      const remaining = workspaces.filter((workspace) => workspace.id !== target.id);
      await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
      if (activeWorkspaceId === target.id && remaining[0]) {
        selectWorkspace(remaining[0].id);
      }
    } catch (err) {
      setDeleteWorkspaceTarget(null);
      const message =
        err instanceof ApiError && (err.status === 404 || err.status === 409)
          ? workspaceErrorMessage(err, 'delete')
          : err instanceof ApiError
            ? err.message
            : 'Gagal menghapus workspace. Coba lagi.';
      setActionMessage(message);
      setWorkspaceSheetError(message);
      if (err instanceof ApiError && (err.status === 404 || err.status === 409)) {
        await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
      }
    }
  }

  async function handleMove(task: Task, columnId: number) {
    if (columnId === task.column_id) return;
    setActionMessage(null);
    try {
      await updateMutation.mutateAsync({ id: task.id, patch: { column_id: columnId } });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        await refreshAfter404();
      } else {
        setActionMessage(err instanceof ApiError ? err.message : 'Gagal memindahkan kolom tugas.');
      }
    }
  }

  async function handleReorder(task: Task, columnId: number, targetIndex: number) {
    setActionMessage(null);
    try {
      await orderMutation.mutateAsync({ id: task.id, columnId, targetIndex });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        await refreshAfter404();
      } else {
        setActionMessage(err instanceof ApiError ? err.message : 'Gagal mengubah urutan kartu.');
      }
    }
  }

  async function handleRestore(task: Task) {
    setActionMessage(null);
    try {
      await restoreMutation.mutateAsync(task.id);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        await refreshAfter404();
      } else {
        setActionMessage(err instanceof ApiError ? err.message : 'Gagal memulihkan tugas.');
      }
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    setActionMessage(null);
    try {
      await deleteMutation.mutateAsync(id);
      setDeleteTarget(null);
      if (detailTaskId === id) setDetailTaskId(null);
    } catch (err) {
      setDeleteTarget(null);
      if (err instanceof ApiError && err.status === 404) {
        setDetailTaskId(null);
        await refreshAfter404();
      } else {
        setActionMessage(err instanceof ApiError ? err.message : 'Gagal menghapus tugas.');
      }
    }
  }

  function handleDetailNotFound() {
    setDetailTaskId(null);
    setActionMessage('Tugas sudah tidak ada. Daftar telah disegarkan.');
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: ['tasks'] }),
      queryClient.invalidateQueries({ queryKey: ['columns'] }),
      queryClient.invalidateQueries({ queryKey: ['workspaces'] }),
    ]);
  }

  const tasksError =
    tasksQuery.error instanceof ApiError
      ? tasksQuery.error.message
      : 'Gagal memuat daftar tugas. Coba lagi.';
  const archiveError =
    archiveQuery.error instanceof ApiError
      ? archiveQuery.error.message
      : archiveQuery.error
        ? 'Gagal memuat daftar arsip. Coba lagi.'
        : null;

  function renderFilters(ariaLabel: string) {
    return (
      <div className="filter-group" role="group" aria-label={ariaLabel}>
        {FILTER_ORDER.map((option) => (
          <button
            key={option.value || 'semua'}
            type="button"
            className="filter-pill"
            aria-pressed={priority === option.value}
            onClick={() => setPriority(option.value)}
          >
            {option.label} <span className="pill-count tabular-nums">{filterCount(option.value)}</span>
          </button>
        ))}
      </div>
    );
  }

  function renderLabelFilters(ariaLabel: string, includeSemuaLabel = false, closeOnSelect = false) {
    return (
      <div className="label-filter-group" role="group" aria-label={ariaLabel}>
        <button
          type="button"
          className="label-filter-chip"
          aria-pressed={labelId === null}
          onClick={() => {
            setLabelId(null);
            if (closeOnSelect) setFilterSheetOpen(false);
          }}
        >
          {includeSemuaLabel ? 'Semua Label' : 'Semua'}
        </button>
        {labels.map((label) => (
          <button
            key={label.id}
            type="button"
            className="label-filter-chip"
            data-color={label.color_token}
            aria-pressed={labelId === label.id}
            onClick={() => {
              setLabelId(labelId === label.id ? null : label.id);
              if (closeOnSelect) setFilterSheetOpen(false);
            }}
          >
            <span className="label-dot" aria-hidden="true" />
            <span>{label.name}</span>
          </button>
        ))}
      </div>
    );
  }

  const workspacePanelProps = {
    workspaces,
    activeId: activeWorkspaceId,
    archivedCount,
    offline: !online,
    busy: workspaceBusy,
    onSelect: (workspace: Workspace) => selectWorkspace(workspace.id),
    onAdd: handleAddWorkspace,
    onRename: handleRenameWorkspace,
    onDelete: (workspace: Workspace) => {
      setActionMessage(null);
      setDeleteWorkspaceTarget(workspace);
    },
    onOpenArchive: openArchive,
    onOpenLabels: openLabels,
    onOpenColumns: openColumns,
  };

  return (
    <div className="app">
      <aside className="sidebar" aria-label="Navigasi samping">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <BrandMarkIcon size={21} />
          </div>
          <div className="brand-copy">
            <p className="brand-name">
              Kanban Pribadi <span className="brand-badge">PWA</span>
            </p>
            <p className="brand-sub">Ruang kerja harian</p>
          </div>
        </div>

        <button
          type="button"
          className="btn-primary"
          onClick={() => {
            if (firstColumnId !== null) setDialogState({ columnId: firstColumnId });
          }}
          disabled={!online || firstColumnId === null}
        >
          <PlusIcon size={16} />
          <span>Tambah Tugas</span>
        </button>

        <WorkspacePanel variant="desktop" {...workspacePanelProps} />

        <div className="sidebar-archive-wrap">
          <button
            type="button"
            className="sidebar-archive-btn"
            aria-pressed={view === 'archive'}
            onClick={openArchive}
          >
            <span className="sidebar-archive-label">
              <ArchiveIcon size={15} />
              <span>Arsip</span>
            </span>
            {' '}
            <span className="archive-count-pill tabular-nums">({archivedCount})</span>
          </button>
        </div>

        <div className="sidebar-footer">
          <span className="session-note">
            <LockIcon size={14} />
            <span>Sesi pribadi aktif</span>
          </span>
          <button type="button" className="logout-btn" onClick={onLogout} disabled={!online || loggingOut}>
            <LogoutIcon size={16} />
            <span>Keluar</span>
          </button>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar-desktop">
          <div className="topbar-row">
            <div className="page-heading">
              <p className="page-kicker">{view === 'archive' ? 'Arsip Tugas' : 'Papan Tugas'}</p>
              <h1 className="page-title">{activeWorkspace?.name ?? 'Papan Tugas'}</h1>
            </div>
            <div className="topbar-actions">
              <span className="page-meta tabular-nums">{totalTasks} tugas</span>
              <button
                type="button"
                className="btn-secondary btn-compact"
                onClick={openColumns}
                disabled={!online || activeWorkspaceId === null}
              >
                <BoardIcon size={14} />
                <span>Kelola Kolom</span>
              </button>
              <button type="button" className="btn-secondary btn-compact" onClick={openLabels} disabled={!online}>
                <TagIcon size={14} />
                <span>Kelola Label</span>
              </button>
            </div>
          </div>
          {view === 'board' && (
            <div className="toolbar topbar-filters-row" role="search">
              <div className="search-field">
                <label className="sr-only" htmlFor="search-desktop">
                  Cari judul atau deskripsi
                </label>
                <SearchIcon size={16} />
                <input
                  id="search-desktop"
                  type="search"
                  placeholder="Cari judul atau deskripsi..."
                  autoComplete="off"
                  value={q}
                  onChange={(event) => setQ(event.target.value)}
                />
                {q.length > 0 && (
                  <button
                    type="button"
                    className="search-clear"
                    aria-label="Hapus pencarian"
                    onClick={() => setQ('')}
                  >
                    ×
                  </button>
                )}
              </div>
              <span className="toolbar-label">Prioritas</span>
              {renderFilters('Filter prioritas')}
              <span className="toolbar-divider" aria-hidden="true" />
              <div className="label-filter-wrap">
                <span className="toolbar-label">Label:</span>
                {renderLabelFilters('Filter label')}
              </div>
            </div>
          )}
        </header>

        <header className="mobile-header">
          <div className="mobile-row1">
            <button
              type="button"
              className="mobile-ws-trigger"
              aria-label="Pilih workspace"
              aria-haspopup="dialog"
              aria-expanded={workspaceSheetOpen}
              aria-controls="workspace-sheet"
              onClick={() => {
                setFilterSheetOpen(false);
                setWorkspaceSheetError(null);
                setWorkspaceSheetOpen(true);
              }}
            >
              <FolderIcon size={18} />
              <span className="mobile-ws-name">{activeWorkspace?.name ?? 'Workspace'}</span>
              <span className="mobile-ws-count tabular-nums">· {totalTasks}</span>
              <ChevronDownIcon size={14} />
            </button>
            <div className="mobile-header-actions">
              <span className="mobile-count tabular-nums">{totalTasks} tugas</span>
              <button
                type="button"
                className="mobile-archive-btn"
                aria-pressed={view === 'archive'}
                onClick={openArchive}
              >
                <ArchiveIcon size={14} />
                <span className="tabular-nums">Arsip ({archivedCount})</span>
              </button>
            </div>
          </div>
          {view === 'board' && (
            <>
              <div className="mobile-search-row">
                <div className="search-field">
                  <label className="sr-only" htmlFor="search-mobile">
                    Cari judul atau deskripsi
                  </label>
                  <SearchIcon size={16} />
                  <input
                    id="search-mobile"
                    type="search"
                    placeholder="Cari judul atau deskripsi..."
                    autoComplete="off"
                    value={q}
                    onChange={(event) => setQ(event.target.value)}
                  />
                  {q.length > 0 && (
                    <button
                      type="button"
                      className="search-clear"
                      aria-label="Hapus pencarian"
                      onClick={() => setQ('')}
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
              {(priority !== '' || activeLabel) && (
                <div className="mobile-filter-row mobile-active-filters">
                  {priority !== '' && (
                    <button type="button" className="mobile-filter-chip" onClick={() => setPriority('')}>
                      <span>Prioritas: {PRIORITY_LABEL[priority]}</span>
                      <span aria-hidden="true">×</span>
                    </button>
                  )}
                  {activeLabel && (
                    <button type="button" className="mobile-filter-chip" onClick={() => setLabelId(null)}>
                      <span>Label: {activeLabel.name}</span>
                      <span aria-hidden="true">×</span>
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </header>

        <main className="board-wrap">
          {logoutError && (
            <div className="banner banner-danger" role="alert">
              <AlertTriangle size={16} strokeWidth={1.9} aria-hidden="true" />
              <p>{logoutError}</p>
            </div>
          )}

          {!online && (
            <div className="banner banner-warning" role="status">
              <WifiOff size={16} strokeWidth={1.9} aria-hidden="true" />
              <p>Anda sedang offline. Perubahan tidak dapat dikirim.</p>
            </div>
          )}

          {actionMessage && (
            <div className="banner banner-danger" role="alert">
              <AlertTriangle size={16} strokeWidth={1.9} aria-hidden="true" />
              <p>{actionMessage}</p>
              <button type="button" className="text-btn" aria-label="Tutup pesan" onClick={() => setActionMessage(null)}>
                <CloseIcon size={14} />
              </button>
            </div>
          )}

          {workspacesQuery.isError && (
            <div className="banner banner-danger" role="alert">
              <AlertTriangle size={16} strokeWidth={1.9} aria-hidden="true" />
              <p>
                {workspacesQuery.error instanceof ApiError
                  ? workspacesQuery.error.message
                  : 'Gagal memuat daftar workspace. Coba lagi.'}
              </p>
              <button type="button" className="btn-secondary" onClick={() => workspacesQuery.refetch()}>
                Coba Lagi
              </button>
            </div>
          )}

          {view === 'archive' ? (
            <ArchiveView
              workspaceName={activeWorkspace?.name ?? ''}
              tasks={archiveQuery.data?.items ?? []}
              loading={archiveQuery.isPending}
              error={archiveError}
              offline={!online}
              busy={restoreMutation.isPending || deleteMutation.isPending}
              onBack={() => setView('board')}
              onRetry={() => archiveQuery.refetch()}
              onOpenDetail={(task) => setDetailTaskId(task.id)}
              onRestore={(task) => void handleRestore(task)}
              onDelete={(task) => setDeleteTarget(task)}
            />
          ) : (tasksQuery.isPending || columnsQuery.isPending) && !workspacesQuery.isError ? (
            <div className="board" aria-busy="true" data-testid="board-loading">
              {[0, 1, 2].map((slot) => (
                <section className="column" key={slot} aria-label="Memuat kolom">
                  <div className="skeleton-head" />
                  <div className="skeleton-card" />
                  <div className="skeleton-card" />
                </section>
              ))}
            </div>
          ) : (
            <>
              {tasksQuery.isError &&
                !(tasksQuery.error instanceof ApiError && tasksQuery.error.status === 404) && (
                <div className="banner banner-danger" role="alert">
                  <AlertTriangle size={16} strokeWidth={1.9} aria-hidden="true" />
                  <p>{tasksError}</p>
                  <button type="button" className="btn-secondary" onClick={() => tasksQuery.refetch()}>
                    Coba Lagi
                  </button>
                </div>
              )}

              {columnsQuery.isError && (
                <div className="banner banner-danger" role="alert">
                  <AlertTriangle size={16} strokeWidth={1.9} aria-hidden="true" />
                  <p>
                    {columnsQuery.error instanceof ApiError
                      ? columnsQuery.error.message
                      : 'Gagal memuat daftar kolom. Coba lagi.'}
                  </p>
                  <button type="button" className="btn-secondary" onClick={() => columnsQuery.refetch()}>
                    Coba Lagi
                  </button>
                </div>
              )}

              {tasksQuery.data && columnsQuery.isSuccess && isFiltered && items.length === 0 ? (
                <div className="board-empty">
                  <div className="board-empty-icon" aria-hidden="true">
                    <SearchEmptyIcon size={22} />
                  </div>
                  <h2>Tidak ada tugas yang cocok</h2>
                  <p>Coba kata kunci lain atau kembalikan filter prioritas &amp; label ke Semua.</p>
                  <button type="button" className="btn-secondary" onClick={resetFilters}>
                    Reset pencarian &amp; filter
                  </button>
                </div>
              ) : tasksQuery.data && columnsQuery.isSuccess ? (
                <section className="board" aria-label="Papan Kanban">
                  {columns.map((column) => {
                    const list = columnTasks.get(column.id) ?? [];
                    return (
                      <section
                        className="column"
                        key={column.id}
                        data-column-id={column.id}
                        data-done={column.is_done ? 'true' : 'false'}
                        aria-labelledby={`column-title-${column.id}`}
                      >
                        <header className="column-head">
                          <div className="column-title-group">
                            <span className="column-dot" aria-hidden="true" />
                            <h2 className="column-name" id={`column-title-${column.id}`}>
                              {column.name}
                            </h2>
                            {column.is_done && (
                              <span className="column-done-pill">
                                <CheckIcon size={11} />
                                Selesai
                              </span>
                            )}
                            <span className="column-count" data-testid={`count-${column.id}`}>
                              {list.length}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={`Tambah tugas di kolom ${column.name}`}
                            disabled={controlsDisabled}
                            onClick={() => setDialogState({ columnId: column.id })}
                          >
                            <PlusIcon size={15} />
                          </button>
                        </header>

                        {list.length === 0 ? (
                          <div className="column-empty">
                            <strong>Belum ada tugas</strong>
                            {totalTasks === 0
                              ? 'Tambah tugas lewat tombol +'
                              : 'Tidak ada tugas yang cocok di kolom ini.'}
                          </div>
                        ) : (
                          <div className="cards">
                            {list.map((task, index) => (
                              <TaskCard
                                key={task.id}
                                task={task}
                                columns={columns}
                                disabled={controlsDisabled}
                                orderDisabled={
                                  controlsDisabled ||
                                  isFiltered ||
                                  tasksQuery.isPlaceholderData ||
                                  tasksQuery.isFetching
                                }
                                orderIndex={index}
                                isFirst={index === 0}
                                isLast={index === list.length - 1}
                                onMoveColumn={handleMove}
                                onReorder={handleReorder}
                                onOpenDetail={(item) => setDetailTaskId(item.id)}
                              />
                            ))}
                          </div>
                        )}
                      </section>
                    );
                  })}
                  <button
                    type="button"
                    className="column-add-column-ghost"
                    aria-label="+ Tambah Kolom"
                    onClick={openColumns}
                    disabled={!online}
                  >
                    <PlusIcon size={15} />
                    <span>Tambah Kolom</span>
                  </button>
                </section>
              ) : null}
            </>
          )}
        </main>
      </div>

      <nav className="mobile-bottom-nav" aria-label="Navigasi mobile">
        <button
          type="button"
          className="bottom-nav-item"
          aria-current={!anySheetOpen && view === 'board' ? 'page' : undefined}
          onClick={() => {
            setView('board');
            setWorkspaceSheetOpen(false);
            setFilterSheetOpen(false);
          }}
        >
          <BoardIcon size={20} />
          <span>Papan</span>
        </button>
        <button
          type="button"
          className="bottom-nav-item"
          aria-expanded={workspaceSheetOpen}
          aria-controls="workspace-sheet"
          onClick={() => {
            setFilterSheetOpen(false);
            setWorkspaceSheetError(null);
            setWorkspaceSheetOpen((open) => !open);
          }}
        >
          <FolderIcon size={20} />
          <span>Workspace</span>
        </button>
        <button
          type="button"
          className="bottom-nav-item primary"
          disabled={!online || firstColumnId === null}
          onClick={() => {
            setWorkspaceSheetOpen(false);
            setFilterSheetOpen(false);
            if (firstColumnId !== null) setDialogState({ columnId: firstColumnId });
          }}
        >
          <PlusIcon size={20} />
          <span>Tambah</span>
        </button>
        <button
          type="button"
          className="bottom-nav-item"
          aria-expanded={filterSheetOpen}
          aria-controls="filter-sheet"
          onClick={() => {
            setWorkspaceSheetOpen(false);
            setFilterSheetOpen((open) => !open);
          }}
        >
          <FilterIcon size={20} />
          <span>Filter</span>
          {(priority !== '' || labelId !== null) && <span className="bottom-nav-dot" aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="bottom-nav-item logout"
          onClick={onLogout}
          disabled={!online || loggingOut}
        >
          <LogoutIcon size={20} />
          <span>Keluar</span>
        </button>
      </nav>

      {dialogState && firstColumnId !== null && (
        <TaskFormDialog
          key={`create-${dialogState.columnId}`}
          open
          defaultColumnId={dialogState.columnId}
          columns={columns}
          workspaceName={activeWorkspace?.name ?? ''}
          labels={labels}
          offline={!online}
          onClose={() => setDialogState(null)}
          onSubmit={handleFormSubmit}
        />
      )}

      <TaskDetailPanel
        key={detailTaskId ?? 'closed'}
        taskId={detailTaskId}
        workspaceName={activeWorkspace?.name ?? ''}
        columns={columns}
        labels={labels}
        offline={!online}
        onClose={() => setDetailTaskId(null)}
        onNotFound={handleDetailNotFound}
        onRequestDelete={(task) => setDeleteTarget(task)}
        onOpenLabels={() => {
          setDetailTaskId(null);
          setLabelManagerOpen(true);
        }}
      />

      <LabelManagerDialog
        open={labelManagerOpen}
        workspaceId={activeWorkspaceId}
        workspaceName={activeWorkspace?.name ?? ''}
        labels={labels}
        offline={!online}
        onClose={() => setLabelManagerOpen(false)}
        onDeleted={(deletedId) => {
          if (labelId === deletedId) setLabelId(null);
        }}
      />

      <ColumnManagerDialog
        open={columnManagerOpen}
        workspaceId={activeWorkspaceId}
        workspaceName={activeWorkspace?.name ?? ''}
        columns={columns}
        offline={!online}
        onClose={() => setColumnManagerOpen(false)}
      />

      <DeleteConfirmDialog
        task={deleteTarget}
        offline={!online}
        pending={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />

      <Dialog.Root
        open={workspaceSheetOpen}
        onOpenChange={(open) => {
          if (!open) {
            setWorkspaceSheetOpen(false);
            setWorkspaceSheetError(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content id="workspace-sheet" className="sheet sheet-compact" aria-modal="true">
            <div className="sheet-handle-wrap" aria-hidden="true">
              <div className="sheet-handle" />
            </div>
            <header className="sheet-head-simple">
              <Dialog.Title className="sheet-title">Workspace</Dialog.Title>
              <Dialog.Close asChild>
                <button type="button" className="sheet-close" aria-label="Tutup daftar workspace">
                  <CloseIcon size={18} />
                </button>
              </Dialog.Close>
            </header>
            <Dialog.Description className="sr-only">
              Daftar dan pengelolaan workspace.
            </Dialog.Description>
            <div className="sheet-list">
              {workspaceSheetError && (
                <p className="ws-inline-error" role="alert">
                  {workspaceSheetError}
                </p>
              )}
              <WorkspacePanel variant="sheet" {...workspacePanelProps} />
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root
        open={filterSheetOpen}
        onOpenChange={(open) => {
          if (!open) setFilterSheetOpen(false);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content id="filter-sheet" className="sheet sheet-compact" aria-modal="true">
            <div className="sheet-handle-wrap" aria-hidden="true">
              <div className="sheet-handle" />
            </div>
            <header className="sheet-head-simple">
              <Dialog.Title className="sheet-title">Filter Papan</Dialog.Title>
              <div className="sheet-head-actions">
                {(priority !== '' || labelId !== null) && (
                  <button
                    type="button"
                    className="sheet-reset-btn"
                    onClick={() => {
                      setPriority('');
                      setLabelId(null);
                      setFilterSheetOpen(false);
                    }}
                  >
                    Reset
                  </button>
                )}
                <Dialog.Close asChild>
                  <button type="button" className="sheet-close" aria-label="Tutup filter papan">
                    <CloseIcon size={18} />
                  </button>
                </Dialog.Close>
              </div>
            </header>
            <Dialog.Description className="sr-only">Pilih filter prioritas dan label tugas.</Dialog.Description>
            <div className="sheet-list filter-sheet-list">
              <p className="filter-sheet-section-label">Prioritas</p>
              <div className="filter-sheet-priorities" role="group" aria-label="Pilih filter prioritas">
                {FILTER_ORDER.map((option) => (
                  <button
                    key={option.value || 'semua'}
                    type="button"
                    className="filter-sheet-opt"
                    aria-pressed={priority === option.value}
                    onClick={() => {
                      setPriority(option.value);
                      setFilterSheetOpen(false);
                    }}
                  >
                    <span className="opt-left">
                      <span className="filter-dot" data-tone={option.value || 'semua'} aria-hidden="true" />
                      <span>{option.label}</span>
                    </span>{' '}
                    <span className="opt-right">
                      <span className="opt-count tabular-nums">{filterCount(option.value)}</span>
                      <span className="opt-check" aria-hidden="true">
                        <CheckIcon size={16} />
                      </span>
                    </span>
                  </button>
                ))}
              </div>

              <div className="sheet-divider" aria-hidden="true" />
              <p className="filter-sheet-section-label">Label</p>
              {renderLabelFilters('Pilih filter label', true, true)}
              <button type="button" className="sheet-add-btn" onClick={openLabels} disabled={!online}>
                <TagIcon size={15} />
                <span>Kelola Label</span>
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root
        open={deleteWorkspaceTarget !== null}
        onOpenChange={(open) => {
          if (!open && !deleteWorkspaceMutation.isPending) setDeleteWorkspaceTarget(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="modal modal-confirm" aria-modal="true" role="alertdialog">
            <div className="modal-body confirm-body">
              <div className="modal-icon danger" aria-hidden="true">
                <TrashIcon size={17} />
              </div>
              <Dialog.Title className="modal-title">Hapus workspace?</Dialog.Title>
              <Dialog.Description className="confirm-desc">
                {deleteWorkspaceTarget
                  ? `Workspace "${deleteWorkspaceTarget.name}" akan dihapus permanen.`
                  : ''}
              </Dialog.Description>
            </div>
            <footer className="modal-foot">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setDeleteWorkspaceTarget(null)}
                disabled={deleteWorkspaceMutation.isPending}
              >
                Batal
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={() => void handleDeleteWorkspace()}
                disabled={!online || deleteWorkspaceMutation.isPending}
              >
                {deleteWorkspaceMutation.isPending ? 'Menghapus...' : 'Hapus'}
              </button>
            </footer>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
