#!/usr/bin/env bash
set -euo pipefail

# Bootstrap script for Ubuntu 24.04 LTS on any standard x86_64 (amd64) or ARM64 (aarch64) VPS
# (2 GB+ RAM recommended; auto-provisions a 2 GB swapfile if RAM < 3 GB so Go + Bridge compile cleanly).
# Installs: Node.js 22, headless Proton Mail Bridge (built with -nogui so no Qt/X11 needed),
# cloudflared, proton-mail-mcp, and systemd units.
#
# Usage (as root on a fresh VPS):
#   curl -fsSL https://raw.githubusercontent.com/unclaimedUser/unclaimedProject/main/apps/proton-mail-mcp/deploy/bootstrap-vps.sh | sudo bash
#
# After this script finishes, run the one-time Bridge login:
#   sudo -u proton proton-bridge --cli
#   > login
#   > info   # copy the Bridge IMAP password into /home/proton/app/apps/proton-mail-mcp/.env

PROTON_USER="proton"
APP_REPO="https://github.com/unclaimedUser/unclaimedProject.git"
APP_DIR="/home/${PROTON_USER}/app"
MCP_DIR="${APP_DIR}/apps/proton-mail-mcp"
DATA_DIR="/home/${PROTON_USER}/data"

# Map uname architecture to Go and Debian/cloudflared release naming (supports amd64 and arm64).
UNAME_ARCH=$(uname -m)
case "${UNAME_ARCH}" in
  x86_64|amd64)
    GO_ARCH="amd64"
    DEB_ARCH="amd64"
    ;;
  aarch64|arm64)
    GO_ARCH="arm64"
    DEB_ARCH="arm64"
    ;;
  *)
    echo "Unsupported CPU architecture: ${UNAME_ARCH} (expected x86_64 or aarch64)" >&2
    exit 1
    ;;
esac

echo "==> [0/7] Architecture: ${DEB_ARCH} — checking memory & swap"
TOTAL_MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
if [ "${TOTAL_MEM_MB}" -lt 3072 ] && ! swapon --show | grep -q '/swapfile'; then
  echo "Detected ${TOTAL_MEM_MB} MB RAM (< 3 GB); creating 2 GB swapfile for safe Bridge compilation..."
  fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  if ! grep -q '^/swapfile ' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
fi

echo "==> [1/7] System packages & Go toolchain prerequisites"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get upgrade -y
apt-get install -y \
  curl git gnupg2 pass jq ca-certificates build-essential \
  libfido2-dev libcbor-dev libssl-dev pkg-config

echo "==> [2/7] Node.js 22 LTS"
if ! command -v node >/dev/null 2>&1 || ! node -v | grep -qE '^v22\.'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

echo "==> [3/7] cloudflared (${DEB_ARCH})"
if ! command -v cloudflared >/dev/null 2>&1; then
  curl -fsSL -o /tmp/cloudflared.deb \
    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${DEB_ARCH}.deb"
  dpkg -i /tmp/cloudflared.deb
  rm -f /tmp/cloudflared.deb
fi

echo "==> [4/7] System user '${PROTON_USER}' & GPG/pass keystore"
if ! id "${PROTON_USER}" >/dev/null 2>&1; then
  useradd -m -s /bin/bash "${PROTON_USER}"
fi
mkdir -p "${DATA_DIR}" /var/log/proton-bridge
chown -R "${PROTON_USER}:${PROTON_USER}" "/home/${PROTON_USER}" /var/log/proton-bridge

if ! sudo -u "${PROTON_USER}" pass ls >/dev/null 2>&1; then
  sudo -u "${PROTON_USER}" gpg --batch --passphrase '' --quick-gen-key "ProtonMail Bridge" default default never
  sudo -u "${PROTON_USER}" pass init "ProtonMail Bridge"
fi

