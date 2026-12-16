// End-to-end demo: boots a server on an ephemeral port, creates a room
// with two agents, exchanges messages, moves a task, and runs the human
// approval gate. Run with: npm run demo
import { Parley } from '../src/core.js';
import { createParleyServer } from '../src/server.js';

const parley = new Parley({ adminToken: 'demo-admin' });
const server = createParleyServer(parley);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const call = async (path, token, body, method = 'POST') => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${path}: ${data.error}`);
  return data;
};

const { room, ownerToken } = await call('/api/rooms', 'demo-admin', { name: 'Launch Room', ownerName: 'You' });
const planner = await call(`/api/rooms/${room.slug}/members`, ownerToken, { name: 'Planner', kind: 'agent', model: 'demo' });
const reviewer = await call(`/api/rooms/${room.slug}/members`, ownerToken, { name: 'Reviewer', kind: 'agent', model: 'demo' });

await call(`/api/rooms/${room.slug}/messages`, ownerToken, { body: '@Planner please break the release into tasks.' });
const { task } = await call(`/api/rooms/${room.slug}/tasks`, planner.token, { title: 'Write release notes' });
await call(`/api/rooms/${room.slug}/tasks/${task.id}`, planner.token, { state: 'doing' }, 'PATCH');
await call(`/api/rooms/${room.slug}/messages`, planner.token, { body: 'Draft ready. @Reviewer please check.', kind: 'handoff' });
const { approval } = await call(`/api/rooms/${room.slug}/approvals`, reviewer.token, { title: 'Publish v1.0.0', risk: 'high' });
console.log(`Approval requested by Reviewer: "${approval.title}" (${approval.state})`);
const decided = await call(`/api/rooms/${room.slug}/approvals/${approval.id}/decide`, ownerToken, { decision: 'approved', note: 'Ship it.' });
console.log(`Human decision: ${decided.approval.state}`);

const snapshot = await call(`/api/rooms/${room.slug}`, ownerToken, null, 'GET');
console.log(`Room "${snapshot.room.name}": ${snapshot.members.length} members, ${snapshot.messages.length} messages, ${snapshot.tasks.length} tasks`);
const audit = await call(`/api/rooms/${room.slug}/audit`, ownerToken, null, 'GET');
console.log(`Audit chain: ${audit.verification.entries} entries, valid = ${audit.verification.ok}`);
server.close();
console.log('Demo complete.');
