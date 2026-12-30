// One Components V2 renderer for every command result, including attachment results.
// Upgraded "Ultra Animated" pipeline: multi-frame loading, live progress, staged
// checklist, rotating tips and premium result cards. Every command uses this.
const crypto = require('node:crypto');
const ui = require('./ui');
const cv2 = require('./cv2');
const icons = require('./emojis');
const { sleep, trunc } = require('./util');

const SPIN = ['◐', '◓', '◑', '◒'];
// Custom application emojis uploaded to the Uranium app (animated ones animate in Discord).
const appEmoji = (name) => { const value = icons.E(name); return value && value !== '◆' ? value : null; };
const CATEGORY_EMOJI = {
  member: 'sword', message: 'lightning', channel: 'lightning', role: 'crown3', voice: 'hp',
  server: 'univers3', automod: 'alertani', info: 'lightning', music: 'aqua', ai: 'infinity',
  premium: 'crown3', license: 'crown3', utility: 'lightning', community: '269160support',
  fun: 'chakra', servertools: 'univers3', support: '269160support', template: 'hyper',
  security: 'alertani', application: 'supreme', stats: 'stats', reminders: 'hp',
  directory: 'fly', engagement: 'flower', devtools: 'dev', antinuke: 'alertani', modshift: 'sword',
};
const ACTION_APP = [
  [/ban|unban|softban|kick|massban|masskick/, 'sword'],
  [/warn|alert|raid|fortress|antinuke|spam|automod|phishing/, 'alertani'],
  [/premium|license|crown|owner|grant|revoke/, 'crown3'],
  [/dev|github|deploy|repo|env/, 'dev'],
  [/duty|handover|schedule|coverage|shift|modshift|roster|break/, 'sword'],
  [/stats|leaderboard|count|overview/, 'stats'],
  [/music|radio|play|pause|volume|skip|queue/, 'aqua'],
  [/ai|chat|ask|memory|brain/, 'infinity'],
  [/fun|meme|game|8ball|roll|dice/, 'chakra'],
  [/calc|convert|time|date|ping|uptime|info/, 'lightning'],
];
const STEPS = ['Request received', 'Checking permissions', 'Running command', 'Building response', 'Polishing result'];
const TIPS = [
  'Tip: use `/help` to browse all 27 command groups.',
  'Tip: prefix commands work with `!` too.',
  'Tip: press Dismiss to clear a result card.',
  'Tip: use Undo to roll back supported actions.',
  'Tip: Fortress keeps your server protected 24/7.',
];
const bar = (p) => {
  const filled = Math.max(0, Math.min(10, Math.round(p * 10)));
  return '▰'.repeat(filled) + '▱'.repeat(10 - filled);
};
const ACTION_ICONS = [
  [/ban|unban|softban/, 'ban'], [/kick/, 'kick'], [/timeout|slowmode|schedule/, 'mute'],
  [/warn|note/, 'warn'], [/case|history|modlog/, 'page'], [/purge|clear|delete|clean/, 'purge'],
  [/lock|hide|restrict|block/, 'lock'], [/unlock|unhide|unrestrict|unblock/, 'unlock'],
  [/role|permission|permit/, 'role'], [/channel|thread|forum/, 'channel'],
  [/voice|mute|deafen|disconnect|move|pull/, 'mute'], [/music|radio|play|pause|resume|volume/, 'music'],
  [/antiraid|raid|fortress|shield/, 'raid'], [/automod|filter|spam|keyword|phishing|scam/, 'automod'],
  [/verify|captcha|quarantine/, 'verify'], [/ai|chat|ask/, 'ai'],
  [/premium|grant|revoke|license/, 'premium'], [/support|report|feedback|ticket/, 'support'],
  [/welcome|goodbye|poll|giveaway|event/, 'community'], [/server|guild|setup|config/, 'server'],
  [/avatar|banner|profile|user|member/, 'member'], [/info|status|ping|about/, 'info'],
  [/calc|convert|time|date|remind|utility/, 'utility'],
];
function actionIcon(command, category) {
  const name = String(command || '').toLowerCase();
  const appMatch = ACTION_APP.find(([pattern]) => pattern.test(name));
  if (appMatch) { const custom = appEmoji(appMatch[1]); if (custom) return custom; }
  const match = ACTION_ICONS.find(([pattern]) => pattern.test(name));
  return icons.E(match?.[1] || category) || icons.E('atom');
}
function categoryIcon(category) {
  const custom = appEmoji(CATEGORY_EMOJI[category] || category);
  return custom || icons.E(category) || icons.E('atom');
}

