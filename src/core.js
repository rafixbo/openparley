// Core domain logic: rooms, members (humans and agents), messages,
// tasks, human approvals, and presence. Transport-agnostic so the HTTP
// API, CLI, and MCP server all share exactly the same rules.
import { EventEmitter } from 'node:events';
import { Store, hashToken, id, newToken, tokenMatches } from './store.js';

export class ParleyError extends Error {
  constructor(message, status = 400, code = 'bad_request') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const ROLES = new Set(['owner', 'human', 'agent', 'observer']);
const TASK_STATES = new Set(['todo', 'doing', 'review', 'done', 'blocked']);
const clean = (value, field, max = 4000) => {
  const text = String(value ?? '').trim();
  if (!text) throw new ParleyError(`${field} is required`);
  if (text.length > max) throw new ParleyError(`${field} must be at most ${max} characters`);
  return text;
};
const slugify = (name) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'room';

export class Parley extends EventEmitter {
  constructor({ dataFile = null, adminToken = null, openMode = false } = {}) {
    super();
    this.store = new Store(dataFile);
    this.adminTokenHash = adminToken ? hashToken(adminToken) : null;
    this.openMode = openMode;
    this.presence = new Map(); // memberId -> lastSeen epoch ms (runtime only)
  }

  get state() { return this.store.state; }
  save() { this.store.save(); }
  emitChange(type, payload) { this.emit('event', { type, at: new Date().toISOString(), ...payload }); }

  // ---- auth -------------------------------------------------------------
  isAdmin(token) {
    if (this.openMode) return true;
    return tokenMatches(token, this.adminTokenHash);
  }

  memberByToken(token) {
    if (!token) return null;
    return this.state.members.find((m) => tokenMatches(token, m.tokenHash)) ?? null;
  }

  /** Resolve an actor for a room, enforcing membership unless admin/open. */
  actorFor(roomId, token) {
    if (this.isAdmin(token)) return { id: 'admin', name: 'Admin', kind: 'human', role: 'owner', roomId };
    const member = this.memberByToken(token);
    if (!member) throw new ParleyError('A valid member or admin token is required', 401, 'unauthorized');
    if (member.roomId !== roomId) throw new ParleyError('Token does not belong to this room', 403, 'forbidden');
    return member;
  }

  requireWritable(actor) {
    if (actor.role === 'observer') throw new ParleyError('Observers cannot make changes', 403, 'forbidden');
  }

  // ---- rooms & members --------------------------------------------------
  createRoom({ name, topic = '', ownerName = 'Owner' } = {}) {
    const roomName = clean(name, 'name', 80);
    let slug = slugify(roomName);
    if (this.state.rooms.some((r) => r.slug === slug)) slug = `${slug}-${id('x').slice(2, 6)}`;
    const room = {
      id: id('room'), slug, name: roomName,
      topic: String(topic ?? '').slice(0, 280),
      createdAt: new Date().toISOString(), archived: false,
    };
    this.state.rooms.push(room);
    const owner = this.#addMember(room.id, { name: ownerName, kind: 'human', role: 'owner' });
    this.store.audit('room.created', owner.member.id, room.id, { slug });
    this.save();
    this.emitChange('room.created', { roomId: room.id, room: this.publicRoom(room) });
    return { room: this.publicRoom(room), owner: owner.member, ownerToken: owner.token };
  }

  #addMember(roomId, { name, kind = 'human', role = null, model = null }) {
    if (!['human', 'agent'].includes(kind)) throw new ParleyError('kind must be "human" or "agent"');
    const finalRole = role ?? (kind === 'agent' ? 'agent' : 'human');
    if (!ROLES.has(finalRole)) throw new ParleyError(`role must be one of: ${[...ROLES].join(', ')}`);
    const token = newToken();
    const member = {
      id: id(kind === 'agent' ? 'agent' : 'user'), roomId,
      name: clean(name, 'name', 60), kind, role: finalRole,
      model: model ? String(model).slice(0, 80) : null,
      tokenHash: hashToken(token), createdAt: new Date().toISOString(),
    };
    this.state.members.push(member);
    return { member: this.publicMember(member), token };
  }

