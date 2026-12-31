-- name: ListColumnsByWorkspace :many
SELECT wc.id, wc.workspace_id, wc.name, wc.position, wc.is_done, wc.created_at, wc.updated_at,
       count(t.id) FILTER (WHERE t.archived_at IS NULL)::bigint AS task_count,
       count(t.id) FILTER (WHERE t.archived_at IS NOT NULL)::bigint AS archived_count
FROM workspace_columns wc
LEFT JOIN tasks t ON t.column_id = wc.id AND t.workspace_id = wc.workspace_id
WHERE wc.workspace_id = $1
GROUP BY wc.id
ORDER BY wc.position ASC, wc.id ASC;

-- name: GetColumn :one
SELECT wc.id, wc.workspace_id, wc.name, wc.position, wc.is_done, wc.created_at, wc.updated_at,
       count(t.id) FILTER (WHERE t.archived_at IS NULL)::bigint AS task_count,
       count(t.id) FILTER (WHERE t.archived_at IS NOT NULL)::bigint AS archived_count
FROM workspace_columns wc
LEFT JOIN tasks t ON t.column_id = wc.id AND t.workspace_id = wc.workspace_id
WHERE wc.id = $1
GROUP BY wc.id;

-- name: GetColumnBasic :one
SELECT id, workspace_id, name, position, is_done, created_at, updated_at
FROM workspace_columns
WHERE id = $1;

-- name: GetColumnForUpdate :one
SELECT id, workspace_id, name, position, is_done, created_at, updated_at
FROM workspace_columns
WHERE id = $1
FOR UPDATE;

-- name: LockColumnsByWorkspace :many
SELECT id, workspace_id, name, position, is_done, created_at, updated_at
FROM workspace_columns
WHERE workspace_id = $1
ORDER BY id ASC
FOR UPDATE;

-- name: CreateColumn :one
INSERT INTO workspace_columns (workspace_id, name, position, is_done)
VALUES (
    $1,
    $2,
    COALESCE((SELECT MAX(position) FROM workspace_columns WHERE workspace_id = $1), 0) + 10,
    $3
)
RETURNING id, workspace_id, name, position, is_done, created_at, updated_at;

-- name: CreateColumnAtPosition :exec
INSERT INTO workspace_columns (workspace_id, name, position, is_done)
VALUES ($1, $2, $3, $4);

-- name: CreateDefaultColumnsForWorkspace :exec
INSERT INTO workspace_columns (workspace_id, name, position, is_done)
VALUES ($1, 'Belum', 10, false),
       ($1, 'Berjalan', 20, false),
       ($1, 'Selesai', 30, true);

-- name: EnsureDefaultColumns :exec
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

-- name: UpdateColumn :one
UPDATE workspace_columns
SET name = $2,
    is_done = $3,
    updated_at = now()
WHERE id = $1
RETURNING id, workspace_id, name, position, is_done, created_at, updated_at;

-- name: UpdateColumnPosition :exec
UPDATE workspace_columns
SET position = $2,
    updated_at = now()
WHERE id = $1;

-- name: DeleteColumn :one
DELETE FROM workspace_columns
WHERE id = $1
RETURNING id;

-- name: CountTasksByColumn :one
SELECT count(*) FILTER (WHERE archived_at IS NULL)::bigint AS active_count,
       count(*) FILTER (WHERE archived_at IS NOT NULL)::bigint AS archived_count
FROM tasks
WHERE column_id = $1;
