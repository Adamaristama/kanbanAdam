-- name: ListLabelsByWorkspace :many
SELECT id, workspace_id, name, color_token, created_at, updated_at
FROM labels
WHERE workspace_id = $1
ORDER BY id ASC;

-- name: GetLabel :one
SELECT id, workspace_id, name, color_token, created_at, updated_at
FROM labels
WHERE id = $1;

-- name: CreateLabel :one
INSERT INTO labels (workspace_id, name, color_token)
VALUES ($1, $2, $3)
RETURNING id, workspace_id, name, color_token, created_at, updated_at;

-- name: UpsertLabel :one
INSERT INTO labels (workspace_id, name, color_token)
VALUES ($1, $2, $3)
ON CONFLICT (workspace_id, lower(name)) DO UPDATE
SET color_token = EXCLUDED.color_token,
    updated_at = now()
RETURNING id, workspace_id, name, color_token, created_at, updated_at;

-- name: UpdateLabel :one
UPDATE labels
SET name = $2,
    color_token = $3,
    updated_at = now()
WHERE id = $1
RETURNING id, workspace_id, name, color_token, created_at, updated_at;

-- name: DeleteLabel :one
DELETE FROM labels
WHERE id = $1
RETURNING id;

-- name: GetLabelsByIDs :many
SELECT id, workspace_id, name, color_token, created_at, updated_at
FROM labels
WHERE id = ANY(sqlc.arg('ids')::bigint[]);

-- name: AddTaskLabel :exec
INSERT INTO task_labels (task_id, label_id)
VALUES ($1, $2)
ON CONFLICT DO NOTHING;

-- name: DeleteTaskLabelsByTask :exec
DELETE FROM task_labels WHERE task_id = $1;

-- name: ListTaskLabels :many
SELECT l.id, l.workspace_id, l.name, l.color_token
FROM task_labels tl
JOIN labels l ON l.id = tl.label_id
WHERE tl.task_id = $1
ORDER BY l.name ASC, l.id ASC;

-- name: ListTaskLabelsByTaskIDs :many
SELECT tl.task_id, l.id, l.workspace_id, l.name, l.color_token
FROM task_labels tl
JOIN labels l ON l.id = tl.label_id
WHERE tl.task_id = ANY(sqlc.arg('task_ids')::bigint[])
ORDER BY tl.task_id ASC, l.name ASC, l.id ASC;

-- name: CountTaskLabels :one
SELECT count(*)::bigint FROM task_labels WHERE task_id = $1;
