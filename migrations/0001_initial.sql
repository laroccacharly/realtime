CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  settings_json TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  close_code INTEGER,
  close_reason TEXT,
  usage_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transcript_items (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL,
  image_attached INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (session_id, id)
);

CREATE INDEX IF NOT EXISTS idx_transcript_items_session_seq
  ON transcript_items (session_id, seq);

CREATE TABLE IF NOT EXISTS tool_calls (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  call_id TEXT NOT NULL,
  name TEXT NOT NULL,
  arguments_json TEXT NOT NULL,
  output_json TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  PRIMARY KEY (session_id, call_id)
);

CREATE TABLE IF NOT EXISTS session_errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  code TEXT,
  message TEXT NOT NULL,
  param TEXT,
  fatal INTEGER NOT NULL DEFAULT 0,
  retryable INTEGER,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_session_errors_session
  ON session_errors (session_id, id);
