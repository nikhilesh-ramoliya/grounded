CREATE EXTENSION IF NOT EXISTS vector;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'grounded_app') THEN
    CREATE ROLE grounded_app NOLOGIN;
  END IF;
END
$$;
GRANT grounded_app TO CURRENT_USER;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE documents (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, user_id)
);
CREATE INDEX documents_user_idx ON documents (user_id);

CREATE TABLE document_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  user_id     uuid NOT NULL,
  version_no  integer NOT NULL,
  filename    text NOT NULL,
  mime        text NOT NULL,
  size_bytes  integer NOT NULL,
  sha256      text NOT NULL,

  status      text NOT NULL DEFAULT 'queued'
              CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
  attempts    integer NOT NULL DEFAULT 0,
  run_after   timestamptz NOT NULL DEFAULT now(),
  locked_at   timestamptz,
  page_count  integer NOT NULL DEFAULT 0,
  pages_done  integer NOT NULL DEFAULT 0,
  error       text,

  is_current  boolean NOT NULL DEFAULT true,
  has_content boolean NOT NULL DEFAULT true,

  summary             text,
  suggested_questions jsonb NOT NULL DEFAULT '[]',
  warnings            jsonb NOT NULL DEFAULT '[]',

  created_at  timestamptz NOT NULL DEFAULT now(),
  ready_at    timestamptz,

  FOREIGN KEY (document_id, user_id) REFERENCES documents (id, user_id) ON DELETE CASCADE,
  UNIQUE (id, user_id),
  UNIQUE (document_id, version_no)
);
CREATE UNIQUE INDEX document_versions_one_current ON document_versions (document_id) WHERE is_current;
CREATE INDEX document_versions_queue_idx ON document_versions (run_after) WHERE status IN ('queued', 'processing');
CREATE INDEX document_versions_user_idx ON document_versions (user_id);

CREATE TABLE document_files (
  version_id uuid PRIMARY KEY,
  user_id    uuid NOT NULL,
  bytes      bytea NOT NULL,
  FOREIGN KEY (version_id, user_id) REFERENCES document_versions (id, user_id) ON DELETE CASCADE
);

CREATE TABLE pages (
  version_id uuid NOT NULL,
  user_id    uuid NOT NULL,
  page_no    integer NOT NULL,
  source     text NOT NULL CHECK (source IN ('text_layer', 'vision', 'vision_unverified', 'plain')),
  content    text NOT NULL,
  PRIMARY KEY (version_id, page_no),
  FOREIGN KEY (version_id, user_id) REFERENCES document_versions (id, user_id) ON DELETE CASCADE
);

CREATE TABLE chunks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL,
  document_id  uuid NOT NULL,
  version_id   uuid NOT NULL,
  ordinal      integer NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('text', 'table')),
  heading_path text NOT NULL DEFAULT '',
  page_start   integer,
  page_end     integer,
  page_source  text NOT NULL CHECK (page_source IN ('text_layer', 'vision', 'vision_unverified', 'plain')),
  content      text NOT NULL,
  lines        jsonb NOT NULL,
  table_header text,
  embedding    halfvec(768) NOT NULL,
  tsv          tsvector GENERATED ALWAYS AS (to_tsvector('english', heading_path || ' ' || content)) STORED,
  FOREIGN KEY (version_id, user_id) REFERENCES document_versions (id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (document_id, user_id) REFERENCES documents (id, user_id) ON DELETE CASCADE,
  UNIQUE (version_id, ordinal)
);
CREATE INDEX chunks_user_version_idx ON chunks (user_id, version_id);
CREATE INDEX chunks_tsv_idx ON chunks USING gin (tsv);

CREATE TABLE conversations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, user_id)
);
CREATE INDEX conversations_user_idx ON conversations (user_id, updated_at DESC);

CREATE TABLE messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL,
  user_id         uuid NOT NULL,
  role            text NOT NULL CHECK (role IN ('user', 'assistant')),
  status          text NOT NULL CHECK (status IN ('ok', 'answered', 'not_found', 'error', 'redacted')),
  content         text NOT NULL DEFAULT '',
  sentences       jsonb NOT NULL DEFAULT '[]',
  notes           jsonb NOT NULL DEFAULT '[]',
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conversation_id, user_id) REFERENCES conversations (id, user_id) ON DELETE CASCADE,
  UNIQUE (id, user_id)
);
CREATE INDEX messages_conversation_idx ON messages (conversation_id, created_at);

CREATE TABLE citations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id     uuid NOT NULL,
  user_id        uuid NOT NULL,
  idx            integer NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('support', 'related')),
  document_id    uuid NOT NULL,
  version_id     uuid NOT NULL,
  document_title text NOT NULL,
  version_no     integer NOT NULL,
  page_start     integer,
  page_end       integer,
  heading_path   text NOT NULL DEFAULT '',
  page_source    text NOT NULL,
  quote          text NOT NULL,
  FOREIGN KEY (message_id, user_id) REFERENCES messages (id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (document_id, user_id) REFERENCES documents (id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (version_id, user_id) REFERENCES document_versions (id, user_id) ON DELETE CASCADE,
  UNIQUE (message_id, idx)
);
CREATE INDEX citations_document_idx ON citations (document_id);

CREATE TABLE usage_daily (
  user_id   uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day       date NOT NULL,
  pages     integer NOT NULL DEFAULT 0,
  questions integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

GRANT USAGE ON SCHEMA public TO grounded_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  documents, document_versions, document_files, pages, chunks,
  conversations, messages, citations, usage_daily
TO grounded_app;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'documents', 'document_versions', 'document_files', 'pages', 'chunks',
    'conversations', 'messages', 'citations', 'usage_daily'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I FOR ALL TO grounded_app
         USING (user_id = nullif(current_setting(''app.user_id'', true), '''')::uuid)
         WITH CHECK (user_id = nullif(current_setting(''app.user_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END
$$;
