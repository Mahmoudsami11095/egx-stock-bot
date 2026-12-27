import os
import paramiko

host = os.environ.get("AZURE_VM_HOST", "20.91.240.54")
user = os.environ.get("AZURE_VM_USER", "azureuser")
port = int(os.environ.get("AZURE_VM_PORT", "2222"))
key_path = os.environ.get(
    "AZURE_SSH_KEY_PATH",
    os.path.expanduser("~/.ssh/egx_azure_ed25519"),
)

print(f"Connecting via OpenSSH key to {user}@{host}:{port}...")

ssh = paramiko.SSHClient()
ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())

try:
    ssh.connect(
        host,
        port=port,
        username=user,
        key_filename=key_path,
        timeout=60,
        banner_timeout=60,
        auth_timeout=60,
        look_for_keys=True,
        allow_agent=True,
    )
    print("SSH Connection established successfully!")

    cmd = "sudo -n /usr/local/sbin/egx-deploy.sh && pm2 restart egx-stock-bot && pm2 status"
    print("Executing remote deployment script on Azure VM...")
    stdin, stdout, stderr = ssh.exec_command(cmd, get_pty=True)

    for line in iter(stdout.readline, ""):
        print(line, end="")

    print("\nRemote deployment completed successfully!")
except Exception as e:
    print(f"SSH Error: {e}")
finally:
    ssh.close()
