-- name: ListTasks :many
WITH params AS (
    SELECT sqlc.arg('workspace_id')::bigint AS workspace_id,
           sqlc.narg('q')::text AS q,
           sqlc.narg('priority')::text AS priority,
           sqlc.narg('label_id')::bigint AS label_id,
           sqlc.arg('archived')::boolean AS archived
)
SELECT t.id, t.title, t.description, t.status, t.priority, t.due_date, t.position,
       t.created_at, t.updated_at, t.workspace_id, t.start_date, t.archived_at,
       (SELECT count(*) FROM task_checklist_items ci WHERE ci.task_id = t.id AND ci.is_done)::bigint AS checklist_done,
       (SELECT count(*) FROM task_checklist_items ci WHERE ci.task_id = t.id)::bigint AS checklist_total,
       (SELECT count(*) FROM task_attachments a WHERE a.task_id = t.id)::bigint AS attachment_count,
       (SELECT count(*) FROM task_activities ac WHERE ac.task_id = t.id AND ac.kind = 'comment')::bigint AS comment_count
FROM tasks t, params p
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
ORDER BY CASE t.status
    WHEN 'belum' THEN 0
    WHEN 'berjalan' THEN 1
    ELSE 2
END, t.position ASC, t.id ASC;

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
SELECT id, title, description, status, priority, due_date, position, created_at, updated_at, workspace_id, start_date, archived_at
FROM tasks
WHERE id = $1;

-- name: GetTaskForUpdate :one
SELECT id, title, description, status, priority, due_date, position, created_at, updated_at, workspace_id, start_date, archived_at
FROM tasks
WHERE id = $1
FOR UPDATE;

-- name: CreateTask :one
INSERT INTO tasks (workspace_id, title, description, status, priority, start_date, due_date, position)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
RETURNING id, title, description, status, priority, due_date, position, created_at, updated_at, workspace_id, start_date, archived_at;

-- name: UpdateTask :one
UPDATE tasks
SET title = $2,
    description = $3,
    status = $4,
    priority = $5,
    start_date = $6,
    due_date = $7,
    position = $8,
    updated_at = now()
WHERE id = $1
RETURNING id, title, description, status, priority, due_date, position, created_at, updated_at, workspace_id, start_date, archived_at;

-- name: ArchiveTask :one
UPDATE tasks
SET archived_at = now(),
    updated_at = now()
WHERE id = $1
RETURNING id, title, description, status, priority, due_date, position, created_at, updated_at, workspace_id, start_date, archived_at;

-- name: RestoreTask :one
UPDATE tasks
SET archived_at = NULL,
    updated_at = now()
WHERE id = $1
RETURNING id, title, description, status, priority, due_date, position, created_at, updated_at, workspace_id, start_date, archived_at;

-- name: DeleteTask :one
DELETE FROM tasks
WHERE id = $1
RETURNING id;

-- name: CountTasks :one
SELECT count(*) FROM tasks;
