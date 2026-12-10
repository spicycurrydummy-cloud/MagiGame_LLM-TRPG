// 保存するもの: 冒険者の台帳・セーブ・セーブの参加者・物語のログ。
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { LogEntry, SaveSummary, Sheet } from '@trpg-kagaribi/shared';
import type { SaveState } from './game/state.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS characters (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS characters_owner ON characters(owner_id);
CREATE TABLE IF NOT EXISTS saves (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS save_members (
  save_id TEXT NOT NULL,
  char_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  PRIMARY KEY (save_id, char_id)
);
CREATE INDEX IF NOT EXISTS save_members_owner ON save_members(owner_id);
CREATE TABLE IF NOT EXISTS guests (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- 招待の文（1 度きり）とブラウザの合い言葉は、ハッシュだけを持つ
  invite_hash TEXT,
  token_hash TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen TEXT
);
CREATE INDEX IF NOT EXISTS guests_token ON guests(token_hash);
CREATE INDEX IF NOT EXISTS guests_invite ON guests(invite_hash);
CREATE TABLE IF NOT EXISTS logs (
  save_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (save_id, seq)
);
`;

/** file に ':memory:' を渡すとテスト用のメモリ上の DB になる。 */
export function openDb(file: string) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(SCHEMA);
  // 古い台帳に、入口の文の列を足す
  if (!(db.prepare('PRAGMA table_info(guests)').all() as { name: string }[]).some((c) => c.name === 'pass')) db.exec('ALTER TABLE guests ADD COLUMN pass TEXT');

  const putChar = db.prepare('INSERT INTO characters (id, owner_id, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, owner_id = excluded.owner_id');
  const putSave = db.prepare("INSERT INTO saves (id, status, data, updated_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(id) DO UPDATE SET status = excluded.status, data = excluded.data, updated_at = datetime('now')");
  const putLog = db.prepare('INSERT OR REPLACE INTO logs (save_id, seq, data) VALUES (?, ?, ?)');

  const api = {
    // ===== 冒険者 =====
    character(id: string): Sheet | null {
      const r = db.prepare('SELECT data FROM characters WHERE id = ?').get(id) as { data: string } | undefined;
      return r ? (JSON.parse(r.data) as Sheet) : null;
    },
    charactersOf(ownerId: string): Sheet[] {
      const rows = db.prepare('SELECT data FROM characters WHERE owner_id = ? ORDER BY created_at, id').all(ownerId) as { data: string }[];
      return rows.map((r) => JSON.parse(r.data) as Sheet);
    },
    saveCharacter(sheet: Sheet): void {
      putChar.run(sheet.id, sheet.ownerId, JSON.stringify(sheet));
    },
    deleteCharacter(id: string): void {
      db.prepare('DELETE FROM characters WHERE id = ?').run(id);
    },

    // ===== セーブ =====
    save(id: string): SaveState | null {
      const r = db.prepare('SELECT data FROM saves WHERE id = ?').get(id) as { data: string } | undefined;
      return r ? (JSON.parse(r.data) as SaveState) : null;
    },
    /** セーブと参加者の表を書く */
    putSave(state: SaveState): void {
      db.transaction(() => {
        putSave.run(state.id, state.status, JSON.stringify(state));
        db.prepare('DELETE FROM save_members WHERE save_id = ?').run(state.id);
        const ins = db.prepare('INSERT INTO save_members (save_id, char_id, owner_id) VALUES (?, ?, ?)');
        for (const p of Object.values(state.pcs)) if (!p.companion) ins.run(state.id, p.sheet.id, p.sheet.ownerId);
      })();
    },
    /** この人たちのだれかが参加している、続きのあるセーブ */
    savesOf(ownerIds: string[], viewerId: string): SaveSummary[] {
      if (ownerIds.length === 0) return [];
      const ph = ownerIds.map(() => '?').join(',');
      const rows = db
        .prepare(`SELECT id, data, datetime(updated_at, 'localtime') AS updated_at FROM saves WHERE id IN (SELECT save_id FROM save_members WHERE owner_id IN (${ph})) ORDER BY updated_at DESC LIMIT 50`)
        .all(...ownerIds) as { id: string; data: string; updated_at: string }[];
      return rows.map((r) => summarize(JSON.parse(r.data) as SaveState, r.updated_at, viewerId));
    },
    /** 長くさわられていない、進行中のセーブの id */
    staleSaves(days: number): string[] {
      const rows = db.prepare("SELECT id FROM saves WHERE status = 'active' AND updated_at < datetime('now', ?)").all(`-${days} days`) as { id: string }[];
      return rows.map((r) => r.id);
    },

    // ===== ログ =====
    addLog(saveId: string, entry: LogEntry): void {
      putLog.run(saveId, entry.id, JSON.stringify(entry));
    },
    logs(saveId: string): LogEntry[] {
      const rows = db.prepare('SELECT data FROM logs WHERE save_id = ? ORDER BY seq').all(saveId) as { data: string }[];
      return rows.map((r) => JSON.parse(r.data) as LogEntry);
    },

    // ===== 招待した人（招待制のときだけ使う） =====
    guests(): Guest[] {
      return db.prepare(`SELECT ${GUEST_COLS} FROM guests ORDER BY created_at, id`).all() as Guest[];
    },
    guest(id: string): Guest | null {
      return (db.prepare(`SELECT ${GUEST_COLS} FROM guests WHERE id = ?`).get(id) as Guest | undefined) ?? null;
    },
    guestByToken(tokenHash: string): Guest | null {
      return (db.prepare(`SELECT ${GUEST_COLS} FROM guests WHERE token_hash = ?`).get(tokenHash) as Guest | undefined) ?? null;
    },
    /** 招待を作る・出しなおす（前のブラウザとの結びつきは切れる） */
    putInvite(id: string, name: string, inviteHash: string, pass: string): void {
      db.prepare("INSERT INTO guests (id, name, invite_hash, pass, status) VALUES (?, ?, ?, ?, 'invited') ON CONFLICT(id) DO UPDATE SET invite_hash = excluded.invite_hash, pass = excluded.pass, token_hash = NULL, status = 'invited'").run(id, name, inviteHash, pass);
    },
    /**
     * 入口の文で、このブラウザを結びつける。使えなければ null。
     * 文は何度でも使える（入口の URL が変わっても、ブラウザを替えても、開けば入れる）。前のブラウザとの結びつきは切れる
     */
    redeemInvite(inviteHash: string, tokenHash: string, name: string): Guest | null {
      // このブラウザが別の人として入っていたら、そちらは外す
      db.prepare('UPDATE guests SET token_hash = NULL WHERE token_hash = ? AND (invite_hash IS NULL OR invite_hash <> ?)').run(tokenHash, inviteHash);
      const r = db.prepare("UPDATE guests SET token_hash = ?, status = 'active', name = CASE WHEN ? = '' THEN name ELSE ? END, last_seen = datetime('now') WHERE invite_hash = ? AND status <> 'banned' RETURNING id").get(tokenHash, name, name, inviteHash) as { id: string } | undefined;
      return r ? api.guest(r.id) : null;
    },
    setGuestStatus(id: string, status: 'active' | 'banned'): void {
      db.prepare('UPDATE guests SET status = ? WHERE id = ?').run(status, id);
    },
    touchGuest(id: string): void {
      db.prepare("UPDATE guests SET last_seen = datetime('now') WHERE id = ?").run(id);
    },
    /** 招待した人を、その冒険者ごと消す */
    deleteGuest(id: string, ownerId: string): void {
      db.transaction(() => {
        db.prepare('DELETE FROM characters WHERE owner_id = ?').run(ownerId);
        db.prepare('DELETE FROM guests WHERE id = ?').run(id);
      })();
    },
    countCharacters(ownerId: string): number {
      return (db.prepare('SELECT count(*) AS n FROM characters WHERE owner_id = ?').get(ownerId) as { n: number }).n;
    },

    close: () => db.close(),
  };
  return api;
}

const GUEST_COLS = "id, name, status, pass, token_hash IS NOT NULL AS bound, datetime(created_at, 'localtime') AS createdAt, datetime(last_seen, 'localtime') AS lastSeen";

export interface Guest {
  id: string;
  name: string;
  /** invited: 招待の文をまだ使っていない／active: 入れる／banned: 出入り禁止 */
  status: 'invited' | 'active' | 'banned';
  bound: number;
  /** その人専用の入口の文。何度でも使える。宿主が管理画面でいつでも写せるよう、そのまま持つ */
  pass: string | null;
  createdAt: string;
  lastSeen: string | null;
}

export function summarize(s: SaveState, updatedAt: string, viewerId: string): SaveSummary {
  const members = Object.values(s.pcs).filter((p) => !p.companion);
  const mine = members.find((p) => p.sheet.ownerId === viewerId);
  const group = s.groups.find((g) => g.id === mine?.groupId) ?? s.groups[0];
  const chapters = Math.max(1, ...s.scenario.scenes.map((x) => x.chapter));
  return {
    id: s.id,
    title: s.title,
    length: s.scenario.card.length,
    danger: s.danger,
    status: s.status,
    updatedAt,
    summary: group?.summary || s.scenario.card.blurb,
    chapter: s.chapter,
    chapters,
    members: members.map((p) => ({
      charId: p.sheet.id, name: p.sheet.name, ownerId: p.sheet.ownerId, ownerName: p.sheet.ownerName,
      cls: p.sheet.cls, level: p.sheet.level, mine: p.sheet.ownerId === viewerId,
    })),
  };
}

export type Db = ReturnType<typeof openDb>;
