import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, WifiOff } from 'lucide-react';
import {
  ApiError,
  archiveColumnTasks,
  createTask,
  createWorkspace,
  deleteTask,
  deleteWorkspace,
  listColumns,
  listCustomFields,
  listLabels,
  listTasks,
  listTodayTasks,
  listWorkspaces,
  moveTask,
  restoreTask,
  updateTask,
  updateWorkspace,
} from '../lib/api';
import {
  FILTER_ORDER,
  PRIORITY_LABEL,
  type Column,
  type Task,
  type TaskCounts,
  type TaskInput,
  type TaskListResponse,
  type TaskPatch,
  type TaskPriority,
  type Workspace,
} from '../lib/types';
import { useOnline } from '../hooks/useOnline';
import { useIsMobile } from '../hooks/useIsMobile';
import { TaskCard } from './TaskCard';
import { TaskFormDialog } from './TaskFormDialog';
import { TaskDetailPanel } from './TaskDetailPanel';
import { LabelManagerDialog } from './LabelManagerDialog';
import { BoardSettingsDialog, type BoardSettingsTab } from './BoardSettingsDialog';
import { CalendarView } from './CalendarView';
import { TodayView } from './TodayView';
import { ArchiveView } from './ArchiveView';
import { DeleteConfirmDialog } from './DeleteConfirmDialog';
import { WorkspacePanel } from './WorkspacePanel';
import {
  ArchiveIcon,
  BoardIcon,
  BrandMarkIcon,
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  DragHandleIcon,
  FilterIcon,
  FolderIcon,
  LockIcon,
  LogoutIcon,
  PlusIcon,
  SearchEmptyIcon,
  SearchIcon,
  SettingsIcon,
  TagIcon,
  TrashIcon,
} from './Icons';
import type { CardTemplate, WorkspaceTemplate } from '../lib/types';

type CreateDialogState =
  | { columnId: number; template?: CardTemplate; dueDate?: string; workspaceId?: number | null }
  | null;
type ViewMode = 'today' | 'board' | 'calendar' | 'archive';

function initialViewFromUrl(): ViewMode {
  const tab = new URLSearchParams(window.location.search).get('tab');
  if (tab === 'today') return 'today';
  if (tab === 'calendar') return 'calendar';
  if (tab === 'archive') return 'archive';
  return 'board';
}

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

interface PendingDrag {
  task: Task;
  fromColumnId: number;
  fromIndex: number;
  startX: number;
  startY: number;
  pointerId: number;
  captureEl: HTMLElement | null;
}

interface DragState {
  task: Task;
  fromColumnId: number;
  fromIndex: number;
  pointerX: number;
  pointerY: number;
  targetColumnId: number | null;
  targetIndex: number;
}

const DRAG_THRESHOLD = 6;

function applyOptimisticMove(
  data: TaskListResponse,
  columns: Column[],
  task: Task,
  targetColumnId: number,
  targetIndex: number
): TaskListResponse {
  const targetColumn = columns.find((column) => column.id === targetColumnId);
  if (!targetColumn) return data;
  const moved: Task = {
    ...task,
    column_id: targetColumnId,
    column_name: targetColumn.name,
    column_is_done: targetColumn.is_done,
  };
  const buckets = new Map<number, Task[]>();
  for (const column of columns) buckets.set(column.id, []);
  for (const item of data.items) {
    if (item.id === task.id) continue;
    buckets.get(item.column_id)?.push(item);
  }
  const targetList = buckets.get(targetColumnId);
  if (!targetList) return data;
  targetList.splice(Math.max(0, Math.min(targetIndex, targetList.length)), 0, moved);
  const items = columns.flatMap((column) => buckets.get(column.id) ?? []);
  return { ...data, items };
}

interface BoardPageProps {
  onLogout: () => void;
  logoutError?: string | null;
  loggingOut?: boolean;
}

