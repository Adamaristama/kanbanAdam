import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, WifiOff } from 'lucide-react';
import { ApiError, createTask, deleteTask, listTasks, updateTask } from '../lib/api';
import {
  FILTER_ORDER,
  STATUS_LABEL,
  STATUS_ORDER,
  type Task,
  type TaskInput,
  type TaskPatch,
  type TaskPriority,
  type TaskStatus,
} from '../lib/types';
import { useOnline } from '../hooks/useOnline';
import { TaskCard } from './TaskCard';
import { TaskFormDialog } from './TaskFormDialog';
import { DeleteConfirmDialog } from './DeleteConfirmDialog';
import {
  BoardIcon,
  BrandMarkIcon,
  CloseIcon,
  LockIcon,
  LogoutIcon,
  PlusIcon,
  SearchIcon,
} from './Icons';

type DialogState = { mode: 'create'; status: TaskStatus } | { mode: 'edit'; task: Task } | null;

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
  const [dialogState, setDialogState] = useState<DialogState>(null);
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [showMobileSearch, setShowMobileSearch] = useState(false);

  const tasksQuery = useQuery({
    queryKey: ['tasks', q, priority],
    queryFn: () => listTasks(q, priority),
  });

  const createMutation = useMutation({
    mutationFn: createTask,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tasks'] }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: TaskPatch }) => updateTask(id, patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tasks'] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteTask(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tasks'] }),
  });

  const items = tasksQuery.data ?? [];
  const grouped = useMemo(() => {
    const result: Record<TaskStatus, Task[]> = { belum: [], berjalan: [], selesai: [] };
    for (const task of items) {
      if (task.status in result) {
        result[task.status].push(task);
      } else {
        console.warn('Tugas dengan status tidak dikenal diabaikan.');
      }
    }
    return result;
  }, [items]);

  const filterCounts = useMemo(() => {
    const counts: Record<string, number> = { '': items.length, tinggi: 0, sedang: 0, rendah: 0 };
    for (const task of items) {
      if (task.priority in counts) counts[task.priority] += 1;
    }
    return counts;
  }, [items]);

  const isFiltered = q.trim() !== '' || priority !== '';
  const mutationBusy = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;
  const controlsDisabled = !online || mutationBusy;

  function resetFilters() {
    setQ('');
    setPriority('');
    setActionMessage(null);
  }

  async function refreshAfter404() {
    setActionMessage('Tugas sudah tidak ada. Daftar telah disegarkan.');
    await queryClient.invalidateQueries({ queryKey: ['tasks'] });
  }

  async function handleFormSubmit(input: TaskInput) {
    try {
      if (dialogState?.mode === 'edit') {
        await updateMutation.mutateAsync({ id: dialogState.task.id, patch: input });
      } else {
        await createMutation.mutateAsync(input);
      }
      setDialogState(null);
      setActionMessage(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setDialogState(null);
        await refreshAfter404();
      }
      throw err;
    }
  }

  async function handleMove(task: Task, status: TaskStatus) {
    if (status === task.status) return;
    setActionMessage(null);
    try {
      await updateMutation.mutateAsync({ id: task.id, patch: { status } });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        await refreshAfter404();
      } else {
        setActionMessage(err instanceof ApiError ? err.message : 'Gagal memindahkan status tugas.');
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
    } catch (err) {
      setDeleteTarget(null);
      if (err instanceof ApiError && err.status === 404) {
        await refreshAfter404();
      } else {
        setActionMessage(err instanceof ApiError ? err.message : 'Gagal menghapus tugas.');
      }
    }
  }

  const tasksError =
    tasksQuery.error instanceof ApiError
      ? tasksQuery.error.message
      : 'Gagal memuat daftar tugas. Coba lagi.';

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
            {option.label} <span className="pill-count">{filterCounts[option.value] ?? 0}</span>
          </button>
        ))}
      </div>
    );
  }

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
          onClick={() => setDialogState({ mode: 'create', status: 'belum' })}
          disabled={!online}
        >
          <PlusIcon size={16} />
          <span>Tambah Tugas</span>
        </button>

        <nav className="sidebar-nav" aria-label="Navigasi papan">
          <p className="nav-label">Papan</p>
          <div className="nav-item active" aria-current="page">
            <BoardIcon size={16} />
            <span>Papan Kanban</span>
          </div>

          <p className="nav-label nav-label-spaced">Filter cepat</p>
          <div className="quick-filters" role="group" aria-label="Filter prioritas cepat">
            {FILTER_ORDER.map((option) => (
              <button
                key={option.value || 'semua'}
                type="button"
                className="filter-nav"
                aria-pressed={priority === option.value}
                onClick={() => setPriority(option.value)}
              >
                <span className="filter-nav-main">
                  <span className="filter-dot" data-tone={option.value || 'semua'} aria-hidden="true" />
                  <span>{option.label}</span>
                </span>
                <span className="filter-count">{filterCounts[option.value] ?? 0}</span>
              </button>
            ))}
          </div>
        </nav>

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
            <h1 className="page-title">Papan Tugas</h1>
            <span className="page-meta">{items.length} tugas</span>
          </div>
          <div className="toolbar" role="search">
            <label className="search-field">
              <span className="sr-only">Cari tugas</span>
              <SearchIcon size={16} />
              <input
                type="search"
                placeholder="Cari judul atau deskripsi..."
                autoComplete="off"
                value={q}
                onChange={(event) => setQ(event.target.value)}
              />
            </label>
            <span className="toolbar-label">Prioritas</span>
            {renderFilters('Filter prioritas')}
          </div>
        </header>

        <header className="mobile-header">
          <div className="mobile-topbar">
            <p className="mobile-title">Papan Tugas</p>
            <div className="mobile-actions">
              <button
                type="button"
                className="mobile-icon-btn"
                aria-label="Cari dan filter tugas"
                aria-expanded={showMobileSearch}
                aria-controls="mobile-search-row"
                onClick={() => setShowMobileSearch((value) => !value)}
              >
                <SearchIcon size={18} />
              </button>
              <button
                type="button"
                className="mobile-icon-btn"
                aria-label="Keluar"
                title="Keluar"
                onClick={onLogout}
                disabled={!online || loggingOut}
              >
                <LogoutIcon size={17} />
              </button>
              <button
                type="button"
                className="mobile-icon-btn primary"
                aria-label="Tambah tugas"
                disabled={!online}
                onClick={() => setDialogState({ mode: 'create', status: 'belum' })}
              >
                <PlusIcon size={18} />
              </button>
            </div>
          </div>
          {showMobileSearch ? (
            <div className="mobile-search-row" id="mobile-search-row">
              <label className="search-field">
                <span className="sr-only">Cari tugas</span>
                <SearchIcon size={16} />
                <input
                  type="search"
                  placeholder="Cari tugas..."
                  autoComplete="off"
                  value={q}
                  onChange={(event) => setQ(event.target.value)}
                />
              </label>
            </div>
          ) : null}
          <div className="mobile-filters" role="group" aria-label="Filter prioritas mobile">
            {FILTER_ORDER.map((option) => (
              <button
                key={option.value || 'semua'}
                type="button"
                className="filter-pill"
                aria-pressed={priority === option.value}
                onClick={() => setPriority(option.value)}
              >
                {option.label} <span className="pill-count">{filterCounts[option.value] ?? 0}</span>
              </button>
            ))}
          </div>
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

          {tasksQuery.isPending ? (
            <div className="board" aria-busy="true" data-testid="board-loading">
              {STATUS_ORDER.map((status) => (
                <section className="column" key={status} data-status={status} aria-label={`Memuat kolom ${STATUS_LABEL[status]}`}>
                  <div className="skeleton-head" />
                  <div className="skeleton-card" />
                  <div className="skeleton-card" />
                </section>
              ))}
            </div>
          ) : (
            <>
              {tasksQuery.isError && (
                <div className="banner banner-danger" role="alert">
                  <AlertTriangle size={16} strokeWidth={1.9} aria-hidden="true" />
                  <p>{tasksError}</p>
                  <button type="button" className="btn-secondary" onClick={() => tasksQuery.refetch()}>
                    Coba Lagi
                  </button>
                </div>
              )}

              {tasksQuery.data && isFiltered && items.length === 0 ? (
                <div className="board-empty">
                  <div className="board-empty-icon" aria-hidden="true">
                    <SearchIcon size={22} />
                  </div>
                  <h2>Tidak ada tugas yang cocok</h2>
                  <p>Coba kata kunci lain atau kembalikan filter prioritas ke Semua.</p>
                  <button type="button" className="btn-secondary" onClick={resetFilters}>
                    Reset pencarian &amp; filter
                  </button>
                </div>
              ) : tasksQuery.data ? (
                <section className="board" aria-label="Papan Kanban">
                  {STATUS_ORDER.map((status) => (
                    <section
                      className="column"
                      key={status}
                      data-status={status}
                      aria-labelledby={`column-title-${status}`}
                    >
                      <header className="column-head">
                        <div className="column-title-wrap">
                          <span className="status-dot" aria-hidden="true" />
                          <h2 className="column-title" id={`column-title-${status}`}>
                            {STATUS_LABEL[status]}
                          </h2>
                          <span className="count-badge" data-testid={`count-${status}`}>
                            {grouped[status].length}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Tambah tugas di kolom ${STATUS_LABEL[status]}`}
                          disabled={!online}
                          onClick={() => setDialogState({ mode: 'create', status })}
                        >
                          <PlusIcon size={15} />
                        </button>
                      </header>

                      {grouped[status].length === 0 ? (
                        <div className="column-empty">
                          <strong>Belum ada tugas</strong>
                          <p>Tambahkan tugas baru atau ubah filter prioritas.</p>
                        </div>
                      ) : (
                        <div className="cards">
                          {grouped[status].map((task) => (
                            <TaskCard
                              key={task.id}
                              task={task}
                              disabled={controlsDisabled}
                              onMove={handleMove}
                              onEdit={(item) => setDialogState({ mode: 'edit', task: item })}
                              onDelete={(item) => setDeleteTarget(item)}
                            />
                          ))}
                        </div>
                      )}

                      <button
                        type="button"
                        className="mobile-column-add"
                        disabled={!online}
                        onClick={() => setDialogState({ mode: 'create', status })}
                      >
                        <PlusIcon size={15} />
                        <span>Tambah tugas</span>
                      </button>
                    </section>
                  ))}
                </section>
              ) : null}
            </>
          )}
        </main>
      </div>

      {dialogState && (
        <TaskFormDialog
          key={dialogState.mode === 'edit' ? `edit-${dialogState.task.id}` : `create-${dialogState.status}`}
          open
          task={dialogState.mode === 'edit' ? dialogState.task : null}
          defaultStatus={dialogState.mode === 'create' ? dialogState.status : 'belum'}
          offline={!online}
          onClose={() => setDialogState(null)}
          onSubmit={handleFormSubmit}
        />
      )}

      <DeleteConfirmDialog
        task={deleteTarget}
        offline={!online}
        pending={deleteMutation.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
}
