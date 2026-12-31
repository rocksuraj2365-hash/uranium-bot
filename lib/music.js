// Built-in radio / stream player. Uses direct audio streams (internet radio, direct
// audio links, optional yt-dlp resolved audio) through ffmpeg + @discordjs/voice.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const db = require('./db');
const cv2 = require('./cv2');
const { E } = require('./emojis');
const { UserError, fmt } = require('./util');
const ytdlp = require('./ytdl');

const STATIONS = [
  ['groovesalad', 'Groove Salad — chill beats', 'https://ice1.somafm.com/groovesalad-128-mp3'],
  ['lush', 'Lush — soft vocals', 'https://ice1.somafm.com/lush-128-mp3'],
  ['deepspace', 'Deep Space One — ambient', 'https://ice1.somafm.com/deepspaceone-128-mp3'],
  ['dronezone', 'Drone Zone — calm focus', 'https://ice1.somafm.com/dronezone-128-mp3'],
  ['beatblender', 'Beat Blender — deep house', 'https://ice1.somafm.com/beatblender-128-mp3'],
  ['fluid', 'Fluid — instrumental hip hop', 'https://ice1.somafm.com/fluid-128-mp3'],
  ['illstreet', 'Illinois Street Lounge', 'https://ice1.somafm.com/illstreet-128-mp3'],
  ['indiepop', 'Indie Pop Rocks', 'https://ice1.somafm.com/indiepop-128-mp3'],
  ['defcon', 'DEF CON Radio — hacker mix', 'https://ice1.somafm.com/defcon-128-mp3'],
  ['spacestation', 'Space Station Soma', 'https://ice1.somafm.com/spacestation-128-mp3'],
  ['paradise', 'Radio Paradise — main mix', 'https://stream.radioparadise.com/mp3-128'],
  ['paradise-mellow', 'Radio Paradise — mellow', 'https://stream.radioparadise.com/mellow-128'],
];
const byKey = (k) => STATIONS.find((s) => s[0] === k);
const S = new Map(); let V = null; let lastError = '';
const G = () => db.g('__global');
const bar = (p, n = 10) => '▰'.repeat(Math.round(p * n)) + '▱'.repeat(n - Math.round(p * n));
const eq = () => Array.from({ length: 14 }, () => '▁▂▃▄▅▆▇█'[Math.floor(Math.random() * 8)]).join('');
const MAX_QUEUE = 50;

function musicDefaults(gid) {
  const cfg = db.g(gid).config?.music || {};
  const station = cfg.defaultStation && byKey(cfg.defaultStation) ? cfg.defaultStation : STATIONS[0][0];
  const volume = Number.isFinite(Number(cfg.defaultVolume)) ? Math.max(1, Math.min(100, Number(cfg.defaultVolume))) : 50;
  return { station, volume, djRole: cfg.djRole || '' };
}

function libs() {
  if (V) return V;
  try { V = require('@discordjs/voice'); } catch { throw new UserError('Music libraries are not installed on the bot.', 'The owner must check the deployment build log for @discordjs/voice, opusscript and ffmpeg-static.'); }
  try { const p = require('ffmpeg-static'); if (p && fs.existsSync(p)) process.env.FFMPEG_PATH = p; } catch { /* use system ffmpeg */ }
  return V;
}
function ffmpegPath() {
  const candidates = [process.env.FFMPEG_PATH, (() => { try { const p = require('ffmpeg-static'); return p && fs.existsSync(p) ? p : null; } catch { return null; } })(), 'ffmpeg'].filter(Boolean);
  for (const bin of candidates) {
    try { const r = spawnSync(bin, ['-version'], { timeout: 5000, stdio: 'ignore' }); if (r.status === 0) return bin; } catch { /* try next */ }
  }
  return null;
}
const ffmpeg = () => ffmpegPath();
function requireFfmpeg() {
  const bin = ffmpegPath();
  if (!bin) throw new UserError('ffmpeg is not available on the bot server.', 'The owner must install ffmpeg (or make sure ffmpeg-static downloaded its binary) before radio or streams can play.');
  return bin;
}
function kill(st) { try { st.proc?.kill('SIGKILL'); } catch { /* ignore */ } st.proc = null; }

