ALTER TABLE tasks ADD COLUMN IF NOT EXISTS start_date DATE NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ NULL;

DROP INDEX IF EXISTS tasks_workspace_status_position_id_idx;
DROP INDEX IF EXISTS tasks_workspace_priority_idx;

CREATE INDEX IF NOT EXISTS tasks_workspace_archived_status_position_id_idx
    ON tasks (workspace_id, archived_at, status, position, id);
CREATE INDEX IF NOT EXISTS tasks_workspace_archived_priority_idx
    ON tasks (workspace_id, archived_at, priority);

CREATE TABLE IF NOT EXISTS labels (
    id BIGSERIAL PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color_token TEXT NOT NULL CHECK (color_token IN ('blue', 'teal', 'green', 'amber', 'orange', 'red', 'purple', 'slate')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS labels_workspace_lower_name_uidx
    ON labels (workspace_id, lower(name));

CREATE TABLE IF NOT EXISTS task_labels (
    task_id BIGINT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    label_id BIGINT NOT NULL REFERENCES labels (id) ON DELETE CASCADE,
    PRIMARY KEY (task_id, label_id)
);

CREATE TABLE IF NOT EXISTS task_checklist_items (
    id BIGSERIAL PRIMARY KEY,
    task_id BIGINT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    is_done BOOLEAN NOT NULL DEFAULT false,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS task_attachments (
    id BIGSERIAL PRIMARY KEY,
    task_id BIGINT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS task_activities (
    id BIGSERIAL PRIMARY KEY,
    task_id BIGINT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('comment', 'system')),
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS task_checklist_items_task_position_id_idx
    ON task_checklist_items (task_id, position, id);
CREATE INDEX IF NOT EXISTS task_attachments_task_id_idx
    ON task_attachments (task_id, id);
CREATE INDEX IF NOT EXISTS task_activities_task_id_idx
    ON task_activities (task_id, id);
CREATE INDEX IF NOT EXISTS task_labels_label_id_idx
    ON task_labels (label_id);
