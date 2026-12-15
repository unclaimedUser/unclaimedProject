import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TaskDB } from '../db.js';

const SAMPLE = {
  email_uid: 'uid-001',
  message_id: '<msg-001@example.com>',
  subject: 'Invoice Q4',
  sender: 'billing@example.com',
  prompt: 'Draft a polite reply acknowledging receipt.',
};

describe('TaskDB', () => {
  let db: TaskDB;

  beforeEach(() => {
    db = new TaskDB(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('creates a task with status=open and outcome=pending', () => {
    const task = db.createTask(SAMPLE);
    expect(task.id).toBeGreaterThan(0);
    expect(task.status).toBe('open');
    expect(task.outcome).toBe('pending');
    expect(task.message_id).toBe('<msg-001@example.com>');
    expect(task.proposal_text).toBeNull();
    expect(task.notes).toBeNull();
    expect(task.horizon).toBeNull();
  });

  it('stores an optional horizon and outcome', () => {
    const task = db.createTask({ ...SAMPLE, horizon: '2026-12-31', outcome: 'proposal' });
    expect(task.horizon).toBe('2026-12-31');
    expect(task.outcome).toBe('proposal');
  });

  it('allows open → proposal_ready', () => {
    const task = db.createTask(SAMPLE);
    const updated = db.updateTask(task.id, {
      status: 'proposal_ready',
      outcome: 'proposal',
      proposal_text: 'Thank you for your invoice.',
    });
    expect(updated.status).toBe('proposal_ready');
    expect(updated.outcome).toBe('proposal');
    expect(updated.proposal_text).toBe('Thank you for your invoice.');
  });

  it('allows proposal_ready → awaiting_send', () => {
    const task = db.createTask(SAMPLE);
    db.updateTask(task.id, { status: 'proposal_ready' });
    const updated = db.updateTask(task.id, { status: 'awaiting_send' });
    expect(updated.status).toBe('awaiting_send');
  });

  it('allows awaiting_send → resolved', () => {
    const task = db.createTask(SAMPLE);
    db.updateTask(task.id, { status: 'proposal_ready' });
    db.updateTask(task.id, { status: 'awaiting_send' });
    const updated = db.updateTask(task.id, { status: 'resolved' });
    expect(updated.status).toBe('resolved');
  });

  it('allows open → resolved (done task without draft)', () => {
    const task = db.createTask(SAMPLE);
    const updated = db.updateTask(task.id, { status: 'resolved', outcome: 'done', notes: 'Summarized.' });
    expect(updated.status).toBe('resolved');
    expect(updated.outcome).toBe('done');
  });

  it('allows proposal_ready → resolved (skipping awaiting_send)', () => {
    const task = db.createTask(SAMPLE);
    db.updateTask(task.id, { status: 'proposal_ready' });
    const updated = db.updateTask(task.id, { status: 'resolved' });
    expect(updated.status).toBe('resolved');
  });

  it('rejects resolved → open (backward)', () => {
    const task = db.createTask(SAMPLE);
    db.updateTask(task.id, { status: 'resolved' });
    expect(() => db.updateTask(task.id, { status: 'open' })).toThrow(/Invalid status transition/);
  });

  it('rejects open → awaiting_send (skips proposal_ready)', () => {
    const task = db.createTask(SAMPLE);
    expect(() => db.updateTask(task.id, { status: 'awaiting_send' })).toThrow(
      /Invalid status transition/
    );
  });

  it('rejects proposal_ready → open (backward)', () => {
    const task = db.createTask(SAMPLE);
    db.updateTask(task.id, { status: 'proposal_ready' });
    expect(() => db.updateTask(task.id, { status: 'open' })).toThrow(/Invalid status transition/);
  });

  it('rejects any transition out of resolved', () => {
    const task = db.createTask(SAMPLE);
    db.updateTask(task.id, { status: 'resolved' });
    for (const s of ['open', 'proposal_ready', 'awaiting_send'] as const) {
      expect(() => db.updateTask(task.id, { status: s })).toThrow(/Invalid status transition/);
    }
  });

  it('filters tasks by status and excludeResolved flag', () => {
    const t1 = db.createTask(SAMPLE);
    const t2 = db.createTask({ ...SAMPLE, email_uid: 'uid-002', subject: 'Other' });
    db.updateTask(t1.id, { status: 'resolved', outcome: 'done' });

    expect(db.listTasks(undefined, false)).toHaveLength(1);
    expect(db.listTasks(undefined, false)[0].id).toBe(t2.id);
    expect(db.listTasks(undefined, true)).toHaveLength(2);
    expect(db.listTasks('resolved')).toHaveLength(1);
  });

  it('throws when updating a non-existent task', () => {
    expect(() => db.updateTask(9999, { status: 'resolved' })).toThrow('Task 9999 not found');
  });

  it('no-ops when no updates provided — updated_at unchanged', () => {
    const task = db.createTask(SAMPLE);
    const updated = db.updateTask(task.id, {});
    expect(updated.status).toBe('open');
    expect(updated.updated_at).toBe(task.updated_at);
  });

  it('updates notes without changing status', () => {
    const task = db.createTask(SAMPLE);
    const updated = db.updateTask(task.id, { notes: 'Needs follow-up by EOW.' });
    expect(updated.status).toBe('open');
    expect(updated.notes).toBe('Needs follow-up by EOW.');
  });
});