  addMember(roomId, input, token) {
    const room = this.roomOr404(roomId);
    const actor = this.actorFor(room.id, token);
    if (actor.role !== 'owner') throw new ParleyError('Only the room owner can add members', 403, 'forbidden');
    const added = this.#addMember(room.id, input ?? {});
    this.store.audit('member.added', actor.id, room.id, { memberId: added.member.id, kind: added.member.kind });
    this.save();
    this.emitChange('member.added', { roomId: room.id, member: added.member });
    return added;
  }

  roomOr404(roomIdOrSlug) {
    const room = this.state.rooms.find((r) => r.id === roomIdOrSlug || r.slug === roomIdOrSlug);
    if (!room) throw new ParleyError('Room not found', 404, 'not_found');
    return room;
  }

  publicRoom(room) {
    const members = this.state.members.filter((m) => m.roomId === room.id);
    return {
      ...room,
      memberCount: members.length,
      agentCount: members.filter((m) => m.kind === 'agent').length,
      openTasks: this.state.tasks.filter((t) => t.roomId === room.id && t.state !== 'done').length,
      pendingApprovals: this.state.approvals.filter((a) => a.roomId === room.id && a.state === 'pending').length,
    };
  }

  publicMember(member) {
    const { tokenHash, ...rest } = member;
    return { ...rest, online: Date.now() - (this.presence.get(member.id) ?? 0) < 45_000 };
  }

  listRooms() { return this.state.rooms.filter((r) => !r.archived).map((r) => this.publicRoom(r)); }

  roomSnapshot(roomIdOrSlug, token) {
    const room = this.roomOr404(roomIdOrSlug);
    this.actorFor(room.id, token);
    return {
      room: this.publicRoom(room),
      members: this.state.members.filter((m) => m.roomId === room.id).map((m) => this.publicMember(m)),
      messages: this.state.messages.filter((m) => m.roomId === room.id).slice(-200),
      tasks: this.state.tasks.filter((t) => t.roomId === room.id),
      approvals: this.state.approvals.filter((a) => a.roomId === room.id).slice(-50),
    };
  }

  heartbeat(roomIdOrSlug, token) {
    const room = this.roomOr404(roomIdOrSlug);
    const actor = this.actorFor(room.id, token);
    this.presence.set(actor.id, Date.now());
    return { ok: true, memberId: actor.id };
  }

  // ---- messages ---------------------------------------------------------
  postMessage(roomIdOrSlug, { body, kind = 'message', replyTo = null } = {}, token) {
    const room = this.roomOr404(roomIdOrSlug);
    const actor = this.actorFor(room.id, token);
    this.requireWritable(actor);
    if (!['message', 'note', 'decision', 'handoff'].includes(kind)) {
      throw new ParleyError('kind must be message, note, decision, or handoff');
    }
    const text = clean(body, 'body', 8000);
    const mentions = this.state.members
      .filter((m) => m.roomId === room.id && text.toLowerCase().includes(`@${m.name.toLowerCase()}`))
      .map((m) => m.id);
    const message = {
      id: id('msg'), roomId: room.id, authorId: actor.id, authorName: actor.name,
      authorKind: actor.kind, kind, body: text, mentions,
      replyTo: replyTo ?? null, createdAt: new Date().toISOString(),
    };
    this.state.messages.push(message);
    this.presence.set(actor.id, Date.now());
    this.store.audit('message.posted', actor.id, room.id, { messageId: message.id, kind });
    this.save();
    this.emitChange('message.created', { roomId: room.id, message });
    return message;
  }

