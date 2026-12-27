import dotenv from 'dotenv';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { ConnectConfig } from 'ssh2';

dotenv.config();

export function getAzureSshConfig(): ConnectConfig {
  const host = process.env.AZURE_VM_HOST || '20.91.240.54';
  const port = Number(process.env.AZURE_VM_PORT || 2222);
  const username = process.env.AZURE_VM_USER || 'azureuser';
  const defaultDeployKey = path.join(os.homedir(), '.ssh', 'egx_azure_ed25519');
  const fallbackKey = path.join(os.homedir(), '.ssh', 'id_rsa');
  const keyPath = process.env.AZURE_SSH_KEY_PATH || (fs.existsSync(defaultDeployKey) ? defaultDeployKey : fallbackKey);

  const cfg: ConnectConfig = {
    host,
    port,
    username,
    readyTimeout: 30000,
    keepaliveInterval: 5000,
  };

  if (keyPath && fs.existsSync(keyPath)) {
    cfg.privateKey = fs.readFileSync(keyPath);
  } else if (process.env.AZURE_VM_PASSWORD) {
    cfg.password = process.env.AZURE_VM_PASSWORD;
    cfg.tryKeyboard = true;
  } else {
    throw new Error(
      `No Azure SSH credentials found. Provide AZURE_SSH_KEY_PATH (or ${defaultDeployKey}) or AZURE_VM_PASSWORD in .env.`
    );
  }

  return cfg;
}

export function getAzureSudoPrefix(): string {
  return process.env.AZURE_VM_PASSWORD ? `echo '${process.env.AZURE_VM_PASSWORD}' | sudo -S` : 'sudo -n';
}
