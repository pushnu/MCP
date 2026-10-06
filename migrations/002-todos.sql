BEGIN;
CREATE TABLE IF NOT EXISTS app_private.todos (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_private.users(id) ON DELETE CASCADE,
  title varchar(100) NOT NULL,
  description varchar(500),
  completed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS todos_user_id_idx ON app_private.todos(user_id);
REVOKE ALL ON app_private.todos FROM PUBLIC, anon, authenticated;
COMMIT;
