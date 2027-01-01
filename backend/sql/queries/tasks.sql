-- name: ListTasks :many
WITH params AS (
    SELECT sqlc.arg('workspace_id')::bigint AS workspace_id,
           sqlc.narg('q')::text AS q,
           sqlc.narg('priority')::text AS priority,
           sqlc.narg('label_id')::bigint AS label_id,
           sqlc.arg('archived')::boolean AS archived
)
SELECT t.id, t.title, t.description, t.column_id, wc.name AS column_name, wc.is_done AS column_is_done,
       t.priority, t.due_date, t.position,
       t.created_at, t.updated_at, t.workspace_id, t.start_date, t.archived_at,
       (SELECT count(*) FROM task_checklist_items ci WHERE ci.task_id = t.id AND ci.is_done)::bigint AS checklist_done,
       (SELECT count(*) FROM task_checklist_items ci WHERE ci.task_id = t.id)::bigint AS checklist_total,
       (SELECT count(*) FROM task_attachments a WHERE a.task_id = t.id)::bigint AS attachment_count,
       (SELECT count(*) FROM task_activities ac WHERE ac.task_id = t.id AND ac.kind = 'comment')::bigint AS comment_count
FROM tasks t
JOIN workspace_columns wc ON wc.id = t.column_id AND wc.workspace_id = t.workspace_id, params p
WHERE t.workspace_id = p.workspace_id
  AND ((p.archived AND t.archived_at IS NOT NULL) OR (NOT p.archived AND t.archived_at IS NULL))
  AND (p.priority IS NULL OR t.priority = p.priority)
  AND (p.label_id IS NULL OR EXISTS (
      SELECT 1 FROM task_labels tl WHERE tl.task_id = t.id AND tl.label_id = p.label_id
  ))
  AND (
      p.q IS NULL
      OR t.title ILIKE '%' || p.q || '%' ESCAPE '\'
      OR t.description ILIKE '%' || p.q || '%' ESCAPE '\'
  )
ORDER BY wc.position ASC, wc.id ASC, t.position ASC, t.id ASC;

-- name: TaskCounts :one
WITH params AS (
    SELECT sqlc.arg('workspace_id')::bigint AS workspace_id,
           sqlc.narg('q')::text AS q,
           sqlc.narg('label_id')::bigint AS label_id
)
SELECT
    count(*)::bigint AS semua,
    count(*) FILTER (WHERE t.priority = 'tinggi')::bigint AS tinggi,
    count(*) FILTER (WHERE t.priority = 'sedang')::bigint AS sedang,
    count(*) FILTER (WHERE t.priority = 'rendah')::bigint AS rendah
FROM tasks t, params p
WHERE t.workspace_id = p.workspace_id
  AND t.archived_at IS NULL
  AND (p.label_id IS NULL OR EXISTS (
      SELECT 1 FROM task_labels tl WHERE tl.task_id = t.id AND tl.label_id = p.label_id
  ))
  AND (
      p.q IS NULL
      OR t.title ILIKE '%' || p.q || '%' ESCAPE '\'
      OR t.description ILIKE '%' || p.q || '%' ESCAPE '\'
  );

-- name: TaskAggregates :one
SELECT
    (SELECT count(*) FROM task_checklist_items ci WHERE ci.task_id = $1 AND ci.is_done)::bigint AS checklist_done,
    (SELECT count(*) FROM task_checklist_items ci WHERE ci.task_id = $1)::bigint AS checklist_total,
    (SELECT count(*) FROM task_attachments a WHERE a.task_id = $1)::bigint AS attachment_count,
    (SELECT count(*) FROM task_activities ac WHERE ac.task_id = $1 AND ac.kind = 'comment')::bigint AS comment_count;

-- name: CountArchivedTasks :one
SELECT count(*) FROM tasks WHERE workspace_id = $1 AND archived_at IS NOT NULL;

-- name: GetTask :one
SELECT id, title, description, priority, due_date, position, created_at, updated_at, workspace_id, start_date, archived_at, column_id
FROM tasks
WHERE id = $1;

-- name: GetTaskForUpdate :one
SELECT id, title, description, priority, due_date, position, created_at, updated_at, workspace_id, start_date, archived_at, column_id
FROM tasks
WHERE id = $1
FOR UPDATE;

-- name: CreateTask :one
INSERT INTO tasks (workspace_id, title, description, column_id, priority, start_date, due_date, position)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
RETURNING id, title, description, priority, due_date, position, created_at, updated_at, workspace_id, start_date, archived_at, column_id;

-- name: UpdateTask :one
UPDATE tasks
SET title = $2,
    description = $3,
    column_id = $4,
    priority = $5,
    start_date = $6,
    due_date = $7,
    position = $8,
    updated_at = now()
WHERE id = $1
RETURNING id, title, description, priority, due_date, position, created_at, updated_at, workspace_id, start_date, archived_at, column_id;

-- name: UpdateTaskPosition :exec
UPDATE tasks
SET position = $2,
    updated_at = now()
WHERE id = $1;

-- name: UpdateTaskColumnAndPosition :one
UPDATE tasks
SET column_id = $2,
    position = $3,
    updated_at = now()
WHERE id = $1
RETURNING id, title, description, priority, due_date, position, created_at, updated_at, workspace_id, start_date, archived_at, column_id;

-- name: NextTaskPosition :one
SELECT LEAST(COALESCE(MAX(position)::bigint, 0) + 10, 2147483647)::integer AS position
FROM tasks
WHERE column_id = $1
  AND archived_at IS NULL;

-- name: ListActiveTasksByColumnForUpdate :many
SELECT id, position
FROM tasks
WHERE column_id = $1
  AND archived_at IS NULL
ORDER BY position ASC, id ASC
FOR UPDATE;

-- name: ArchiveTask :one
UPDATE tasks
SET archived_at = now(),
    updated_at = now()
WHERE id = $1
RETURNING id, title, description, priority, due_date, position, created_at, updated_at, workspace_id, start_date, archived_at, column_id;

-- name: RestoreTask :one
UPDATE tasks
SET archived_at = NULL,
    updated_at = now()
WHERE id = $1
RETURNING id, title, description, priority, due_date, position, created_at, updated_at, workspace_id, start_date, archived_at, column_id;

-- name: DeleteTask :one
DELETE FROM tasks
WHERE id = $1
RETURNING id;

-- name: CountTasks :one
SELECT count(*) FROM tasks;

-- name: UpdateTaskWorkspaceAndColumn :one
UPDATE tasks
SET workspace_id = $2,
    column_id = $3,
    position = $4,
    updated_at = now()
WHERE id = $1
RETURNING id, title, description, priority, due_date, position, created_at, updated_at, workspace_id, start_date, archived_at, column_id;


-- name: ArchiveActiveTasksByColumn :execrows
UPDATE tasks
SET archived_at = now(),
    updated_at = now()
WHERE column_id = $1
  AND archived_at IS NULL;

-- name: DeleteTaskCustomFieldValuesByTask :execrows
DELETE FROM task_custom_field_values WHERE task_id = $1;

-- name: GetColumnForUpdateByWorkspace :one
SELECT id, workspace_id, name, position, is_done, created_at, updated_at
FROM workspace_columns
WHERE id = $1 AND workspace_id = $2
FOR UPDATE;
