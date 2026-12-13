import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createRequire } from 'node:module';

import initSqlJs, { type Database } from 'sql.js';

import type { RunResult, StepResult } from '@dingbantongshi/workflow-engine';

const require = createRequire(import.meta.url);
const WASM_PATH = require.resolve('sql.js/dist/sql-wasm.wasm');

export interface StoredStep {
  nodeId: string;
  nodeType: string;
  title?: string;
  status: StepResult['status'];
  attempts: number;
  durationMs: number;
  errorCode?: string;
  errorMessage?: string;
  screenshot?: string;
}

export interface RunSummary {
  id: number;
  workflowId: string;
  status: RunResult['status'];
  startedAt: string;
  durationMs: number;
  errorCode?: string;
  errorMessage?: string;
}

export interface RunDetail extends RunSummary {
  variables: Record<string, unknown>;
  steps: StoredStep[];
}

interface RunRow {
  id: number;
  workflow_id: string;
  status: RunResult['status'];
  started_at: string;
  duration_ms: number;
  error_code: string | null;
  error_message: string | null;
  variables_json: string;
}

interface StepRow {
  node_id: string;
  node_type: string;
  title: string | null;
  status: StepResult['status'];
  attempts: number;
  duration_ms: number;
  error_code: string | null;
  error_message: string | null;
  screenshot: string | null;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workflow_id TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    error_code TEXT,
    error_message TEXT,
    variables_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS run_steps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    node_id TEXT NOT NULL,
    node_type TEXT NOT NULL,
    title TEXT,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    error_code TEXT,
    error_message TEXT,
    screenshot TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_runs_started_at ON runs(started_at DESC);
  CREATE INDEX IF NOT EXISTS idx_run_steps_run_id ON run_steps(run_id);
`;

export class RunStore {
  private constructor(
    private readonly db: Database,
    private readonly dbPath: string,
  ) {}

  static async open(dbPath: string): Promise<RunStore> {
    mkdirSync(dirname(dbPath), { recursive: true });
    const SQL = await initSqlJs({ locateFile: () => WASM_PATH });
    const data = existsSync(dbPath) ? new Uint8Array(readFileSync(dbPath)) : undefined;
    const db = data ? new SQL.Database(data) : new SQL.Database();
    const store = new RunStore(db, dbPath);
    db.exec(SCHEMA);
    store.persist();
    return store;
  }

  private persist(): void {
    writeFileSync(this.dbPath, Buffer.from(this.db.export()));
  }

  private query(sql: string, params: unknown[] = []): Array<Record<string, unknown>> {
    const statement = this.db.prepare(sql);
    try {
      statement.bind(params as never[]);
      const rows: Array<Record<string, unknown>> = [];
      while (statement.step()) {
        rows.push(statement.getAsObject() as Record<string, unknown>);
      }
      return rows;
    } finally {
      statement.free();
    }
  }

  recordRun(result: RunResult): number {
    this.db.run(
      `INSERT INTO runs (
        workflow_id, status, started_at, duration_ms,
        error_code, error_message, variables_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        result.workflowId,
        result.status,
        result.startedAt,
        result.durationMs,
        result.error?.code ?? null,
        result.error?.message ?? null,
        JSON.stringify(result.variables),
      ] as never[],
    );

    const runId = Number(this.query('SELECT last_insert_rowid() AS id')[0]?.id ?? 0);

    for (const step of result.steps) {
      this.db.run(
        `INSERT INTO run_steps (
          run_id, node_id, node_type, title, status, attempts,
          duration_ms, error_code, error_message, screenshot
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          runId,
          step.nodeId,
          step.nodeType,
          step.title ?? null,
          step.status,
          step.attempts,
          step.durationMs,
          step.error?.code ?? null,
          step.error?.message ?? null,
          step.screenshot ?? null,
        ] as never[],
      );
    }

    this.persist();
    return runId;
  }

  listRuns(limit = 50): RunSummary[] {
    const rows = this.query(
      `SELECT id, workflow_id, status, started_at, duration_ms, error_code, error_message
       FROM runs ORDER BY id DESC LIMIT ?`,
      [limit],
    ) as unknown as RunRow[];

    return rows.map((row) => ({
      id: row.id,
      workflowId: row.workflow_id,
      status: row.status,
      startedAt: row.started_at,
      durationMs: row.duration_ms,
      errorCode: row.error_code ?? undefined,
      errorMessage: row.error_message ?? undefined,
    }));
  }

  getRun(id: number): RunDetail | null {
    const rows = this.query(
      `SELECT id, workflow_id, status, started_at, duration_ms,
              error_code, error_message, variables_json
       FROM runs WHERE id = ?`,
      [id],
    ) as unknown as RunRow[];

    const row = rows[0];
    if (!row) {
      return null;
    }

    const steps = this.query(
      `SELECT node_id, node_type, title, status, attempts,
              duration_ms, error_code, error_message, screenshot
       FROM run_steps WHERE run_id = ? ORDER BY id ASC`,
      [id],
    ) as unknown as StepRow[];

    return {
      id: row.id,
      workflowId: row.workflow_id,
      status: row.status,
      startedAt: row.started_at,
      durationMs: row.duration_ms,
      errorCode: row.error_code ?? undefined,
      errorMessage: row.error_message ?? undefined,
      variables: JSON.parse(row.variables_json) as Record<string, unknown>,
      steps: steps.map((step) => ({
        nodeId: step.node_id,
        nodeType: step.node_type,
        title: step.title ?? undefined,
        status: step.status,
        attempts: step.attempts,
        durationMs: step.duration_ms,
        errorCode: step.error_code ?? undefined,
        errorMessage: step.error_message ?? undefined,
        screenshot: step.screenshot ?? undefined,
      })),
    };
  }

  close(): void {
    this.db.close();
  }
}
