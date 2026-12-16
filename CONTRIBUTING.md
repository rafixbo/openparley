# Contributing

Thanks for helping with OpenParley.

- Node.js 20+ is the only requirement. There are no dependencies to install.
- Run `npm run lint && npm test && npm run demo` before opening a PR.
- Keep the zero-dependency rule: use Node.js built-ins only.
- English only in code, comments, and commit messages.
- New domain rules belong in `src/core.js` so the HTTP API, CLI, and MCP
  server all enforce them identically. Add a test for every new rule.
- The human approval gate is a hard invariant: agents must never be able
  to decide approvals through any transport.