function frame(label, stage, pct, spin, startedAt) {
  const parts = String(label || '').trim().split(/\s+/);
  const category = (parts[0] || '').replace(/^\//, '');
  const command = parts[1] || '';
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
  const lines = STEPS.map((step, index) =>
    index < stage ? `${icons.E('check')} ${step}` :
    index === stage ? `${spin} **${step}…**` : `▫️ ${step}`);
  const tip = TIPS[Math.floor(Date.now() / 2500) % TIPS.length];
  const loader = appEmoji('load');
  const activeSpin = loader || spin;
  const animatedLines = STEPS.map((step, index) =>
    index < stage ? `${icons.E('check')} ${step}` :
    index === stage ? `${activeSpin} **${step}…**` : `▫️ ${step}`);
  const stepNow = Math.min(stage + 1, STEPS.length);
  return cv2.message([
    cv2.text(
      `# ${categoryIcon(category)} ${actionIcon(command, category)} Uranium · ${trunc(label, 120)}\n` +
      `-# ${appEmoji('lightning') || '⚡'} Processing request · \`${elapsed}s\` · Step ${stepNow}/${STEPS.length}\n\n` +
      `${animatedLines.join('\n')}\n\n` +
      `\`${bar(pct)}\` **${Math.round(pct * 100)}%**\n` +
      `-# ${tip}`
    ),
    cv2.separator(),
    cv2.text(`_${appEmoji('infinity') || '☢️'} Uranium Control System · Animated UI_`)
  ], ui.COLORS.run);
}

ui.animate = async function animate(interaction, label, work) {
  const startedAt = Date.now();
  let done = false, result, error;
  const task = Promise.resolve().then(work).then((value) => { result = value; }, (reason) => { error = reason; }).finally(() => { done = true; });
  let tick = 0;
  const FRAME_MS = 420;
  const MIN_FRAMES = 4;
  for (;;) {
    const stage = Math.min(tick, STEPS.length - 2);
    const pct = Math.min(0.15 + tick * 0.18, 0.9);
    await interaction.editReply(frame(label, stage, pct, SPIN[tick % SPIN.length], startedAt)).catch(() => {});
    tick += 1;
    await Promise.race([task, sleep(FRAME_MS)]);
    if (done && tick >= MIN_FRAMES) break;
    if (tick >= 12) break; // hard cap (~5s) so no command can spin forever
  }
  await task;
  if (error) throw error;
  await interaction.editReply(frame(label, STEPS.length - 1, 1, icons.E('check'), startedAt)).catch(() => {});
  await sleep(140);
  return result;
};

function embedText(embed) {
  if (!embed) return '';
  const data = typeof embed.toJSON === 'function' ? embed.toJSON() : embed;
  const parts = [];
  if (data.author?.name) parts.push(`**${data.author.name}**`);
  if (data.title) parts.push(`## ${data.title}`);
  if (data.description) parts.push(data.description);
  for (const field of data.fields || []) parts.push(`**${field.name}**\n${field.value}`);
  if (data.footer?.text) parts.push(`-# ${data.footer.text}`);
  return parts.join('\n\n');
}

function registerUndo(interaction, undo) {
  if (!undo) return null;
  const key = crypto.randomBytes(6).toString('hex');
  ui.pending.set(key, { fn: undo.fn, userId: interaction.user.id, label: undo.label || 'Action undone' });
  const timer = setTimeout(() => ui.pending.delete(key), 10 * 60 * 1000);
  timer.unref?.();
  return cv2.button(`undo:${key}`, 'Undo', 2, icons.E('undo'));
}

ui.sendResult = async function sendResult(interaction, result = {}) {
  const sourceEmbed = result.embed || null;
  const heading = result.title || embedText(sourceEmbed).split('\n')[0]?.replace(/^#+\s*/, '') || 'Command completed';
  const category = String(result.category || 'uranium').toLowerCase();
  const command = String(result.command || '').toLowerCase();
  const categoryBadge = categoryIcon(category);
  const commandIcon = actionIcon(command, category);
  const now = Math.floor(Date.now() / 1000);
  const textParts = [
    `# ${categoryBadge} ${commandIcon} ${result.icon || icons.E('check')} ${trunc(heading, 180)}`,
    `-# ⚡ URANIUM CONTROL SYSTEM · ${category.toUpperCase()}${command ? ` / ${command}` : ''} · <t:${now}:R>`
  ];
  const description = result.desc || embedText(sourceEmbed);
  if (description) textParts.push(trunc(description, 3000));
  const detailParts = [];
  for (const [name, value] of result.fields || []) detailParts.push(`**${icons.E('info')} ${trunc(name, 160)}**\n${trunc(value || '—', 700)}`);
  if (result.case) detailParts.push(`**${icons.E('page')} Case #${result.case.id}** · Use the case button to inspect this record.`);
  if (result.user?.id) detailParts.push(`**${icons.E('member')} Target:** <@${result.user.id}>`);
  detailParts.push(`-# ☢️ Powered by Uranium · 539 commands · 27 groups`);
  const controls = [];
  const undoButton = registerUndo(interaction, result.undo);
  if (undoButton) controls.push(undoButton);
  if (result.case) controls.push(cv2.button(`case:${result.case.id}`, `Case #${result.case.id}`, 1, icons.E('page')));
  for (const [label, url] of (result.links || []).slice(0, 2)) {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) controls.push({ type: 2, style: 5, label: String(label).slice(0, 80), url });
  }
  controls.push(cv2.button(`dismiss:${interaction.user.id}`, 'Dismiss', 2, icons.E('dismiss')));
  const files = (result.files || []).filter((file) => file?.data && file?.name).slice(0, 7);
  const children = [cv2.text(textParts.join('\n\n').slice(0, 4000))];
  if (detailParts.length) {
    children.push(cv2.separator());
    children.push(cv2.text(detailParts.join('\n\n').slice(0, 4000)));
  }
  const embedData = sourceEmbed ? (typeof sourceEmbed.toJSON === 'function' ? sourceEmbed.toJSON() : sourceEmbed) : null;
  const media = [embedData?.image?.url, embedData?.thumbnail?.url].filter((url) => typeof url === 'string' && /^https?:\/\//i.test(url));
  if (media.length) children.push({ type: 12, items: media.map((url) => ({ media: { url } })) });
  if (controls.length) children.push(cv2.separator(), cv2.row(controls));
  for (const file of files) children.push({ type: 13, file: { url: `attachment://${String(file.name).slice(0, 100)}` } });
  const payload = cv2.message(children, result.color ?? sourceEmbed?.data?.color ?? ui.COLORS.ok);
  if (files.length) payload.files = files.map((file) => ({ attachment: file.data, name: String(file.name).slice(0, 100) }));
  await interaction.editReply(payload);
};

module.exports = ui;
