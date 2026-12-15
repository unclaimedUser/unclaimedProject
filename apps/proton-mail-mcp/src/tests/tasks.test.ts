import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TaskDB } from '../db.js';

const SAMPLE = {
  email_uid: 'uid-001',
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

  it('creates a task with status=open', () => {
    const task = db.createTask(SAMPLE);
    expect(task.id).toBeGreaterThan(0);
    expect(task.status).toBe('open');
    expect(task.proposal_text).toBeNull();
    expect(task.notes).toBeNull();
    expect(task.horizon).toBeNull();
  });

  it('stores an optional horizon', () => {
    const task = db.createTask({ ...SAMPLE, horizon: '2024-12-31' });
    expect(task.horizon).toBe('2024-12-31');
  });

  it('allows open → proposal_ready', () => {
    const task = db.createTask(SAMPLE);
    const updated = db.updateTask(task.id, {
      status: 'proposal_ready',
      proposal_text: 'Thank you for your invoice.',
    });
    expect(updated.status).toBe('proposal_ready');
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

  it('allows open → resolved (skipping intermediate states)', () => {
    const task = db.createTask(SAMPLE);
    const updated = db.updateTask(task.id, { status: 'resolved' });
    expect(updated.status).toBe('resolved');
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

  it('filters tasks by status', () => {
    const t1 = db.createTask(SAMPLE);
    const t2 = db.createTask({ ...SAMPLE, email_uid: 'uid-002', subject: 'Other' });
    db.updateTask(t1.id, { status: 'proposal_ready' });

    const open = db.listTasks('open');
    expect(open).toHaveLength(1);
    expect(open[0].id).toBe(t2.id);

    const proposed = db.listTasks('proposal_ready');
    expect(proposed).toHaveLength(1);
    expect(proposed[0].id).toBe(t1.id);

    expect(db.listTasks()).toHaveLength(2);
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
