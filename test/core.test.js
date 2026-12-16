import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Parley } from '../src/core.js';

function setup() {
  const parley = new Parley({ adminToken: 'admin-secret' });
  const { room, ownerToken } = parley.createRoom({ name: 'Launch Room', ownerName: 'Rafi' });
  const agent = parley.addMember(room.slug, { name: 'Planner', kind: 'agent', model: 'demo' }, ownerToken);
  return { parley, room, ownerToken, agent };
}

test('creates a room with a slug and an owner token', () => {
  const { parley, room } = setup();
  assert.equal(room.slug, 'launch-room');
  assert.equal(parley.listRooms().length, 1);
  assert.equal(room.agentCount, 0); // snapshot taken before the agent joined
});

test('only the owner can add members', () => {
  const { parley, room, agent } = setup();
  assert.throws(() => parley.addMember(room.slug, { name: 'Nope' }, agent.token), /Only the room owner/);
});

test('mentions resolve to member ids', () => {
  const { parley, room, ownerToken, agent } = setup();
  const message = parley.postMessage(room.slug, { body: 'Hi @Planner, please plan.' }, ownerToken);
  assert.deepEqual(message.mentions, [agent.member.id]);
});

test('agents can request approvals but only humans can decide', () => {
  const { parley, room, ownerToken, agent } = setup();
  const approval = parley.requestApproval(room.slug, { title: 'Deploy', risk: 'high' }, agent.token);
  assert.equal(approval.state, 'pending');
  assert.throws(
    () => parley.decideApproval(room.slug, approval.id, { decision: 'approved' }, agent.token),
    /Only humans can decide/,
  );
  const decided = parley.decideApproval(room.slug, approval.id, { decision: 'approved' }, ownerToken);
  assert.equal(decided.state, 'approved');
  assert.throws(
    () => parley.decideApproval(room.slug, approval.id, { decision: 'rejected' }, ownerToken),
    /already approved/,
  );
});

test('tasks move through states and validate input', () => {
  const { parley, room, agent } = setup();
  const task = parley.createTask(room.slug, { title: 'Ship it' }, agent.token);
  assert.equal(parley.updateTask(room.slug, task.id, { state: 'doing' }, agent.token).state, 'doing');
  assert.throws(() => parley.updateTask(room.slug, task.id, { state: 'nope' }, agent.token), /state must be/);
  assert.throws(() => parley.createTask(room.slug, { title: '  ' }, agent.token), /title is required/);
});

test('tokens from another room are rejected', () => {
  const { parley, ownerToken } = setup();
  const other = parley.createRoom({ name: 'Other Room' });
  assert.throws(() => parley.postMessage(other.room.slug, { body: 'hi' }, ownerToken), /does not belong/);
});

test('audit chain verifies and detects tampering', () => {
  const dir = mkdtempSync(join(tmpdir(), 'openparley-'));
  const file = join(dir, 'data.json');
  const parley = new Parley({ dataFile: file, adminToken: 'admin-secret' });
  const { room, ownerToken } = parley.createRoom({ name: 'Audit Room' });
  parley.postMessage(room.slug, { body: 'hello' }, ownerToken);
  assert.equal(parley.store.verifyAudit().ok, true);

  const saved = JSON.parse(readFileSync(file, 'utf8'));
  saved.audit[0].detail.slug = 'tampered';
  writeFileSync(file, JSON.stringify(saved));
  const reloaded = new Parley({ dataFile: file, adminToken: 'admin-secret' });
  assert.equal(reloaded.store.verifyAudit().ok, false);
});

test('state persists across restarts and tokens stay hashed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'openparley-'));
  const file = join(dir, 'data.json');
  const first = new Parley({ dataFile: file, adminToken: 'admin-secret' });
  const { room, ownerToken } = first.createRoom({ name: 'Persist Room' });
  assert.ok(!readFileSync(file, 'utf8').includes(ownerToken), 'raw token must never be stored');
  const second = new Parley({ dataFile: file, adminToken: 'admin-secret' });
  const snapshot = second.roomSnapshot(room.slug, ownerToken);
  assert.equal(snapshot.room.name, 'Persist Room');
});

test('observers cannot write', () => {
  const { parley, room, ownerToken } = setup();
  const observer = parley.addMember(room.slug, { name: 'Watcher', kind: 'human', role: 'observer' }, ownerToken);
  assert.throws(() => parley.postMessage(room.slug, { body: 'hi' }, observer.token), /Observers cannot/);
});