echo "==> [5/7] Build headless Proton Mail Bridge (nogui, ${GO_ARCH})"
if ! command -v proton-bridge >/dev/null 2>&1; then
  # Proton Bridge go.mod requires Go >= 1.26.1 (with GOTOOLCHAIN=auto fallback if needed)
  GO_VER="1.26.12"
  if [ ! -x /usr/local/go/bin/go ] || ! /usr/local/go/bin/go version | grep -q "go1\.2[67]"; then
    curl -fsSL -o "/tmp/go${GO_VER}.linux-${GO_ARCH}.tar.gz" \
      "https://go.dev/dl/go${GO_VER}.linux-${GO_ARCH}.tar.gz"
    rm -rf /usr/local/go
    tar -C /usr/local -xzf "/tmp/go${GO_VER}.linux-${GO_ARCH}.tar.gz"
    rm -f "/tmp/go${GO_VER}.linux-${GO_ARCH}.tar.gz"
  fi
  export PATH="/usr/local/go/bin:${PATH}"

  rm -rf /tmp/proton-bridge
  git clone --depth 1 https://github.com/ProtonMail/proton-bridge.git /tmp/proton-bridge
  (
    cd /tmp/proton-bridge
    # Fetch latest stable tag if available
    git fetch --tags --depth 1 || true
    LATEST_TAG=$(git tag --sort=-v:refname | head -n 1 || true)
    if [ -n "${LATEST_TAG}" ]; then
      git checkout "${LATEST_TAG}"
    fi
    make build-nogui
    # `make build-nogui` outputs the daemon as `bridge` (and launcher as `proton-bridge`)
    install -m 0755 bridge /usr/local/bin/proton-bridge
  )
  rm -rf /tmp/proton-bridge
fi

echo "==> [6/7] Clone & build proton-mail-mcp"
if [ ! -d "${APP_DIR}/.git" ]; then
  sudo -u "${PROTON_USER}" git clone "${APP_REPO}" "${APP_DIR}"
else
  sudo -u "${PROTON_USER}" git -C "${APP_DIR}" pull --ff-only
fi

sudo -u "${PROTON_USER}" bash -lc "cd '${MCP_DIR}' && npm install && npm run build"

if [ ! -f "${MCP_DIR}/.env" ]; then
  TOKEN=$(openssl rand -hex 32)
  cat > "${MCP_DIR}/.env" <<EOF
IMAP_HOST=127.0.0.1
IMAP_PORT=1143
IMAP_USER=CHANGE_ME@proton.me
IMAP_PASS=CHANGE_ME_BRIDGE_PASSWORD
MCP_AUTH_TOKEN=${TOKEN}
PORT=3000
DB_PATH=${DATA_DIR}/tasks.db
EOF
  chown "${PROTON_USER}:${PROTON_USER}" "${MCP_DIR}/.env"
  chmod 600 "${MCP_DIR}/.env"
  echo "Generated ${MCP_DIR}/.env with a fresh MCP_AUTH_TOKEN."
fi

echo "==> [7/7] Install systemd services"
cp "${MCP_DIR}/deploy/proton-bridge.service" /etc/systemd/system/proton-bridge.service
cp "${MCP_DIR}/deploy/proton-mail-mcp.service" /etc/systemd/system/proton-mail-mcp.service
systemctl daemon-reload
systemctl enable proton-bridge proton-mail-mcp

echo ""
echo "================================================================"
echo "Bootstrap complete. Remaining one-time steps:"
echo "  1. Log into Proton Bridge (includes 2FA):"
echo "       sudo -u ${PROTON_USER} proton-bridge --cli"
echo "       > login"
echo "       > info"
echo "       > exit"
echo "  2. Edit ${MCP_DIR}/.env with IMAP_USER and IMAP_PASS from 'info'."
echo "  3. Start services:"
echo "       sudo systemctl start proton-bridge proton-mail-mcp"
echo "  4. Connect Cloudflare Tunnel (see ${MCP_DIR}/README.md)."
echo "================================================================"
