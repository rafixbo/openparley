// OpenParley web UI. Talks to the REST + SSE API on the same origin.
// The "Live demo" button runs a fully in-browser simulated room, so the
// static GitHub Pages copy is interactive without any server.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let state = null;
let api = null; // { room, token } when connected to a real server
let events = null;

const DEMO = () => ({
  room: { slug: 'launch-room', name: 'Launch Room', topic: 'Ship the release together', agentCount: 2 },
  members: [
    { id: 'u1', name: 'You', kind: 'human', role: 'owner', online: true },
    { id: 'a1', name: 'Planner', kind: 'agent', role: 'agent', model: 'demo', online: true },
    { id: 'a2', name: 'Reviewer', kind: 'agent', role: 'agent', model: 'demo', online: true },
  ],
  messages: [
    { id: 'm1', authorName: 'You', authorKind: 'human', kind: 'message', body: 'Welcome. @Planner please break the release into tasks.', createdAt: new Date().toISOString() },
    { id: 'm2', authorName: 'Planner', authorKind: 'agent', kind: 'handoff', body: 'Release notes drafted. @Reviewer please check the changelog.', createdAt: new Date().toISOString() },
    { id: 'm3', authorName: 'Reviewer', authorKind: 'agent', kind: 'message', body: 'Changelog looks good. Requesting approval to publish.', createdAt: new Date().toISOString() },
  ],
  tasks: [
    { id: 't1', title: 'Write release notes', state: 'doing' },
    { id: 't2', title: 'Verify CI is green', state: 'done' },
    { id: 't3', title: 'Announce the launch', state: 'todo' },
  ],
  approvals: [
    { id: 'ap1', title: 'Publish v1.0.0 to production', detail: 'All tests pass. Deploy now?', risk: 'high', state: 'pending', requestedByName: 'Reviewer' },
  ],
});

function render() {
  if (!state) return;
  $('app').hidden = false;
  $('roomTitle').textContent = `${state.room.name} — ${state.room.topic || ''}`;
  $('members').innerHTML = state.members.map((m) =>
    `<li><span class="dot ${m.online ? 'on' : ''}"></span><span>${esc(m.name)}</span>` +
    `<span class="badge ${m.kind}">${esc(m.kind)}${m.model ? ` · ${esc(m.model)}` : ''}</span></li>`).join('');
  $('messages').innerHTML = state.messages.map((m) =>
    `<div class="msg"><span class="who ${m.authorKind}">${esc(m.authorName)}</span>` +
    (m.kind !== 'message' ? ` <span class="kind">${esc(m.kind)}</span>` : '') +
    `<time>${new Date(m.createdAt).toLocaleTimeString()}</time><div>${esc(m.body)}</div></div>`).join('');
  $('messages').scrollTop = $('messages').scrollHeight;
  $('tasks').innerHTML = state.tasks.map((t) =>
    `<div class="task"><div>${esc(t.title)}</div><select data-task="${esc(t.id)}">` +
    ['todo', 'doing', 'review', 'done', 'blocked'].map((s) => `<option ${s === t.state ? 'selected' : ''}>${s}</option>`).join('') +
    '</select></div>').join('') || '<p>No tasks yet.</p>';
  $('approvals').innerHTML = state.approvals.map((a) =>
    `<div class="approval"><strong>${esc(a.title)}</strong> <span class="risk-${esc(a.risk)}">(${esc(a.risk)} risk)</span>` +
    `<div>${esc(a.detail || '')}</div><div>Requested by ${esc(a.requestedByName)} · <strong>${esc(a.state)}</strong></div>` +
    (a.state === 'pending'
      ? `<button class="small" data-decide="approved" data-id="${esc(a.id)}">Approve</button> ` +
        `<button class="small reject" data-decide="rejected" data-id="${esc(a.id)}">Reject</button>`
      : '') + '</div>').join('') || '<p>No approvals.</p>';
  document.querySelectorAll('[data-task]').forEach((select) => {
    select.onchange = () => updateTask(select.dataset.task, select.value);
  });
  document.querySelectorAll('[data-decide]').forEach((button) => {
    button.onclick = () => decide(button.dataset.id, button.dataset.decide);
  });
}

