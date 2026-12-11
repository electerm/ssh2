'use strict';

const crypto = require('crypto');

// SubjectPublicKeyInfo for id-alg-ml-kem-768 (NIST CSOR). Node's KEM
// functions use KeyObjects, whereas SSH sends the 1184 raw public key bytes.
const MLKEM_SPKI = Buffer.from('308204b2300b0609608648016503040402038204a100',
                               'hex');
const mlkem768 = {
  hashName: 'sha256',
  publicKeyLen: 1184,
  ciphertextLen: 1088,
  generateKeyPair() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ml-kem-768');
    const der = publicKey.export({ type: 'spki', format: 'der' });
    return { publicKey: der.subarray(MLKEM_SPKI.length), privateKey };
  },
  encapsulate(rawKey) {
    const publicKey = crypto.createPublicKey({
      key: Buffer.concat([MLKEM_SPKI, rawKey]), type: 'spki', format: 'der',
    });
    return crypto.encapsulate(publicKey);
  },
  decapsulate(privateKey, ciphertext) {
    return crypto.decapsulate(privateKey, ciphertext);
  },
};

// A runtime can expose the crypto APIs without supporting the key type.
const hybridKex = new Map();
try {
  const x = crypto.generateKeyPairSync('x25519');
  crypto.diffieHellman(x);
  if (typeof crypto.encapsulate === 'function') {
    try {
      const { publicKey, privateKey } = mlkem768.generateKeyPair();
      const { ciphertext, sharedKey } = mlkem768.encapsulate(publicKey);
      if (mlkem768.decapsulate(privateKey, ciphertext).equals(sharedKey))
        hybridKex.set('mlkem768x25519-sha256', mlkem768);
    } catch {}
  }
  if (!crypto.getFips()) {
    const sntrup761 = require('./sntrup761.js');
    hybridKex.set('sntrup761x25519-sha512', sntrup761);
    hybridKex.set('sntrup761x25519-sha512@openssh.com', sntrup761);
  }
} catch {}

module.exports = hybridKex;
