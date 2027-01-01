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

export type CustomFieldType = 'teks' | 'angka' | 'tanggal' | 'pilihan' | 'checkbox';

export interface CustomField {
  id: number;
  workspace_id: number;
  name: string;
  field_type: CustomFieldType;
  prefix: string;
  options: string[];
  position: number;
  show_on_card: boolean;
}

export interface TaskCustomFieldValue {
  field_id: number;
  value: string;
}

export interface CustomFieldValueInput {
  field_id: number;
  value: string | number | boolean | null;
}

export interface CustomFieldInput {
  name: string;
  field_type: CustomFieldType;
  prefix?: string;
  options?: string[];
  show_on_card?: boolean;
}

export interface CustomFieldPatch {
  name?: string;
  prefix?: string;
  options?: string[];
  show_on_card?: boolean;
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
  custom_field_values: TaskCustomFieldValue[];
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

export interface WorkspaceTemplateCustomField {
  name: string;
  field_type: CustomFieldType;
  prefix: string;
  options: string[];
  show_on_card: boolean;
}

export interface WorkspaceTemplate {
  id: number;
  name: string;
  is_builtin: boolean;
  columns: WorkspaceTemplateColumn[];
  custom_fields: WorkspaceTemplateCustomField[];
}

export interface WorkspaceTemplateInput {
  name: string;
  columns: WorkspaceTemplateColumn[];
  custom_fields?: WorkspaceTemplateCustomField[];
}

export interface WorkspaceTemplatePatch {
  name?: string;
  columns?: WorkspaceTemplateColumn[];
  custom_fields?: WorkspaceTemplateCustomField[];
}

export const CUSTOM_FIELD_TYPE_ORDER: CustomFieldType[] = [
  'teks',
  'angka',
  'tanggal',
  'pilihan',
  'checkbox',
];

export const CUSTOM_FIELD_TYPE_LABEL: Record<CustomFieldType, string> = {
  teks: 'Teks',
  angka: 'Angka',
  tanggal: 'Tanggal',
  pilihan: 'Pilihan',
  checkbox: 'Checkbox',
};

export interface WorkspaceResponse {
  item: Workspace;
}

// Paket Produktivitas Harian v2.1 (D-24..D-27)
export interface TodayTaskItem extends Task {
  workspace_name: string;
  done_column_id: number | null;
}

export interface TodayCounts {
  overdue: number;
  due_today: number;
  total: number;
  semua: number;
  tinggi: number;
  sedang: number;
  rendah: number;
}

export interface TodayResponse {
  today: string;
  timezone: string;
  overdue: TodayTaskItem[];
  due_today: TodayTaskItem[];
  counts: TodayCounts;
}

export interface TodayQuery {
  q?: string;
  priority?: string;
  workspaceId?: number | null;
}

export interface TelegramRun {
  kind: string;
  status: 'sent' | 'partial' | 'skipped' | 'failed';
  overdue_count: number;
  today_count: number;
  sent_count: number;
  failed_count: number;
  error_message: string;
  sent_at: string | null;
}

export interface TelegramStatusResponse {
  configured: boolean;
  enabled: boolean;
  active: boolean;
  target_count: number;
  schedule_time: string;
  timezone: string;
  last_run: TelegramRun | null;
}

export interface TelegramTestResponse {
  sent: boolean;
  status: 'sent' | 'partial' | 'failed';
  overdue_count: number;
  today_count: number;
  sent_count: number;
  failed_count: number;
  total_targets: number;
  sent_at: string | null;
  last_run: TelegramRun | null;
}

export interface ArchiveColumnTasksResponse {
  archived_count: number;
  column_id: number;
}

export interface TransferTaskInput {
  target_workspace_id: number;
  target_column_id: number;
}

export interface TransferTaskResponse {
  item: TaskDetail;
  cleared_labels: number;
  cleared_custom_fields: number;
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
