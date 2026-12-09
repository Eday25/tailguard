// SQLite snapshot store (node:sqlite, zero dependencies).
//
// Every agent cycle persists, per token: the normalized snapshot, the full
// risk report (with per-factor evidence), and the delta brief vs the
// previous snapshot. Risk-level changes also land in `alerts`. This is the
// agent's memory: the UI, the alert feed and the Solana Memo anchoring all
// read from here, and a judge can inspect the file with any SQLite tool.

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { RiskReport, TokenSnapshot } from "../../../packages/core/src/types.ts";

export interface StoredSnapshot {
  id: number;
  address: string;
  symbol: string;
  observedAt: string;
  score: number;
  level: string;
  confidence: number;
  snapshot: TokenSnapshot;
  report: RiskReport;
  deltaBrief: string | null;
}

export interface StoredAlert {
  id: number;
  address: string;
  symbol: string;
  observedAt: string;
  prevLevel: string;
  newLevel: string;
  score: number;
  deltaBrief: string;
  snapshotId: number;
}

export interface MemoAnchor {
  id: number;
  address: string;
  symbol: string;
  observedAt: string;
  kind: string; // "level-change" | "manual-test"
  prevLevel: string | null;
  newLevel: string;
  score: number;
  snapshotHash: string;
  memoText: string;
  signature: string | null;
  status: string; // "confirmed" | "sent-unconfirmed" | "failed"
  error: string | null;
  snapshotId: number | null;
  createdAt: string;
}

