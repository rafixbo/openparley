#!/usr/bin/env node
// OpenParley CLI. Run `openparley help` for commands.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { Parley } from './core.js';
import { createParleyServer } from './server.js';
import { runMcpStdio } from './mcp.js';
import { runAgent } from './agents.js';
import { newToken } from './store.js';

const args = process.argv.slice(2);
const command = args[0] ?? 'help';
const flags = {};
const positional = [];
for (let i = 1; i < args.length; i++) {
  if (args[i].startsWith('--')) {
    const key = args[i].slice(2);
    flags[key] = args[i + 1] && !args[i + 1].startsWith('--') ? args[++i] : true;
  } else positional.push(args[i]);
}

const dataFile = flags.data ?? process.env.OPENPARLEY_DATA ?? join(homedir(), '.openparley', 'data.json');
const configFile = join(dirname(dataFile), 'config.json');

function loadConfig() {
  if (existsSync(configFile)) return JSON.parse(readFileSync(configFile, 'utf8'));
  mkdirSync(dirname(configFile), { recursive: true });
  const config = { adminToken: process.env.OPENPARLEY_ADMIN_TOKEN ?? newToken() };
  writeFileSync(configFile, JSON.stringify(config, null, 2), { mode: 0o600 });
  return config;
}

function openParley() {
  const config = loadConfig();
  return new Parley({
    dataFile,
    adminToken: process.env.OPENPARLEY_ADMIN_TOKEN ?? config.adminToken,
    openMode: Boolean(flags.open),
  });
}
const adminToken = () => process.env.OPENPARLEY_ADMIN_TOKEN ?? loadConfig().adminToken;
const print = (value) => console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));

const HELP = `OpenParley — self-hosted rooms for humans and AI agents

Usage:
  openparley serve [--port 4317] [--host 127.0.0.1] [--open]
  openparley room create "<name>" [--topic "..."] [--owner "Your name"]
  openparley room list
  openparley member add <room> "<name>" [--kind agent|human] [--model "..."] --token <owner-token>
  openparley send <room> "<message>" --token <member-token>
  openparley task add <room> "<title>" --token <member-token>
  openparley task move <room> <task-id> <todo|doing|review|done|blocked> --token <member-token>
  openparley approve request <room> "<title>" [--risk low|medium|high] --token <agent-token>
  openparley approve decide <room> <approval-id> <approved|rejected> --token <human-token>
  openparley agent run <room> "<agent-name>" --token <agent-token> [--webhook https://...] [--url http://127.0.0.1:4317]
  openparley mcp --token <member-token>        MCP server over stdio for Claude Code / Cursor / Codex
  openparley audit <room> --token <member-token>
  openparley doctor
  openparley demo                              Seed a demo room with two agents and a pending approval

Data file: ${dataFile}
Admin token: stored in ${configFile} (or set OPENPARLEY_ADMIN_TOKEN).`;

