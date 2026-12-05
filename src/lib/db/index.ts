import "server-only";

import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

// 개발 서버(npm run dev)와 자동 시작된 서버(launchd)가 같은 DB를 쓰도록 기본값은 고정 경로.
const DEFAULT_PATH = join(homedir(), "Library", "Application Support", "Orion", "orion.db");

const MIGRATIONS: string[] = [
  // 1: 대화 기록
  `
  CREATE TABLE conversations (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    channel     TEXT    NOT NULL CHECK (channel IN ('web', 'voice')),
    title       TEXT    NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );
  CREATE INDEX idx_conversations_updated ON conversations (channel, updated_at DESC);

  CREATE TABLE messages (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id  INTEGER NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    role             TEXT    NOT NULL CHECK (role IN ('user', 'assistant')),
    content          TEXT    NOT NULL,
    created_at       INTEGER NOT NULL
  );
  CREATE INDEX idx_messages_conversation ON messages (conversation_id, id);
  `,
  // 2: 장기 기억 (사용자에 대한 오래 유지할 사실)
  `
  CREATE TABLE memories (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    content                 TEXT    NOT NULL,
    source_conversation_id  INTEGER REFERENCES conversations (id) ON DELETE SET NULL,
    created_at              INTEGER NOT NULL
  );
  `,
  // 3: 알림 (시간이 되면 폰이 말로 알려준다)
  `
  CREATE TABLE reminders (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    title         TEXT    NOT NULL,
    due_at        INTEGER NOT NULL,
    created_at    INTEGER NOT NULL,
    delivered_at  INTEGER,
    cancelled_at  INTEGER
  );
  CREATE INDEX idx_reminders_due ON reminders (due_at) WHERE delivered_at IS NULL AND cancelled_at IS NULL;
  `,
  // 4: 위치 타임라인 (머문 곳 + 검색용 임베딩), 좌표→장소 이름 캐시, 동기화 위치 등 작은 설정값
  `
  CREATE TABLE timeline_visits (
    id             TEXT    PRIMARY KEY,
    start          INTEGER NOT NULL,
    end            INTEGER NOT NULL,
    lat            REAL    NOT NULL,
    lon            REAL    NOT NULL,
    name           TEXT,
    address        TEXT,
    category       TEXT,
    semantic_type  TEXT,
    source         TEXT    NOT NULL,
    embedded_text  TEXT,
    embedding      BLOB,
    updated_at     INTEGER NOT NULL
  );
  CREATE INDEX idx_timeline_visits_start ON timeline_visits (start);

  CREATE TABLE geocode_cache (
    key         TEXT    PRIMARY KEY,
    name        TEXT,
    address     TEXT,
    category    TEXT,
    created_at  INTEGER NOT NULL
  );

  CREATE TABLE kv (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
  );
  `,
];

function open(): DatabaseSync {
  const path = resolve(process.env.DATABASE_PATH || DEFAULT_PATH);
  mkdirSync(dirname(path), { recursive: true });

  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;");

  const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
  for (let i = version; i < MIGRATIONS.length; i++) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[i]);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  return db;
}

// 개발 중 핫리로드로 모듈이 다시 로드돼도 연결을 하나만 유지한다.
const globalForDb = globalThis as unknown as { orionDb?: DatabaseSync };

export function getDb(): DatabaseSync {
  globalForDb.orionDb ??= open();
  return globalForDb.orionDb;
}
