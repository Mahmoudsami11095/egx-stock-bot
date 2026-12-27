import { Client } from 'ssh2';
import { getAzureSshConfig, getAzureSudoPrefix } from './sshConfig';

const conn = new Client();

console.log('📡 Connecting via Port 2222 to Azure VM (20.91.240.54)...');

conn.on('ready', () => {
  console.log('✅ SSH Connection established successfully on Port 2222!');

  const commands = [
    `${getAzureSudoPrefix()} /usr/local/sbin/egx-deploy.sh`,
    'pm2 restart all --update-env',
    'pm2 save',
    'pm2 status'
  ].join(' && ');

  console.log('🚀 Executing remote deployment commands on Azure VM...');

  conn.exec(commands, (err, stream) => {
    if (err) {
      console.error('❌ Execution error:', err);
      conn.end();
      return;
    }

    stream.on('close', (code: number, signal: string) => {
      console.log(`\n🎉 Remote deployment finished successfully with exit code ${code}!`);
      conn.end();
    }).on('data', (data: Buffer) => {
      process.stdout.write(data.toString());
    }).stderr.on('data', (data: Buffer) => {
      process.stderr.write(data.toString());
    });
  });
}).on('error', (err) => {
  console.error('❌ SSH Connection Error:', err.message);
}).connect({ ...getAzureSshConfig(), readyTimeout: 60000 });
