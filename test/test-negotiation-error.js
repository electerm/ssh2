'use strict';

const assert = require('assert');
const { NegotiationError } = require('..');
const { DISCONNECT_REASON } = require('../lib/protocol/constants.js');
const { KexInit } = require('../lib/protocol/kex.js');
const { fixture, mustCall, mustNotCall, setup } = require('./common.js');

const hostKeys = [fixture('ssh_host_rsa_key')];

function mismatch(category, offer) {
  return mustCall((err) => {
    assert(err instanceof NegotiationError);
    assert.strictEqual(err.level, 'handshake');
    assert.strictEqual(err.fatal, true);
    assert.strictEqual(err.message, `Handshake failed: no matching ${category}`);
    assert.deepStrictEqual(err.remoteAlgorithms, offer);
  });
}

for (const [category, field, clientOffer, serverOffer] of [
  [ 'key exchange algorithm', 'kex', [ 'ecdh-sha2-nistp256' ],
    [ 'diffie-hellman-group14-sha256' ] ],
  [ 'host key format', 'serverHostKey', [ 'ecdsa-sha2-nistp256' ],
    [ 'ssh-rsa' ] ],
  [ 'C->S cipher', 'cipher', [ 'aes128-cbc' ], [ 'aes128-ctr', 'aes256-ctr' ] ],
  [ 'C->S MAC', 'hmac', [ 'hmac-sha1' ], [ 'hmac-sha2-256' ] ],
  [ 'C->S compression', 'compress', [ 'none' ], [ 'zlib' ] ],
]) {
  // Use a non-AEAD cipher so a MAC mismatch is observable.
  const algorithms = (offer) => ({ cipher: [ 'aes128-ctr' ], [field]: offer });
  const { client, server } = setup(`Initial mismatch for ${category}`, {
    client: { username: 'test', algorithms: algorithms(clientOffer) },
    server: { hostKeys, algorithms: algorithms(serverOffer) },
    noClientError: true,
    noServerError: true,
    noForceClientReady: true,
    noForceServerReady: true,
  });

  // The KEX list also carries the extension markers sent by each endpoint.
  const clientNames = (field === 'kex'
                       ? clientOffer.concat('ext-info-c',
                                            'kex-strict-c-v00@openssh.com')
                       : clientOffer);
  const serverNames = (field === 'kex'
                       ? serverOffer.concat('kex-strict-s-v00@openssh.com')
                       : serverOffer);
  server.on('connection', mustCall((conn) => {
    conn.on('authentication', mustNotCall())
        .on('handshake', mustNotCall())
        .on('error', mismatch(category, clientNames));
  }));
  client.on('handshake', mustNotCall())
        .on('error', mismatch(category, serverNames));
}

// Public configuration uses the same list in both directions. Start with a
// successful handshake and change just the S->C proposal for the next one.
for (const [category, field, names] of [
  [ 'S->C cipher', 'cipher', [ 'aes256-ctr', 'aes192-ctr' ] ],
  [ 'S->C MAC', 'mac', [ 'hmac-sha2-512', 'hmac-sha1' ] ],
  [ 'S->C compression', 'compress', [ 'zlib@openssh.com', 'zlib' ] ],
]) {
  const algorithms = {
    cipher: [ 'aes128-ctr' ],
    hmac: [ 'hmac-sha2-256' ],
    compress: [ 'none' ],
  };
  const cs = {
    cipher: algorithms.cipher,
    mac: algorithms.hmac,
    compress: algorithms.compress,
    lang: [],
  };
  for (const initiator of ['client', 'server']) {
    let connection;
    const { client, server } = setup(`${initiator} rekey for ${category}`, {
      client: { username: 'test', algorithms },
      server: { hostKeys, algorithms },
      noClientError: true,
      noServerError: true,
      allReady() {
        const sender = (initiator === 'client' ? client : connection);
        const receiver = (initiator === 'client' ? connection : client);
        receiver.on('error', mismatch(category, names));
        // The receiver disconnects before it sends its own KEXINIT.
        sender.on('error', mustCall((err) => {
          assert.strictEqual(err.code, DISCONNECT_REASON.KEY_EXCHANGE_FAILED);
          assert.strictEqual(err.remoteAlgorithms, undefined);
        }));
        sender._protocol._offer = new KexInit({
          kex: [ 'ecdh-sha2-nistp256' ],
          serverHostKey: [ 'rsa-sha2-256' ],
          cs,
          sc: { ...cs, [field]: names },
        });
        sender._protocol.rekey();
      },
    });
    server.on('connection', mustCall((conn) => {
      connection = conn;
      conn.on('authentication', mustCall((ctx) => ctx.accept()));
    }));
  }
}
