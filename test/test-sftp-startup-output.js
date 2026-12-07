'use strict';

const assert = require('assert');
const { mustCall, setupSimple } = require('./common.js');

for (const beforeSubsystemReply of [false, true]) {
  const phase = beforeSubsystemReply ? 'before' : 'after';
  const { client, server } = setupSimple(false,
    `SFTP startup output ${phase} the subsystem reply`);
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
          if (!beforeSubsystemReply)
            acceptSFTP();

          // A non-interactive startup script writes to the subsystem's stdout.
          conn._protocol.channelData(id, Buffer.from('s'));
          conn._protocol.channelData(id, Buffer.from('tar'));
          if (beforeSubsystemReply)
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
        assert(err);
        assert.strictEqual(err.level, 'sftp-protocol');
        assert(/Packet length 1937006962 exceeds max length/.test(err.message),
               err.message);
        assert.strictEqual(sftp, undefined);
        shell.write(echo);
      }));
    }));
  }));
}
