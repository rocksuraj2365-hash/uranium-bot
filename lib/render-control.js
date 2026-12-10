'use strict';

/**
 * Owner-only Render control for the website service.
 * The bot service already has its own copy of these calls for the DM tools.
 * Only the two services below can be read or deployed.
 */
const SERVICES = Object.freeze({
  'uranium-bot': 'srv-dbksv0mi0phs73b7bq6g',
  'uranium-web': 'srv-dbk07ddg1s2s738u2ong',
});
const API = 'https://api.render.com/v1';

function apiKey() {
  const value = process.env.RENDER_API_KEY;
  if (!value) {
    const error = new Error('RENDER_API_KEY is not set on the uranium-web service.');
    error.code = 'NO_KEY';
    throw error;
  }
  return value;
}

async function call(path, options = {}) {
  const response = await fetch(API + path, {
    ...options,
    headers: { accept: 'application/json', authorization: 'Bearer ' + apiKey(), ...(options.headers || {}) },
    signal: AbortSignal.timeout(20000),
  });
  const text = await response.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 300) }; }
  if (!response.ok) {
    const error = new Error(data.message || data.error || ('Render API returned HTTP ' + response.status));
    error.status = response.status;
    throw error;
  }
  return data;
}

function serviceId(name) {
  const id = SERVICES[String(name || '')];
  if (!id) throw new Error('Choose uranium-bot or uranium-web.');
  return id;
}

function row(entry) {
  const d = entry?.deploy || entry || {};
  return {
    id: d.id || null,
    status: d.status || 'unknown',
    commit: String(d.commit?.id || '').slice(0, 7),
    createdAt: d.createdAt || null,
    finishedAt: d.finishedAt || null,
  };
}

async function deploys(name) {
  const data = await call('/services/' + serviceId(name) + '/deploys?limit=3');
  const list = (Array.isArray(data) ? data : []).map(row);
  return { service: name, latest: list[0] || null, deploys: list };
}

async function deploy(name) {
  const data = await call('/services/' + serviceId(name) + '/deploys', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clearCache: 'do_not_clear' }),
  });
  return { service: name, deploy: row(data) };
}

module.exports = { SERVICES, deploys, deploy };
