-- =====================================================================
-- ProjectMate — verified university email addresses
--
-- This file is idempotent: it is safe to run more than once.
--
--   students.email    verified UIU address, used to log in.
--                     NULL only for accounts created before this migration;
--                     their owners attach an email by signing up again with
--                     the same Student ID and their old password.
--   pending_signups   sign-ups that have not become an account yet.
--                     Rows are removed when the account is created, or after
--                     24 hours.
-- =====================================================================

ALTER TABLE students ADD COLUMN IF NOT EXISTS email varchar(254)
  CONSTRAINT students_email_key UNIQUE
  CONSTRAINT students_email_format CHECK (email ~ '^[a-z0-9._-]+@([a-z0-9-]+\.)+uiu\.ac\.bd$');

CREATE TABLE IF NOT EXISTS pending_signups (
  id              uuid         PRIMARY KEY,
  email           varchar(254) NOT NULL,
  password_hash   text         NOT NULL,
  code_hash       text         NOT NULL,
  code_expires_at timestamptz  NOT NULL,
  code_attempts   smallint     NOT NULL DEFAULT 0,
  codes_sent      smallint     NOT NULL DEFAULT 1,
  last_sent_at    timestamptz  NOT NULL DEFAULT now(),
  verified_at     timestamptz,
  created_at      timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pending_signups_email_idx ON pending_signups (email);
CREATE INDEX IF NOT EXISTS pending_signups_created_idx ON pending_signups (created_at);

ALTER TABLE pending_signups ENABLE ROW LEVEL SECURITY;
