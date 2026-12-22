'use strict';

const assert = require('assert');
const { spawnSync } = require('child_process');
const crypto = require('crypto');

const {
  BaseAgent, Client, utils: { generateKeyPair, generateKeyPairSync, parseKey },
} = require('..');
const { DEFAULT_SERVER_HOST_KEY, eddsaSupported } = require('../lib/protocol/constants.js');
const { mustCall, setup } = require('./common.js');

const types = ['ssh-mldsa44-ed25519', 'ssh-mldsa44-ed25519@openssh.com'];
const data = Buffer.from('SSH composite signature test');

// The fallback only supplies ML-DSA. Ed25519 remains mandatory.
const modulePath = JSON.stringify(require.resolve('../lib/protocol/mldsa44-ed25519.js'));
const noEd = spawnSync(process.execPath, ['-e', `
  const crypto = require('crypto');
  const sign = crypto.sign;
  crypto.sign = (algo, input, key) => {
    if (key.asymmetricKeyType === 'ed25519')
      throw new Error('Ed25519 unavailable');
    return sign(algo, input, key);
  };
  require('assert').strictEqual(require(${modulePath}).supported, false);
`], { encoding: 'utf8' });
assert.strictEqual(noEd.status, 0, noEd.stderr);
if (!eddsaSupported) {
  for (const type of types) {
    assert(!DEFAULT_SERVER_HOST_KEY.includes(type));
    assert.throws(() => generateKeyPairSync(type.slice(4)), /Unsupported key type/);
  }
  return;
}

// Exercise the fallback against the default backend, in both directions.
const composite = require('../lib/protocol/mldsa44-ed25519.js');
const seeds = crypto.randomBytes(64);
const raw = composite.derivePublic(seeds);
const signature = composite.signer(seeds)(data);
const restricted = spawnSync(process.execPath, ['-e', `
  const crypto = require('crypto');
  const verify = crypto.verify;
  crypto.verify = (algo, input, key, sig) =>
    verify(algo, input, key.context ? key.key : key, sig);
  const assert = require('assert');
  const impl = require(${modulePath});
  assert(require.cache[${JSON.stringify(require.resolve('@noble/post-quantum/ml-dsa'))}]);
  const [seeds, data, raw, sig] = JSON.parse(require('fs').readFileSync(0, 'utf8'))
    .map(value => Buffer.from(value));
  assert(impl.supported);
  assert.deepStrictEqual(impl.derivePublic(seeds), raw);
  assert(impl.verifier(raw)(data, sig));
  process.stdout.write(impl.signer(seeds)(data));
`], { input: JSON.stringify([seeds, data, raw, signature]) });
assert.strictEqual(restricted.status, 0, restricted.stderr.toString());
assert(composite.verifier(raw)(data, restricted.stdout));

for (const type of types) {
  assert(DEFAULT_SERVER_HOST_KEY.includes(type));
  const name = type.slice(4);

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

  const host = generateKeyPairSync(name);
  const certType = type === types[0] ? 'ssh-mldsa44-ed25519-cert'
                                    : 'ssh-mldsa44-ed25519-cert-v01@openssh.com';
  const cert = issueCertificate(certType, pub);
  const text = `${certType} ${cert.toString('base64')} test`;
  const identity = parseKey(text);
  assert.strictEqual(identity.type, certType);
  assert.deepStrictEqual(identity.getPublicSSH(), cert);
  assert(identity.equals(cert));
  assert.strictEqual(identity.verify(data, sig), true);
  assert(parseKey(cert.subarray(0, -1)) instanceof Error);
  assert(parseKey(issueCertificate(certType, pub, 2)) instanceof Error);
  assert.throws(() => new Client().connect({
    username: 'test', privateKey: host.private, certificate: cert,
  }), /does not match private key/);
  assert.throws(() => new Client().connect({
    username: 'test', privateKey: pair.private, certificate: text.replace(certType, type),
  }), /certificate type does not match/);

  // The agent receives the certificate identity, while the signature inside
  // USERAUTH_REQUEST must use the raw algorithm name.
  const agent = new BaseAgent();
  agent.getIdentities = mustCall(cb => cb(null, [cert]));
  agent.sign = mustCall((key, input, opts, cb) => {
    assert.deepStrictEqual(key.getPublicSSH(), cert);
    cb(null, priv.sign(input));
  });

  for (const auth of [
    { privateKey: pair.private },
    { privateKey: pair.private, certificate: text },
    { privateKey: pair.private, certificate: cert },
    { agent },
  ]) {
    const withCert = !!(auth.certificate || auth.agent);
    const { client, server } = setup(type, {
      client: { username: 'test', ...auth },
      server: { hostKeys: [host.private] },
    });
    client.on('handshake', mustCall(info => {
      assert.strictEqual(info.serverHostKey, type);
    }));
    server.on('connection', mustCall(conn => {
      let signed = false;
      conn.on('authentication', mustCall(ctx => {
        if (ctx.method === 'none')
          return ctx.reject();
        assert.strictEqual(ctx.method, 'publickey');
        assert.strictEqual(ctx.key.algo, withCert ? certType : type);
        assert.deepStrictEqual(ctx.key.data, withCert ? cert : blob);
        if (ctx.signature) {
          assert.strictEqual(pub.verify(ctx.blob, ctx.signature), true);
          signed = true;
        }
        ctx.accept();
      }, 3));
      conn.on('ready', mustCall(() => {
        assert(signed);
        conn.end();
      }));
    }));
  }
}

// Issue a test certificate even on systems without a matching ssh-keygen.
function issueCertificate(type, subject, kind = 1) {
  function string(input) {
    const bytes = Buffer.from(input);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(bytes.length, 0);
    return Buffer.concat([size, bytes]);
  }
  const ca = parseKey(generateKeyPairSync('ed25519').private);
  const body = Buffer.concat([
    string(type), string(crypto.randomBytes(32)),
    subject.getPublicSSH().subarray(4 + subject.type.length),
    Buffer.alloc(8), Buffer.from([0, 0, 0, kind]), // serial, user or host
    string('id'), string(string('test')),
    Buffer.alloc(8), Buffer.alloc(8, 0xff), // validity interval
    string(''), string(''), string(''), // critical options, extensions, reserved
    string(ca.getPublicSSH()),
  ]);
  const signature = Buffer.concat([string(ca.type), string(ca.sign(body))]);
  return Buffer.concat([body, string(signature)]);
}
