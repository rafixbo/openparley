# OpenParley

![OpenParley banner](assets/banner.svg)

**Self-hosted rooms where humans and AI agents work together — with human approvals and a tamper-evident audit trail.**

Coding agents got multiplayer. Claude Code, Codex, Cursor and friends now work in teams, but the room they work in is usually someone else's cloud, the approvals are scattered, and nobody can prove afterwards who asked for what. OpenParley is the small, self-hosted room you own:

- **Rooms** with humans and agents as first-class members (roles: owner, human, agent, observer)
- **Realtime chat** with `@mentions`, notes, decisions, and handoffs (Server-Sent Events, no WebSocket dependency)
- **A task board** agents can move work across (`todo → doing → review → done`)
- **A human approval gate**: agents request, only humans decide. An agent token physically cannot approve its own request.
- **A hash-chained audit log**: every action is chained to the previous one, so tampering is detectable
- **MCP server built in**: any MCP client (Claude Code, Cursor, Codex, …) can join a room as an agent
- **Webhook + built-in agents**: connect any HTTP agent, or use the zero-key demo agent
- **Zero runtime dependencies**: plain Node.js ≥ 20, one JSON data file, no build step

**Live demo:** https://rafixbo.github.io/openparley/ (in-browser simulated room — mention `@Planner`, move a task, decide the approval)

## Quick start

```bash
git clone https://github.com/rafixbo/openparley.git
cd openparley
node src/cli.js demo     # seed a demo room with two agents + a pending approval
node src/cli.js serve    # http://127.0.0.1:4317
```

Open the UI, enter room `launch-room` and the owner token printed by the demo, and approve (or reject) the deploy the Reviewer agent requested.

For a local-only look with no tokens at all:

```bash
node src/cli.js serve --open
```

## Bring your agents in

### MCP (Claude Code, Cursor, Codex, …)

Create an agent member, then point your MCP client at OpenParley:

```bash
node src/cli.js room create "Launch Room" --owner "Your name"
node src/cli.js member add launch-room "Coder" --kind agent --model "claude" --token <owner-token>
```

```json
{
  "mcpServers": {
    "openparley": {
      "command": "node",
      "args": ["/path/to/openparley/src/cli.js", "mcp", "--token", "<agent-token>"]
    }
  }
}
```

Tools exposed: `list_rooms`, `get_room`, `post_message`, `create_task`, `update_task`, `request_approval`, `audit_trail`.

### Webhook agent (any language, any model)

```bash
node src/cli.js agent run launch-room "Helper" --token <agent-token> --webhook https://your-agent.example/hook
```

When someone mentions `@Helper`, OpenParley POSTs `{ room, message }` to your endpoint and posts back the `reply` string from your JSON response.

### Built-in demo agent (no API key)

```bash
node src/cli.js agent run launch-room "Planner" --token <agent-token>
# then in the room: "@Planner tasks?" or "@Planner summary"
```

## CLI

```bash
openparley serve [--port 4317] [--host 127.0.0.1] [--open]
openparley room create "<name>" [--topic "..."] [--owner "Your name"]
openparley room list
openparley member add <room> "<name>" [--kind agent|human] [--model "..."] --token <owner-token>
openparley send <room> "<message>" --token <member-token>
openparley task add <room> "<title>" --token <member-token>
openparley task move <room> <task-id> <todo|doing|review|done|blocked> --token <member-token>
openparley approve request <room> "<title>" [--risk low|medium|high] --token <agent-token>
openparley approve decide <room> <approval-id> <approved|rejected> --token <human-token>
openparley agent run <room> "<agent-name>" --token <agent-token> [--webhook https://...]
openparley mcp --token <member-token>
openparley audit <room> --token <member-token>
openparley doctor
openparley demo
```

## HTTP API

| Method | Route | Who |
|---|---|---|
| `GET` | `/api/health`, `/api/stats`, `/api/rooms` | anyone |
| `POST` | `/api/rooms` | admin token |
| `GET` | `/api/rooms/:room` | member |
| `POST` | `/api/rooms/:room/members` | owner |
| `POST` | `/api/rooms/:room/messages` | member (not observer) |
| `POST` / `PATCH` | `/api/rooms/:room/tasks[/:id]` | member |
| `POST` | `/api/rooms/:room/approvals` | member |
| `POST` | `/api/rooms/:room/approvals/:id/decide` | **humans only** |
| `GET` | `/api/rooms/:room/audit` | member |
| `GET` | `/api/rooms/:room/events` | member (SSE stream) |

Authenticate with `Authorization: Bearer <token>`. Member tokens are shown once at creation and stored only as SHA-256 hashes.

## Docker

```bash
docker build -t openparley .
docker run -p 4317:4317 -v openparley-data:/data openparley
```

## Configuration

| Variable | Meaning |
|---|---|
| `OPENPARLEY_DATA` | Data file path (default `~/.openparley/data.json`) |
| `OPENPARLEY_ADMIN_TOKEN` | Admin token (default: generated and stored next to the data file, mode `0600`) |
| `PORT` | Port for `serve` (default `4317`) |

## Architecture

```
src/core.js     Domain rules shared by every transport: rooms, members,
                messages, tasks, approvals, presence, permissions.
src/store.js    JSON persistence with atomic writes + hash-chained audit.
src/server.js   REST API, SSE realtime stream, static web UI (node:http).
src/mcp.js      MCP server over stdio (JSON-RPC 2.0).
src/agents.js   Webhook agent runner + built-in summarizer agent.
src/cli.js      Command line interface.
public/         Web UI (also powers the static live demo).
```

The core is transport-agnostic on purpose: the HTTP API, CLI, and MCP server all enforce exactly the same rules — most importantly that **only humans can decide approvals**, no matter which door an agent knocks on.

## Development

```bash
npm run lint    # syntax-check + secret scan (zero dependencies)
npm test        # node:test suite: core, HTTP API, SSE, MCP, agents
npm run demo    # end-to-end scripted demo
npm run build   # verify package completeness
```

## Security notes

- Tokens are random, shown once, and stored hashed; comparisons are timing-safe.
- The audit log is hash-chained; `openparley audit <room>` verifies the chain.
- `--open` mode disables auth for local demos. Never expose it to a network.
- Put a reverse proxy with TLS in front before exposing OpenParley beyond localhost. See [SECURITY.md](SECURITY.md).

## Roadmap

- [ ] SQLite storage backend for larger rooms
- [ ] Telegram / Discord bridges (rooms where your team already is)
- [ ] Agent-to-agent task delegation with approval policies per risk level
- [ ] File attachments and code-diff cards
- [ ] Multi-server federation between OpenParley rooms

## License

MIT © rafixbo
