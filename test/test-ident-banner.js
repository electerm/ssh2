'use strict';

// Some hardened SSH servers strip the software version from the
// identification string, sending e.g. "SSH-2.0- \r\n" (empty software
// version). OpenSSH tolerates such banners, so make sure we do as well.

const assert = require('assert');
const Protocol = require('../lib/protocol/Protocol.js');

function parseIdent(banner) {
  let header;
  const proto = new Protocol({
    onWrite() {},
    onError(err) { throw err; },
    onHeader(parsed) { header = parsed; },
  });
  const raw = Buffer.from(banner);
  proto.parse(raw, 0, raw.length);
  return header;
}

{
  const header = parseIdent('SSH-2.0-ssh2js1.0.0\r\n');
  assert.strictEqual(header.versions.protocol, '2.0');
  assert.strictEqual(header.versions.software, 'ssh2js1.0.0');
}

{
  const header = parseIdent('SSH-2.0- \r\n');
  assert.strictEqual(header.versions.protocol, '2.0');
  assert.strictEqual(header.versions.software, '');
}

assert.throws(() => parseIdent('SSH-3.0-test\r\n'), {
  message: 'Invalid identification string',
});

console.log('test-ident-banner: OK');