export interface WatchEntry {
  address: string;
  symbol: string | null;
  addedAt: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS watchlist (
  address TEXT PRIMARY KEY,
  symbol TEXT,
  added_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  address TEXT NOT NULL,
  symbol TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  score REAL NOT NULL,
  level TEXT NOT NULL,
  confidence REAL NOT NULL,
  snapshot_json TEXT NOT NULL,
  report_json TEXT NOT NULL,
  delta_brief TEXT
);
CREATE INDEX IF NOT EXISTS idx_snapshots_address_time
  ON snapshots(address, observed_at DESC, id DESC);
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  address TEXT NOT NULL,
  symbol TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  prev_level TEXT NOT NULL,
  new_level TEXT NOT NULL,
  score REAL NOT NULL,
  delta_brief TEXT NOT NULL,
  snapshot_id INTEGER NOT NULL REFERENCES snapshots(id)
);
CREATE TABLE IF NOT EXISTS memo_anchors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  address TEXT NOT NULL,
  symbol TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  kind TEXT NOT NULL,
  prev_level TEXT,
  new_level TEXT NOT NULL,
  score REAL NOT NULL,
  snapshot_hash TEXT NOT NULL,
  memo_text TEXT NOT NULL,
  signature TEXT,
  status TEXT NOT NULL,
  error TEXT,
  snapshot_id INTEGER REFERENCES snapshots(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cycles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  tokens_ok INTEGER NOT NULL DEFAULT 0,
  tokens_failed INTEGER NOT NULL DEFAULT 0,
  note TEXT
);
`;

type Row = Record<string, unknown>;

function toStoredSnapshot(r: Row): StoredSnapshot {
  return {
    id: Number(r.id),
    address: String(r.address),
    symbol: String(r.symbol),
    observedAt: String(r.observed_at),
    score: Number(r.score),
    level: String(r.level),
    confidence: Number(r.confidence),
    snapshot: JSON.parse(String(r.snapshot_json)) as TokenSnapshot,
    report: JSON.parse(String(r.report_json)) as RiskReport,
    deltaBrief: r.delta_brief === null ? null : String(r.delta_brief),
  };
}

export class SnapshotStore {
  private db: DatabaseSync;

  /** path: file path, or ":memory:" for tests. Parent dirs are created. */
  constructor(path = "data/tailguard.sqlite") {
    if (path !== ":memory:") mkdirSync(dirname(path) || ".", { recursive: true });
    this.db = new DatabaseSync(path);
    if (path !== ":memory:") this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  // ---- watchlist -------------------------------------------------------
  addWatch(address: string, symbol: string | null = null): void {
    this.db
      .prepare(
        "INSERT INTO watchlist(address, symbol, added_at) VALUES (?, ?, ?) " +
          "ON CONFLICT(address) DO UPDATE SET symbol = COALESCE(excluded.symbol, watchlist.symbol)",
      )
      .run(address, symbol, new Date().toISOString());
  }

  removeWatch(address: string): boolean {
    const r = this.db.prepare("DELETE FROM watchlist WHERE address = ?").run(address);
    return Number(r.changes) > 0;
  }

  listWatch(): WatchEntry[] {
    const rows = this.db
      .prepare("SELECT address, symbol, added_at FROM watchlist ORDER BY added_at, address")
      .all() as Row[];
    return rows.map((r) => ({
      address: String(r.address),
      symbol: r.symbol === null ? null : String(r.symbol),
      addedAt: String(r.added_at),
    }));
  }

  // ---- snapshots -------------------------------------------------------
  saveSnapshot(snapshot: TokenSnapshot, report: RiskReport, deltaBrief: string | null): number {
    const r = this.db
      .prepare(
        "INSERT INTO snapshots(address, symbol, observed_at, score, level, confidence," +
          " snapshot_json, report_json, delta_brief) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        snapshot.address,
        snapshot.symbol,
        snapshot.observedAt,
        report.score,
        report.level,
        report.confidence,
        JSON.stringify(snapshot),
        JSON.stringify(report),
        deltaBrief,
      );
    // Keep the watchlist symbol fresh once we know it.
    this.addWatch(snapshot.address, snapshot.symbol);
    return Number(r.lastInsertRowid);
  }

  latest(address: string): StoredSnapshot | null {
    const row = this.db
      .prepare("SELECT * FROM snapshots WHERE address = ? ORDER BY observed_at DESC, id DESC LIMIT 1")
      .get(address) as Row | undefined;
    return row ? toStoredSnapshot(row) : null;
  }

  history(address: string, limit = 20): StoredSnapshot[] {
    const rows = this.db
      .prepare("SELECT * FROM snapshots WHERE address = ? ORDER BY observed_at DESC, id DESC LIMIT ?")
      .all(address, limit) as Row[];
    return rows.map(toStoredSnapshot);
  }

  /** Latest snapshot per watched token, riskiest first (the UI list). */
  latestAll(): StoredSnapshot[] {
    const rows = this.db
      .prepare(
        "SELECT s.* FROM snapshots s JOIN (" +
          " SELECT address, MAX(id) AS max_id FROM snapshots GROUP BY address" +
          ") m ON s.id = m.max_id ORDER BY s.score DESC",
      )
      .all() as Row[];
    return rows.map(toStoredSnapshot);
  }

  countSnapshots(): number {
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM snapshots").get() as Row;
    return Number(row.n);
  }

  // ---- alerts ----------------------------------------------------------
  saveAlert(a: Omit<StoredAlert, "id">): number {
    const r = this.db
      .prepare(
        "INSERT INTO alerts(address, symbol, observed_at, prev_level, new_level, score, delta_brief, snapshot_id)" +
          " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(a.address, a.symbol, a.observedAt, a.prevLevel, a.newLevel, a.score, a.deltaBrief, a.snapshotId);
    return Number(r.lastInsertRowid);
  }

  listAlerts(limit = 20): StoredAlert[] {
    const rows = this.db
      .prepare("SELECT * FROM alerts ORDER BY id DESC LIMIT ?")
      .all(limit) as Row[];
    return rows.map((r) => ({
      id: Number(r.id),
      address: String(r.address),
      symbol: String(r.symbol),
      observedAt: String(r.observed_at),
      prevLevel: String(r.prev_level),
      newLevel: String(r.new_level),
      score: Number(r.score),
      deltaBrief: String(r.delta_brief),
      snapshotId: Number(r.snapshot_id),
    }));
  }

  // ---- memo anchors ------------------------------------------------------
  saveMemoAnchor(a: Omit<MemoAnchor, "id" | "createdAt">): number {
    const r = this.db
      .prepare(
        "INSERT INTO memo_anchors(address, symbol, observed_at, kind, prev_level, new_level," +
          " score, snapshot_hash, memo_text, signature, status, error, snapshot_id, created_at)" +
          " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        a.address, a.symbol, a.observedAt, a.kind, a.prevLevel, a.newLevel, a.score,
        a.snapshotHash, a.memoText, a.signature, a.status, a.error, a.snapshotId,
        new Date().toISOString(),
      );
    return Number(r.lastInsertRowid);
  }

  listMemoAnchors(limit = 20): MemoAnchor[] {
    const rows = this.db
      .prepare("SELECT * FROM memo_anchors ORDER BY id DESC LIMIT ?")
      .all(limit) as Row[];
    return rows.map((r) => ({
      id: Number(r.id),
      address: String(r.address),
      symbol: String(r.symbol),
      observedAt: String(r.observed_at),
      kind: String(r.kind),
      prevLevel: r.prev_level === null ? null : String(r.prev_level),
      newLevel: String(r.new_level),
      score: Number(r.score),
      snapshotHash: String(r.snapshot_hash),
      memoText: String(r.memo_text),
      signature: r.signature === null ? null : String(r.signature),
      status: String(r.status),
      error: r.error === null ? null : String(r.error),
      snapshotId: r.snapshot_id === null ? null : Number(r.snapshot_id),
      createdAt: String(r.created_at),
    }));
  }

  // ---- cycles ----------------------------------------------------------
  /** Mark cycles left unfinished by a crash/restart, so logs stay honest. */
  recoverUnfinishedCycles(): number {
    const r = this.db
      .prepare("UPDATE cycles SET finished_at = ?, note = 'interrupted (process stopped mid-cycle)' WHERE finished_at IS NULL")
      .run(new Date().toISOString());
    return Number(r.changes);
  }

  startCycle(startedAt: string): number {
    const r = this.db.prepare("INSERT INTO cycles(started_at) VALUES (?)").run(startedAt);
    return Number(r.lastInsertRowid);
  }

  finishCycle(id: number, finishedAt: string, ok: number, failed: number, note: string | null): void {
    this.db
      .prepare("UPDATE cycles SET finished_at = ?, tokens_ok = ?, tokens_failed = ?, note = ? WHERE id = ?")
      .run(finishedAt, ok, failed, note, id);
  }

  listCycles(limit = 10): Row[] {
    return this.db.prepare("SELECT * FROM cycles ORDER BY id DESC LIMIT ?").all(limit) as Row[];
  }
}
