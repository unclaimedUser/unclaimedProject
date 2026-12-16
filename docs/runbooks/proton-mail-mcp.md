# Proton Mail MCP runbook

Operational guide for `apps/proton-mail-mcp` (v1.0 VPS bootstrap, Bridge auth, Cloudflare Tunnel, Chatbox connection, smoke testing, and recovery).

## 1. Provision VPS (owner, one-time)

- **Recommended specs:** Ubuntu 24.04 LTS (`amd64` or `arm64`), 2+ GB RAM (the bootstrap script auto-adds a 2 GB swapfile if RAM < 3 GB).
- **Cost-effective EU options (Dec 2026):**
  - **OVHcloud `VPS-1`** (2 vCPU / 4 GB RAM, ~€4–5/mo).
  - **netcup `VPS Lite 1 G12.5s`** (2 vCPU / 4 GB RAM, ~€4.92/mo) or **`VPS nano G11.5s`** (2 vCPU / 2 GB RAM, ~€3.10/mo).
  - **Hetzner** only if Cost-Optimized `CX23`/`CAX11` (~€6/mo) is back in stock; avoid `CPX22` (~€20/mo) unless needed.
- **Note:** **IPv6-only VPS works too** (saves ~€0.50–1/mo on some providers) because `cloudflared` connects outbound and only `127.0.0.1` is used locally — just ensure GitHub/apt outbound connectivity works (or keep standard IPv4+IPv6 for simplicity).
- Add your SSH key so you can connect from iPhone (e.g. Termius).

## 2. Bootstrap software (automated)

Run as `root` on the fresh Ubuntu 24.04 server:

```bash
curl -fsSL https://raw.githubusercontent.com/unclaimedUser/unclaimedProject/main/apps/proton-mail-mcp/deploy/bootstrap-vps.sh | sudo bash
```

This auto-detects `amd64`/`arm64`, adds swap on ≤2 GB boxes, installs Node.js 22, `cloudflared`, `pass`/GPG, compiles headless `proton-bridge` (`make build-nogui`), builds `apps/proton-mail-mcp`, generates `/home/proton/app/apps/proton-mail-mcp/.env` with a fresh `MCP_AUTH_TOKEN`, and installs the `systemd` units.

## 3. Authenticate Proton Mail Bridge (owner, one-time)

```bash
sudo -u proton proton-bridge --cli
```

Inside the Bridge prompt:

1. `login` → enter Proton address, password, and 2FA code.
2. `info` → copy the **IMAP username** and **Bridge-generated password** (not your Proton login password).
3. `exit`

Wait a few minutes for initial mailbox sync if your mailbox is large.

## 4. Configure `.env` and start services

Edit `/home/proton/app/apps/proton-mail-mcp/.env`:
- Set `IMAP_USER` and `IMAP_PASS` from `info`.
- Copy `MCP_AUTH_TOKEN` (you'll paste this into Chatbox).

Start and verify:

```bash
sudo systemctl start proton-bridge proton-mail-mcp
sudo systemctl status proton-bridge proton-mail-mcp
curl -s http://127.0.0.1:3000/health
```

## 5. Expose via Cloudflare Tunnel

```bash
cloudflared tunnel login
cloudflared tunnel create proton-mail-mcp
cloudflared tunnel route dns proton-mail-mcp mail-mcp.<your-domain>
```

Create `/etc/cloudflared/config.yml`:

```yaml
tunnel: <tunnel-id>
credentials-file: /root/.cloudflared/<tunnel-id>.json

ingress:
  - hostname: mail-mcp.<your-domain>
    service: http://127.0.0.1:3000
  - service: http_status:404
```

Enable the tunnel service:

```bash
sudo cloudflared service install
sudo systemctl enable --now cloudflared
```

> **DNS rule:** Never modify existing MX, SPF, DKIM, DMARC, or Proton verification TXT records.

## 6. Smoke test & connect Chatbox

Run the v1.0 smoke test against your public tunnel URL:

```bash
bash /home/proton/app/apps/proton-mail-mcp/deploy/smoke-test.sh https://mail-mcp.<your-domain> <MCP_AUTH_TOKEN>
```

Add an HTTP/Streamable-HTTP MCP server in Chatbox:
- **URL:** `https://mail-mcp.<your-domain>/mcp`
- **Header:** `Authorization: Bearer <MCP_AUTH_TOKEN>`

## 7. Updating & troubleshooting

Update MCP server from `main`:

```bash
sudo -u proton git -C /home/proton/app pull --ff-only
sudo -u proton bash -lc 'cd /home/proton/app/apps/proton-mail-mcp && npm install && npm run build'
sudo systemctl restart proton-mail-mcp
```

Logs:
- Bridge: `/var/log/proton-bridge/activity.log` and `error.log`
- MCP server: `sudo journalctl -u proton-mail-mcp -f`
- Tunnel: `sudo journalctl -u cloudflared -f`
