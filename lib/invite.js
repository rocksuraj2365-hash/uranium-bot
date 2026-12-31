// Builds the official bot invite URL from the runtime client ID (never hardcoded).
function clientId() {
  return String(process.env.DISCORD_CLIENT_ID || '').trim();
}
function inviteUrl({ guildId = null } = {}) {
  const id = clientId();
  if (!id || !/^\d{15,25}$/.test(id)) return null;
  let permissions = '0';
  try {
    const { PermissionsBitField } = require('discord.js');
    permissions = PermissionsBitField.resolve([
      'ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles', 'ReadMessageHistory', 'AddReactions',
      'ManageMessages', 'ManageRoles', 'ManageChannels', 'KickMembers', 'BanMembers', 'ModerateMembers',
      'ManageGuild', 'Connect', 'Speak', 'UseExternalEmojis', 'CreatePublicThreads', 'SendMessagesInThreads',
    ]).toString();
  } catch { permissions = '1099780797751'; }
  const p = new URLSearchParams({ client_id: id, scope: 'bot applications.commands', permissions, ...(guildId ? { guild_id: String(guildId) } : {}) });
  return 'https://discord.com/oauth2/authorize?' + p.toString();
}
function siteUrl(pathname = '/') {
  try {
    const base = new URL(process.env.PUBLIC_BASE_URL || '');
    if (base.protocol !== 'https:') return null;
    return base.origin + pathname;
  } catch { return null; }
}
function supportUrl() {
  try {
    const u = new URL(process.env.SUPPORT_SERVER_URL || 'https://discord.gg/qRSR7QHWKq');
    return u.protocol === 'https:' ? u.href : null;
  } catch { return null; }
}
module.exports = { inviteUrl, siteUrl, supportUrl, clientId };
