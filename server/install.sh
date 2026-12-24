#!/bin/bash
# One-time setup for the Macros page. Run with sudo from your own account:
#   sudo ./server/install.sh             install
#   sudo ./server/install.sh uninstall   remove everything this script and the page added
set -euo pipefail
export PATH=/usr/bin
umask 022

helper=/usr/local/libexec/better-azoth-apply
sudoers=/etc/sudoers.d/better-azoth
here=$(dirname "$(readlink -f "$0")")

if [ "$(id -u)" -ne 0 ] || [ -z "${SUDO_USER:-}" ] || [ "$SUDO_USER" = root ]; then
  echo "Run this with sudo from your own account." >&2
  exit 1
fi

if [ "${1:-}" = uninstall ]; then
  rm -f "$sudoers" "$helper" /etc/keyd/azoth.conf
  if systemctl is-active --quiet keyd; then keyd reload; fi
  echo "Removed. keyd itself is still installed."
  exit 0
fi

if [ ! -x /usr/bin/keyd ]; then
  echo "keyd is missing. Install it first: sudo pacman -S keyd" >&2
  exit 1
fi

install -D -o root -g root -m 755 "$here/apply-keyd-config" "$helper"

# "" = no arguments allowed
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
printf '%s ALL=(root) NOPASSWD: %s ""\n' "$SUDO_USER" "$helper" > "$tmp"
visudo -cqf "$tmp"
install -o root -g root -m 440 "$tmp" "$sudoers"

systemctl enable --now keyd
echo "Done. Start the page with: npm start"