export function BoardPage({ onLogout, logoutError, loggingOut = false }: BoardPageProps) {
  const queryClient = useQueryClient();
  const online = useOnline();
  const isMobile = useIsMobile();
  const [q, setQ] = useState('');
  const [priority, setPriority] = useState<'' | TaskPriority>('');
  const [labelId, setLabelId] = useState<number | null>(null);
  const [view, setView] = useState<ViewMode>(initialViewFromUrl);
  const [dialogState, setDialogState] = useState<CreateDialogState>(null);
  const [detailTaskId, setDetailTaskId] = useState<number | null>(null);
  const [labelManagerOpen, setLabelManagerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<BoardSettingsTab>('columns');
  const [workspaceAddTemplate, setWorkspaceAddTemplate] = useState<WorkspaceTemplate | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [workspaceParam, setWorkspaceParam] = useState<string | null>(
    () => new URLSearchParams(window.location.search).get('workspace')
  );
  const [workspaceSheetOpen, setWorkspaceSheetOpen] = useState(false);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [todayWsFilter, setTodayWsFilter] = useState<number | null>(null);
  const [archiveDoneColumn, setArchiveDoneColumn] = useState<Column | null>(null);
  const [archiveDoneError, setArchiveDoneError] = useState<string | null>(null);
  const [archiveDoneSuccess, setArchiveDoneSuccess] = useState<string | null>(null);
  const [deleteWorkspaceTarget, setDeleteWorkspaceTarget] = useState<Workspace | null>(null);
  const [workspaceSheetError, setWorkspaceSheetError] = useState<string | null>(null);
  const boardRef = useRef<HTMLElement | null>(null);
  const pendingDragRef = useRef<PendingDrag | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const movingRef = useRef(false);
  const [pendingFocusTaskId, setPendingFocusTaskId] = useState<number | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);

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
      setView(initialViewFromUrl());
      setActionMessage(null);
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const labelsQuery = useQuery({
    queryKey: ['labels', activeWorkspaceId],
    queryFn: () => listLabels(activeWorkspaceId ?? 0),
    enabled: activeWorkspaceId !== null,
  });
  const labels = labelsQuery.data ?? [];

  const customFieldsQuery = useQuery({
    queryKey: ['custom-fields', activeWorkspaceId],
    queryFn: () => listCustomFields(activeWorkspaceId ?? 0),
    enabled: activeWorkspaceId !== null,
  });
  const customFields = customFieldsQuery.data ?? [];

  const dialogWorkspaceId = dialogState?.workspaceId ?? null;
  const dialogTargetWorkspaceId =
    dialogWorkspaceId !== null && dialogWorkspaceId !== activeWorkspaceId ? dialogWorkspaceId : null;
  const dialogColumnsQuery = useQuery({
    queryKey: ['columns', dialogTargetWorkspaceId],
    queryFn: () => listColumns(dialogTargetWorkspaceId ?? 0),
    enabled: dialogTargetWorkspaceId !== null,
  });
  const dialogLabelsQuery = useQuery({
    queryKey: ['labels', dialogTargetWorkspaceId],
    queryFn: () => listLabels(dialogTargetWorkspaceId ?? 0),
    enabled: dialogTargetWorkspaceId !== null,
  });
  const dialogColumns = dialogTargetWorkspaceId === null ? columns : (dialogColumnsQuery.data ?? []);
  const dialogLabels = dialogTargetWorkspaceId === null ? labels : (dialogLabelsQuery.data ?? []);
  const dialogWorkspaceName =
    dialogTargetWorkspaceId === null
      ? (activeWorkspace?.name ?? '')
      : (workspaces.find((ws) => ws.id === dialogTargetWorkspaceId)?.name ?? activeWorkspace?.name ?? '');

  async function openTodayAddTask() {
    const targetWorkspaceId = todayWsFilter ?? activeWorkspaceId;
    if (targetWorkspaceId === null) return;
    if (targetWorkspaceId === activeWorkspaceId) {
      if (firstColumnId !== null) setDialogState({ columnId: firstColumnId, workspaceId: targetWorkspaceId });
      return;
    }
    try {
      const targetColumns = await queryClient.fetchQuery({
        queryKey: ['columns', targetWorkspaceId],
        queryFn: () => listColumns(targetWorkspaceId),
      });
      const first = targetColumns[0]?.id ?? null;
      if (first !== null) {
        setDialogState({ columnId: first, workspaceId: targetWorkspaceId });
      }
    } catch (err) {
      setActionMessage(
        err instanceof ApiError ? err.message : 'Gagal memuat kolom workspace tujuan. Coba lagi.'
      );
    }
  }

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
    enabled: activeWorkspaceId !== null && (view === 'board' || view === 'calendar'),
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === activeWorkspaceId ? previousData : undefined,
  });

  const todayBadgeQuery = useQuery({
    queryKey: ['today', '', '', null],
    queryFn: () => listTodayTasks({}),
  });
  const todayTotalCount = todayBadgeQuery.data?.counts.total ?? 0;

  const archiveColumnMutation = useMutation({
    mutationFn: (columnId: number) => archiveColumnTasks(columnId),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['tasks'] }),
        queryClient.invalidateQueries({ queryKey: ['columns'] }),
        queryClient.invalidateQueries({ queryKey: ['workspaces'] }),
        queryClient.invalidateQueries({ queryKey: ['today'] }),
      ]);
    },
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
        queryClient.invalidateQueries({ queryKey: ['today'] }),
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
        queryClient.invalidateQueries({ queryKey: ['today'] }),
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
        queryClient.invalidateQueries({ queryKey: ['today'] }),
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
        queryClient.invalidateQueries({ queryKey: ['today'] }),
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
        queryClient.invalidateQueries({ queryKey: ['today'] }),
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
  useEffect(() => {
    if (pendingDragRef.current || dragRef.current) finishDrag(true);
  }, [online, view, isFiltered, activeWorkspaceId]);
  const mutationBusy =
    createMutation.isPending ||
    updateMutation.isPending ||
    orderMutation.isPending ||
    deleteMutation.isPending;
  const workspaceBusy =
    createWorkspaceMutation.isPending || updateWorkspaceMutation.isPending || deleteWorkspaceMutation.isPending;
  const controlsDisabled = !online || mutationBusy;
  const dragDisabled =
    controlsDisabled ||
    isFiltered ||
    tasksQuery.isPlaceholderData ||
    tasksQuery.isFetching ||
    dragState !== null ||
    view !== 'board';
  const anySheetOpen =
    workspaceSheetOpen ||
    filterSheetOpen ||
    labelManagerOpen ||
    settingsOpen ||
    detailTaskId !== null;
  useEffect(() => {
    if (pendingFocusTaskId === null) return;
    if (view !== 'board' || anySheetOpen || isFiltered || activeWorkspaceId === null) {
      setPendingFocusTaskId(null);
      return;
    }
    if (dragDisabled) return;
    setPendingFocusTaskId(null);
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const handle = document.querySelector<HTMLButtonElement>(
      `[data-task-id="${pendingFocusTaskId}"] .card-drag-handle`
    );
    if (handle && !handle.disabled) handle.focus();
  }, [pendingFocusTaskId, dragDisabled, view, anySheetOpen, isFiltered, activeWorkspaceId]);
  const firstColumnId = columns[0]?.id ?? null;
  const totalTasks = activeWorkspace?.task_count ?? 0;
  const activeLabel = labelId !== null ? labels.find((label) => label.id === labelId) ?? null : null;

  function filterCount(value: '' | TaskPriority): number {
    if (view === 'today' && todayBadgeQuery.data) {
      return todayBadgeQuery.data.counts[value === '' ? 'semua' : value];
    }
    return serverCounts[value === '' ? 'semua' : value];
  }

  function changeView(next: ViewMode) {
    setView(next);
    const url = new URL(window.location.href);
    if (next === 'board') url.searchParams.delete('tab');
    else url.searchParams.set('tab', next);
    window.history.replaceState({}, '', url.toString());
  }

  function selectWorkspace(id: number) {
    setQ('');
    setPriority('');
    setLabelId(null);
    setActionMessage(null);
    setWorkspaceSheetError(null);
    setWorkspaceParam(String(id));
    const url = new URL(window.location.href);
    url.searchParams.set('workspace', String(id));
    url.searchParams.delete('tab');
    window.history.replaceState({}, '', url.toString());
    setView('board');
    setWorkspaceSheetOpen(false);
  }

  function resetFilters() {
    setQ('');
    setPriority('');
    setLabelId(null);
    setActionMessage(null);
  }

  function openArchive() {
    changeView('archive');
    setWorkspaceSheetOpen(false);
    setFilterSheetOpen(false);
    setActionMessage(null);
  }

  function openLabels() {
    setWorkspaceSheetOpen(false);
    setFilterSheetOpen(false);
    setLabelManagerOpen(true);
  }

  function openSettings(tab: BoardSettingsTab) {
    setWorkspaceSheetOpen(false);
    setFilterSheetOpen(false);
    setSettingsTab(tab);
    setSettingsOpen(true);
  }

  function openColumns() {
    openSettings('columns');
  }

  function openTemplates() {
    openSettings('templates');
  }

  function openCustomFields() {
    openSettings('custom-fields');
  }

  function openNotifications() {
    openSettings('notifications');
  }

  async function handleArchiveDoneConfirm() {
    if (!archiveDoneColumn) return;
    const column = archiveDoneColumn;
    setArchiveDoneError(null);
    try {
      const result = await archiveColumnMutation.mutateAsync(column.id);
      setArchiveDoneColumn(null);
      setArchiveDoneSuccess(
        `${result.archived_count} kartu dari kolom ${column.name} dipindahkan ke Arsip.`
      );
    } catch (err) {
      setArchiveDoneError(
        err instanceof ApiError ? err.message : 'Gagal mengarsipkan semua kartu. Coba lagi.'
      );
    }
  }

  function handleUseCardTemplate(template: CardTemplate) {
    setSettingsOpen(false);
    if (firstColumnId !== null) {
      setDialogState({ columnId: firstColumnId, template });
    }
  }

  function handleUseWorkspaceTemplate(template: WorkspaceTemplate) {
    setSettingsOpen(false);
    setWorkspaceAddTemplate(template);
    if (isMobile) setWorkspaceSheetOpen(true);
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
      const targetWorkspaceId = dialogState?.workspaceId ?? activeWorkspaceId;
      if (targetWorkspaceId === null) {
        throw new Error('Workspace aktif belum siap.');
      }
      await createMutation.mutateAsync({ ...input, workspace_id: targetWorkspaceId });
      setDialogState(null);
      setActionMessage(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        await refreshAfter404();
      }
      throw err;
    }
  }

  async function handleAddWorkspace(name: string, templateId?: number) {
    try {
      const input = templateId ? { name, template_id: templateId } : { name };
      const result = await createWorkspaceMutation.mutateAsync(input);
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

  async function performMove(task: Task, columnId: number, targetIndex: number) {
    if (movingRef.current) return;
    movingRef.current = true;
    const active = document.activeElement;
    const refocusHandle =
      active instanceof HTMLElement &&
      active.classList.contains('card-drag-handle') &&
      active.closest(`[data-task-id="${task.id}"]`) !== null;
    setActionMessage(null);
    const queryKey = ['tasks', activeWorkspaceId, trimmedQ, priority, labelId] as const;
    const snapshot = queryClient.getQueryData<TaskListResponse>(queryKey);
    if (snapshot) {
      queryClient.setQueryData(
        queryKey,
        applyOptimisticMove(snapshot, columns, task, columnId, targetIndex)
      );
    }
    try {
      await orderMutation.mutateAsync({ id: task.id, columnId, targetIndex });
    } catch (err) {
      if (snapshot) queryClient.setQueryData(queryKey, snapshot);
      if (err instanceof ApiError && err.status === 404) {
        await refreshAfter404();
      } else {
        setActionMessage(err instanceof ApiError ? err.message : 'Gagal memindahkan kartu.');
      }
    } finally {
      movingRef.current = false;
      if (refocusHandle) setPendingFocusTaskId(task.id);
    }
  }

  function handleReorder(task: Task, columnId: number, targetIndex: number) {
    void performMove(task, columnId, targetIndex);
  }

  function computeDropTarget(
    clientX: number,
    clientY: number,
    draggedId: number,
    fallbackTarget?: EventTarget | null
  ): { columnId: number; index: number } | null {
    const under =
      (typeof document.elementFromPoint === 'function'
        ? document.elementFromPoint(clientX, clientY)
        : null) ??
      (fallbackTarget instanceof Element ? fallbackTarget : null);
    const columnEl = under?.closest('[data-column-id]');
    if (!columnEl) return null;
    const columnId = Number(columnEl.getAttribute('data-column-id'));
    if (!Number.isInteger(columnId)) return null;
    const cards = Array.from(
      columnEl.querySelectorAll('.cards .task-card[data-task-id]')
    ).filter((el) => Number(el.getAttribute('data-task-id')) !== draggedId);
    let index = cards.length;
    let measurable = false;
    for (let i = 0; i < cards.length; i += 1) {
      const rect = cards[i].getBoundingClientRect();
      if (rect.height > 0) {
        measurable = true;
        if (clientY < rect.top + rect.height / 2) {
          index = i;
          break;
        }
      }
    }
    if (!measurable && under) {
      const cardEl = under.closest('[data-task-id]');
      if (cardEl && columnEl.contains(cardEl) && Number(cardEl.getAttribute('data-task-id')) !== draggedId) {
        const cardIndex = cards.indexOf(cardEl);
        if (cardIndex >= 0) index = cardIndex;
      }
    }
    return { columnId, index };
  }

  function autoScrollBoard(clientX: number, clientY: number) {
    const board = boardRef.current;
    if (!board) return;
    const reduce =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = reduce ? 'auto' : 'smooth';
    const edge = 48;
    const rect = board.getBoundingClientRect();
    if (rect.width > 0 && board.scrollWidth > board.clientWidth) {
      let delta = 0;
      if (clientX < rect.left + edge) delta = -16;
      else if (clientX > rect.right - edge) delta = 16;
      if (delta !== 0) {
        if (typeof board.scrollBy === 'function') {
          try {
            board.scrollBy({ left: delta, behavior });
          } catch {
            board.scrollLeft += delta;
          }
        } else {
          board.scrollLeft += delta;
        }
      }
    }
    const viewportHeight = window.innerHeight || 0;
    if (viewportHeight > 0 && typeof window.scrollBy === 'function') {
      if (clientY < edge) {
        try {
          window.scrollBy({ top: -16, behavior });
        } catch {
          // abaikan lingkungan tanpa dukungan scrollBy
        }
      } else if (clientY > viewportHeight - edge) {
        try {
          window.scrollBy({ top: 16, behavior });
        } catch {
          // abaikan lingkungan tanpa dukungan scrollBy
        }
      }
    }
  }

  function clearDragListeners() {
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
  }

  function finishDrag(cancelled: boolean, clientX?: number, clientY?: number) {
    const pending = pendingDragRef.current;
    const current = dragRef.current;
    pendingDragRef.current = null;
    dragRef.current = null;
    clearDragListeners();
    setDragState(null);
    if (!pending || !current || cancelled) return;
    let target: { columnId: number; index: number } | null =
      current.targetColumnId !== null
        ? { columnId: current.targetColumnId, index: current.targetIndex }
        : null;
    if (clientX !== undefined && clientY !== undefined) {
      const computed = computeDropTarget(clientX, clientY, pending.task.id);
      if (computed) target = computed;
      else if (typeof document.elementFromPoint === 'function') target = null;
    }
    if (!target) return;
    if (target.columnId === pending.fromColumnId && target.index === pending.fromIndex) return;
    void performMove(pending.task, target.columnId, target.index);
  }

  function startDrag(task: Task, fromIndex: number, event: ReactPointerEvent<HTMLButtonElement>) {
    if (dragDisabled || dragState || pendingDragRef.current) return;
    if (event.button !== 0) return;
    const captureEl = boardRef.current;
    const pointerId = event.pointerId;
    try {
      captureEl?.setPointerCapture?.(pointerId);
    } catch {
      // pointer capture opsional di lingkungan uji
    }
    pendingDragRef.current = {
      task,
      fromColumnId: task.column_id,
      fromIndex,
      startX: event.clientX,
      startY: event.clientY,
      pointerId,
      captureEl,
    };
    const onPointerMove = (nativeEvent: PointerEvent) => {
      const pending = pendingDragRef.current;
      if (!pending || nativeEvent.pointerId !== pending.pointerId) return;
      let current = dragRef.current;
      if (!current) {
        if (
          Math.hypot(nativeEvent.clientX - pending.startX, nativeEvent.clientY - pending.startY) <
          DRAG_THRESHOLD
        ) {
          return;
        }
        current = {
          task: pending.task,
          fromColumnId: pending.fromColumnId,
          fromIndex: pending.fromIndex,
          pointerX: nativeEvent.clientX,
          pointerY: nativeEvent.clientY,
          targetColumnId: pending.fromColumnId,
          targetIndex: pending.fromIndex,
        };
      }
      const drop = computeDropTarget(
        nativeEvent.clientX,
        nativeEvent.clientY,
        pending.task.id,
        nativeEvent.target
      );
      const next: DragState = {
        ...current,
        pointerX: nativeEvent.clientX,
        pointerY: nativeEvent.clientY,
        targetColumnId: drop ? drop.columnId : null,
        targetIndex: drop ? drop.index : 0,
      };
      dragRef.current = next;
      setDragState(next);
      autoScrollBoard(nativeEvent.clientX, nativeEvent.clientY);
    };
    const onPointerUp = (nativeEvent: PointerEvent) => {
      const pending = pendingDragRef.current;
      if (!pending || nativeEvent.pointerId !== pending.pointerId) return;
      finishDrag(false, nativeEvent.clientX, nativeEvent.clientY);
    };
    const onPointerCancel = (nativeEvent: PointerEvent) => {
      const pending = pendingDragRef.current;
      if (!pending || nativeEvent.pointerId !== pending.pointerId) return;
      finishDrag(true);
    };
    const onKeyDown = (nativeEvent: KeyboardEvent) => {
      if (nativeEvent.key === 'Escape') {
        nativeEvent.preventDefault();
        finishDrag(true);
      }
    };
    const onBlur = () => finishDrag(true);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onBlur);
    dragCleanupRef.current = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onBlur);
      try {
        captureEl?.releasePointerCapture?.(pointerId);
      } catch {
        // abaikan bila pointer capture tidak aktif
      }
    };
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

  function renderColumnNodes(column: Column, list: Task[]): ReactNode[] {
    const nodes: ReactNode[] = [];
    if (!dragState) {
      list.forEach((task, index) => {
        nodes.push(
          <TaskCard
            key={task.id}
            task={task}
            columns={columns}
            customFields={customFields}
            disabled={controlsDisabled}
            dragDisabled={dragDisabled}
            orderIndex={index}
            isFirst={index === 0}
            isLast={index === list.length - 1}
            onMoveColumn={handleMove}
            onReorder={handleReorder}
            onDragStart={startDrag}
            onOpenDetail={(item) => setDetailTaskId(item.id)}
          />
        );
      });
      return nodes;
    }
    const isTarget = dragState.targetColumnId === column.id;
    const targetIndex = dragState.targetIndex;
    const containsDragged = list.some((task) => task.id === dragState.task.id);
    const visibleCount = containsDragged ? list.length - 1 : list.length;
    let visibleIndex = 0;
    for (const task of list) {
      if (task.id === dragState.task.id) {
        nodes.push(
          <div key={`placeholder-${task.id}`} className="dnd-placeholder">
            Posisi asal
          </div>
        );
        continue;
      }
      if (isTarget && visibleIndex === targetIndex) {
        nodes.push(
          <div key={`drop-line-${visibleIndex}`} className="dnd-drop-line">
            <span className="dnd-drop-line-tag">Lepas di sini</span>
          </div>
        );
      }
      nodes.push(
        <TaskCard
          key={task.id}
          task={task}
          columns={columns}
          customFields={customFields}
          disabled={controlsDisabled}
          dragDisabled={dragDisabled}
          orderIndex={visibleIndex}
          isFirst={visibleIndex === 0}
          isLast={visibleIndex === visibleCount - 1}
          onMoveColumn={handleMove}
          onReorder={handleReorder}
          onDragStart={startDrag}
          onOpenDetail={(item) => setDetailTaskId(item.id)}
        />
      );
      visibleIndex += 1;
    }
    if (isTarget && visibleIndex === targetIndex) {
      nodes.push(
        <div key="drop-line-end" className="dnd-drop-line">
          <span className="dnd-drop-line-tag">Lepas di sini</span>
        </div>
      );
    }
    return nodes;
  }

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
    onOpenTemplates: openTemplates,
    onOpenCustomFields: openCustomFields,
    onOpenNotifications: openNotifications,
  };
  const activeAddTemplateProps = {
    addTemplate: workspaceAddTemplate,
    onAddTemplateConsumed: () => setWorkspaceAddTemplate(null),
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

        <WorkspacePanel
          variant="desktop"
          {...workspacePanelProps}
          {...(isMobile ? {} : activeAddTemplateProps)}
        />

        <div className="sidebar-utility-group">
          <button
            type="button"
            className="sidebar-settings-btn"
            aria-expanded={settingsOpen}
            onClick={openColumns}
            disabled={!online || activeWorkspaceId === null}
          >
            <span className="sidebar-settings-label">
              <SettingsIcon size={15} />
              <span>Atur Papan</span>
            </span>
            <span className="sidebar-settings-sub">Kolom, Template, Field, Notifikasi</span>
          </button>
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
              <p className="page-kicker">
                {view === 'archive'
                  ? 'Arsip Tugas'
                  : view === 'calendar'
                    ? 'Kalender Deadline'
                    : view === 'today'
                      ? 'Lintas Semua Workspace'
                      : 'Papan Tugas'}
              </p>
              <h1 className="page-title">
                {view === 'today' ? 'Hari Ini' : (activeWorkspace?.name ?? 'Papan Tugas')}
              </h1>
            </div>
            <div className="topbar-actions topbar-actions-group">
              <div className="view-segmented" role="tablist" aria-label="Tampilan papan desktop">
                <button
                  type="button"
                  className="view-seg-btn"
                  role="tab"
                  aria-selected={view === 'today'}
                  onClick={() => changeView('today')}
                >
                  <CalendarIcon size={14} />
                  <span>Hari Ini</span>
                  {todayTotalCount > 0 && (
                    <span className="view-seg-badge is-overdue tabular-nums">{todayTotalCount}</span>
                  )}
                </button>
                <button
                  type="button"
                  className="view-seg-btn"
                  role="tab"
                  aria-selected={view === 'board'}
                  onClick={() => changeView('board')}
                >
                  <BoardIcon size={14} />
                  <span>Papan</span>
                </button>
                <button
                  type="button"
                  className="view-seg-btn"
                  role="tab"
                  aria-selected={view === 'calendar'}
                  onClick={() => changeView('calendar')}
                >
                  <CalendarIcon size={14} />
                  <span>Kalender</span>
                </button>
              </div>
              <span className="page-meta tabular-nums">{totalTasks} tugas</span>
              <button
                type="button"
                className="btn-board-settings"
                onClick={openColumns}
                disabled={!online || activeWorkspaceId === null}
              >
                <SettingsIcon size={14} />
                <span>Atur Papan</span>
              </button>
              <button type="button" className="btn-secondary btn-compact" onClick={openLabels} disabled={!online}>
                <TagIcon size={14} />
                <span>Kelola Label</span>
              </button>
            </div>
          </div>
          {view !== 'archive' && (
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
              {view !== 'today' && (
                <>
                  <span className="toolbar-divider" aria-hidden="true" />
                  <div className="label-filter-wrap">
                    <span className="toolbar-label">Label:</span>
                    {renderLabelFilters('Filter label')}
                  </div>
                </>
              )}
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
          <div className="mobile-toggle-row">
            <div className="view-segmented" role="tablist" aria-label="Tampilan papan mobile">
              <button
                type="button"
                className="view-seg-btn"
                role="tab"
                aria-selected={view === 'today'}
                onClick={() => changeView('today')}
              >
                <CalendarIcon size={14} />
                <span>Hari Ini</span>
                {todayTotalCount > 0 && (
                  <span className="view-seg-badge is-overdue tabular-nums">{todayTotalCount}</span>
                )}
              </button>
              <button
                type="button"
                className="view-seg-btn"
                role="tab"
                aria-selected={view === 'board'}
                onClick={() => changeView('board')}
              >
                <BoardIcon size={14} />
                <span>Papan</span>
              </button>
              <button
                type="button"
                className="view-seg-btn"
                role="tab"
                aria-selected={view === 'calendar'}
                onClick={() => changeView('calendar')}
              >
                <CalendarIcon size={14} />
                <span>Kalender</span>
              </button>
            </div>
          </div>
          {view !== 'archive' && (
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

          {archiveDoneSuccess && (
            <div className="banner banner-success" role="status">
              <p>{archiveDoneSuccess}</p>
              <button
                type="button"
                className="text-btn"
                aria-label="Tutup pesan arsip massal"
                onClick={() => setArchiveDoneSuccess(null)}
              >
                <CloseIcon size={14} />
              </button>
            </div>
          )}

          {view === 'today' ? (
            <TodayView
              q={trimmedQ}
              priority={priority}
              workspaceId={todayWsFilter}
              workspaces={workspaces}
              offline={!online}
              onWorkspaceFilterChange={setTodayWsFilter}
              onOpenTask={(taskId) => setDetailTaskId(taskId)}
              onGoToBoard={() => changeView('board')}
              onAddTask={() => {
                void openTodayAddTask();
              }}
              onResetFilters={() => {
                setQ('');
                setPriority('');
                setTodayWsFilter(null);
                setLabelId(null);
              }}
              onActionError={(message) => setActionMessage(message)}
            />
          ) : view === 'archive' ? (
            <ArchiveView
              workspaceName={activeWorkspace?.name ?? ''}
              tasks={archiveQuery.data?.items ?? []}
              loading={archiveQuery.isPending}
              error={archiveError}
              offline={!online}
              busy={restoreMutation.isPending || deleteMutation.isPending}
              onBack={() => changeView('board')}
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

              {view === 'calendar' && tasksQuery.data && columnsQuery.isSuccess ? (
                <CalendarView
                  tasks={items}
                  offline={!online}
                  canAddTask={firstColumnId !== null}
                  onOpenTask={(task) => setDetailTaskId(task.id)}
                  onAddTask={(dueDate) => {
                    if (firstColumnId !== null) {
                      setDialogState({ columnId: firstColumnId, dueDate });
                    }
                  }}
                />
              ) : tasksQuery.data && columnsQuery.isSuccess && isFiltered && items.length === 0 ? (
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
                <section
                  className={`board${dragState ? ' is-dragging' : ''}`}
                  aria-label="Papan Kanban"
                  ref={boardRef}
                >
                  {columns.map((column) => {
                    const list = columnTasks.get(column.id) ?? [];
                    const isTarget = dragState?.targetColumnId === column.id;
                    return (
                      <section
                        className={`column${isTarget ? ' is-drop-target' : ''}`}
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
                          <div className="column-head-actions">
                            {isTarget && <span className="column-drop-hint">Target kolom</span>}
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`Tambah tugas di kolom ${column.name}`}
                              disabled={controlsDisabled}
                              onClick={() => setDialogState({ columnId: column.id })}
                            >
                              <PlusIcon size={15} />
                            </button>
                          </div>
                        </header>

                        {view === 'board' && column.is_done && column.task_count > 0 && (
                          <div className="column-done-actions">
                            <span className="column-done-summary tabular-nums">
                              {column.task_count} kartu selesai
                            </span>
                            <button
                              type="button"
                              className="btn-archive-all"
                              aria-label={`Arsipkan semua kartu di kolom ${column.name}`}
                              disabled={!online || controlsDisabled}
                              title={!online ? 'Arsip massal dinonaktifkan saat offline.' : undefined}
                              onClick={() => {
                                setArchiveDoneError(null);
                                setArchiveDoneColumn(column);
                              }}
                            >
                              <ArchiveIcon size={13} />
                              <span>Arsipkan semua</span>
                            </button>
                          </div>
                        )}

                        {dragState && isTarget && list.length === 0 ? (
                          <div className="dnd-placeholder">
                            Lepas di sini untuk memindahkan ke {column.name}
                          </div>
                        ) : list.length === 0 ? (
                          <div className="column-empty">
                            <strong>Belum ada tugas</strong>
                            {totalTasks === 0
                              ? 'Tambah tugas lewat tombol +'
                              : 'Tidak ada tugas yang cocok di kolom ini.'}
                          </div>
                        ) : (
                          <div className="cards">{renderColumnNodes(column, list)}</div>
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
                  {dragState && (
                    <>
                      <div className="dnd-status-pill" role="status">
                        <DragHandleIcon size={14} />
                        <span>
                          Memindahkan "{dragState.task.title}" ke{' '}
                          {columns.find((column) => column.id === dragState.targetColumnId)?.name ??
                            'kolom tujuan'}
                        </span>
                      </div>
                      <div
                        className="task-card is-drag-preview"
                        aria-hidden="true"
                        style={{
                          position: 'fixed',
                          left: dragState.pointerX + 12,
                          top: dragState.pointerY + 12,
                          width: 286,
                        }}
                      >
                        <div className="card-top-row">
                          <span className="card-drag-handle" aria-hidden="true">
                            <DragHandleIcon size={16} />
                          </span>
                          <span className="card-body-trigger">
                            <span className="task-title">{dragState.task.title}</span>
                            <span className="card-meta-strip">
                              <span className="priority-badge" data-priority={dragState.task.priority}>
                                {PRIORITY_LABEL[dragState.task.priority]}
                              </span>
                            </span>
                          </span>
                        </div>
                      </div>
                    </>
                  )}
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
            changeView('board');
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

      {dialogState && (dialogTargetWorkspaceId !== null || firstColumnId !== null) && (
        <TaskFormDialog
          key={`create-${dialogState.workspaceId ?? 'active'}-${dialogState.columnId}-${dialogState.template?.id ?? 'none'}-${dialogState.dueDate ?? ''}`}
          open
          defaultColumnId={dialogState.columnId}
          columns={dialogColumns}
          workspaceName={dialogWorkspaceName}
          labels={dialogLabels}
          offline={!online}
          initialTemplate={dialogState.template ?? null}
          defaultDueDate={dialogState.dueDate ?? ''}
          onClose={() => setDialogState(null)}
          onSubmit={handleFormSubmit}
        />
      )}

      <TaskDetailPanel
        key={detailTaskId ?? 'closed'}
        taskId={detailTaskId}
        workspaceId={activeWorkspaceId}
        workspaceName={activeWorkspace?.name ?? ''}
        columns={columns}
        labels={labels}
        customFields={customFields}
        workspaces={workspaces}
        offline={!online}
        onOpenTask={(taskId) => setDetailTaskId(taskId)}
        onClose={() => setDetailTaskId(null)}
        onNotFound={handleDetailNotFound}
        onRequestDelete={(task) => setDeleteTarget(task)}
        onRequestWorkspaceContext={(wsId) => {
          if (wsId !== activeWorkspaceId) selectWorkspace(wsId);
        }}
        onOpenLabels={() => {
          setDetailTaskId(null);
          setLabelManagerOpen(true);
        }}
        onOpenCustomFields={() => {
          setDetailTaskId(null);
          openCustomFields();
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

      <BoardSettingsDialog
        open={settingsOpen}
        initialTab={settingsTab}
        workspaceId={activeWorkspaceId}
        workspaceName={activeWorkspace?.name ?? ''}
        columns={columns}
        offline={!online}
        onClose={() => setSettingsOpen(false)}
        onUseCardTemplate={handleUseCardTemplate}
        onUseWorkspaceTemplate={handleUseWorkspaceTemplate}
      />

      <DeleteConfirmDialog
        task={deleteTarget}
        offline={!online}
        pending={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />

      <Dialog.Root
        open={archiveDoneColumn !== null}
        onOpenChange={(open) => {
          if (!open && !archiveColumnMutation.isPending) {
            setArchiveDoneColumn(null);
            setArchiveDoneError(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="archive-done-dialog" aria-modal="true" role="alertdialog">
            <Dialog.Title className="modal-title">Arsipkan semua kartu selesai?</Dialog.Title>
            <Dialog.Description className="confirm-question" id="archive-done-question">
              {archiveDoneColumn
                ? `Arsipkan ${archiveDoneColumn.task_count} kartu aktif di kolom ${archiveDoneColumn.name}?`
                : ''}
            </Dialog.Description>
            {archiveDoneColumn && (
              <>
                <p className="confirm-note">
                  Kartu yang diarsipkan masih dapat dipulihkan dari Arsip kapan saja.
                  {isFiltered
                    ? ` Seluruh ${archiveDoneColumn.task_count} kartu aktif di kolom ini akan diarsipkan, termasuk yang tidak tampil karena filter aktif.`
                    : ''}
                </p>
                {!isFiltered && (
                  <ul className="confirm-preview-list">
                    {(columnTasks.get(archiveDoneColumn.id) ?? []).slice(0, 3).map((task) => (
                      <li key={task.id}>{task.title}</li>
                    ))}
                  </ul>
                )}
              </>
            )}
            {archiveDoneError && (
              <p className="inline-error" role="alert">
                {archiveDoneError}
              </p>
            )}
            <div className="confirm-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setArchiveDoneColumn(null);
                  setArchiveDoneError(null);
                }}
                disabled={archiveColumnMutation.isPending}
              >
                Batal
              </button>
              <button
                type="button"
                className="btn-primary btn-inline"
                aria-busy={archiveColumnMutation.isPending || undefined}
                onClick={() => void handleArchiveDoneConfirm()}
                disabled={!online || archiveColumnMutation.isPending}
              >
                {archiveColumnMutation.isPending ? 'Mengarsipkan...' : 'Arsipkan Semua'}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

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
              <WorkspacePanel
                variant="sheet"
                {...workspacePanelProps}
                {...(isMobile ? activeAddTemplateProps : {})}
              />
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
