#!/usr/bin/env bash
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Run as root: sudo bash ops/monitoring/setup-monitoring.sh"
  exit 1
fi

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <monitor-domain> [project-dir]"
  echo "Required env vars: MONITOR_BASIC_AUTH_USER, MONITOR_BASIC_AUTH_PASSWORD"
  echo "Example: $0 monitor.3dslicer.api /home/deploy/3D-Printer-Slicer-API"
  exit 1
fi

MONITOR_DOMAIN="$1"
PROJECT_DIR="${2:-$PWD}"
SITE_TEMPLATE="$(dirname "${BASH_SOURCE[0]}")/nginx-monitor.template.conf"
# Credentials used for Nginx Basic Auth in front of Uptime Kuma.
MONITOR_BASIC_AUTH_USER="${MONITOR_BASIC_AUTH_USER:-}"
MONITOR_BASIC_AUTH_PASSWORD="${MONITOR_BASIC_AUTH_PASSWORD:-}"

if [[ -z "$MONITOR_BASIC_AUTH_USER" || -z "$MONITOR_BASIC_AUTH_PASSWORD" ]]; then
  echo "Error: set MONITOR_BASIC_AUTH_USER and MONITOR_BASIC_AUTH_PASSWORD before running this script."
  echo "Example: MONITOR_BASIC_AUTH_USER=admin MONITOR_BASIC_AUTH_PASSWORD='<password>' sudo --preserve-env=MONITOR_BASIC_AUTH_USER,MONITOR_BASIC_AUTH_PASSWORD bash ops/monitoring/setup-monitoring.sh monitor.example.com"
  exit 1
fi

if [[ ! "$MONITOR_DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]]; then
  echo "Error: invalid monitor domain."
  exit 1
fi

if [[ ! -f "$PROJECT_DIR/docker-compose.yml" ]]; then
  echo "docker-compose.yml not found in: $PROJECT_DIR"
  exit 1
fi

echo "[1/6] Starting monitoring profile (Uptime Kuma)..."
docker compose -f "$PROJECT_DIR/docker-compose.yml" --profile monitoring up -d uptime-kuma

echo "[2/6] Installing Nginx + Certbot if missing..."
apt-get update -y
DEBIAN_FRONTEND=noninteractive apt-get install -y nginx certbot python3-certbot-nginx

echo "[3/6] Writing Nginx site config for ${MONITOR_DOMAIN}..."
# Create dedicated htpasswd file for this monitoring domain.
HTPASSWD_FILE="/etc/nginx/.htpasswd-${MONITOR_DOMAIN}"
# The password goes through stdin: command-line arguments are visible to every local user.
HASHED_PASSWORD="$(printf '%s' "$MONITOR_BASIC_AUTH_PASSWORD" | openssl passwd -apr1 -stdin)"
install -o root -g www-data -m 640 /dev/null "$HTPASSWD_FILE"
printf "%s:%s\n" "$MONITOR_BASIC_AUTH_USER" "$HASHED_PASSWORD" >"$HTPASSWD_FILE"

sed "s/__MONITOR_DOMAIN__/${MONITOR_DOMAIN}/g" "$SITE_TEMPLATE" >"/etc/nginx/sites-available/${MONITOR_DOMAIN}"

echo "[4/6] Enabling Nginx site..."
ln -sf "/etc/nginx/sites-available/${MONITOR_DOMAIN}" "/etc/nginx/sites-enabled/${MONITOR_DOMAIN}"
nginx -t
systemctl restart nginx

echo "[5/6] Requesting TLS certificate..."
certbot --nginx -d "${MONITOR_DOMAIN}" --non-interactive --agree-tos --register-unsafely-without-email --redirect || {
  echo "Error: no TLS certificate. The site is served over plain HTTP, so the password would travel unencrypted."
  echo "Check the DNS record of ${MONITOR_DOMAIN} and run this script again. The site is disabled until then."
  rm -f "/etc/nginx/sites-enabled/${MONITOR_DOMAIN}"
  systemctl reload nginx
  exit 1
}

echo "[6/6] Verifying local monitor endpoint..."
curl -fsS http://127.0.0.1:3001 >/dev/null

echo "Done. Monitoring is available at: https://${MONITOR_DOMAIN}"
echo "Recommended next step: protect this domain with Cloudflare Access (Zero Trust)."
