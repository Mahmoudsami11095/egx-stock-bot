import { Client } from 'ssh2';
import { getAzureSshConfig } from './sshConfig';

const conn = new Client();

conn.on('ready', () => {
  conn.exec('free -h && echo "--- PM2 STATUS ---" && pm2 list', (err, stream) => {
    if (err) {
      console.error('Execution error:', err);
      conn.end();
      return;
    }

    stream.on('close', () => {
      conn.end();
    }).on('data', (data: Buffer) => {
      process.stdout.write(data.toString());
    });
  });
}).connect(getAzureSshConfig());
