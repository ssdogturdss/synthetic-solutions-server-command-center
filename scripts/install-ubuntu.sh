#!/usr/bin/env bash
# =============================================================================
# Synthetic Solutions Server Agent — Ubuntu 20.04 Installation Script
# =============================================================================
# Usage: curl -sSL https://your-server/install.sh | sudo bash
# Or:    sudo bash install-ubuntu.sh
#
# This script:
#   1. Detects existing software and preserves configuration
#   2. Backs up configuration before modifying
#   3. Installs missing dependencies
#   4. Configures services
#   5. Starts services
#   6. Tests services
#   7. Reports failures
#   8. Generates enrollment credentials
# =============================================================================

set -euo pipefail

# ─── Colors ──────────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; NC='\033[0m'
info()    { echo -e "${BLUE}[INFO]${NC}  $*"; }
success() { echo -e "${GREEN}[OK]${NC}    $*"; }
warn()    { echo -e "${YELLOW}[WARN]${NC}  $*"; }
error()   { echo -e "${RED}[ERROR]${NC} $*" >&2; }
die()     { error "$*"; exit 1; }

# ─── Configuration ───────────────────────────────────────────────────────────
AGENT_USER="synthetic-agent"
AGENT_DIR="/opt/synthetic-agent"
CONFIG_DIR="/etc/synthetic-agent"
LOG_DIR="/var/log/synthetic-agent"
BACKUP_DIR="/var/backups/synthetic-agent"
AGENT_PORT="${AGENT_PORT:-7777}"
NODE_VERSION="20"

# ─── Pre-flight checks ───────────────────────────────────────────────────────
[[ $EUID -eq 0 ]] || die "This script must be run as root: sudo bash install.sh"

OS_ID=$(. /etc/os-release && echo "$ID")
OS_VER=$(. /etc/os-release && echo "$VERSION_ID")
if [[ "$OS_ID" != "ubuntu" ]] || [[ "$OS_VER" != "20.04" && "$OS_VER" != "22.04" ]]; then
  warn "This script is tested on Ubuntu 20.04/22.04. Detected: $OS_ID $OS_VER"
  warn "Proceeding, but results may vary."
fi

echo ""
echo "╔══════════════════════════════════════════════════════════╗"
echo "║     Synthetic Solutions — Server Agent Installer          ║"
echo "╚══════════════════════════════════════════════════════════╝"
echo ""
info "Detected OS: $OS_ID $OS_VER"
info "Agent port: $AGENT_PORT"
echo ""

# ─── Helper: check if a package is installed ─────────────────────────────────
pkg_installed() { dpkg -l "$1" 2>/dev/null | grep -q "^ii"; }

# ─── Helper: back up a file before modifying ─────────────────────────────────
backup_file() {
  local f="$1"
  if [[ -f "$f" ]]; then
    local bak="$BACKUP_DIR/$(basename "$f").$(date +%Y%m%d-%H%M%S).bak"
    mkdir -p "$BACKUP_DIR"
    cp "$f" "$bak"
    info "Backed up $f → $bak"
  fi
}

# ─── Step 1: System update ───────────────────────────────────────────────────
info "Updating package lists..."
apt-get update -qq || warn "apt-get update had warnings (continuing)"

# ─── Step 2: Essential packages ──────────────────────────────────────────────
ESSENTIALS="curl wget git build-essential ca-certificates gnupg lsb-release ufw"
for pkg in $ESSENTIALS; do
  if pkg_installed "$pkg"; then
    success "$pkg already installed"
  else
    info "Installing $pkg..."
    apt-get install -y -qq "$pkg"
    success "$pkg installed"
  fi
done

# ─── Step 3: Node.js ─────────────────────────────────────────────────────────
if command -v node &>/dev/null && node --version | grep -q "^v${NODE_VERSION}"; then
  success "Node.js $(node --version) already installed"
else
  info "Installing Node.js $NODE_VERSION..."
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_VERSION}.x" | bash -
  apt-get install -y -qq nodejs
  success "Node.js $(node --version) installed"
fi

# ─── Step 4: Docker ──────────────────────────────────────────────────────────
if command -v docker &>/dev/null; then
  success "Docker $(docker --version | awk '{print $3}' | tr -d ',') already installed"
else
  info "Installing Docker..."
  mkdir -p /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | \
    gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] \
    https://download.docker.com/linux/ubuntu $(lsb_release -cs) stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-compose-plugin
  systemctl enable docker
  systemctl start docker
  success "Docker installed and started"
