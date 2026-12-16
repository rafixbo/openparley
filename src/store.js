// Persistent JSON store with atomic writes and a hash-chained audit log.
// Zero dependencies: Node.js built-ins only.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const id = (prefix) => `${prefix}_${randomBytes(9).toString('base64url')}`;
export const newToken = () => `op_${randomBytes(24).toString('base64url')}`;
export const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');
export const sha256 = (text) => createHash('sha256').update(String(text)).digest('hex');

export function tokenMatches(token, expectedHash) {
  if (!token || !expectedHash) return false;
  const actual = Buffer.from(hashToken(token));
  const expected = Buffer.from(expectedHash);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const emptyState = () => ({
  version: 1,
  createdAt: new Date().toISOString(),
  rooms: [],
  members: [],
  messages: [],
  tasks: [],
  approvals: [],
  audit: [],
});

export class Store {
  constructor(filePath) {
    this.filePath = filePath;
    this.state = emptyState();
    if (filePath && existsSync(filePath)) {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
      if (parsed.version !== 1) throw new Error(`Unsupported store version: ${parsed.version}`);
      this.state = { ...emptyState(), ...parsed };
    }
  }

  save() {
    if (!this.filePath) return;
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    renameSync(tmp, this.filePath);
  }

  /** Append a tamper-evident audit entry: each entry hashes the previous one. */
  audit(type, actorId, roomId, detail = {}) {
    const prev = this.state.audit.at(-1);
    const entry = {
      seq: this.state.audit.length + 1,
      at: new Date().toISOString(),
      type,
      actorId: actorId ?? null,
      roomId: roomId ?? null,
      detail,
      prevHash: prev ? prev.hash : 'genesis',
    };
    entry.hash = sha256(JSON.stringify({ ...entry, hash: undefined }));
    this.state.audit.push(entry);
    return entry;
  }

  verifyAudit() {
    let prevHash = 'genesis';
    for (const entry of this.state.audit) {
      if (entry.prevHash !== prevHash) return { ok: false, atSeq: entry.seq, reason: 'prevHash mismatch' };
      const expected = sha256(JSON.stringify({ ...entry, hash: undefined }));
      if (expected !== entry.hash) return { ok: false, atSeq: entry.seq, reason: 'hash mismatch' };
      prevHash = entry.hash;
    }
    return { ok: true, entries: this.state.audit.length };
  }
}
