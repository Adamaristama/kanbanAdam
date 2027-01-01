-- name: ListTodayTasks :many
WITH params AS (
    SELECT sqlc.arg('today')::date AS today,
           sqlc.narg('workspace_id')::bigint AS workspace_id,
           sqlc.narg('q')::text AS q,
           sqlc.narg('priority')::text AS priority
)
SELECT t.id, t.title, t.description, t.column_id, wc.name AS column_name, wc.is_done AS column_is_done,
       t.priority, t.due_date, t.position, t.created_at, t.updated_at, t.workspace_id, t.start_date, t.archived_at,
       w.name AS workspace_name,
       COALESCE((SELECT dc.id FROM workspace_columns dc WHERE dc.workspace_id = t.workspace_id AND dc.is_done = true ORDER BY dc.position ASC, dc.id ASC LIMIT 1), 0)::bigint AS done_column_id,
       (SELECT count(*) FROM task_checklist_items ci WHERE ci.task_id = t.id AND ci.is_done)::bigint AS checklist_done,
       (SELECT count(*) FROM task_checklist_items ci WHERE ci.task_id = t.id)::bigint AS checklist_total,
       (SELECT count(*) FROM task_attachments a WHERE a.task_id = t.id)::bigint AS attachment_count,
       (SELECT count(*) FROM task_activities ac WHERE ac.task_id = t.id AND ac.kind = 'comment')::bigint AS comment_count
FROM tasks t
JOIN workspace_columns wc ON wc.id = t.column_id AND wc.workspace_id = t.workspace_id
JOIN workspaces w ON w.id = t.workspace_id, params p
WHERE t.archived_at IS NULL
  AND wc.is_done = false
  AND t.due_date IS NOT NULL
  AND t.due_date <= p.today
  AND (p.workspace_id IS NULL OR t.workspace_id = p.workspace_id)
  AND (p.priority IS NULL OR t.priority = p.priority)
  AND (
      p.q IS NULL
      OR t.title ILIKE '%' || p.q || '%' ESCAPE '\'
      OR t.description ILIKE '%' || p.q || '%' ESCAPE '\'
  )
ORDER BY CASE WHEN t.due_date < p.today THEN 0 ELSE 1 END ASC,
         t.due_date ASC,
         CASE t.priority WHEN 'tinggi' THEN 0 WHEN 'sedang' THEN 1 ELSE 2 END ASC,
         t.id ASC;

-- name: TodayCounts :one
WITH params AS (
    SELECT sqlc.arg('today')::date AS today,
           sqlc.narg('workspace_id')::bigint AS workspace_id,
           sqlc.narg('q')::text AS q
)
SELECT
    count(*)::bigint AS semua,
    count(*) FILTER (WHERE t.priority = 'tinggi')::bigint AS tinggi,
    count(*) FILTER (WHERE t.priority = 'sedang')::bigint AS sedang,
    count(*) FILTER (WHERE t.priority = 'rendah')::bigint AS rendah,
    count(*) FILTER (WHERE t.due_date < p.today)::bigint AS overdue,
    count(*) FILTER (WHERE t.due_date = p.today)::bigint AS due_today
FROM tasks t
JOIN workspace_columns wc ON wc.id = t.column_id AND wc.workspace_id = t.workspace_id, params p
WHERE t.archived_at IS NULL
  AND wc.is_done = false
  AND t.due_date IS NOT NULL
  AND t.due_date <= p.today
  AND (p.workspace_id IS NULL OR t.workspace_id = p.workspace_id)
  AND (
      p.q IS NULL
      OR t.title ILIKE '%' || p.q || '%' ESCAPE '\'
      OR t.description ILIKE '%' || p.q || '%' ESCAPE '\'
  );

-- name: CreateDigestRun :one
INSERT INTO telegram_digest_runs (digest_date, kind, status, overdue_count, today_count, sent_count, failed_count, error_message)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
RETURNING id, digest_date, kind, status, overdue_count, today_count, error_message, sent_at, sent_count, failed_count;

-- name: GetLatestDigestRun :one
SELECT id, digest_date, kind, status, overdue_count, today_count, error_message, sent_at, sent_count, failed_count
FROM telegram_digest_runs
ORDER BY sent_at DESC, id DESC
LIMIT 1;

-- name: GetDigestRunByScheduledDate :one
SELECT id, digest_date, kind, status, overdue_count, today_count, error_message, sent_at, sent_count, failed_count
FROM telegram_digest_runs
WHERE kind = 'scheduled' AND digest_date = $1
ORDER BY id ASC
LIMIT 1;

-- name: ClaimScheduledDigestRun :one
INSERT INTO telegram_digest_runs (digest_date, kind, status, overdue_count, today_count, sent_count, failed_count, error_message)
VALUES ($1, 'scheduled', 'skipped', 0, 0, 0, 0, '')
ON CONFLICT (digest_date) WHERE kind = 'scheduled' AND digest_date IS NOT NULL DO NOTHING
RETURNING id, digest_date, kind, status, overdue_count, today_count, error_message, sent_at, sent_count, failed_count;

-- name: UpdateDigestRunResult :one
UPDATE telegram_digest_runs
SET status = $2,
    overdue_count = $3,
    today_count = $4,
    sent_count = $5,
    failed_count = $6,
    error_message = $7,
    sent_at = now()
WHERE id = $1
RETURNING id, digest_date, kind, status, overdue_count, today_count, error_message, sent_at, sent_count, failed_count;
