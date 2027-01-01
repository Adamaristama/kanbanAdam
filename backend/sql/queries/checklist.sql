-- name: ListChecklistByTask :many
SELECT id, task_id, title, is_done, position, created_at, updated_at
FROM task_checklist_items
WHERE task_id = $1
ORDER BY position ASC, id ASC;

-- name: GetChecklistItem :one
SELECT id, task_id, title, is_done, position, created_at, updated_at
FROM task_checklist_items
WHERE id = $1 AND task_id = $2;

-- name: GetChecklistItemForUpdate :one
SELECT id, task_id, title, is_done, position, created_at, updated_at
FROM task_checklist_items
WHERE id = $1 AND task_id = $2
FOR UPDATE;

-- name: CreateChecklistItem :one
INSERT INTO task_checklist_items (task_id, title, position)
VALUES ($1, $2, (SELECT COALESCE(MAX(position), 0) + 10 FROM task_checklist_items WHERE task_id = $1))
RETURNING id, task_id, title, is_done, position, created_at, updated_at;

-- name: UpdateChecklistItem :one
UPDATE task_checklist_items
SET title = $3,
    is_done = $4,
    updated_at = now()
WHERE id = $1 AND task_id = $2
RETURNING id, task_id, title, is_done, position, created_at, updated_at;

-- name: DeleteChecklistItem :one
DELETE FROM task_checklist_items
WHERE id = $1 AND task_id = $2
RETURNING id;

-- name: CreateChecklistItemAtPosition :one
INSERT INTO task_checklist_items (task_id, title, is_done, position)
VALUES ($1, $2, $3, $4)
RETURNING id, task_id, title, is_done, position, created_at, updated_at;
