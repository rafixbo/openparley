import assert from 'node:assert/strict';
import test from 'node:test';
import { Parley } from '../src/core.js';
import { createParleyServer } from '../src/server.js';
import { handleMcpMessage } from '../src/mcp.js';
import { summarizerReply, webhookReply } from '../src/agents.js';

async function withServer(fn) {
  const parley = new Parley({ adminToken: 'admin-secret' });
  const server = createParleyServer(parley);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base, parley); } finally { server.close(); }
}
const json = async (res) => ({ status: res.status, body: await res.json() });

test('HTTP API: create room, add agent, message, approve', async () => {
  await withServer(async (base) => {
    const denied = await json(await fetch(`${base}/api/rooms`, { method: 'POST', body: '{}' }));
    assert.equal(denied.status, 401);

    const created = await json(await fetch(`${base}/api/rooms`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer admin-secret' },
      body: JSON.stringify({ name: 'API Room', ownerName: 'Rafi' }),
    }));
    assert.equal(created.status, 201);
    const { room, ownerToken } = created.body;

    const agent = await json(await fetch(`${base}/api/rooms/${room.slug}/members`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ name: 'Planner', kind: 'agent' }),
    }));
    assert.equal(agent.status, 201);

    const message = await json(await fetch(`${base}/api/rooms/${room.slug}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${agent.body.token}` },
      body: JSON.stringify({ body: 'Ready when you are.' }),
    }));
    assert.equal(message.status, 201);

    const approval = await json(await fetch(`${base}/api/rooms/${room.slug}/approvals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${agent.body.token}` },
      body: JSON.stringify({ title: 'Deploy', risk: 'high' }),
    }));
    const agentDecide = await json(await fetch(`${base}/api/rooms/${room.slug}/approvals/${approval.body.approval.id}/decide`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${agent.body.token}` },
      body: JSON.stringify({ decision: 'approved' }),
    }));
    assert.equal(agentDecide.status, 403);

    const health = await json(await fetch(`${base}/api/health`));
    assert.equal(health.body.ok, true);
    const home = await fetch(`${base}/`);
    assert.match(await home.text(), /OpenParley/);
  });
});

test('SSE stream delivers message events', async () => {
  await withServer(async (base, parley) => {
    const { room, ownerToken } = parley.createRoom({ name: 'Stream Room' });
    const controller = new AbortController();
    const res = await fetch(`${base}/api/rooms/${room.slug}/events?token=${ownerToken}`, { signal: controller.signal });
    assert.equal(res.status, 200);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let received = '';
    const reading = (async () => {
      while (!received.includes('hello stream')) {
        const { value, done } = await reader.read();
        if (done) break;
        received += decoder.decode(value, { stream: true });
      }
    })();
    parley.postMessage(room.slug, { body: 'hello stream' }, ownerToken);
    await Promise.race([reading, new Promise((r) => setTimeout(r, 3000))]);
    controller.abort();
    assert.match(received, /message\.created/);
    assert.match(received, /hello stream/);
  });
});

test('MCP: initialize, list tools, call a tool, reject unknown tools', () => {
  const parley = new Parley({ adminToken: 'admin-secret' });
  const { room, ownerToken } = parley.createRoom({ name: 'MCP Room' });
  const agent = parley.addMember(room.slug, { name: 'Coder', kind: 'agent' }, ownerToken);

  const init = handleMcpMessage(parley, agent.token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.equal(init.result.serverInfo.name, 'openparley');

  const tools = handleMcpMessage(parley, agent.token, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.ok(tools.result.tools.some((t) => t.name === 'request_approval'));

  const posted = handleMcpMessage(parley, agent.token, {
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'post_message', arguments: { room: room.slug, body: 'Hello from MCP' } },
  });
  assert.match(posted.result.content[0].text, /Hello from MCP/);

  const bad = handleMcpMessage(parley, agent.token, {
    jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nope', arguments: {} },
  });
  assert.equal(bad.result.isError, true);
  assert.equal(handleMcpMessage(parley, agent.token, { jsonrpc: '2.0', method: 'notifications/initialized' }), null);
});

test('agent adapters: summarizer and webhook reply parsing', async () => {
  const parley = new Parley({ adminToken: 'admin-secret' });
  const { room, ownerToken } = parley.createRoom({ name: 'Agent Room' });
  parley.createTask(room.slug, { title: 'One task' }, ownerToken);
  const snapshot = parley.roomSnapshot(room.slug, ownerToken);
  assert.match(summarizerReply(snapshot, { body: '@Planner tasks?' }), /One task/);

  const reply = await webhookReply('https://example.invalid/hook', { room: room.slug }, async () => ({
    ok: true, json: async () => ({ reply: 'webhook says hi' }),
  }));
  assert.equal(reply, 'webhook says hi');
  await assert.rejects(
    webhookReply('https://example.invalid/hook', {}, async () => ({ ok: false, status: 500, json: async () => ({}) })),
    /HTTP 500/,
  );
});

test('static demo copy stays in sync and uses relative assets', async () => {
  const { readFileSync } = await import('node:fs');
  for (const file of ['index.html', 'app.js', 'style.css']) {
    const pub = readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');
    const docs = readFileSync(new URL(`../docs/${file}`, import.meta.url), 'utf8');
    assert.equal(docs, pub, `docs/${file} out of sync with public/${file}`);
    assert.ok(!/(src|href)="\//.test(pub), `${file} must not use absolute asset paths`);
  }
  const html = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
  assert.ok(!html.includes('npx openparley'), 'package is not on npm; do not advertise npx');
});