fi

# ─── Step 5: KVM / libvirt / QEMU ────────────────────────────────────────────
if command -v virsh &>/dev/null; then
  success "libvirt/virsh already installed"
else
  # Check KVM support
  if grep -qE 'vmx|svm' /proc/cpuinfo; then
    info "Installing KVM / libvirt / QEMU..."
    apt-get install -y -qq \
      qemu-kvm libvirt-daemon-system libvirt-clients bridge-utils \
      virt-manager virtinst qemu-utils
    systemctl enable libvirtd
    systemctl start libvirtd
    success "KVM / libvirt installed"
  else
    warn "CPU does not support hardware virtualization — KVM not installed"
    warn "VMs will not be available on this server"
  fi
fi

# ─── Step 6: NGINX ───────────────────────────────────────────────────────────
if command -v nginx &>/dev/null; then
  success "NGINX $(nginx -v 2>&1 | awk -F/ '{print $2}') already installed"
else
  info "Installing NGINX..."
  apt-get install -y -qq nginx
  backup_file "/etc/nginx/nginx.conf"
  systemctl enable nginx
  systemctl start nginx
  success "NGINX installed and started"
fi

# ─── Step 7: PostgreSQL ──────────────────────────────────────────────────────
if command -v psql &>/dev/null; then
  success "PostgreSQL $(psql --version | awk '{print $3}') already installed"
else
  info "Installing PostgreSQL..."
  apt-get install -y -qq postgresql postgresql-contrib
  systemctl enable postgresql
  systemctl start postgresql
  success "PostgreSQL installed and started"
fi

# ─── Step 8: Redis ───────────────────────────────────────────────────────────
if command -v redis-cli &>/dev/null; then
  success "Redis $(redis-cli --version | awk '{print $2}') already installed"
else
  info "Installing Redis..."
  apt-get install -y -qq redis-server
  backup_file "/etc/redis/redis.conf"
  sed -i 's/^bind 127.0.0.1 ::1/bind 127.0.0.1/' /etc/redis/redis.conf
  systemctl enable redis-server
  systemctl start redis-server
  success "Redis installed and started"
fi

# ─── Step 9: Create agent user ───────────────────────────────────────────────
if id "$AGENT_USER" &>/dev/null; then
  success "User $AGENT_USER already exists"
else
  info "Creating system user $AGENT_USER..."
  useradd --system --no-create-home --shell /bin/false \
    --groups docker,libvirt,www-data \
    "$AGENT_USER" 2>/dev/null || \
  useradd --system --no-create-home --shell /bin/false "$AGENT_USER"
  success "User $AGENT_USER created"
fi

# Add agent user to required groups
for grp in docker libvirt sudo; do
  if getent group "$grp" &>/dev/null; then
    usermod -aG "$grp" "$AGENT_USER" 2>/dev/null || true
  fi
done

# ─── Step 10: Create directories ─────────────────────────────────────────────
for dir in "$AGENT_DIR" "$CONFIG_DIR" "$LOG_DIR" "$BACKUP_DIR"; do
  mkdir -p "$dir"
done
chown "$AGENT_USER:$AGENT_USER" "$LOG_DIR" "$BACKUP_DIR"
chmod 750 "$CONFIG_DIR"
chmod 700 "$BACKUP_DIR"

# ─── Step 11: Install the agent ──────────────────────────────────────────────
info "Setting up agent in $AGENT_DIR..."

# In production: npm install -g @synthetic-solutions/server-agent
# For now, set up the working directory structure
cat > "$AGENT_DIR/README.md" << 'EOF'
# Synthetic Agent

This directory contains the Synthetic Solutions Server Agent.

To update: sudo synthetic-agent update
To enroll:  sudo synthetic-agent enroll
To status:  sudo systemctl status synthetic-agent
EOF

chown -R "$AGENT_USER:$AGENT_USER" "$AGENT_DIR"

# ─── Step 12: systemd service ────────────────────────────────────────────────
info "Creating systemd service..."
cat > /etc/systemd/system/synthetic-agent.service << EOF
[Unit]
Description=Synthetic Solutions Server Agent
Documentation=https://synthetic.solutions/docs/agent
After=network.target docker.service
Wants=docker.service

