DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'tasks_workspace_id_id_uidx'
          AND conrelid = 'tasks'::regclass
    ) THEN
        ALTER TABLE tasks ADD CONSTRAINT tasks_workspace_id_id_uidx
            UNIQUE (workspace_id, id);
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS workspace_custom_fields (
    id BIGSERIAL PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    field_type TEXT NOT NULL CHECK (field_type IN ('teks', 'angka', 'tanggal', 'pilihan', 'checkbox')),
    prefix TEXT NOT NULL DEFAULT '',
    options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    position INTEGER NOT NULL DEFAULT 0,
    show_on_card BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS workspace_custom_fields_ws_lower_name_uidx
    ON workspace_custom_fields (workspace_id, lower(name));

CREATE INDEX IF NOT EXISTS workspace_custom_fields_ws_pos_id_idx
    ON workspace_custom_fields (workspace_id, position, id);

CREATE TABLE IF NOT EXISTS task_custom_field_values (
    task_id BIGINT NOT NULL,
    workspace_id BIGINT NOT NULL,
    field_id BIGINT NOT NULL,
    value_text TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (task_id, field_id),
    FOREIGN KEY (workspace_id, task_id) REFERENCES tasks (workspace_id, id) ON DELETE CASCADE,
    FOREIGN KEY (workspace_id, field_id) REFERENCES workspace_custom_fields (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS task_custom_field_values_field_idx
    ON task_custom_field_values (field_id);

ALTER TABLE workspace_templates ADD COLUMN IF NOT EXISTS custom_fields_json JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE workspace_templates
SET custom_fields_json = '[]'::jsonb,
    updated_at = now()
WHERE is_builtin = true
  AND lower(name) = lower('Kanban Dasar')
  AND custom_fields_json = '[]'::jsonb;

UPDATE workspace_templates
SET custom_fields_json = '[{"name":"Klien","field_type":"teks","prefix":"","options":[],"show_on_card":true},{"name":"Nilai Proyek","field_type":"angka","prefix":"Rp","options":[],"show_on_card":true},{"name":"Status Pembayaran","field_type":"pilihan","prefix":"","options":["Belum Bayar","DP","Lunas"],"show_on_card":true},{"name":"Nomor WhatsApp","field_type":"teks","prefix":"","options":[],"show_on_card":false},{"name":"Tanggal Kickoff","field_type":"tanggal","prefix":"","options":[],"show_on_card":false},{"name":"Kontrak Ditandatangani","field_type":"checkbox","prefix":"","options":[],"show_on_card":false}]'::jsonb,
    updated_at = now()
WHERE is_builtin = true
  AND lower(name) = lower('Proyek Klien')
  AND custom_fields_json = '[]'::jsonb;

UPDATE workspace_templates
SET custom_fields_json = '[{"name":"Kanal","field_type":"pilihan","prefix":"","options":["Blog","Video","Media Sosial"],"show_on_card":true},{"name":"Jadwal Tayang","field_type":"tanggal","prefix":"","options":[],"show_on_card":true}]'::jsonb,
    updated_at = now()
WHERE is_builtin = true
  AND lower(name) = lower('Produksi Konten')
  AND custom_fields_json = '[]'::jsonb;