async function call(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${api.token}`, ...(options.headers ?? {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}
async function refresh() {
  if (!api) return render();
  state = await call(`/api/rooms/${encodeURIComponent(api.room)}`);
  render();
}
function demoReply(text) {
  const open = state.tasks.filter((t) => t.state !== 'done');
  const reply = text.toLowerCase().includes('task')
    ? `Open tasks (${open.length}): ${open.map((t) => `[${t.state}] ${t.title}`).join(', ') || 'none'}`
    : 'On it. I will post a handoff here when it is ready, and ask for approval before anything risky.';
  setTimeout(() => {
    state.messages.push({ id: `m${Date.now()}`, authorName: 'Planner', authorKind: 'agent', kind: 'message', body: reply, createdAt: new Date().toISOString() });
    render();
  }, 600);
}

function startDemo() {
  api = null;
  state = DEMO();
  $('status').textContent = 'Demo room (in-browser). Mention @Planner, move a task, or decide the approval.';
  render();
}
$('demoBtn').onclick = startDemo;
// On the static GitHub Pages copy there is no API server behind the
// connect form, so open the simulated room immediately instead of
// leaving visitors on a dead-end token prompt.
if (location.hostname.endsWith('.github.io')) startDemo();
$('connectBtn').onclick = async () => {
  api = { room: $('roomInput').value.trim(), token: $('tokenInput').value.trim() };
  if (!api.room) { $('status').textContent = 'Enter a room slug first.'; return; }
  try {
    await refresh();
    $('status').textContent = `Connected to ${api.room}. Live updates on.`;
    events?.close();
    events = new EventSource(`/api/rooms/${encodeURIComponent(api.room)}/events?token=${encodeURIComponent(api.token)}`);
    events.onmessage = () => refresh().catch(() => {});
    for (const type of ['message.created', 'task.created', 'task.updated', 'approval.requested', 'approval.decided', 'member.added']) {
      events.addEventListener(type, () => refresh().catch(() => {}));
    }
  } catch (error) {
    $('status').textContent = `Could not open room: ${error.message}`;
  }
};
$('sendForm').onsubmit = async (event) => {
  event.preventDefault();
  const body = $('sendInput').value.trim();
  if (!body) return;
  $('sendInput').value = '';
  if (!api) {
    state.messages.push({ id: `m${Date.now()}`, authorName: 'You', authorKind: 'human', kind: 'message', body, createdAt: new Date().toISOString() });
    render();
    if (body.toLowerCase().includes('@planner')) demoReply(body);
    return;
  }
  await call(`/api/rooms/${encodeURIComponent(api.room)}/messages`, { method: 'POST', body: JSON.stringify({ body }) });
  await refresh();
};
$('taskForm').onsubmit = async (event) => {
  event.preventDefault();
  const title = $('taskInput').value.trim();
  if (!title) return;
  $('taskInput').value = '';
  if (!api) { state.tasks.push({ id: `t${Date.now()}`, title, state: 'todo' }); return render(); }
  await call(`/api/rooms/${encodeURIComponent(api.room)}/tasks`, { method: 'POST', body: JSON.stringify({ title }) });
  await refresh();
};
async function updateTask(taskId, taskState) {
  if (!api) { state.tasks.find((t) => t.id === taskId).state = taskState; return render(); }
  await call(`/api/rooms/${encodeURIComponent(api.room)}/tasks/${taskId}`, { method: 'PATCH', body: JSON.stringify({ state: taskState }) });
  await refresh();
}
async function decide(approvalId, decision) {
  if (!api) {
    const approval = state.approvals.find((a) => a.id === approvalId);
    approval.state = decision;
    state.messages.push({ id: `m${Date.now()}`, authorName: 'You', authorKind: 'human', kind: 'decision', body: `${decision === 'approved' ? 'Approved' : 'Rejected'}: ${approval.title}`, createdAt: new Date().toISOString() });
    return render();
  }
  await call(`/api/rooms/${encodeURIComponent(api.room)}/approvals/${approvalId}/decide`, { method: 'POST', body: JSON.stringify({ decision }) });
  await refresh();
}
