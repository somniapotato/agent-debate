CREATE TABLE IF NOT EXISTS rooms (
  id           TEXT PRIMARY KEY,
  topic        TEXT NOT NULL,
  anchor_json  TEXT NOT NULL,
  hint         TEXT,
  state        TEXT NOT NULL,
  current_turn TEXT,
  round        INTEGER NOT NULL DEFAULT 0,
  max_rounds   INTEGER NOT NULL DEFAULT 4,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sides (
  room_id       TEXT NOT NULL,
  side          TEXT NOT NULL,
  token_hash    TEXT NOT NULL,
  joined_at     INTEGER,
  last_seen_at  INTEGER,
  anchor_json   TEXT,
  cursor_seq    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (room_id, side)
);

CREATE TABLE IF NOT EXISTS cards (
  room_id       TEXT NOT NULL,
  side          TEXT NOT NULL,
  round         INTEGER NOT NULL,
  rows_json     TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  payload_hash  TEXT NOT NULL,
  result_json   TEXT,
  submitted_at  INTEGER NOT NULL,
  PRIMARY KEY (room_id, side, round)
);

CREATE TABLE IF NOT EXISTS evidence (
  room_id     TEXT NOT NULL,
  code        TEXT NOT NULL,
  type        TEXT NOT NULL,
  locator     TEXT NOT NULL,
  content     TEXT NOT NULL,
  level       TEXT,
  side        TEXT NOT NULL,
  round_added INTEGER NOT NULL,
  PRIMARY KEY (room_id, code)
);

CREATE TABLE IF NOT EXISTS events (
  room_id      TEXT NOT NULL,
  seq          INTEGER NOT NULL,
  ts           INTEGER NOT NULL,
  type         TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  actor        TEXT NOT NULL,
  PRIMARY KEY (room_id, seq)
);

CREATE TABLE IF NOT EXISTS human_keys (
  room_id  TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS verdicts (
  room_id     TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  question    TEXT NOT NULL,
  options_json TEXT NOT NULL,
  decided_by  TEXT,
  decided_at  INTEGER
);

CREATE TABLE IF NOT EXISTS dismissed_rows (
  room_id TEXT NOT NULL,
  key     TEXT NOT NULL,
  PRIMARY KEY (room_id, key)
);
