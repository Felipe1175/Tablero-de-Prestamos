-- Agrega la carrera del alumno a cada préstamo (reemplaza al email en la UI).
-- student_email se mantiene intacta para no romper datos ni código viejo durante el deploy.
ALTER TABLE loans ADD COLUMN IF NOT EXISTS student_career TEXT NOT NULL DEFAULT '';
