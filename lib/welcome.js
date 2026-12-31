// Premium join card used in the server channel and in the owner DM when Uranium is added.
const db = require('./db');
const invite = require('./invite');
const cv2 = require('./cv2');

function buildGuildWelcome(guild, ownerDm = false) {
  const prefix = db.g(guild.id).config.prefix || '!';
  const site = invite.siteUrl('/dashboard'); const support = invite.supportUrl(); const inv = invite.inviteUrl();
  const title = ownerDm ? ('# ☢️ Thanks for adding Uranium, ' + (guild.name || 'there') + '!') : '# ☢️ Thanks for adding Uranium!';
  const intro = ownerDm
    ? 'I am ready to protect and manage **' + guild.name + '**. Here is everything you need to get started — I will also post a setup card in your server.'
    : 'Your server’s moderation, automod, music and utility control center is ready.';
  const children = [
    cv2.text(title + '\n' + intro),
    cv2.separator(),
    cv2.text('## ⚡ Quick start\n**Server prefix**  `' + prefix + '`\n`' + prefix + 'check` — confirm my permissions\n`' + prefix + 'modlog #channel` — set the moderation log\n`' + prefix + 'fortress on` — enable layered protection\n`' + prefix + 'help` — open the interactive help center'),
    cv2.separator(),
    cv2.text('## 🎛️ Configure everything live\nOpen the dashboard to edit greetings, automod, logs, prefix, ModShift, music defaults and tickets in real time — changes apply instantly, no restart needed.'),
  ];
  const links = [];
  if (inv) links.push(cv2.linkButton('Invite Bot', inv, '➕'));
  if (site) links.push(cv2.linkButton('Open Dashboard', site, '🖥️'));
  if (support) links.push(cv2.linkButton('Support Server', support, '💬'));
  const docs = invite.siteUrl('/docs') || support || inv;
  if (docs) links.push(cv2.linkButton('Help & Docs', docs, '📚'));
  if (links.length) children.push(cv2.row(links));
  children.push(cv2.text('-# Uranium • ' + guild.name + ' • prefix `' + prefix + '`'));
  return { ...cv2.message(children, 0x8b5cf6), allowedMentions: { parse: [] } };
}
module.exports = { buildGuildWelcome };
