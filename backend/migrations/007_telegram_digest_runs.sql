CREATE TABLE IF NOT EXISTS telegram_digest_runs (
    id BIGSERIAL PRIMARY KEY,
    digest_date DATE NULL,
    kind TEXT NOT NULL CHECK (kind IN ('scheduled', 'manual')),
    status TEXT NOT NULL CHECK (status IN ('sent', 'skipped', 'failed')),
    overdue_count INTEGER NOT NULL DEFAULT 0,
    today_count INTEGER NOT NULL DEFAULT 0,
    error_message TEXT NOT NULL DEFAULT '',
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS telegram_digest_runs_scheduled_date_uidx ON telegram_digest_runs (digest_date) WHERE kind = 'scheduled' AND digest_date IS NOT NULL;
