-- Esquema inicial: materiales, unidades numeradas, préstamos y configuración.

CREATE TABLE IF NOT EXISTS items (
  id SERIAL PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS item_units (
  id SERIAL PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  unit_number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'LOANED', 'MAINTENANCE')),
  notes TEXT NOT NULL DEFAULT '',
  UNIQUE (item_id, unit_number)
);

CREATE TABLE IF NOT EXISTS loans (
  id SERIAL PRIMARY KEY,
  student_name TEXT NOT NULL,
  student_id TEXT NOT NULL,
  student_email TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RETURNED')),
  borrowed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  returned_at TIMESTAMPTZ,
  items_summary TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS loan_units (
  id SERIAL PRIMARY KEY,
  loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  unit_id INTEGER REFERENCES item_units(id) ON DELETE SET NULL,
  item_id INTEGER NOT NULL REFERENCES items(id),
  item_name_snapshot TEXT NOT NULL,
  unit_number_snapshot TEXT NOT NULL,
  returned_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS item_units_item_id_idx ON item_units (item_id);
CREATE INDEX IF NOT EXISTS loans_status_idx ON loans (status);
CREATE INDEX IF NOT EXISTS loans_returned_at_idx ON loans (returned_at);
CREATE INDEX IF NOT EXISTS loan_units_loan_id_idx ON loan_units (loan_id);
CREATE INDEX IF NOT EXISTS loan_units_unit_id_idx ON loan_units (unit_id);

-- Seed inicial (idempotente)
INSERT INTO items (code, name, category) VALUES
  ('tabla_chica', 'Tabla de Corte Chica (A3)', 'Tablas'),
  ('tabla_grande', 'Tabla de Corte Grande (A2)', 'Tablas'),
  ('regla_chica', 'Regla Metálica Chica (30 cm)', 'Reglas'),
  ('regla_grande', 'Regla Metálica Grande (60 cm)', 'Reglas')
ON CONFLICT DO NOTHING;

INSERT INTO item_units (item_id, unit_number)
SELECT i.id, u.unit_number
FROM items i
JOIN (VALUES
  ('tabla_chica', '1'), ('tabla_chica', '2'),
  ('tabla_grande', '3'), ('tabla_grande', '4'), ('tabla_grande', '5'),
  ('regla_chica', '1'), ('regla_chica', '2'), ('regla_chica', '3'),
  ('regla_grande', '4'), ('regla_grande', '5'), ('regla_grande', '6')
) AS u(code, unit_number) ON u.code = i.code
ON CONFLICT DO NOTHING;

INSERT INTO settings (key, value) VALUES
  ('warning_hours', '2'),
  ('danger_hours', '4'),
  ('custom_qr_url', ''),
  ('admin_pin', '')
ON CONFLICT DO NOTHING;
