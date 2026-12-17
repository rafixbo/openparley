# Changelog

## Unreleased

- Fix: the web UI footer pointed at `npx openparley serve`, but the package is not on npm; it now shows the clone-and-run commands that actually work
- Fix: the GitHub Pages demo now opens the simulated room immediately instead of leaving visitors on a token prompt with no server behind it
- Added logo, banner, and social preview assets; favicon and Open Graph tags on the web UI

## 1.0.0 — 2026-12-16

- Rooms with human/agent members, roles, and presence
- Realtime chat over Server-Sent Events with mentions, notes, decisions, handoffs
- Task board, human approval gate, hash-chained audit log
- MCP server over stdio, webhook agent runner, built-in demo agent
- CLI, web UI with in-browser live demo, Docker image, zero dependencies
