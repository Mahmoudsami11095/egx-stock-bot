@echo off
ssh -i "%USERPROFILE%\.ssh\egx_azure_ed25519" -p 2222 -o BatchMode=yes azureuser@20.91.240.54 "sudo -n /usr/local/sbin/egx-deploy.sh && pm2 restart all --update-env && pm2 save"
