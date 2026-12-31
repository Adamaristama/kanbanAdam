export type TaskPriority = 'rendah' | 'sedang' | 'tinggi';

export type LabelColorToken = 'blue' | 'teal' | 'green' | 'amber' | 'orange' | 'red' | 'purple' | 'slate';

export interface Label {
  id: number;
  workspace_id: number;
  name: string;
  color_token: LabelColorToken;
}

export interface LabelInput {
  name: string;
  color_token: LabelColorToken;
}

export interface Workspace {
  id: number;
  name: string;
  task_count: number;
  archived_count: number;
}

export interface Column {
  id: number;
  workspace_id: number;
  name: string;
  position: number;
  is_done: boolean;
  task_count: number;
  archived_count: number;
}

export interface ColumnInput {
  name: string;
  is_done: boolean;
}

export interface ColumnPatch {
  name?: string;
  is_done?: boolean;
}

export interface Task {
  id: number;
  workspace_id: number;
  title: string;
  description: string;
  column_id: number;
  column_name: string;
  column_is_done: boolean;
  priority: TaskPriority;
  start_date: string | null;
  due_date: string | null;
  archived_at: string | null;
  position: number;
  labels: Label[];
  checklist_done: number;
  checklist_total: number;
  attachment_count: number;
  comment_count: number;
}

export interface ChecklistItem {
  id: number;
  task_id: number;
  title: string;
  is_done: boolean;
  position: number;
  created_at: string;
}

export interface Attachment {
  id: number;
  task_id: number;
  title: string;
  url: string;
  created_at: string;
}

export interface Activity {
  id: number;
  task_id: number;
  kind: 'comment' | 'system';
  body: string;
  created_at: string;
}

export interface TaskDetail extends Task {
  checklist: ChecklistItem[];
  attachments: Attachment[];
  activities: Activity[];
}

export interface TaskInput {
  title: string;
  description: string;
  column_id: number;
  priority: TaskPriority;
  start_date: string | null;
  due_date: string | null;
  label_ids: number[];
  checklist_items?: string[];
}

export interface TaskCreateInput extends TaskInput {
  workspace_id: number;
}

export interface TaskPatch {
  title?: string;
  description?: string;
  column_id?: number;
  priority?: TaskPriority;
  start_date?: string | null;
  due_date?: string | null;
  position?: number;
  label_ids?: number[];
}

export interface TaskCounts {
  semua: number;
  tinggi: number;
  sedang: number;
  rendah: number;
}

export interface TaskListResponse {
  items: Task[];
  counts: TaskCounts;
  archived_count: number;
}

export interface WorkspaceInput {
  name: string;
  template_id?: number;
}

export interface CardTemplate {
  id: number;
  name: string;
  default_title: string;
  description: string;
  priority: TaskPriority;
  checklist_items: string[];
}

export interface CardTemplateInput {
  name: string;
  default_title: string;
  description?: string;
  priority?: TaskPriority;
  checklist_items?: string[];
}

export type CardTemplatePatch = Partial<CardTemplateInput>;

export interface WorkspaceTemplateColumn {
  name: string;
  is_done: boolean;
}

export interface WorkspaceTemplate {
  id: number;
  name: string;
  is_builtin: boolean;
  columns: WorkspaceTemplateColumn[];
}

export interface WorkspaceTemplateInput {
  name: string;
  columns: WorkspaceTemplateColumn[];
}

export interface WorkspaceTemplatePatch {
  name?: string;
  columns?: WorkspaceTemplateColumn[];
}

export interface WorkspaceResponse {
  item: Workspace;
}

export interface AuthResponse {
  authenticated: boolean;
  username: string;
}

export const PRIORITY_ORDER: TaskPriority[] = ['rendah', 'sedang', 'tinggi'];
export const PRIORITY_LABEL: Record<TaskPriority, string> = {
  rendah: 'Rendah',
  sedang: 'Sedang',
  tinggi: 'Tinggi',
};

export const LABEL_COLOR_ORDER: LabelColorToken[] = [
  'blue',
  'teal',
  'green',
  'amber',
  'orange',
  'red',
  'purple',
  'slate',
];

export const LABEL_COLOR_LABEL: Record<LabelColorToken, string> = {
  blue: 'Biru',
  teal: 'Teal',
  green: 'Hijau',
  amber: 'Kuning',
  orange: 'Oranye',
  red: 'Merah',
  purple: 'Ungu',
  slate: 'Abu',
};

export const FILTER_ORDER: Array<{ value: '' | TaskPriority; label: string }> = [
  { value: '', label: 'Semua' },
  { value: 'tinggi', label: 'Tinggi' },
  { value: 'sedang', label: 'Sedang' },
  { value: 'rendah', label: 'Rendah' },
];
