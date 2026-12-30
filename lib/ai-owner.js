'use strict';
// Uranium AI owner tools.
// Strictly owner-only: the caller must be in OWNER_IDS AND have an unlocked owner session
// (DM the bot: !owner unlock 123456). Data results are sent to the owner's DMs, never the public channel.
// GitHub/Render access is limited to the allowlists inside dev-tools.js. Deploys are staged and need a
// second confirmation in DM: !dev confirm <code>.
const devTools = require('./dev-tools');

const DEFAULT_REPO = process.env.DEV_DEFAULT_REPO || (process.env.DEV_ALLOWED_REPOS || '').split(',')[0].trim();
const PURPLE = 0x8b5cf6, AMBER = 0xffb84d, RED = 0xff4d6d, GREEN = 0x39d98a;

const LOCKED = [
  '### 🔒 Owner session is locked',
  'DM me `!owner unlock 123456` (your 6-digit authenticator code), then ask again.',
  '> The session lasts **15 minutes**. Use `!owner lock` to lock it early.',
].join('\n');

const HELP = [
  '### 🛠️ Owner tools',
  '*Only the bot owner can use these, and only while the owner session is unlocked.*',
  '',
  '**GitHub**',
  '- `github repos` — allowed repositories',
  '- `github commits` — latest commits',
  '- `github read lib/ai.js` — read a file',
  '',
  '**Render**',
  '- `render deploys` — recent deploys (add `web` or `ai` for another service)',
  '- `render logs` — latest logs, secrets hidden',
  '- `render deploy` — start a deploy ***(asks for confirmation first)***',
  '',
  '**Commands**',
  '- `run <command>` — run any Uranium command as yourself, e.g. `run ban @user spam`',
  '',
  '> Mention me or use the AI channel. Results go to your **DMs**. Deploys need `!dev confirm <code>` in DM.',
].join('\n');

const matches = (text) => /^\s*(github|render|run|exec|execute|tools?|owner\s+tools?)\b/i.test(String(text || ''));

function service(text) {
  const t = String(text || '').toLowerCase();
  if (/\b(?:uranium-)?ai\b|brain/.test(t)) return 'uranium-ai';
  if (/\b(?:uranium-)?web\b|website|dashboard/.test(t)) return 'uranium-web';
  return 'uranium-bot';
}

function parse(text) {
  const t = String(text || '').trim();
  let m;
  if (/^(?:owner\s+)?tools?\s*[?!.]*$/i.test(t)) return { kind: 'help' };
  if ((m = /^(?:run|exec|execute)\s+([\s\S]+)$/i.exec(t))) return { kind: 'run', body: m[1].trim() };
  if (/^github\s+(?:repos?|repositories|list)\b/i.test(t)) return { kind: 'repos' };
  if (/^github\s+(?:commits?|log|latest|recent)\b/i.test(t)) return { kind: 'commits' };
  if ((m = /^github\s+(?:read|show|open|cat)\s+(\S+)/i.exec(t))) return { kind: 'read', path: m[1] };
  if ((m = /^render\s+logs?\b([\s\S]*)$/i.exec(t))) return { kind: 'logs', service: service(m[1]) };
  if ((m = /^render\s+(?:deploys|deployments|status)\b([\s\S]*)$/i.exec(t))) return { kind: 'deploys', service: service(m[1]) };
  if ((m = /^render\s+(?:deploy|redeploy)\b([\s\S]*)$/i.exec(t))) return { kind: 'deploy', service: service(m[1]) };
  return null;
}

const fence = (s, lang = '') => '```' + lang + '\n' + String(s).replace(/```/g, "'''") + '\n```';
function chunks(text, size = 1800, max = 3) {
  const out = []; let rest = String(text);
  while (rest.length > size && out.length < max) {
    let cut = rest.lastIndexOf('\n', size); if (cut < size / 2) cut = size;
    out.push(rest.slice(0, cut)); rest = rest.slice(cut);
  }
  if (out.length < max) out.push(rest); else out.push('…(shortened)');
  return out;
}
async function dm(user, messages) {
  for (const content of messages) await user.send({ content: String(content).slice(0, 1990), allowedMentions: { parse: [] } });
}
const sent = (title, note) => ({ title, description: `📬 **Sent to your DMs.**\n${note || ''}`.trim(), color: GREEN });

function logLines(raw) {
  let rows = [];
  try {
    const data = JSON.parse(raw); const list = Array.isArray(data) ? data : (data.logs || []);
    rows = list.map((x) => ({ t: String(x.timestamp || ''), m: String(x.message || '') }));
    rows.sort((a, b) => a.t.localeCompare(b.t));
  } catch {
    const re = /"message"\s*:\s*"((?:\\.|[^"\\])*)"/g; let m;
    while ((m = re.exec(raw))) { let s = m[1]; try { s = JSON.parse('"' + m[1] + '"'); } catch {} rows.push({ t: '', m: s }); }
  }
  return rows.map((r) => r.m.replace(/\u001b\[[0-9;]*m/g, '').trim())
    .filter((l) => l && !/Heartbeat acknowledged|Preparing first heartbeat|identify throttle/.test(l))
    .slice(-25).map((l) => l.slice(0, 180));
}

