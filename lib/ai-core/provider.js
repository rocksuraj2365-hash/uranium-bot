'use strict';

// Authenticated client for the separately hosted Uranium Brain API.
// Remote endpoints must use HTTPS. Credentials are sent only in the bearer header.
function localEndpoint() {
  const raw = String(process.env.AI_LOCAL_BASE_URL || '').trim();
  if (!raw) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return url.toString().replace(/\/$/, '');
}

function textOf(message) {
  return (message.parts || [])
    .filter(part => part && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n');
}

async function generateLocal(system, contents, _tools, timeoutMs) {
  const base = localEndpoint();
  if (!base) throw new Error('Uranium Brain endpoint is missing or unsafe. Configure AI_LOCAL_BASE_URL with HTTPS.');
  // Brain rejects any individual message over 12,000 characters. The generated
  // command catalogue can exceed that limit, so cap payloads before sending.
  const MAX_MESSAGE_CHARS = 11000;
  const bounded = (value) => value.length > MAX_MESSAGE_CHARS
    ? value.slice(0, MAX_MESSAGE_CHARS - 80) + '\n[context shortened to fit Brain API limits]'
    : value;
  const messages = [
    { role: 'system', content: bounded(String(system || '')) },
    ...contents.map(message => ({
      role: message.role === 'model' ? 'assistant' : message.role,
      content: bounded(textOf(message))
    }))
  ].filter(message =>
    ['system', 'user', 'assistant'].includes(message.role) &&
    typeof message.content === 'string' &&
    message.content.trim()
  );

  const headers = { 'content-type': 'application/json' };
  const apiKey = String(process.env.AI_LOCAL_API_KEY || '').trim();
  if (apiKey) headers.authorization = 'Bearer ' + apiKey;

  const response = await fetch(base + '/v1/chat', {
    method: 'POST',
    headers,
    body: JSON.stringify({ messages }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reason = response.status === 401
      ? 'Uranium Brain rejected its API key. Check AI_LOCAL_API_KEY and AGENT_API_KEY.'
      : 'Uranium Brain returned HTTP ' + response.status;
    throw new Error(reason);
  }
  if (typeof data.answer !== 'string' || !data.answer.trim()) {
    throw new Error('Uranium Brain returned an empty answer.');
  }
  return {
    candidates: [{ content: { parts: [{ text: data.answer.trim() }] } }],
    provider: 'uranium-brain',
    metadata: {
      version: data.version,
      topic: data.topic,
      confidence: data.confidence,
      needsTraining: data.needsTraining
    }
  };
}

module.exports = { localEndpoint, generateLocal };