async function main() {
  switch (command) {
    case 'help': case '--help': case '-h': return print(HELP);
    case 'serve': {
      const parley = openParley();
      const port = Number(flags.port ?? process.env.PORT ?? 4317);
      const host = flags.host ?? '127.0.0.1';
      createParleyServer(parley).listen(port, host, () => {
        console.log(`OpenParley running at http://${host}:${port}`);
        console.log(flags.open ? 'Open mode: no token needed (local demo only).' : `Admin token: ${adminToken()}`);
        console.log(`Data file: ${dataFile}`);
      });
      return;
    }
    case 'room': {
      const parley = openParley();
      if (positional[0] === 'create') {
        const result = parley.createRoom({ name: positional[1], topic: flags.topic ?? '', ownerName: flags.owner ?? 'Owner' });
        print(`Room "${result.room.name}" created: ${result.room.slug}`);
        print(`Owner token (keep it secret): ${result.ownerToken}`);
        return;
      }
      if (positional[0] === 'list') return print(parley.listRooms());
      throw new Error('Usage: openparley room create|list');
    }
    case 'member': {
      const parley = openParley();
      if (positional[0] !== 'add') throw new Error('Usage: openparley member add <room> "<name>" --token <owner-token>');
      const added = parley.addMember(positional[1], { name: positional[2], kind: flags.kind ?? 'human', model: flags.model ?? null }, flags.token ?? adminToken());
      print(`${added.member.kind} "${added.member.name}" added to ${positional[1]}`);
      print(`Member token (keep it secret): ${added.token}`);
      return;
    }
    case 'send': {
      const parley = openParley();
      return print(parley.postMessage(positional[0], { body: positional[1], kind: flags.kind ?? 'message' }, flags.token ?? adminToken()));
    }
    case 'task': {
      const parley = openParley();
      if (positional[0] === 'add') return print(parley.createTask(positional[1], { title: positional[2] }, flags.token ?? adminToken()));
      if (positional[0] === 'move') return print(parley.updateTask(positional[1], positional[2], { state: positional[3] }, flags.token ?? adminToken()));
      throw new Error('Usage: openparley task add|move');
    }
    case 'approve': {
      const parley = openParley();
      if (positional[0] === 'request') {
        return print(parley.requestApproval(positional[1], { title: positional[2], risk: flags.risk ?? 'medium', detail: flags.detail ?? '' }, flags.token));
      }
      if (positional[0] === 'decide') {
        return print(parley.decideApproval(positional[1], positional[2], { decision: positional[3], note: flags.note ?? '' }, flags.token ?? adminToken()));
      }
      throw new Error('Usage: openparley approve request|decide');
    }
    case 'agent': {
      if (positional[0] !== 'run') throw new Error('Usage: openparley agent run <room> "<agent-name>" --token <agent-token>');
      return runAgent({
        baseUrl: flags.url ?? 'http://127.0.0.1:4317', room: positional[1],
        name: positional[2], token: flags.token, webhookUrl: flags.webhook ?? null,
      });
    }
    case 'mcp': {
      if (!flags.token && !flags.open) throw new Error('Usage: openparley mcp --token <member-token>');
      return runMcpStdio(openParley(), flags.token ?? null);
    }
    case 'audit': {
      const parley = openParley();
      return print(parley.auditTrail(positional[0], flags.token ?? adminToken()));
    }
    case 'doctor': {
      const parley = openParley();
      return print({ dataFile, node: process.version, ...parley.stats() });
    }
    case 'demo': {
      const parley = openParley();
      const { room, ownerToken } = parley.createRoom({ name: 'Launch Room', topic: 'Ship the release together', ownerName: 'You' });
      const planner = parley.addMember(room.slug, { name: 'Planner', kind: 'agent', model: 'demo' }, ownerToken);
      const reviewer = parley.addMember(room.slug, { name: 'Reviewer', kind: 'agent', model: 'demo' }, ownerToken);
      parley.postMessage(room.slug, { body: 'Welcome. @Planner please break the release into tasks.' }, ownerToken);
      const task = parley.createTask(room.slug, { title: 'Write release notes', assigneeId: planner.member.id }, planner.token);
      parley.updateTask(room.slug, task.id, { state: 'doing' }, planner.token);
      parley.postMessage(room.slug, { body: 'Release notes drafted. @Reviewer please check the changelog.', kind: 'handoff' }, planner.token);
      parley.requestApproval(room.slug, { title: 'Publish v1.0.0 to production', detail: 'All tests pass. Deploy now?', risk: 'high' }, reviewer.token);
      print(`Demo room ready: ${room.slug}`);
      print(`Owner token: ${ownerToken}`);
      print(`Planner token: ${planner.token}`);
      print(`Reviewer token: ${reviewer.token}`);
      print('Start the UI with: openparley serve   (then open the room and approve the deploy)');
      return;
    }
    default:
      console.error(`Unknown command: ${command}\n`);
      print(HELP);
      process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
});
