-- Adds image_path for Supabase Storage proof photos while keeping image_data for local/fallback rows.
-- Safe to run on an already-seeded local PostgreSQL or Supabase database.
ALTER TABLE task_proofs
  ALTER COLUMN image_data DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS image_path varchar(255);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_task_proofs_source') THEN
    ALTER TABLE task_proofs
      ADD CONSTRAINT ck_task_proofs_source CHECK (image_data IS NOT NULL OR image_path IS NOT NULL);
  END IF;
END $$;
