'use strict';

// OpenSSH's public-domain sntrup761, built by bin/build-sntrup761.sh.
// Authors: Daniel J. Bernstein, Chitchanok Chuengsatiansup, Tanja Lange
// and Christine van Vredendaal.
const { createHash, randomFillSync } = require('crypto');
const { readFileSync } = require('fs');
const { join } = require('path');

const publicKeyLen = 1158;
const privateKeyLen = 1763;
const ciphertextLen = 1039;
const secretLen = 32;

const moduleWasm = new WebAssembly.Module(
  readFileSync(join(__dirname, 'sntrup761.wasm'))
);

function withWorkspace(operation) {
  let memory;
  const { exports } = new WebAssembly.Instance(moduleWasm, {
    env: {
      randombytes(ptr, len) { randomFillSync(memory.subarray(ptr, ptr + len)); },
      crypto_hash_sha512(out, ptr, len) {
        createHash('sha512').update(memory.subarray(ptr, ptr + len))
                            .digest().copy(memory, out);
      },
    },
  });
  memory = Buffer.from(exports.memory.buffer);
  const pk = Number(exports.workspace.value);
  const sk = pk + publicKeyLen;
  const ct = sk + privateKeyLen;
  const ss = ct + ciphertextLen;
  try {
    return operation(exports, memory, pk, sk, ct, ss);
  } finally {
    // This instance is never reused. Also erase the C stack and intermediates.
    memory.fill(0);
  }
}

module.exports = {
  hashName: 'sha512',
  publicKeyLen,
  ciphertextLen,
  generateKeyPair() {
    return withWorkspace((wasm, mem, pk, sk) => {
      wasm.crypto_kem_sntrup761_keypair(pk, sk);
      return {
        publicKey: Buffer.from(mem.subarray(pk, pk + publicKeyLen)),
        privateKey: Buffer.from(mem.subarray(sk, sk + privateKeyLen)),
      };
    });
  },
  encapsulate(publicKey) {
    return withWorkspace((wasm, mem, pk, sk, ct, ss) => {
      publicKey.copy(mem, pk);
      wasm.crypto_kem_sntrup761_enc(ct, ss, pk);
      return {
        ciphertext: Buffer.from(mem.subarray(ct, ct + ciphertextLen)),
        sharedKey: Buffer.from(mem.subarray(ss, ss + secretLen)),
      };
    });
  },
  decapsulate(privateKey, ciphertext) {
    return withWorkspace((wasm, mem, pk, sk, ct, ss) => {
      privateKey.copy(mem, sk);
      ciphertext.copy(mem, ct);
      wasm.crypto_kem_sntrup761_dec(ss, ct, sk);
      return Buffer.from(mem.subarray(ss, ss + secretLen));
    });
  },
};
