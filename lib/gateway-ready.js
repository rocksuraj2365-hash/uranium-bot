'use strict';

const { Client } = require('discord.js');

// A login attempt that times out can keep its Gateway session alive for a
// while. Client#destroy() clears the REST token, so that stale client still
// receives interactions and every reply fails with "Expected token to be set
// for this request". Drop the events of every retired or replaced client, so
// only the client that logged in last can answer Discord.
const retired = new WeakSet();
let activeLogin = null;
const clientLogin = Client.prototype.login;
const clientDestroy = Client.prototype.destroy;
const clientEmit = Client.prototype.emit;
Client.prototype.login = function loginAsActiveClient(token) {
  activeLogin = this;
  return clientLogin.call(this, token);
};
Client.prototype.destroy = function retireClient(...args) {
  retired.add(this);
  return clientDestroy.apply(this, args);
};
Client.prototype.emit = function emitFromActiveClient(event, ...args) {
  // Node throws on an 'error' event with no listener, so errors always pass.
  if (event !== 'error' && (retired.has(this) || (activeLogin && this !== activeLogin))) return false;
  return clientEmit.call(this, event, ...args);
};

/**
 * Resolve when Discord has accepted the Gateway READY packet for any shard,
 * or when discord.js has finished hydrating the full client cache.
 * Waiting only for clientReady can leave a valid Gateway connection idle while
 * a large guild cache is still loading.
 */
module.exports = function waitForGatewayReady(client, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    if (client.isReady?.()) return resolve('clientReady');

    let timer;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      client.removeListener('clientReady', onClientReady);
      client.removeListener('shardReady', onShardReady);
    };
    const finish = (source) => {
      cleanup();
      resolve(source);
    };
    const onClientReady = () => finish('clientReady');
    const onShardReady = () => finish('shardReady');

    client.once('clientReady', onClientReady);
    client.once('shardReady', onShardReady);
    timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Discord Gateway did not emit shardReady/clientReady within ${timeoutMs / 1000}s.`));
    }, timeoutMs);
  });
};
