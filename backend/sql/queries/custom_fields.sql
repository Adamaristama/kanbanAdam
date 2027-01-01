-- name: ListCustomFieldsByWorkspace :many
SELECT id, workspace_id, name, field_type, prefix, options_json, position, show_on_card, created_at, updated_at
FROM workspace_custom_fields
WHERE workspace_id = $1
ORDER BY position ASC, id ASC;

-- name: LockCustomFieldsByWorkspace :many
SELECT id, workspace_id, name, field_type, prefix, options_json, position, show_on_card, created_at, updated_at
FROM workspace_custom_fields
WHERE workspace_id = $1
ORDER BY position ASC, id ASC
FOR UPDATE;

-- name: GetCustomField :one
SELECT id, workspace_id, name, field_type, prefix, options_json, position, show_on_card, created_at, updated_at
FROM workspace_custom_fields
WHERE id = $1;

-- name: GetCustomFieldForUpdate :one
SELECT id, workspace_id, name, field_type, prefix, options_json, position, show_on_card, created_at, updated_at
FROM workspace_custom_fields
WHERE id = $1
FOR UPDATE;

-- name: CountCustomFieldsByWorkspace :one
SELECT count(*) FROM workspace_custom_fields WHERE workspace_id = $1;

-- name: CreateCustomField :one
INSERT INTO workspace_custom_fields (workspace_id, name, field_type, prefix, options_json, position, show_on_card)
VALUES (
    $1,
    $2,
    $3,
    $4,
    $5,
    COALESCE((SELECT MAX(position) FROM workspace_custom_fields WHERE workspace_id = $1), 0) + 10,
    $6
)
RETURNING id, workspace_id, name, field_type, prefix, options_json, position, show_on_card, created_at, updated_at;

-- name: CreateCustomFieldAtPosition :exec
INSERT INTO workspace_custom_fields (workspace_id, name, field_type, prefix, options_json, position, show_on_card)
VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: UpdateCustomField :one
UPDATE workspace_custom_fields
SET name = $2,
    prefix = $3,
    options_json = $4,
    show_on_card = $5,
    updated_at = now()
WHERE id = $1
RETURNING id, workspace_id, name, field_type, prefix, options_json, position, show_on_card, created_at, updated_at;

-- name: UpdateCustomFieldPosition :exec
UPDATE workspace_custom_fields
SET position = $2,
    updated_at = now()
WHERE id = $1;

-- name: DeleteCustomField :one
DELETE FROM workspace_custom_fields
WHERE id = $1
RETURNING id;

-- name: DeleteStalePilihanValues :exec
DELETE FROM task_custom_field_values
WHERE field_id = $1
  AND value_text <> ALL (sqlc.arg('options')::text[]);

-- name: ListTaskCustomFieldValues :many
SELECT v.task_id, v.workspace_id, v.field_id, v.value_text, v.updated_at
FROM task_custom_field_values v
JOIN workspace_custom_fields f ON f.id = v.field_id AND f.workspace_id = v.workspace_id
WHERE v.task_id = $1
ORDER BY f.position ASC, f.id ASC;

-- name: ListTaskCustomFieldValuesByTaskIDs :many
SELECT v.task_id, v.workspace_id, v.field_id, v.value_text, v.updated_at
FROM task_custom_field_values v
JOIN workspace_custom_fields f ON f.id = v.field_id AND f.workspace_id = v.workspace_id
WHERE v.task_id = ANY(sqlc.arg('task_ids')::bigint[])
ORDER BY v.task_id ASC, f.position ASC, f.id ASC;

-- name: UpsertTaskCustomFieldValue :exec
INSERT INTO task_custom_field_values (task_id, workspace_id, field_id, value_text)
VALUES ($1, $2, $3, $4)
ON CONFLICT (task_id, field_id) DO UPDATE
SET value_text = EXCLUDED.value_text,
    workspace_id = EXCLUDED.workspace_id,
    updated_at = now();

-- name: DeleteTaskCustomFieldValue :exec
DELETE FROM task_custom_field_values
WHERE task_id = $1 AND field_id = $2;

-- name: CopyTaskCustomFieldValue :exec
INSERT INTO task_custom_field_values (task_id, workspace_id, field_id, value_text)
VALUES ($1, $2, $3, $4)
ON CONFLICT (task_id, field_id) DO NOTHING;
