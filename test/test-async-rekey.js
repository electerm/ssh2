'use strict';

const assert = require('assert');
const { fixture, mustCall, setup } = require('./common.js');

for (const compress of ['none', 'zlib@openssh.com']) {
  const algorithms = { compress: [compress] };
  let channel;
  let finishVerification;
  const { client, server } = setup(`Write during async rekey (${compress})`, {
    client: {
      username: 'test',
      algorithms,
      hostVerifier: mustCall((key, verify) => {
        if (!channel)
          return true;
        finishVerification = verify;
      }, 2),
      debug(msg) {
        if (msg !== 'Inbound: NEWKEYS' || !finishVerification)
          return;
        // Let the inbound key switch finish, then simulate the next SFTP
        // request while the outbound switch still awaits host verification.
        process.nextTick(() => {
          const before = client._sock.bytesWritten;
          channel.write('request');
          assert.strictEqual(client._sock.bytesWritten, before);
          finishVerification(true);
        });
      },
    },
    server: { hostKeys: [fixture('ssh_host_rsa_key')], algorithms },
  });

  server.on('connection', mustCall((conn) => {
    conn.on('authentication', mustCall((ctx) => ctx.accept()));
    conn.on('session', mustCall((accept) => {
      accept().on('exec', mustCall((accept) => {
        const stream = accept();
        stream.once('data', mustCall(() => {
          stream.on('data', mustCall((data) => {
            assert.strictEqual(data.toString(), 'request');
            client.end();
          }));
          conn.rekey(mustCall((err) => assert.ifError(err)));
        }));
      }));
    }));
  }));

  client.on('ready', mustCall(() => {
    client.exec('test', mustCall((err, stream) => {
      assert.ifError(err);
      channel = stream;
      channel.write('start');
    }));
  }));
}
