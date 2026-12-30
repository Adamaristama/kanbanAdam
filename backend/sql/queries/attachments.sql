-- name: ListAttachmentsByTask :many
SELECT id, task_id, title, url, created_at
FROM task_attachments
WHERE task_id = $1
ORDER BY id ASC;

-- name: CreateAttachment :one
INSERT INTO task_attachments (task_id, title, url)
VALUES ($1, $2, $3)
RETURNING id, task_id, title, url, created_at;

-- name: DeleteAttachment :one
DELETE FROM task_attachments
WHERE id = $1 AND task_id = $2
RETURNING id;
