# @electerm/ssh2

[English](README.md) | [中文](README_CN.md)

> A fork of [ssh2](https://github.com/mscdex/ssh2) — SSH2 client and server modules written in pure JavaScript for Node.js.

This library is designed for and used by **[electerm](https://github.com/electerm/electerm)**, an open-sourced terminal/ssh/sftp/ftp/telnet/serialport/RDP/VNC/Spice client for Linux, Mac, Windows, and Android.

## Installation

```bash
npm i @electerm/ssh2
```

## Additional Features

Built on top of the original `ssh2`, this fork adds the following features:

### Algorithm negotiation errors

A client or server connection that detects an algorithm mismatch emits an
`error` event with a `NegotiationError`. Its `remoteAlgorithms` array lists the
peer's names for the failed category and direction in wire order. Treat these
names as untrusted input. The error keeps the existing message, `level` of
`handshake` and `fatal` flag.

During rekeying the peer may disconnect before sending its proposal. In that
case the initiator receives the usual disconnect error without a peer list.

### Hybrid post-quantum key exchange

Clients and servers prefer `mlkem768x25519-sha256` when the runtime provides
native ML-KEM-768 and X25519. They also support `sntrup761x25519-sha512` and
`sntrup761x25519-sha512@openssh.com` using X25519 and a bundled WebAssembly
build of OpenSSH's SNTRUP761. Classical algorithms follow in the default offer.
Use `algorithms.kex` to override the preference order.

### ML-DSA-44 + Ed25519 signatures

On runtimes with Ed25519 support, clients and servers can
use composite OpenSSH keys for user authentication and host signatures.
`utils.parseKey()` preserves the wire name, including for agent identities.
Verification requires both signatures to pass. When native ML-DSA-44 context
support is missing (e.g. Node.js 16), SSH2 uses `@noble/post-quantum` for ML-DSA.

Use `utils.generateKeyPairSync('mldsa44-ed25519')` for OpenSSH 10.6 or later.
For the experimental OpenSSH 10.4/10.5 format, use
`'mldsa44-ed25519@openssh.com'` and enable the algorithm on the peer.
The async `utils.generateKeyPair()` accepts the same names. Use a key matching
the peer's format. Changing the public key's text label alone won't work.

### SM2 / SM3 / SM4 (Chinese National Crypto) Support

Full support for Chinese national cryptographic standards (GM/T), with no native compilation required (pure JavaScript):

| Algorithm | Type | Description |
|-----------|------|-------------|
| `sm2kep-sha3-sm3` | Key Exchange | SM2 ECDH key exchange with SM3 hash |
| `ssh-sm2` | Host Key / Signature | SM2 signature with SM3 hash |
| `sm4-ctr`, `sm4-cbc` | Cipher | SM4 block cipher |
| `hmac-sm3`, `hmac-sm3-etm@openssh.com` | MAC | HMAC with SM3 hash |

See [SM Guide](docs/SM_GUIDE.md) for details.

### SSH Certificate Login

Authenticate using SSH certificates via the new `certificate` connect option:

```javascript
client.connect({
  host: '127.0.0.1',
  username: 'admin',
  privateKey: fs.readFileSync('/path/to/key'),
  certificate: fs.readFileSync('/path/to/cert'),  // SSH certificate
});
```

For ML-DSA-44 + Ed25519 user certificates, pass the matching private key
and `-cert.pub` file as shown above. Both `ssh-mldsa44-ed25519-cert` and
`ssh-mldsa44-ed25519-cert-v01@openssh.com` work, including certificate
identities loaded into ssh-agent. On a server, `parseKey(cert).verify()`
checks the user's signature only. The application must separately check CA
trust, certificate signature, principals, validity and restrictions.

### Enhanced Keepalive

Both TCP-level (`SO_KEEPALIVE`) and SSH protocol-level keepalives to reliably detect and clean up dead connections.

### SFTP upload sizing

In the `client.sftp()` callback, call `sftp.getMaxWriteLength(handle)` with the
`Buffer` returned by `sftp.open()`. It returns the maximum data bytes for a
single WRITE on that handle, accounting for the server's packet and write
limits and the packet framing. It returns `undefined` when the server did
not report a positive write limit through `limits@openssh.com`, or `0` if
the handle leaves no room for data. Callers can choose a smaller chunk.

### SFTP Non-UTF8 Encoding Support

Added an `encode` option to handle SFTP file names and shell output in non-UTF8 encodings (e.g. GBK):

```javascript
client.connect({
  // ...
  encode: 'gbk',
});
```

### Other Improvements & Fixes

- Support for `EXT_INFO` messages
- Fix zlib errors crashing the session
- Fix large text in SFTP headers breaking the connection
- Force RSA key support even when the server does not agree
- No native build required — replaces `optionalDependencies` with regular `dependencies`

## electerm Related Projects

| Project | Description |
|---------|-------------|
| [electerm](https://github.com/electerm/electerm) | Desktop app (Linux, Mac, Windows) |
| [electerm-web](https://github.com/electerm/electerm-web) | Browser-based version (including mobile) |
| [electerm-web-docker](https://github.com/electerm/electerm-web-docker) | Docker image for electerm-web |
| [electerm online](https://cloud.electerm.org) | Public free online app |
| [electerm demo](https://demo.electerm.org) | Online demo |
| [electerm-locales](https://github.com/electerm/electerm-locales) | Multi-language support |
| [electerm AI](https://ai.electerm.org) | Free AI for electerm users |
| [electerm-android](https://github.com/electerm/electerm-android) | Android app |

## License

MIT
