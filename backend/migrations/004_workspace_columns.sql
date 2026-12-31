CREATE TABLE IF NOT EXISTS workspace_columns (
    id BIGSERIAL PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    is_done BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS workspace_columns_workspace_lower_name_uidx
    ON workspace_columns (workspace_id, lower(name));

CREATE INDEX IF NOT EXISTS workspace_columns_workspace_position_id_idx
    ON workspace_columns (workspace_id, position, id);

INSERT INTO workspace_columns (workspace_id, name, position, is_done)
SELECT w.id, d.name, d.position, d.is_done
FROM workspaces w
CROSS JOIN (
    VALUES
        ('Belum', 10, false),
        ('Berjalan', 20, false),
        ('Selesai', 30, true)
) AS d(name, position, is_done)
WHERE NOT EXISTS (
    SELECT 1 FROM workspace_columns wc WHERE wc.workspace_id = w.id
);

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS column_id BIGINT;

UPDATE tasks t
SET column_id = COALESCE(
    (
        SELECT wc.id
        FROM workspace_columns wc
        WHERE wc.workspace_id = t.workspace_id
          AND wc.name = CASE t.status
              WHEN 'belum' THEN 'Belum'
              WHEN 'berjalan' THEN 'Berjalan'
              WHEN 'selesai' THEN 'Selesai'
          END
        ORDER BY wc.id ASC
        LIMIT 1
    ),
    (
        SELECT wc.id
        FROM workspace_columns wc
        WHERE wc.workspace_id = t.workspace_id
        ORDER BY wc.position ASC, wc.id ASC
        LIMIT 1
    )
)
WHERE t.column_id IS NULL;

ALTER TABLE tasks ALTER COLUMN column_id SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'tasks_workspace_column_fkey'
          AND conrelid = 'tasks'::regclass
          AND contype = 'f'
    ) THEN
        ALTER TABLE tasks ADD CONSTRAINT tasks_workspace_column_fkey
            FOREIGN KEY (workspace_id, column_id)
            REFERENCES workspace_columns (workspace_id, id) ON DELETE RESTRICT;
    END IF;
END $$;

DROP INDEX IF EXISTS tasks_workspace_archived_status_position_id_idx;
ALTER TABLE tasks DROP COLUMN IF EXISTS status;

CREATE INDEX IF NOT EXISTS tasks_workspace_archived_column_position_id_idx
    ON tasks (workspace_id, archived_at, column_id, position, id);
