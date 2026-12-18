'use strict';

const assert = require('assert');
const { spawnSync } = require('child_process');
const crypto = require('crypto');

const { utils: { generateKeyPair, generateKeyPairSync, parseKey } } = require('..');
const { DEFAULT_SERVER_HOST_KEY } = require('../lib/protocol/constants.js');
const { mustCall, setup } = require('./common.js');

const types = ['ssh-mldsa44-ed25519', 'ssh-mldsa44-ed25519@openssh.com'];
const data = Buffer.from('SSH composite signature test');

// Check support independently, including runtimes that ignore context.
function available() {
  try {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ml-dsa-44');
    const sig = crypto.sign(null, data, { key: privateKey, context: data });
    return !crypto.verify(null, data, publicKey, sig);
  } catch {
    return false;
  }
}

const restricted = spawnSync(process.execPath, ['-e', `
  const crypto = require('crypto');
  const verify = crypto.verify;
  crypto.verify = (algo, input, key, sig) =>
    verify(algo, input, key.context ? key.key : key, sig);
  const { DEFAULT_SERVER_HOST_KEY } = require(${JSON.stringify(require.resolve('../lib/protocol/constants.js'))});
  require('assert')(!DEFAULT_SERVER_HOST_KEY.some(name => name.includes('mldsa')));
`], { encoding: 'utf8' });
assert.strictEqual(restricted.status, 0, restricted.stderr);

const supported = available();
for (const type of types) {
  assert.strictEqual(DEFAULT_SERVER_HOST_KEY.includes(type), supported);
  const name = type.slice(4);
  if (!supported) {
    assert.throws(() => generateKeyPairSync(name), /Unsupported key type/);
    continue;
  }

  const pair = generateKeyPairSync(name, { comment: 'test user' });
  const priv = parseKey(pair.private);
  const pub = parseKey(pair.public);
  const blob = Buffer.from(pair.public.split(' ')[1], 'base64');
  const sig = priv.sign(data);
  assert.strictEqual(sig.length, 2484);
  assert(priv.isPrivateKey());
  assert(!pub.isPrivateKey());
  assert(pub.sign(data) instanceof Error);
  assert.strictEqual(pub.comment, 'test user');
  assert.strictEqual(priv.comment, pub.comment);
  assert(pub.equals(blob));
  for (const key of [priv, pub, parseKey(blob)]) {
    assert.strictEqual(key.type, type);
    assert.deepStrictEqual(key.getPublicSSH(), blob);
    assert.strictEqual(key.verify(data, sig), true);
    assert.strictEqual(key.verify(Buffer.alloc(0), sig), false);
    for (const offset of [0, 2420]) {
      const corrupt = Buffer.from(sig);
      corrupt[offset] ^= 1;
      assert.strictEqual(key.verify(data, corrupt), false);
    }
    assert.strictEqual(key.verify(data, sig.subarray(1)), false);
    assert.strictEqual(key.verify(data, Buffer.concat([sig, data])), false);
  }

  assert(parseKey(blob.subarray(0, -1)) instanceof Error);
  assert(parseKey(Buffer.concat([blob, data])) instanceof Error);
  const other = types.find(t => t !== type);
  assert(parseKey(pair.public.replace(type, other)) instanceof Error);

  // A private key must match both copies of its public key.
  const decoded = Buffer.from(pair.private.split('\n').slice(1, -2).join(''), 'base64');
  for (const offset of [decoded.indexOf(blob), decoded.lastIndexOf(blob)]) {
    const altered = Buffer.from(decoded);
    altered[offset + blob.length - 1] ^= 1;
    assert(parseKey('-----BEGIN OPENSSH PRIVATE KEY-----\n'
                    + altered.toString('base64')
                    + '\n-----END OPENSSH PRIVATE KEY-----') instanceof Error);
  }

  generateKeyPair(type, {
    passphrase: 'secret', cipher: 'aes256-ctr', rounds: 1,
  }, mustCall((err, keys) => {
    assert.ifError(err);
    assert(parseKey(keys.private, 'wrong') instanceof Error);
    const key = parseKey(keys.private, 'secret');
    assert.strictEqual(key.type, type);
    assert.strictEqual(parseKey(keys.public).verify(data, key.sign(data)), true);
  }));

  const { client, server } = setup(type, {
    client: { username: 'test', privateKey: pair.private },
    server: { hostKeys: [generateKeyPairSync(name).private] },
  });
  client.on('handshake', mustCall(info => {
    assert.strictEqual(info.serverHostKey, type);
  }));
  server.on('connection', mustCall(conn => {
    conn.on('authentication', mustCall(ctx => {
      if (ctx.method === 'none')
        return ctx.reject();
      assert.strictEqual(ctx.method, 'publickey');
      assert.strictEqual(ctx.key.algo, type);
      assert.deepStrictEqual(ctx.key.data, blob);
      if (ctx.signature)
        assert.strictEqual(pub.verify(ctx.blob, ctx.signature), true);
      ctx.accept();
    }, 3));
    conn.on('ready', mustCall(() => conn.end()));
  }));
}
