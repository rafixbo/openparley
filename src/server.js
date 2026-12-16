// HTTP API + Server-Sent Events realtime stream + static web UI.
// Zero dependencies: node:http only. SSE is used instead of WebSockets so
// the server runs anywhere Node runs, with no build step and no packages.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ParleyError } from './core.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };

const sendJson = (res, status, data) => {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
};

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) throw new ParleyError('Request body too large', 413, 'too_large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ParleyError('Request body must be valid JSON'); }
}

const bearer = (req, url) => {
  const header = req.headers.authorization ?? '';
  if (header.startsWith('Bearer ')) return header.slice(7);
  return url.searchParams.get('token') ?? req.headers['x-parley-token'] ?? null;
};

export function createParleyServer(parley) {
  const sseClients = new Set();
  parley.on('event', (event) => {
    const frame = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
    for (const client of sseClients) {
      if (!client.roomId || client.roomId === event.roomId) client.res.write(frame);
    }
  });

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    const token = bearer(req, url);
    try {
      // ---- API ----
      if (path === '/api/health') return sendJson(res, 200, { ok: true, name: 'openparley', version: '1.0.0' });
      if (path === '/api/stats') return sendJson(res, 200, parley.stats());
      if (path === '/api/rooms' && req.method === 'GET') return sendJson(res, 200, { rooms: parley.listRooms() });
      if (path === '/api/rooms' && req.method === 'POST') {
        if (!parley.isAdmin(token)) throw new ParleyError('Admin token required to create rooms', 401, 'unauthorized');
        return sendJson(res, 201, parley.createRoom(await readJson(req)));
      }

      const roomMatch = path.match(/^\/api\/rooms\/([^/]+)(?:\/(.*))?$/);
      if (roomMatch) {
        const [, roomId, rest = ''] = roomMatch;
        if (rest === '' && req.method === 'GET') return sendJson(res, 200, parley.roomSnapshot(roomId, token));
        if (rest === 'members' && req.method === 'POST') return sendJson(res, 201, parley.addMember(roomId, await readJson(req), token));
        if (rest === 'messages' && req.method === 'POST') return sendJson(res, 201, { message: parley.postMessage(roomId, await readJson(req), token) });
        if (rest === 'tasks' && req.method === 'POST') return sendJson(res, 201, { task: parley.createTask(roomId, await readJson(req), token) });
        const taskMatch = rest.match(/^tasks\/([^/]+)$/);
        if (taskMatch && req.method === 'PATCH') return sendJson(res, 200, { task: parley.updateTask(roomId, taskMatch[1], await readJson(req), token) });
        if (rest === 'approvals' && req.method === 'POST') return sendJson(res, 201, { approval: parley.requestApproval(roomId, await readJson(req), token) });
        const apprMatch = rest.match(/^approvals\/([^/]+)\/decide$/);
        if (apprMatch && req.method === 'POST') return sendJson(res, 200, { approval: parley.decideApproval(roomId, apprMatch[1], await readJson(req), token) });
        if (rest === 'audit' && req.method === 'GET') return sendJson(res, 200, parley.auditTrail(roomId, token));
        if (rest === 'heartbeat' && req.method === 'POST') return sendJson(res, 200, parley.heartbeat(roomId, token));
        if (rest === 'events' && req.method === 'GET') {
          const room = parley.roomOr404(roomId);
          parley.actorFor(room.id, token); // throws when unauthorized
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
          res.write(`event: ready\ndata: ${JSON.stringify({ roomId: room.id })}\n\n`);
          const client = { res, roomId: room.id };
          sseClients.add(client);
          const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
          req.on('close', () => { clearInterval(ping); sseClients.delete(client); });
          return;
        }
        throw new ParleyError('Route not found', 404, 'not_found');
      }
      if (path.startsWith('/api/')) throw new ParleyError('Route not found', 404, 'not_found');

      // ---- static UI ----
      const file = path === '/' ? 'index.html' : normalize(path).replace(/^\/+/, '');
      if (file.includes('..')) throw new ParleyError('Not found', 404, 'not_found');
      try {
        const content = await readFile(join(PUBLIC_DIR, file));
        res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
        return res.end(content);
      } catch {
        const content = await readFile(join(PUBLIC_DIR, 'index.html'));
        res.writeHead(200, { 'content-type': MIME['.html'] });
        return res.end(content);
      }
    } catch (error) {
      const status = error instanceof ParleyError ? error.status : 500;
      if (status === 500) console.error(error);
      return sendJson(res, status, { error: error.message, code: error.code ?? 'internal' });
    }
  });
  return server;
}