async function join(guild, channelId) {
  const v = libs(); let st = S.get(guild.id);
  if (st && st.channelId === channelId && st.conn.state.status !== v.VoiceConnectionStatus.Destroyed) return st;
  if (st) leave(guild.id, false);
  const conn = v.joinVoiceChannel({ channelId, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: true });
  conn.on('error', (error) => { lastError = 'voice: ' + String(error?.message || error).slice(0, 240); console.error('[music] Voice connection error:', error); });
  try { await v.entersState(conn, v.VoiceConnectionStatus.Ready, 25000); } catch { try { conn.destroy(); } catch { /* ignore */ } throw new UserError('I could not join that voice channel.', 'Check that I have Connect and Speak permission there.'); }
  const player = v.createAudioPlayer({ behaviors: { noSubscriber: v.NoSubscriberBehavior.Play } }); conn.subscribe(player);
  const defaults = musicDefaults(guild.id);
  st = { conn, player, channelId, guildId: guild.id, volume: defaults.volume / 100, station: null, queue: [], since: Date.now(), stopped: false, idleSince: 0 };
  S.set(guild.id, st);
  conn.on('stateChange', async (o, n) => {
    if (n.status !== v.VoiceConnectionStatus.Disconnected) return;
    try { await Promise.race([v.entersState(conn, v.VoiceConnectionStatus.Signalling, 5000), v.entersState(conn, v.VoiceConnectionStatus.Connecting, 5000)]); }
    catch { try { if (conn.state.status !== v.VoiceConnectionStatus.Destroyed) conn.destroy(); } catch { /* ignore */ } if (S.get(guild.id) === st) { kill(st); S.delete(guild.id); } }
  });
  player.on('stateChange', (o, n) => {
    if (n.status === v.AudioPlayerStatus.Idle && o.status !== v.AudioPlayerStatus.Idle && st.station && !st.stopped) setTimeout(() => { if (S.get(guild.id) === st && !st.stopped && st.station) start(st); }, 3000);
  });
  player.on('error', (e) => { lastError = String(e?.message || e).slice(0, 240); console.error('[music] Player error:', lastError); });
  return st;
}
function start(st) {
  const v = libs(); if (!st.station) return; kill(st);
  const bin = requireFfmpeg();
  const args = ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5', '-i', st.station.url, '-analyzeduration', '0', '-loglevel', '0', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1'];
  const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'ignore'] });
  proc.on('error', (e) => { lastError = `ffmpeg: ${e.message}`; console.error('[music] ffmpeg error:', e.message); });
  proc.stderr?.on?.('data', () => {});
  st.proc = proc; st.stopped = false; st.idleSince = 0;
  const res = v.createAudioResource(proc.stdout, { inputType: v.StreamType.Raw, inlineVolume: true }); res.volume?.setVolume(st.volume); st.resource = res; st.player.play(res);
}
async function play(guild, channelId, station) {
  const st = await join(guild, channelId); st.station = station; st.queue = []; st.stopped = false; start(st);
  const cfg = (G().config.m247 ||= {}); if (cfg[guild.id]) { cfg[guild.id].station = station; cfg[guild.id].channelId = channelId; db.save(); }
  return st;
}
// Adds a station/stream after the current one. Starts playback if nothing is playing.
async function enqueue(guild, channelId, station) {
  const st = await join(guild, channelId);
  if (!st.station || st.stopped) { st.station = station; st.stopped = false; start(st); return { ...st, queued: false }; }
  if (st.queue.length >= MAX_QUEUE) throw new UserError('The queue is full.', `Up to ${MAX_QUEUE} items can wait in the queue.`);
  st.queue.push(station);
  return { ...st, queued: true, position: st.queue.length };
}
function nextStation(station) {
  const idx = STATIONS.findIndex((s) => s[2] === station?.url);
  if (idx < 0) return null;
  const next = STATIONS[(idx + 1) % STATIONS.length];
  return { name: next[1], url: next[2], key: next[0] };
}
async function skip(gid) {
  const st = need(gid);
  let next = st.queue.shift() || null;
  if (!next && st.station) next = nextStation(st.station);
  if (!next) throw new UserError('Nothing else to play.', 'The queue is empty and this stream is not a radio station.');
  st.station = next; st.stopped = false; start(st);
  const cfg = G().config.m247?.[gid]; if (cfg) { cfg.station = next; db.save(); }
  return st;
}
function leave(gid, clear = true) {
  const st = S.get(gid); if (st) { st.stopped = true; kill(st); try { st.player.stop(true); st.conn.destroy(); } catch { /* ignore */ } S.delete(gid); }
  if (clear) { const cfg = G().config.m247; if (cfg?.[gid]) { delete cfg[gid]; db.save(); } }
}
const need = (gid) => { const st = S.get(gid); if (!st) throw new UserError('Nothing is playing', 'Start music with /music play or the panel.'); return st; };
function pause(gid) { const st = need(gid); st.player.pause(); return st; }
function resume(gid) { const st = need(gid); st.player.unpause(); return st; }
function stop(gid) { const st = need(gid); st.stopped = true; st.queue = []; st.station = null; kill(st); try { st.player.stop(true); } catch { /* ignore */ } return st; }
function volume(gid, pct) { const st = need(gid); st.volume = Math.max(0.01, Math.min(1, pct / 100)); st.resource?.volume?.setVolume(st.volume); const c = G().config.m247?.[gid]; if (c) { c.volume = st.volume; db.save(); } return st; }
function set247(guild, on) {
  const cfg = (G().config.m247 ||= {});
  if (!on) { delete cfg[guild.id]; db.save(); return; }
  const st = need(guild.id); if (!st.station) throw new UserError('Play a station first', 'Start a station, then turn 24/7 on.');
  cfg[guild.id] = { channelId: st.channelId, station: st.station, volume: st.volume }; db.save();
}
const state = (gid) => S.get(gid);
const is247 = (gid) => !!G().config.m247?.[gid];
const queueOf = (gid) => S.get(gid)?.queue || [];

