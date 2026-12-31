-- name: ListWorkspaces :many
SELECT w.id, w.name,
       count(t.id) FILTER (WHERE t.archived_at IS NULL)::bigint AS task_count,
       count(t.id) FILTER (WHERE t.archived_at IS NOT NULL)::bigint AS archived_count
FROM workspaces w
LEFT JOIN tasks t ON t.workspace_id = w.id
GROUP BY w.id, w.name
ORDER BY w.id ASC;

-- name: GetWorkspace :one
SELECT id, name, created_at, updated_at
FROM workspaces
WHERE id = $1;

-- name: GetWorkspaceWithCount :one
SELECT w.id, w.name,
       count(t.id) FILTER (WHERE t.archived_at IS NULL)::bigint AS task_count,
       count(t.id) FILTER (WHERE t.archived_at IS NOT NULL)::bigint AS archived_count
FROM workspaces w
LEFT JOIN tasks t ON t.workspace_id = w.id
WHERE w.id = $1
GROUP BY w.id, w.name;

-- name: GetDefaultWorkspace :one
SELECT id FROM workspaces ORDER BY id ASC LIMIT 1;

-- name: GetWorkspaceByNameLower :one
SELECT id FROM workspaces WHERE lower(name) = lower($1) ORDER BY id ASC LIMIT 1;

-- name: EnsureDefaultWorkspaces :exec
INSERT INTO workspaces (name) VALUES ('Pribadi'), ('Pekerjaan') ON CONFLICT DO NOTHING;

-- name: LockWorkspaces :many
SELECT id FROM workspaces ORDER BY id ASC FOR UPDATE;

-- name: LockWorkspace :one
SELECT id FROM workspaces WHERE id = $1 FOR UPDATE;

-- name: CreateWorkspace :one
INSERT INTO workspaces (name)
VALUES ($1)
RETURNING id, name, created_at, updated_at;

-- name: UpdateWorkspace :one
UPDATE workspaces
SET name = $2,
    updated_at = now()
WHERE id = $1
RETURNING id, name, created_at, updated_at;

-- name: DeleteWorkspace :exec
DELETE FROM workspaces WHERE id = $1;

-- name: CountWorkspaces :one
SELECT count(*) FROM workspaces;

-- name: CountWorkspaceTasks :one
SELECT count(*) FROM tasks WHERE workspace_id = $1 AND archived_at IS NULL;

-- name: CountWorkspaceArchivedTasks :one
SELECT count(*) FROM tasks WHERE workspace_id = $1 AND archived_at IS NOT NULL;
