'use strict';

const assert = require('assert');
const { mustCall, setupSimple } = require('./common.js');

for (const scenario of ['after reply', 'before reply', 'after ready', 'EOF']) {
  const { client, server } = setupSimple(false, `SFTP channel failure: ${scenario}`);
  const echo = 'shell still connected';

  server.on('connection', mustCall((conn) => {
    conn.on('ready', mustCall(() => {
      conn.on('session', mustCall((accept) => {
        const session = accept();
        session.on('shell', (acceptShell) => {
          const shell = acceptShell();
          shell.on('data', mustCall((data) => shell.write(data)));
        });
        session.on('sftp', (acceptSFTP) => {
          const id = session._chanInfo.outgoing.id;
          if (scenario === 'EOF') {
            acceptSFTP();
            conn._protocol.channelEOF(id);
            return;
          }
          if (scenario === 'after ready') {
            acceptSFTP().on('OPENDIR', mustCall(() => {
              conn._protocol.channelData(id, Buffer.from('starting sftp  \n'));
            }));
            return;
          }

          // A non-interactive startup script writes to the subsystem's stdout.
          if (scenario === 'after reply')
            acceptSFTP();
          conn._protocol.channelData(id, Buffer.from('s'));
          conn._protocol.channelData(id, Buffer.from('tar'));
          if (scenario === 'before reply')
            acceptSFTP();
          conn._protocol.channelData(id, Buffer.from('ting sftp  \n'));
        });
      }, 2));
    }));
  }));

  client.on('ready', mustCall(() => {
    client.shell(false, mustCall((err, shell) => {
      assert.ifError(err);
      shell.once('data', mustCall((data) => {
        assert.strictEqual(data.toString(), echo);
        client.end();
      }));
      client.sftp(mustCall((err, sftp) => {
        if (scenario === 'after ready') {
          assert.ifError(err);
          // The SFTP object has no error listener. Its callback still settles.
          sftp.readdir('/', mustCall((err) => {
            assert(err);
            shell.write(echo);
          }));
          return;
        }
        assert(err);
        assert.strictEqual(sftp, undefined);
        if (scenario === 'EOF') {
          assert.strictEqual(err.message, 'Received unexpected SFTP session termination');
        } else {
          assert.strictEqual(err.level, 'sftp-protocol');
          assert(/Packet length 1937006962 exceeds max length/.test(err.message),
                 err.message);
        }
        shell.write(echo);
      }));
    }));
  }));
}