async function handle(env, text, deps) {
  if (!env.owner) return null; // everyone else just gets the normal AI
  const intent = parse(text);
  if (!intent) return null;
  if (intent.kind === 'help') return { title: 'Owner tools', description: HELP, color: PURPLE };
  const { user } = env;
  if (!deps.ownerSessionActive || !deps.ownerSessionActive(user.id)) return { title: 'Owner session locked', description: LOCKED, color: AMBER };
  try {
    if (intent.kind === 'run') {
      if (!env.msg || !deps.runCommand) return { title: 'Run from a message', description: 'To run a command, **mention me** or write in the AI channel, for example `@Uranium run ban @user spam`.', color: AMBER };
      const r = await deps.runCommand(env.msg, intent.body);
      if (r && r.reason === 'not_found') return null; // not a real command: let the normal AI answer
      return { silent: true };
    }
    if (intent.kind === 'repos') {
      const r = await devTools.run('github_list_repositories', {}, user.id);
      await dm(user, ['### 📦 Allowed repositories\n' + r.allowed_repositories.map((x) => `- \`${x}\``).join('\n')]);
      return sent('GitHub');
    }
    if (intent.kind === 'commits') {
      const r = await devTools.run('github_recent_commits', { repository: DEFAULT_REPO }, user.id);
      const lines = r.commits.map((c) => `- \`${c.sha}\` **${c.message}** — *${c.author}* · ${String(c.date || '').slice(0, 16).replace('T', ' ')} UTC`);
      await dm(user, [`### 🧾 Latest commits\n*${r.repository}*\n${lines.join('\n') || '- none'}`]);
      return sent('GitHub');
    }
    if (intent.kind === 'read') {
      const r = await devTools.run('github_read_file', { repository: DEFAULT_REPO, path: intent.path }, user.id);
      const ext = (r.path.split('.').pop() || '').toLowerCase();
      const parts = chunks(r.content, 1800, 3).map((c) => fence(c, ['js', 'json', 'html', 'css', 'md', 'yaml', 'yml'].includes(ext) ? ext : ''));
      await dm(user, [`### 📄 \`${r.path}\`\n*${r.repository}*${r.truncated ? ' · first part only' : ''}`, ...parts]);
      return sent('GitHub', `\`${r.path}\``);
    }
    if (intent.kind === 'deploys') {
      const r = await devTools.run('render_list_deploys', { service: intent.service }, user.id);
      const lines = r.deployments.map((d) => `- **${d.status}** · \`${String(d.commit || '').slice(0, 7) || '-'}\` · ${String(d.createdAt || '').slice(0, 16).replace('T', ' ')} UTC`);
      await dm(user, [`### 🚀 Deploys: ${r.service}\n${lines.join('\n') || '- none'}`]);
      return sent('Render', `Service: \`${r.service}\``);
    }
    if (intent.kind === 'logs') {
      const r = await devTools.run('render_read_logs', { service: intent.service }, user.id);
      const lines = logLines(r.logs);
      await dm(user, [`### 📜 Logs: ${r.service}\n*Latest lines, secrets hidden*`, ...chunks(lines.join('\n') || 'No log lines found.', 1800, 3).map((c) => fence(c))]);
      return sent('Render', `Service: \`${r.service}\``);
    }
    if (intent.kind === 'deploy') {
      const r = await devTools.run('render_deploy', { service: intent.service }, user.id);
      await dm(user, [`### ⚠️ Confirm deploy\n**${r.action}**\nReply here with:\n\`${r.instruction.replace('Confirm in this DM with: ', '')}\`\n> Expires in ${r.expires_in}.`]);
      return { title: 'Deploy needs confirmation', description: '🔐 **Check your DMs** for the confirmation code. Nothing was deployed yet.', color: AMBER };
    }
  } catch (e) {
    const closed = e && (e.code === 50007 || /Cannot send messages to this user/i.test(String(e.message)));
    const msg = closed ? 'I could not DM you. Turn on **Direct Messages** for this server, then try again.' : String(e?.message || e).slice(0, 300);
    return { title: 'Owner tool error', description: `**What happened:** ${msg}`, color: RED };
  }
  return null;
}

module.exports = { matches, parse, handle, HELP };
