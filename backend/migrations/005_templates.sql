CREATE TABLE IF NOT EXISTS card_templates (
    id BIGSERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    default_title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'sedang' CHECK (priority IN ('tinggi', 'sedang', 'rendah')),
    checklist_items JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS card_templates_lower_name_uidx
    ON card_templates (lower(name));

CREATE TABLE IF NOT EXISTS workspace_templates (
    id BIGSERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    is_builtin BOOLEAN NOT NULL DEFAULT false,
    columns_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS workspace_templates_lower_name_uidx
    ON workspace_templates (lower(name));

INSERT INTO workspace_templates (name, is_builtin, columns_json)
SELECT v.name, true, v.columns_json
FROM (
    VALUES
        ('Kanban Dasar', '[{"name":"Belum","is_done":false},{"name":"Berjalan","is_done":false},{"name":"Selesai","is_done":true}]'::jsonb),
        ('Proyek Klien', '[{"name":"Masuk","is_done":false},{"name":"Dikerjakan","is_done":false},{"name":"Menunggu Klien","is_done":false},{"name":"Selesai","is_done":true}]'::jsonb),
        ('Produksi Konten', '[{"name":"Ide","is_done":false},{"name":"Naskah","is_done":false},{"name":"Produksi","is_done":false},{"name":"Tayang","is_done":true}]'::jsonb)
) AS v(name, columns_json)
WHERE NOT EXISTS (
    SELECT 1 FROM workspace_templates wt WHERE lower(wt.name) = lower(v.name)
);
