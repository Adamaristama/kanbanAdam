-- name: ListCardTemplates :many
SELECT id, name, default_title, description, priority, checklist_items, created_at, updated_at
FROM card_templates
ORDER BY lower(name) ASC, id ASC;

-- name: GetCardTemplate :one
SELECT id, name, default_title, description, priority, checklist_items, created_at, updated_at
FROM card_templates
WHERE id = $1;

-- name: CreateCardTemplate :one
INSERT INTO card_templates (name, default_title, description, priority, checklist_items)
VALUES ($1, $2, $3, $4, $5)
RETURNING id, name, default_title, description, priority, checklist_items, created_at, updated_at;

-- name: UpdateCardTemplate :one
UPDATE card_templates
SET name = $2,
    default_title = $3,
    description = $4,
    priority = $5,
    checklist_items = $6,
    updated_at = now()
WHERE id = $1
RETURNING id, name, default_title, description, priority, checklist_items, created_at, updated_at;

-- name: DeleteCardTemplate :one
DELETE FROM card_templates
WHERE id = $1
RETURNING id;

-- name: CountCardTemplates :one
SELECT count(*) FROM card_templates;

-- name: ListWorkspaceTemplates :many
SELECT id, name, is_builtin, columns_json, custom_fields_json, created_at, updated_at
FROM workspace_templates
ORDER BY is_builtin DESC, id ASC;

-- name: GetWorkspaceTemplate :one
SELECT id, name, is_builtin, columns_json, custom_fields_json, created_at, updated_at
FROM workspace_templates
WHERE id = $1;

-- name: CreateWorkspaceTemplate :one
INSERT INTO workspace_templates (name, is_builtin, columns_json, custom_fields_json)
VALUES ($1, false, $2, $3)
RETURNING id, name, is_builtin, columns_json, custom_fields_json, created_at, updated_at;

-- name: UpdateWorkspaceTemplate :one
UPDATE workspace_templates
SET name = $2,
    columns_json = $3,
    custom_fields_json = $4,
    updated_at = now()
WHERE id = $1
RETURNING id, name, is_builtin, columns_json, custom_fields_json, created_at, updated_at;

-- name: DeleteWorkspaceTemplate :one
DELETE FROM workspace_templates
WHERE id = $1
RETURNING id;
