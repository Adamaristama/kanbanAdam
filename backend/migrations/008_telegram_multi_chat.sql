ALTER TABLE telegram_digest_runs ADD COLUMN IF NOT EXISTS sent_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE telegram_digest_runs ADD COLUMN IF NOT EXISTS failed_count INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'telegram_digest_runs_status_check'
          AND conrelid = 'telegram_digest_runs'::regclass
    ) THEN
        ALTER TABLE telegram_digest_runs DROP CONSTRAINT telegram_digest_runs_status_check;
    END IF;
    ALTER TABLE telegram_digest_runs ADD CONSTRAINT telegram_digest_runs_status_check
        CHECK (status IN ('sent', 'partial', 'skipped', 'failed'));
END $$;