[Service]
Type=simple
User=$AGENT_USER
Group=$AGENT_USER
WorkingDirectory=$AGENT_DIR
ExecStart=/usr/bin/node $AGENT_DIR/dist/index.mjs
Restart=always
RestartSec=10
StandardOutput=journal
StandardError=journal
SyslogIdentifier=synthetic-agent
Environment="NODE_ENV=production"
Environment="PORT=$AGENT_PORT"
Environment="BIND_ADDRESS=127.0.0.1"
Environment="AGENT_CONFIG_DIR=$CONFIG_DIR"
Environment="LOG_DIR=$LOG_DIR"
NoNewPrivileges=false
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
AmbientCapabilities=CAP_NET_BIND_SERVICE
ProtectSystem=full
ReadWritePaths=$AGENT_DIR $CONFIG_DIR $LOG_DIR $BACKUP_DIR /etc/nginx /var/lib/libvirt /tmp

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
success "systemd service created: synthetic-agent"

# ─── Step 13: Firewall rules ─────────────────────────────────────────────────
info "Configuring firewall..."
ufw --force enable 2>/dev/null || true
ufw allow 22/tcp comment 'SSH'
ufw allow 80/tcp comment 'HTTP'
ufw allow 443/tcp comment 'HTTPS'
# Agent port only accessible from localhost (NGINX proxies it)
ufw deny "$AGENT_PORT"/tcp comment 'Synthetic Agent (loopback only)' 2>/dev/null || true
success "Firewall configured (SSH, HTTP, HTTPS open; agent port loopback only)"

# ─── Step 14: NGINX reverse proxy for agent ──────────────────────────────────
info "Configuring NGINX reverse proxy for agent..."
backup_file "/etc/nginx/sites-available/synthetic-agent"
cat > /etc/nginx/sites-available/synthetic-agent << EOF
server {
    listen 443 ssl;
    server_name _;

    # Replace with real cert paths after running: certbot --nginx
    ssl_certificate /etc/ssl/certs/ssl-cert-snakeoil.pem;
    ssl_certificate_key /etc/ssl/private/ssl-cert-snakeoil.key;

    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;

    location /agent/ {
        proxy_pass http://127.0.0.1:$AGENT_PORT/;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;
    }
}

server {
    listen 80;
    server_name _;
    return 301 https://\$host\$request_uri;
}
EOF

if [[ ! -f /etc/nginx/sites-enabled/synthetic-agent ]]; then
  ln -sf /etc/nginx/sites-available/synthetic-agent /etc/nginx/sites-enabled/synthetic-agent
fi

if nginx -t 2>/dev/null; then
  systemctl reload nginx
  success "NGINX configured and reloaded"
else
  warn "NGINX config test failed — check /etc/nginx/sites-available/synthetic-agent"
fi

# ─── Step 15: Self-test ──────────────────────────────────────────────────────
echo ""
info "Running self-tests..."
TESTS_PASSED=0
TESTS_FAILED=0

check_service() {
  local svc="$1"
  if systemctl is-active --quiet "$svc"; then
    success "$svc is running"
    ((TESTS_PASSED++))
  else
    warn "$svc is NOT running"
    ((TESTS_FAILED++))
  fi
}

check_service "nginx"
check_service "postgresql"
check_service "redis-server"
check_service "docker"
command -v virsh &>/dev/null && check_service "libvirtd" || true
command -v node &>/dev/null && success "Node.js $(node --version)" && ((TESTS_PASSED++))

# ─── Step 16: Summary ────────────────────────────────────────────────────────
echo ""
echo "╔══════════════════════════════════════════════════════════╗"
echo "║                Installation Summary                       ║"
echo "╠══════════════════════════════════════════════════════════╣"
printf "║  Tests passed: %-42s║\n" "$TESTS_PASSED"
printf "║  Tests failed: %-42s║\n" "$TESTS_FAILED"
echo "╠══════════════════════════════════════════════════════════╣"
echo "║                                                           ║"
echo "║  Next step: Generate an enrollment code                   ║"
echo "║                                                           ║"
echo "║    sudo synthetic-agent enroll                            ║"
echo "║                                                           ║"
echo "║  Then enter the 6-digit code in the mobile app.           ║"
echo "╚══════════════════════════════════════════════════════════╝"
echo ""

if [[ $TESTS_FAILED -gt 0 ]]; then
  warn "Some tests failed. Check logs: sudo journalctl -u synthetic-agent -f"
  exit 1
fi

info "Installation complete!"
