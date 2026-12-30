-- name: ListActivitiesByTask :many
SELECT id, task_id, kind, body, created_at
FROM task_activities
WHERE task_id = $1
ORDER BY created_at ASC, id ASC;

-- name: GetActivity :one
SELECT id, task_id, kind, body, created_at
FROM task_activities
WHERE id = $1 AND task_id = $2;

-- name: CreateActivity :one
INSERT INTO task_activities (task_id, kind, body)
VALUES ($1, $2, $3)
RETURNING id, task_id, kind, body, created_at;

-- name: DeleteActivityComment :one
DELETE FROM task_activities
WHERE id = $1 AND task_id = $2 AND kind = 'comment'
RETURNING id;
