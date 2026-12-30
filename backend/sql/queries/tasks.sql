-- name: ListTasks :many
WITH params AS (
    SELECT sqlc.arg('workspace_id')::bigint AS workspace_id,
           sqlc.narg('q')::text AS q,
           sqlc.narg('priority')::text AS priority
)
SELECT t.id, t.title, t.description, t.status, t.priority, t.due_date, t.position, t.created_at, t.updated_at, t.workspace_id
FROM tasks t, params p
WHERE t.workspace_id = p.workspace_id
  AND (p.priority IS NULL OR t.priority = p.priority)
  AND (
      p.q IS NULL
      OR t.title ILIKE '%' || p.q || '%' ESCAPE '\'
      OR t.description ILIKE '%' || p.q || '%' ESCAPE '\'
  )
ORDER BY CASE t.status
    WHEN 'belum' THEN 0
    WHEN 'berjalan' THEN 1
    ELSE 2
END, t.position ASC, t.id ASC;

-- name: TaskCounts :one
WITH params AS (
    SELECT sqlc.arg('workspace_id')::bigint AS workspace_id,
           sqlc.narg('q')::text AS q
)
SELECT
    count(*)::bigint AS semua,
    count(*) FILTER (WHERE t.priority = 'tinggi')::bigint AS tinggi,
    count(*) FILTER (WHERE t.priority = 'sedang')::bigint AS sedang,
    count(*) FILTER (WHERE t.priority = 'rendah')::bigint AS rendah
FROM tasks t, params p
WHERE t.workspace_id = p.workspace_id
  AND (
      p.q IS NULL
      OR t.title ILIKE '%' || p.q || '%' ESCAPE '\'
      OR t.description ILIKE '%' || p.q || '%' ESCAPE '\'
  );

-- name: GetTask :one
SELECT id, title, description, status, priority, due_date, position, created_at, updated_at, workspace_id
FROM tasks
WHERE id = $1;

-- name: GetTaskForUpdate :one
SELECT id, title, description, status, priority, due_date, position, created_at, updated_at, workspace_id
FROM tasks
WHERE id = $1
FOR UPDATE;

-- name: CreateTask :one
INSERT INTO tasks (workspace_id, title, description, status, priority, due_date, position)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING id, title, description, status, priority, due_date, position, created_at, updated_at, workspace_id;

-- name: UpdateTask :one
UPDATE tasks
SET title = $2,
    description = $3,
    status = $4,
    priority = $5,
    due_date = $6,
    position = $7,
    updated_at = now()
WHERE id = $1
RETURNING id, title, description, status, priority, due_date, position, created_at, updated_at, workspace_id;

-- name: DeleteTask :one
DELETE FROM tasks
WHERE id = $1
RETURNING id;

-- name: CountTasks :one
SELECT count(*) FROM tasks;
