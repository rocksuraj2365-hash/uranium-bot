// Optional yt-dlp integration. Never required: when the binary is missing,
// callers get a clear, actionable error and radio / direct streams keep working.
const { spawn, spawnSync } = require('child_process');

let cachedPath = null; let checked = false;
function binary() {
  if (checked) return cachedPath;
  checked = true;
  const candidates = [process.env.YTDLP_PATH, 'yt-dlp', 'yt-dlp.exe'].filter(Boolean);
  for (const bin of candidates) {
    try {
      const r = spawnSync(bin, ['--version'], { timeout: 5000, stdio: 'ignore' });
      if (r.status === 0) { cachedPath = bin; break; }
    } catch { /* try next */ }
  }
  return cachedPath;
}
const available = () => !!binary();

function run(bin, args, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', done = false;
    const timer = setTimeout(() => { if (!done) { done = true; try { proc.kill('SIGKILL'); } catch { /* ignore */ } reject(new Error('yt-dlp timed out.')); } }, timeoutMs);
    proc.stdout.on('data', (d) => { out += d.toString(); if (out.length > 200000) out = out.slice(-200000); });
    proc.stderr.on('data', (d) => { err += d.toString(); if (err.length > 8000) err = err.slice(-8000); });
    proc.on('error', (e) => { if (done) return; done = true; clearTimeout(timer); reject(e); });
    proc.on('close', (code) => {
      if (done) return; done = true; clearTimeout(timer);
      if (code === 0 && out.trim()) resolve(out.trim()); else reject(new Error(String(err || 'yt-dlp failed').trim().split('\n').pop().slice(0, 240)));
    });
  });
}

// Resolves a search query or video URL to a direct audio stream URL + title.
async function resolve(query) {
  const bin = binary();
  if (!bin) return null;
  const q = String(query || '').trim();
  if (!q) return null;
  const target = /^https?:\/\//i.test(q) ? q : 'ytsearch1:' + q;
  const out = await run(bin, ['--no-playlist', '-f', 'bestaudio/best', '--get-url', '--get-title', '--no-warnings', target]);
  const lines = out.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) throw new Error('yt-dlp returned no playable audio for that query.');
  const url = lines.find((l) => /^https?:\/\//i.test(l));
  const title = lines.find((l) => !/^https?:\/\//i.test(l)) || 'YouTube audio';
  if (!url) throw new Error('yt-dlp returned no stream URL.');
  return { name: String(title).slice(0, 120), url, source: 'youtube' };
}

module.exports = { available, resolve, binary };
