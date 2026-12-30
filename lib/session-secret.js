'use strict';
// Resolves the dashboard session signing secret without requiring configuration.
// Priority: SESSION_SECRET env var -> persistent local key file -> ephemeral key.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function loadSessionSecret(options = {}) {
  const envSecret = options.envSecret ?? process.env.SESSION_SECRET;
  if (envSecret) return { secret: envSecret, source: 'env' };
  const dir = options.dir || process.env.DATA_DIR || path.join(__dirname, '..', 'data');
  const file = options.file || path.join(dir, 'session-secret');
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return { secret: existing, source: 'file', file };
  } catch { /* create below */ }
  try {
    fs.mkdirSync(dir, { recursive: true });
    const generated = crypto.randomBytes(48).toString('hex');
    try {
      fs.writeFileSync(file, generated + '\n', { mode: 0o600, flag: 'wx' });
      return { secret: generated, source: 'file', file };
    } catch (error) {
      if (error?.code === 'EEXIST') {
        const existing = fs.readFileSync(file, 'utf8').trim();
        if (existing.length >= 32) return { secret: existing, source: 'file', file };
      }
      throw error;
    }
  } catch {
    return { secret: crypto.randomBytes(32).toString('hex'), source: 'ephemeral' };
  }
}

module.exports = { loadSessionSecret };
