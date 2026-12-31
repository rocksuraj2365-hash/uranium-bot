// Optional yt-dlp integration. Never required: radio / direct streams keep working.
// When the binary is missing, install() can fetch the official static release into
// DATA_DIR/bin so song search works on hosts where we cannot apt-install packages.
const fs = require('fs');
const path = require('path');
const https = require('https');
const { spawn, spawnSync } = require('child_process');

const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const installDir = path.join(dataDir, 'bin');

let cachedPath = null; let checked = false;
let installPromise = null;

function installTarget() {
  const exe = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  return process.env.YTDLP_PATH || path.join(installDir, exe);
}

function assetName() {
  if (process.platform === 'win32') return 'yt-dlp.exe';
  if (process.platform === 'darwin') return 'yt-dlp_macos';
  if (process.arch === 'arm64') return 'yt-dlp_linux_aarch64';
  if (process.arch === 'arm') return 'yt-dlp_linux_armv7l';
  return 'yt-dlp_linux';
}

function binary() {
  if (checked) return cachedPath;
  checked = true;
  const candidates = [process.env.YTDLP_PATH, path.join(installDir, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'), 'yt-dlp', 'yt-dlp.exe'].filter(Boolean);
  for (const bin of candidates) {
    try {
      const r = spawnSync(bin, ['--version'], { timeout: 5000, stdio: 'ignore' });
      if (r.status === 0) { cachedPath = bin; break; }
    } catch { /* try next */ }
  }
  return cachedPath;
}
const available = () => !!binary();

function download(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 6) return reject(new Error('Too many redirects while downloading yt-dlp.'));
    const req = https.get(url, { headers: { 'User-Agent': 'uranium-bot/yt-dlp-installer' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return resolve(download(next, dest, redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('yt-dlp download failed with HTTP ' + res.statusCode)); }
      const tmp = dest + '.tmp-' + process.pid;
      const out = fs.createWriteStream(tmp);
      res.pipe(out);
      out.on('finish', () => out.close(() => {
        try { fs.renameSync(tmp, dest); } catch (e) { try { fs.unlinkSync(tmp); } catch { /* ignore */ } return reject(e); }
        try { fs.chmodSync(dest, 0o755); } catch { /* ignore */ }
        resolve(dest);
      }));
      out.on('error', (e) => { try { fs.unlinkSync(tmp); } catch { /* ignore */ } reject(e); });
      res.on('error', reject);
    });
    req.setTimeout(180000, () => req.destroy(new Error('yt-dlp download timed out.')));
    req.on('error', reject);
  });
}

// Downloads the official yt-dlp binary on demand. Resolves with the binary path,
// or null when installation is disabled/unavailable. Never throws for callers
// that just want a best-effort warmup; resolve() below still surfaces errors.
function install() {
  const existing = binary();
  if (existing) return Promise.resolve(existing);
  if (process.env.YTDLP_DISABLE_INSTALL === '1') return Promise.resolve(null);
  if (installPromise) return installPromise;
  installPromise = (async () => {
    try {
      fs.mkdirSync(installDir, { recursive: true });
      const dest = installTarget();
      const url = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/' + assetName();
      await download(url, dest);
      cachedPath = dest; checked = true;
      return dest;
    } catch (e) {
      console.warn('[yt-dlp] automatic install skipped: ' + (e && e.message ? e.message : e));
      return null;
    } finally {
      installPromise = null;
    }
  })();
  return installPromise;
}

function run(bin, args, timeoutMs = 25000) {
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
  let bin = binary();
  if (!bin) bin = await install();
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

module.exports = { available, resolve, binary, install };
