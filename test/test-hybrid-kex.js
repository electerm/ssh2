'use strict';

const assert = require('assert');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { DEFAULT_KEX } = require('../lib/protocol/constants.js');
const { fixture, mustCall, setup } = require('./common.js');

const names = [
  'mlkem768x25519-sha256',
  'sntrup761x25519-sha512',
  'sntrup761x25519-sha512@openssh.com',
];
function canExchange(algorithm) {
  try {
    const pair = crypto.generateKeyPairSync(algorithm);
    if (algorithm === 'x25519')
      return crypto.diffieHellman(pair).length === 32;
    const { sharedKey, ciphertext } = crypto.encapsulate(pair.publicKey);
    return crypto.decapsulate(pair.privateKey, ciphertext).equals(sharedKey);
  } catch {
    return false;
  }
}
const available = [];
if (canExchange('x25519')) {
  if (canExchange('ml-kem-768')) available.push(names[0]);
  if (!crypto.getFips() && typeof WebAssembly !== 'undefined'
      && WebAssembly.validate(Buffer.from('0061736d01000000', 'hex'))) {
    available.push(...names.slice(1));
  }
}
assert.deepStrictEqual(DEFAULT_KEX.filter((name) => names.includes(name)), available);
assert.deepStrictEqual(DEFAULT_KEX.slice(0, available.length), available);

// Restricted runtimes can still load the library and offer classical KEX.
const restricted = spawnSync(process.execPath, ['-e', `
  require('crypto').encapsulate = undefined;
  global.WebAssembly = undefined;
  const { DEFAULT_KEX } = require(${JSON.stringify(require.resolve('../lib/protocol/constants.js'))});
  require('assert')(DEFAULT_KEX.includes('ecdh-sha2-nistp256'));
  require('assert')(!DEFAULT_KEX.some(name => /^(mlkem|sntrup)/.test(name)));
`], { encoding: 'utf8' });
assert.strictEqual(restricted.status, 0, restricted.stderr);

// A default client must negotiate each available hybrid, and fall back when
// the server offers only a classical exchange. Exercise rekey on each path.
for (const name of [...available, 'ecdh-sha2-nistp256']) {
  const { client, server } = setup(name, {
    client: { username: 'test' },
    server: {
      hostKeys: [fixture('ssh_host_rsa_key')],
      algorithms: { kex: [name] },
    },
  });
  client.on('handshake', mustCall((info) => assert.strictEqual(info.kex, name), 2));
  server.on('connection', mustCall((conn) => {
    conn.on('authentication', mustCall((ctx) => ctx.accept()));
    conn.on('ready', mustCall(() => {
      conn.rekey(mustCall((err) => {
        assert.ifError(err);
        conn.end();
      }));
    }));
  }));
}