  // ---- tasks ------------------------------------------------------------
  createTask(roomIdOrSlug, { title, detail = '', assigneeId = null } = {}, token) {
    const room = this.roomOr404(roomIdOrSlug);
    const actor = this.actorFor(room.id, token);
    this.requireWritable(actor);
    if (assigneeId && !this.state.members.some((m) => m.id === assigneeId && m.roomId === room.id)) {
      throw new ParleyError('assigneeId is not a member of this room');
    }
    const task = {
      id: id('task'), roomId: room.id, title: clean(title, 'title', 200),
      detail: String(detail ?? '').slice(0, 4000), state: 'todo',
      assigneeId, createdBy: actor.id,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    this.state.tasks.push(task);
    this.store.audit('task.created', actor.id, room.id, { taskId: task.id });
    this.save();
    this.emitChange('task.created', { roomId: room.id, task });
    return task;
  }

  updateTask(roomIdOrSlug, taskId, { state, assigneeId } = {}, token) {
    const room = this.roomOr404(roomIdOrSlug);
    const actor = this.actorFor(room.id, token);
    this.requireWritable(actor);
    const task = this.state.tasks.find((t) => t.id === taskId && t.roomId === room.id);
    if (!task) throw new ParleyError('Task not found', 404, 'not_found');
    if (state !== undefined) {
      if (!TASK_STATES.has(state)) throw new ParleyError(`state must be one of: ${[...TASK_STATES].join(', ')}`);
      task.state = state;
    }
    if (assigneeId !== undefined) task.assigneeId = assigneeId;
    task.updatedAt = new Date().toISOString();
    this.store.audit('task.updated', actor.id, room.id, { taskId: task.id, state: task.state });
    this.save();
    this.emitChange('task.updated', { roomId: room.id, task });
    return task;
  }

  // ---- approvals: the human gate ---------------------------------------
  requestApproval(roomIdOrSlug, { title, detail = '', risk = 'medium', taskId = null } = {}, token) {
    const room = this.roomOr404(roomIdOrSlug);
    const actor = this.actorFor(room.id, token);
    this.requireWritable(actor);
    if (!['low', 'medium', 'high'].includes(risk)) throw new ParleyError('risk must be low, medium, or high');
    const approval = {
      id: id('appr'), roomId: room.id, title: clean(title, 'title', 200),
      detail: String(detail ?? '').slice(0, 4000), risk, taskId,
      requestedBy: actor.id, requestedByName: actor.name, state: 'pending',
      decidedBy: null, decisionNote: null,
      createdAt: new Date().toISOString(), decidedAt: null,
    };
    this.state.approvals.push(approval);
    this.store.audit('approval.requested', actor.id, room.id, { approvalId: approval.id, risk });
    this.save();
    this.emitChange('approval.requested', { roomId: room.id, approval });
    return approval;
  }

  decideApproval(roomIdOrSlug, approvalId, { decision, note = '' } = {}, token) {
    const room = this.roomOr404(roomIdOrSlug);
    const actor = this.actorFor(room.id, token);
    // The whole point of the gate: agents can ask, only humans can decide.
    if (actor.kind !== 'human') throw new ParleyError('Only humans can decide approvals', 403, 'forbidden');
    if (!['approved', 'rejected'].includes(decision)) throw new ParleyError('decision must be approved or rejected');
    const approval = this.state.approvals.find((a) => a.id === approvalId && a.roomId === room.id);
    if (!approval) throw new ParleyError('Approval not found', 404, 'not_found');
    if (approval.state !== 'pending') throw new ParleyError(`Approval is already ${approval.state}`, 409, 'conflict');
    approval.state = decision;
    approval.decidedBy = actor.id;
    approval.decisionNote = String(note ?? '').slice(0, 1000) || null;
    approval.decidedAt = new Date().toISOString();
    this.store.audit(`approval.${decision}`, actor.id, room.id, { approvalId: approval.id });
    this.save();
    this.emitChange('approval.decided', { roomId: room.id, approval });
    return approval;
  }

  auditTrail(roomIdOrSlug, token) {
    const room = this.roomOr404(roomIdOrSlug);
    this.actorFor(room.id, token);
    return {
      verification: this.store.verifyAudit(),
      entries: this.state.audit.filter((e) => e.roomId === room.id).slice(-200),
    };
  }

  stats() {
    return {
      rooms: this.state.rooms.length,
      members: this.state.members.length,
      agents: this.state.members.filter((m) => m.kind === 'agent').length,
      messages: this.state.messages.length,
      tasks: this.state.tasks.length,
      pendingApprovals: this.state.approvals.filter((a) => a.state === 'pending').length,
      audit: this.store.verifyAudit(),
    };
  }
}