// DJ gate: when a DJ role is configured, playback controls need that role or Manage Server.
function canControl(member, gid) {
  const { djRole } = musicDefaults(gid);
  if (!djRole) return true;
  if (!member) return false;
  if (member.permissions?.has?.('ManageGuild') || member.permissions?.has?.('Administrator')) return true;
  return !!member.roles?.cache?.has?.(djRole);
}
function requireDj(member, gid) {
  if (!canControl(member, gid)) {
    const { djRole } = musicDefaults(gid);
    throw new UserError('DJ role required', `Only members with <@&${djRole}> (or Manage Server) can control music in this server.`);
  }
}

function panel(guild) {
  const st = S.get(guild.id); const v = V; const paused = st && v && st.player.state.status === v.AudioPlayerStatus.Paused;
  const e = new EmbedBuilder().setColor(0x8b5cf6).setTitle(`${E('note')} Uranium Music`).setFooter({ text: '24/7 radio • Uranium' }).setTimestamp();
  if (st?.station) {
    e.setDescription(`${paused ? E('pause') : E('play')} **${st.station.name}**\n\`${paused ? '▁▁▁▁▁▁▁▁▁▁▁▁▁▁' : eq()}\``).addFields(
      { name: 'Channel', value: `<#${st.channelId}>`, inline: true }, { name: 'Volume', value: `${Math.round(st.volume * 100)}%\n\`${bar(st.volume)}\``, inline: true },
      { name: '24/7', value: is247(guild.id) ? `${E('bolt')} On` : 'Off', inline: true }, { name: 'Connected for', value: fmt(Date.now() - st.since), inline: true },
      { name: 'Queue', value: st.queue?.length ? st.queue.slice(0, 5).map((x, k) => `${k + 1}. ${x.name}`).join('\n') + (st.queue.length > 5 ? `\n+${st.queue.length - 5} more` : '') : 'Empty', inline: true });
  } else e.setDescription(`Nothing is playing.\nJoin a voice channel and pick a station below ${E('radio')}`);
  const b = (id, emoji, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(`mu:${id}`).setEmoji(emoji).setStyle(style);
  const row1 = new ActionRowBuilder().addComponents(b('pp', paused ? E('play') : E('pause'), ButtonStyle.Primary), b('skip', '⏭️'), b('stop', E('stop'), ButtonStyle.Danger), b('vd', '🔉'), b('vu', E('vol')), b('247', E('bolt'), is247(guild.id) ? ButtonStyle.Success : ButtonStyle.Secondary));
  const row2 = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('mu:st').setPlaceholder('📻 Choose a station…').addOptions(STATIONS.map((s) => ({ label: s[1].slice(0, 100), value: s[0], emoji: '🎶', default: st?.station?.url === s[2] }))));
  const data = e.toJSON();
  const parts = [`# ${E('note')} Uranium Music`, data.description || ''];
  for (const field of data.fields || []) parts.push(`**${field.name}**\n${field.value}`);
  parts.push('-# 24/7 radio • Uranium');
  return cv2.message([cv2.text(parts.join('\n\n')), cv2.separator(), cv2.row(row1.toJSON().components), cv2.row(row2.toJSON().components)], 0x8b5cf6);
}
async function onComponent(i) {
  const act = i.customId.split(':')[1]; const st = S.get(i.guildId); const m = i.member;
  const deny = (t) => i.reply(cv2.ephemeralMessage([cv2.text(`# ${E('warn')} Music control\n${t}`)], 0x8b5cf6));
  try {
    if (act === 'st') {
      const s = byKey(i.values[0]); const vc = m.voice.channelId; if (!vc) return deny('Join a voice channel first, then pick a station.');
      if (st && st.channelId !== vc && !m.permissions.has('ManageGuild')) return deny('Join my voice channel first.');
      await i.deferUpdate();
      const station = { name: s[1], url: s[2], key: s[0] };
      if (st && st.station && !st.stopped && st.channelId === vc) { await enqueue(i.guild, vc, station); }
      else await play(i.guild, vc, station);
      return i.editReply(panel(i.guild));
    }
    if (!st) return deny('Nothing is playing. Pick a station from the menu.');
    if (st.channelId !== m.voice.channelId && !m.permissions.has('ManageGuild')) return deny('Join my voice channel first.');
    if (!canControl(m, i.guildId)) return deny('Only the DJ role (or Manage Server) can control music.');
    if (act === 'pp') { const v = libs(); if (st.player.state.status === v.AudioPlayerStatus.Paused) resume(i.guildId); else pause(i.guildId); }
    else if (act === 'skip') { await skip(i.guildId); }
    else if (act === 'stop') stop(i.guildId);
    else if (act === 'vd') volume(i.guildId, st.volume * 100 - 10);
    else if (act === 'vu') volume(i.guildId, st.volume * 100 + 10);
    else if (act === '247') { if (!m.permissions.has('ManageGuild')) return deny('Only members with Manage Server can toggle 24/7.'); set247(i.guild, !is247(i.guildId)); }
    return i.update(panel(i.guild));
  } catch (e) { const t = e instanceof UserError ? `${e.message} ${e.hint || ''}` : `Music error: ${e.message}`; return i.replied || i.deferred ? i.followUp(cv2.ephemeralMessage([cv2.text(`# ${E('warn')} Music error\n${t}`)], 0x8b5cf6)) : deny(t); }
}
async function watchdog(client) {
  let v; try { v = libs(); } catch { return; }
  for (const [gid, c] of Object.entries(G().config.m247 || {})) {
    try {
      const g = client.guilds.cache.get(gid); if (!g) continue; const st = S.get(gid);
      if (!st || st.conn.state.status === v.VoiceConnectionStatus.Destroyed) { const s2 = await join(g, c.channelId); s2.station = c.station; s2.volume = c.volume || 0.5; start(s2); }
      else if (st.station && !st.stopped && st.player.state.status === v.AudioPlayerStatus.Idle) start(st);
    } catch (e) { lastError = e.message; }
  }
  // Idle cleanup: leave voice when no human listener remains (and 24/7 is off) or when stopped with nothing queued.
  for (const [gid, st] of S) {
    try {
      const g = client.guilds.cache.get(gid); if (!g) { leave(gid, false); continue; }
      const channel = g.channels.cache.get(st.channelId) || await g.channels.fetch(st.channelId).catch(() => null);
      if (!channel) { leave(gid, false); continue; }
      const humans = channel.members ? channel.members.filter((mem) => !mem.user?.bot).size : 1;
      const idle = humans === 0 || (!st.station && !st.queue.length);
      if (is247(gid) || !idle) { st.idleSince = 0; continue; }
      if (!st.idleSince) { st.idleSince = Date.now(); continue; }
      if (Date.now() - st.idleSince > 120000) { leave(gid, false); }
    } catch { /* ignore */ }
  }
}
const startWatch = (client) => { setTimeout(() => watchdog(client), 8000); setInterval(() => watchdog(client), 30000).unref(); };
module.exports = { STATIONS, byKey, nextStation, join, play, enqueue, skip, leave, pause, resume, stop, volume, set247, state, is247, queueOf, panel, onComponent, startWatch, eq, bar, canControl, requireDj, musicDefaults, ytdlp, ffmpeg: ffmpegPath, lastError: () => lastError };
