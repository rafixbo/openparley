// Model Context Protocol server over stdio (JSON-RPC 2.0, newline-delimited).
// Any MCP client (Claude Code, Cursor, Codex, ...) can join a room as an
// agent: read the room, post messages, move tasks, and request approvals.
// Agents can never decide approvals — that gate stays human, by design.
import { createInterface } from 'node:readline';

export const MCP_TOOLS = [
  { name: 'list_rooms', description: 'List OpenParley rooms with member, task, and approval counts.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_room', description: 'Get a room snapshot: members, recent messages, tasks, and approvals.', inputSchema: { type: 'object', properties: { room: { type: 'string', description: 'Room id or slug' } }, required: ['room'] } },
  { name: 'post_message', description: 'Post a message to a room. Use @Name to mention a member or agent.', inputSchema: { type: 'object', properties: { room: { type: 'string' }, body: { type: 'string' }, kind: { type: 'string', enum: ['message', 'note', 'decision', 'handoff'] } }, required: ['room', 'body'] } },
  { name: 'create_task', description: 'Create a task on the room board.', inputSchema: { type: 'object', properties: { room: { type: 'string' }, title: { type: 'string' }, detail: { type: 'string' } }, required: ['room', 'title'] } },
  { name: 'update_task', description: 'Move a task to todo, doing, review, done, or blocked.', inputSchema: { type: 'object', properties: { room: { type: 'string' }, taskId: { type: 'string' }, state: { type: 'string', enum: ['todo', 'doing', 'review', 'done', 'blocked'] } }, required: ['room', 'taskId', 'state'] } },
  { name: 'request_approval', description: 'Ask a human to approve an action before you do it. Returns a pending approval; poll get_room for the decision.', inputSchema: { type: 'object', properties: { room: { type: 'string' }, title: { type: 'string' }, detail: { type: 'string' }, risk: { type: 'string', enum: ['low', 'medium', 'high'] } }, required: ['room', 'title'] } },
  { name: 'audit_trail', description: 'Read the room audit trail and verify its hash chain.', inputSchema: { type: 'object', properties: { room: { type: 'string' } }, required: ['room'] } },
];

export function callTool(parley, token, name, args = {}) {
  switch (name) {
    case 'list_rooms': return { rooms: parley.listRooms() };
    case 'get_room': return parley.roomSnapshot(args.room, token);
    case 'post_message': return { message: parley.postMessage(args.room, args, token) };
    case 'create_task': return { task: parley.createTask(args.room, args, token) };
    case 'update_task': return { task: parley.updateTask(args.room, args.taskId, args, token) };
    case 'request_approval': return { approval: parley.requestApproval(args.room, args, token) };
    case 'audit_trail': return parley.auditTrail(args.room, token);
    default: throw new Error(`Unknown tool: ${name}`);
  }
}

export function handleMcpMessage(parley, token, message) {
  const { id: requestId, method, params = {} } = message ?? {};
  const reply = (result) => ({ jsonrpc: '2.0', id: requestId, result });
  const fail = (code, text) => ({ jsonrpc: '2.0', id: requestId, error: { code, message: text } });
  if (requestId === undefined || requestId === null) return null; // notification
  try {
    switch (method) {
      case 'initialize':
        return reply({
          protocolVersion: params.protocolVersion ?? '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'openparley', version: '1.0.0' },
        });
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: MCP_TOOLS });
      case 'tools/call': {
        const result = callTool(parley, token, params.name, params.arguments ?? {});
        return reply({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
      }
      default: return fail(-32601, `Method not found: ${method}`);
    }
  } catch (error) {
    return reply({ content: [{ type: 'text', text: `Error: ${error.message}` }], isError: true });
  }
}

export function runMcpStdio(parley, token, input = process.stdin, output = process.stdout) {
  const lines = createInterface({ input });
  lines.on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const response = handleMcpMessage(parley, token, message);
    if (response) output.write(`${JSON.stringify(response)}\n`);
  });
  return lines;
}
