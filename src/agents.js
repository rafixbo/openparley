// Agent adapters: connect any agent to a room without an SDK.
// - webhookAgent: forwards mentions to your HTTP endpoint, posts the reply.
// - summarizerAgent: a built-in demo agent (no API key) that answers
//   @Name summary / tasks / approvals commands from room state.
export async function webhookReply(webhookUrl, payload, fetchImpl = fetch) {
  const response = await fetchImpl(webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error(`Webhook returned HTTP ${response.status}`);
  const data = await response.json().catch(() => ({}));
  const text = data.reply ?? data.text ?? data.message;
  if (!text) throw new Error('Webhook response must include a "reply" string');
  return String(text).slice(0, 8000);
}

export function summarizerReply(snapshot, message) {
  const body = message.body.toLowerCase();
  const open = snapshot.tasks.filter((t) => t.state !== 'done');
  const pending = snapshot.approvals.filter((a) => a.state === 'pending');
  if (body.includes('task')) {
    if (!open.length) return 'No open tasks. The board is clear.';
    return `Open tasks (${open.length}):\n${open.map((t) => `- [${t.state}] ${t.title}`).join('\n')}`;
  }
  if (body.includes('approval')) {
    if (!pending.length) return 'No approvals are waiting on a human.';
    return `Waiting on a human (${pending.length}):\n${pending.map((a) => `- (${a.risk} risk) ${a.title}`).join('\n')}`;
  }
  const recent = snapshot.messages.slice(-5);
  return [
    `Room "${snapshot.room.name}": ${snapshot.members.length} members (${snapshot.room.agentCount} agents), ` +
      `${open.length} open tasks, ${pending.length} pending approvals.`,
    'Recent messages:',
    ...recent.map((m) => `- ${m.authorName}: ${m.body.slice(0, 120)}`),
  ].join('\n');
}

/**
 * Run an agent against a live server: subscribe to the room event stream,
 * answer messages that mention the agent, post replies with its token.
 */
export async function runAgent({ baseUrl, room, token, name, webhookUrl = null, signal, fetchImpl = fetch, log = console.log }) {
  const headers = { authorization: `Bearer ${token}` };
  const snapshot = async () => {
    const res = await fetchImpl(`${baseUrl}/api/rooms/${room}`, { headers });
    if (!res.ok) throw new Error(`Snapshot failed: HTTP ${res.status}`);
    return res.json();
  };
  const post = async (body) => {
    const res = await fetchImpl(`${baseUrl}/api/rooms/${room}/messages`, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ body }),
    });
    if (!res.ok) throw new Error(`Post failed: HTTP ${res.status}`);
  };
  const me = (await snapshot()).members.find((m) => m.name === name);
  if (!me) throw new Error(`Agent "${name}" is not a member of room "${room}"`);
  log(`Agent ${name} listening in room ${room} (${webhookUrl ? `webhook ${webhookUrl}` : 'built-in summarizer'})`);

  const res = await fetchImpl(`${baseUrl}/api/rooms/${room}/events`, { headers, signal });
  if (!res.ok || !res.body) throw new Error(`Event stream failed: HTTP ${res.status}`);
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let split;
    while ((split = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, split);
      buffer = buffer.slice(split + 2);
      const dataLine = frame.split('\n').find((l) => l.startsWith('data: '));
      if (!dataLine) continue;
      const event = JSON.parse(dataLine.slice(6));
      if (event.type !== 'message.created') continue;
      const message = event.message;
      if (message.authorId === me.id || !message.mentions.includes(me.id)) continue;
      try {
        const reply = webhookUrl
          ? await webhookReply(webhookUrl, { room, message }, fetchImpl)
          : summarizerReply(await snapshot(), message);
        await post(reply);
      } catch (error) {
        log(`Agent ${name} failed to reply: ${error.message}`);
      }
    }
  }
}
