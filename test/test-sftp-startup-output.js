'use strict';

const assert = require('assert');
const { mustCall, setupSimple } = require('./common.js');

for (const scenario of ['after reply', 'before reply', 'after ready',
                        'malformed directory reply', 'EOF and close', 'EOF and exit',
                        'refused']) {
  const { client, server } = setupSimple(false, `SFTP channel failure: ${scenario}`);
  const echo = 'shell still connected';
  const hasExitStatus = scenario === 'EOF and exit';
  const eof = scenario === 'EOF and close' || hasExitStatus;
  const malformedDirectory = scenario === 'malformed directory reply';
  const opened = scenario === 'after ready' || malformedDirectory;

  server.on('connection', mustCall((conn) => {
    conn.on('ready', mustCall(() => {
      conn.on('session', mustCall((accept) => {
        const session = accept();
        session.on('shell', (acceptShell) => {
          const shell = acceptShell();
          shell.on('data', mustCall((data) => {
            if (scenario === 'refused')
              assert.strictEqual(conn._chanMgr._count, 1);
            shell.write(data);
          }));
        });
        session.on('sftp', (acceptSFTP, rejectSFTP) => {
          if (scenario === 'refused')
            return rejectSFTP();
          const id = session._chanInfo.outgoing.id;
          if (eof) {
            const sftp = acceptSFTP();
            conn._protocol.channelEOF(id);
            if (hasExitStatus) {
              setTimeout(() => {
                conn._protocol.exitStatus(id, 7);
                sftp.end();
              }, 30);
            } else {
              sftp.end();
            }
            return;
          }
          if (malformedDirectory) {
            const sftp = acceptSFTP();
            sftp.on('OPENDIR', mustCall((reqID) => {
              sftp.handle(reqID, Buffer.from('dir'));
            }));
            sftp.on('READDIR', mustCall((reqID) => {
              const reply = Buffer.alloc(9);
              reply.writeUInt32BE(5);
              reply[4] = 104; // NAME without its entry count
              reply.writeUInt32BE(reqID, 5);
              conn._protocol.channelData(id, reply);
            }));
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
        if (scenario === 'refused')
          assert.strictEqual(client._chanMgr._count, 1);
        client.end();
      }));
      client.sftp(mustCall((err, sftp) => {
        if (opened) {
          assert.ifError(err);
          let pending = 2;
          function done() {
            if (--pending === 0)
              shell.write(echo);
          }
          // The channel must finish closing while the SSH shell is still open.
          sftp.once('close', mustCall(done));
          // The SFTP object has no error listener. Its callback still settles.
          sftp.readdir('/', mustCall((err) => {
            assert(err);
            assert.strictEqual(err.level, 'sftp-protocol');
            if (malformedDirectory)
              assert.strictEqual(err.message, 'Malformed NAME packet');
            done();
          }));
          return;
        }
        assert(err);
        assert.strictEqual(sftp, undefined);
        if (scenario === 'refused') {
          assert.strictEqual(err.message, 'Unable to start subsystem: sftp');
        } else if (hasExitStatus) {
          assert.strictEqual(err.code, 7);
        } else if (eof) {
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
