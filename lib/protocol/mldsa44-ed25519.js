'use strict';

const {
  createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify,
} = require('crypto');

const names = ['ssh-mldsa44-ed25519', 'ssh-mldsa44-ed25519@openssh.com'];
// Certificate identities retain their own name, but sign with the underlying
// algorithm. OpenSSH 10.6 changed both names.
const certificates = new Map([
  ['ssh-mldsa44-ed25519-cert', names[0]],
  ['ssh-mldsa44-ed25519-cert-v01@openssh.com', names[1]],
]);

function certificateType(type) {
  for (const [cert, name] of certificates) {
    if (type === name)
      return cert;
  }
}

const label = Buffer.from('COMPSIG-MLDSA44-Ed25519-SHA512');
const prefix = Buffer.concat([
  Buffer.from('CompositeAlgorithmSignatures2025'),
  label,
  Buffer.from([0]), // SSH uses an empty composite context
]);

// Fixed DER headers for the seed-only PKCS#8 and SPKI encodings. OpenSSH
// concatenates the raw ML-DSA-44 and Ed25519 values in that order.
const mlPrivate = Buffer.from('3034020100300b060960864801650304031104228020', 'hex');
const edPrivate = Buffer.from('302e020100300506032b657004220420', 'hex');
const mlPublic = Buffer.from('30820532300b06096086480165030403110382052100', 'hex');
const edPublic = Buffer.from('302a300506032b6570032100', 'hex');

// id-MLDSA44-Ed25519-SHA512 (1.3.6.1.5.5.7.6.39) for the PEM accessors.
const pkcs8 = Buffer.from('3051020100300a06082b060105050706270440', 'hex');
const spki = Buffer.from('30820551300a06082b060105050706270382054100', 'hex');

function privateKey(header, seed) {
  return createPrivateKey({
    key: Buffer.concat([header, seed]), type: 'pkcs8', format: 'der',
  });
}

function publicKey(header, raw) {
  return createPublicKey({
    key: Buffer.concat([header, raw]), type: 'spki', format: 'der',
  });
}

// Select the backend once. Never retry a failed signature with another backend.
let fallback;
function mlKey(seeds) {
  const seed = seeds.subarray(0, 32);
  return fallback ? fallback.keygen(new Uint8Array(seed))
                  : privateKey(mlPrivate, seed);
}

function derivePublic(seeds) {
  const ml = mlKey(seeds);
  const ed = privateKey(edPrivate, seeds.subarray(32));
  const opts = { type: 'spki', format: 'der' };
  return Buffer.concat([
    fallback ? ml.publicKey : createPublicKey(ml).export(opts).subarray(mlPublic.length),
    createPublicKey(ed).export(opts).subarray(edPublic.length),
  ]);
}

// draft-ietf-sshm-composite-sigs. Both components sign M', and ML-DSA
// additionally uses the algorithm label as its FIPS 204 context.
function message(data) {
  return Buffer.concat([prefix, createHash('sha512').update(data).digest()]);
}

function signer(seeds) {
  const ml = mlKey(seeds);
  const ed = privateKey(edPrivate, seeds.subarray(32));
  return function signComposite(data) {
    try {
      const input = message(data);
      return Buffer.concat([
        fallback
          ? fallback.sign(ml.secretKey, input, label, randomBytes(32))
          : sign(null, input, { key: ml, context: label }),
        sign(null, input, ed),
      ]);
    } catch (err) {
      return err;
    }
  };
}

function verifier(raw) {
  const bytes = raw.subarray(0, 1312);
  const ml = fallback ? new Uint8Array(bytes) : publicKey(mlPublic, bytes);
  const ed = publicKey(edPublic, raw.subarray(1312));
  return function verifyComposite(data, signature) {
    if (!Buffer.isBuffer(signature) || signature.length !== 2420 + 64)
      return false;
    try {
      const input = message(data);
      const sig = signature.subarray(0, 2420);
      const valid = fallback
        ? fallback.verify(ml, input, new Uint8Array(sig), label)
        : verify(null, input, { key: ml, context: label }, sig);
      return valid && verify(null, input, ed, signature.subarray(2420));
    } catch {
      return false;
    }
  };
}

// Older runtimes may ignore the context option. A self round-trip alone
// would advertise signatures that OpenSSH cannot verify.
function selfTest() {
  try {
    const seeds = randomBytes(64);
    const raw = derivePublic(seeds);
    const sig = signer(seeds)(label);
    if (!verifier(raw)(label, sig))
      return false;
    const pub = raw.subarray(0, 1312);
    const part = sig.subarray(0, 2420);
    return fallback
      ? !fallback.verify(new Uint8Array(pub), message(label), new Uint8Array(part))
      : !verify(null, message(label), publicKey(mlPublic, pub), part);
  } catch {
    return false;
  }
}

const supported = (() => {
  if (selfTest())
    return true;
  try {
    fallback = require('@noble/post-quantum/ml-dsa').ml_dsa44;
    return selfTest();
  } catch {
    return false;
  }
})();

function sshString(value) {
  const size = Buffer.allocUnsafe(4);
  size.writeUInt32BE(value.length, 0);
  return Buffer.concat([size, value]);
}

function publicBlob(type, raw) {
  return Buffer.concat([sshString(Buffer.from(type)), sshString(raw)]);
}

function generate(sshName, seeds) {
  const pub = publicBlob(sshName, derivePublic(seeds));
  return { sshName, pub, priv: Buffer.concat([pub, sshString(seeds)]) };
}

module.exports = {
  names, certificates, certificateType, supported, derivePublic, generate,
  publicBlob, signer, verifier,
  pkcs8, spki,
};
