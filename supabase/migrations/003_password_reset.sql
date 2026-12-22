-- =====================================================================
-- ProjectMate — password reset by emailed code
--
-- This file is idempotent: it is safe to run more than once.
--
--   password_resets   one row per reset request, removed once the password is
--                     changed or after 24 hours. user_id is NULL when no
--                     account uses the address: no email is sent, but the same
--                     limits apply, so responses don't reveal who has an account.
-- =====================================================================

CREATE TABLE IF NOT EXISTS password_resets (
  id              uuid         PRIMARY KEY,
  email           varchar(254) NOT NULL,
  user_id         integer      REFERENCES students (id) ON DELETE CASCADE,
  code_hash       text         NOT NULL,
  code_expires_at timestamptz  NOT NULL,
  code_attempts   smallint     NOT NULL DEFAULT 0,
  codes_sent      smallint     NOT NULL DEFAULT 1,
  last_sent_at    timestamptz  NOT NULL DEFAULT now(),
  created_at      timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS password_resets_email_idx ON password_resets (email);
CREATE INDEX IF NOT EXISTS password_resets_user_idx ON password_resets (user_id);
CREATE INDEX IF NOT EXISTS password_resets_created_idx ON password_resets (created_at);

ALTER TABLE password_resets ENABLE ROW LEVEL SECURITY;
