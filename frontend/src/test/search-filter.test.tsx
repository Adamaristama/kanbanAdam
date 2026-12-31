import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { queryClient } from '../lib/queryClient';
import type { Task } from '../lib/types';
import { countsOf, defaultColumns, jsonResponse, mockFetch, setPath, task } from './helpers';

const allTasks: Task[] = [
  task({ id: 1, title: 'Rapat tim', description: 'Agenda mingguan', column_id: 1, column_name: 'Belum', column_is_done: false, priority: 'tinggi' }),
  task({ id: 2, title: 'Belanja bahan', description: 'Daftar kebutuhan', column_id: 2, column_name: 'Berjalan', column_is_done: false, priority: 'rendah' }),
];

function taskCalls(fetchMock: ReturnType<typeof mockFetch>): string[] {
  return fetchMock.mock.calls
    .map(([url]) => String(url))
    .filter((url) => url.startsWith('/api/tasks?'));
}

describe('pencarian dan filter prioritas', () => {
  beforeEach(() => {
    queryClient.clear();
    setPath('/');
  });

  it('mengirim q dan priority ke /api/tasks lalu reset filter', async () => {
    const user = userEvent.setup();
    const fetchMock = mockFetch((url) => {
      if (url === '/api/auth/me') return jsonResponse({ authenticated: true, username: 'demo' });
      if (url === '/api/workspaces') {
        return jsonResponse({ items: [{ id: 1, name: 'Pribadi', task_count: allTasks.length }] });
      }
      if (/^\/api\/workspaces\/\d+\/columns$/.test(url)) {
        return jsonResponse({ items: defaultColumns(Number(url.split('/')[3])) });
      }
      if (url.startsWith('/api/tasks?')) {
        const parsed = new URL(url, 'http://localhost');
        const workspaceId = Number(parsed.searchParams.get('workspace_id'));
        const q = (parsed.searchParams.get('q') ?? '').toLowerCase();
        const priority = parsed.searchParams.get('priority') ?? '';
        const workspaceTasks = allTasks.filter((item) => item.workspace_id === workspaceId);
        const searched = workspaceTasks.filter(
          (item) =>
            !q || item.title.toLowerCase().includes(q) || item.description.toLowerCase().includes(q)
        );
        const counts = countsOf(searched);
        const filtered = searched.filter((item) => !priority || item.priority === priority);
        return jsonResponse({ items: filtered, counts });
      }
      return jsonResponse({ error: 'not found' }, 404);
    });

    render(<App />);
    await screen.findByText('Rapat tim');

    const searchRegion = screen.getByRole('search');
    fireEvent.change(within(searchRegion).getByPlaceholderText('Cari judul atau deskripsi...'), {
      target: { value: 'Rapat' },
    });

    await waitFor(() => {
      expect(taskCalls(fetchMock).at(-1)).toBe('/api/tasks?workspace_id=1&q=Rapat&priority=&label_id=&archived=false');
    });

    const topbarFilters = screen.getByRole('group', { name: 'Filter prioritas' });
    await user.click(within(topbarFilters).getByRole('button', { name: /Tinggi/ }));

    await waitFor(() => {
      expect(taskCalls(fetchMock).at(-1)).toBe('/api/tasks?workspace_id=1&q=Rapat&priority=tinggi&label_id=&archived=false');
    });
    expect(await screen.findByText('Rapat tim')).toBeInTheDocument();

    fireEvent.change(within(searchRegion).getByPlaceholderText('Cari judul atau deskripsi...'), {
      target: { value: 'Tidak ada' },
    });

    expect(await screen.findByText('Tidak ada tugas yang cocok')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset pencarian & filter' }));

    await waitFor(() => {
      expect(taskCalls(fetchMock).at(-1)).toBe('/api/tasks?workspace_id=1&q=&priority=&label_id=&archived=false');
    });
    expect(within(searchRegion).getByPlaceholderText('Cari judul atau deskripsi...')).toHaveValue('');
    expect(await screen.findByText('Rapat tim')).toBeInTheDocument();
  });
});
