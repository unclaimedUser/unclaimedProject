import Database from 'better-sqlite3';

export type TaskStatus = 'open' | 'proposal_ready' | 'awaiting_send' | 'resolved';
export type TaskOutcome = 'pending' | 'done' | 'proposal';

// State machine: maps each status to the statuses it may transition to
export const VALID_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  open: ['proposal_ready', 'resolved'],
  proposal_ready: ['awaiting_send', 'resolved'],
  awaiting_send: ['resolved'],
  resolved: [],
};

export interface Task {
  id: number;
  email_uid: string;
  message_id: string | null;
  subject: string;
  sender: string;
  prompt: string;
  horizon: string | null;
  status: TaskStatus;
  outcome: TaskOutcome;
  proposal_text: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export class TaskDB {
  private db: Database.Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    // WAL mode prevents reader/writer lock contention if another process inspects the DB
    if (dbPath !== ':memory:') {
      this.db.pragma('journal_mode = WAL');
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        email_uid     TEXT    NOT NULL,
        message_id    TEXT,
        subject       TEXT    NOT NULL,
        sender        TEXT    NOT NULL,
        prompt        TEXT    NOT NULL,
        horizon       TEXT,
        status        TEXT    NOT NULL DEFAULT 'open',
        outcome       TEXT    NOT NULL DEFAULT 'pending',
        proposal_text TEXT,
        notes         TEXT,
        created_at    TEXT    NOT NULL,
        updated_at    TEXT    NOT NULL
      )
    `);
    this.ensureMigrations();
  }

  /**
   * Idempotent schema migrations so v0.1 databases on the VPS upgrade cleanly in place.
   */
  private ensureMigrations(): void {
    const cols = this.db.prepare('PRAGMA table_info(tasks)').all() as Array<{ name: string }>;
    const names = new Set(cols.map((c) => c.name));
    if (!names.has('message_id')) {
      this.db.exec('ALTER TABLE tasks ADD COLUMN message_id TEXT');
    }
    if (!names.has('outcome')) {
      this.db.exec("ALTER TABLE tasks ADD COLUMN outcome TEXT NOT NULL DEFAULT 'pending'");
    }
  }

  createTask(params: {
    email_uid: string;
    message_id?: string;
    subject: string;
    sender: string;
    prompt: string;
    horizon?: string;
    outcome?: TaskOutcome;
  }): Task {
    const now = new Date().toISOString();
    const result = this.db
      .prepare(
        `INSERT INTO tasks (email_uid, message_id, subject, sender, prompt, horizon, status, outcome, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`
      )
      .run(
        params.email_uid,
        params.message_id ?? null,
        params.subject,
        params.sender,
        params.prompt,
        params.horizon ?? null,
        params.outcome ?? 'pending',
        now,
        now
      );
    return this.getTask(Number(result.lastInsertRowid))!;
  }

  getTask(id: number): Task | undefined {
    return this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Task | undefined;
  }

  listTasks(status?: TaskStatus, includeResolved = true): Task[] {
    if (status) {
      return this.db
        .prepare('SELECT * FROM tasks WHERE status = ? ORDER BY created_at DESC, id DESC')
        .all(status) as Task[];
    }
    if (!includeResolved) {
      return this.db
        .prepare("SELECT * FROM tasks WHERE status != 'resolved' ORDER BY created_at DESC, id DESC")
        .all() as Task[];
    }
    return this.db.prepare('SELECT * FROM tasks ORDER BY created_at DESC, id DESC').all() as Task[];
  }

  updateTask(
    id: number,
    updates: { status?: TaskStatus; outcome?: TaskOutcome; proposal_text?: string; notes?: string }
  ): Task {
    const task = this.getTask(id);
    if (!task) throw new Error(`Task ${id} not found`);

    if (updates.status !== undefined && updates.status !== task.status) {
      const allowed = VALID_TRANSITIONS[task.status];
      if (!allowed.includes(updates.status)) {
        throw new Error(
          `Invalid status transition: '${task.status}' → '${updates.status}'. Allowed: ${allowed.join(', ') || 'none'}`
        );
      }
    }

    const setParts: string[] = [];
    const values: unknown[] = [];

    if (updates.status !== undefined) {
      setParts.push('status = ?');
      values.push(updates.status);
    }
    if (updates.outcome !== undefined) {
      setParts.push('outcome = ?');
      values.push(updates.outcome);
    }
    if (updates.proposal_text !== undefined) {
      setParts.push('proposal_text = ?');
      values.push(updates.proposal_text);
    }
    if (updates.notes !== undefined) {
      setParts.push('notes = ?');
      values.push(updates.notes);
    }
    if (setParts.length === 0) return task;

    setParts.push('updated_at = ?');
    values.push(new Date().toISOString());
    values.push(id);

    this.db.prepare(`UPDATE tasks SET ${setParts.join(', ')} WHERE id = ?`).run(...values);
    return this.getTask(id)!;
  }

  close(): void {
    this.db.close();
  }
}
