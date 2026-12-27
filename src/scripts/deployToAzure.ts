import { Client } from 'ssh2';
import { getAzureSshConfig } from './sshConfig';

const conn = new Client();

console.log('📡 Connecting via SSH to Azure VM (20.91.240.54:2222) to deploy latest code...');

conn.on('ready', () => {
  console.log('✅ SSH Connection established!');

  const commands = [
    'sudo -n /usr/local/sbin/egx-deploy.sh',
    'pm2 restart all --update-env',
    'pm2 save',
    'sleep 2',
    'pm2 list'
  ].join(' && echo "\n---COMMAND-SEPARATOR---\n" && ');

  conn.exec(commands, (err, stream) => {
    if (err) {
      console.error('❌ Execution error:', err);
      conn.end();
      return;
    }

    stream.on('close', (code: number) => {
      console.log(`\n🎉 Deployment finished with exit code ${code}!`);
      conn.end();
    }).on('data', (data: Buffer) => {
      process.stdout.write(data.toString());
    }).stderr.on('data', (data: Buffer) => {
      process.stderr.write(data.toString());
    });
  });
}).on('error', (err) => {
  console.error('❌ SSH Connection Error:', err.message);
}).connect(getAzureSshConfig());
