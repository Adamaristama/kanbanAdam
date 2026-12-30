-- name: ListTasks :many
WITH params AS (
    SELECT sqlc.narg('q')::text AS q, sqlc.narg('priority')::text AS priority
)
SELECT t.id, t.title, t.description, t.status, t.priority, t.due_date, t.position, t.created_at, t.updated_at
FROM tasks t, params p
WHERE (p.priority IS NULL OR t.priority = p.priority)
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

-- name: GetTask :one
SELECT id, title, description, status, priority, due_date, position, created_at, updated_at
FROM tasks
WHERE id = $1;

-- name: GetTaskForUpdate :one
SELECT id, title, description, status, priority, due_date, position, created_at, updated_at
FROM tasks
WHERE id = $1
FOR UPDATE;

-- name: CreateTask :one
INSERT INTO tasks (title, description, status, priority, due_date, position)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING id, title, description, status, priority, due_date, position, created_at, updated_at;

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
RETURNING id, title, description, status, priority, due_date, position, created_at, updated_at;

-- name: DeleteTask :one
DELETE FROM tasks
WHERE id = $1
RETURNING id;

-- name: CountTasks :one
SELECT count(*) FROM tasks;
