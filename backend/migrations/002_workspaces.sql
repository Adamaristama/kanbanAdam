CREATE TABLE IF NOT EXISTS workspaces (
    id BIGSERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS workspaces_lower_name_uidx ON workspaces (lower(name));

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM workspaces) THEN
        INSERT INTO workspaces (name) VALUES ('Pribadi'), ('Pekerjaan');
    END IF;
END $$;

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS workspace_id BIGINT;

UPDATE tasks
SET workspace_id = COALESCE(
    (SELECT id FROM workspaces WHERE lower(name) = lower('Pribadi') ORDER BY id ASC LIMIT 1),
    (SELECT id FROM workspaces ORDER BY id ASC LIMIT 1)
)
WHERE workspace_id IS NULL;

ALTER TABLE tasks ALTER COLUMN workspace_id SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'tasks_workspace_id_fkey'
          AND conrelid = 'tasks'::regclass
          AND contype = 'f'
    ) THEN
        ALTER TABLE tasks ADD CONSTRAINT tasks_workspace_id_fkey
            FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE RESTRICT;
    END IF;
END $$;

DROP INDEX IF EXISTS tasks_status_position_id_idx;
DROP INDEX IF EXISTS tasks_priority_idx;

CREATE INDEX IF NOT EXISTS tasks_workspace_status_position_id_idx
    ON tasks (workspace_id, status, position, id);
CREATE INDEX IF NOT EXISTS tasks_workspace_priority_idx
    ON tasks (workspace_id, priority);
