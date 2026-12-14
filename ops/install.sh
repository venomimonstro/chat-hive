#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
if (( EUID != 0 )); then echo 'Запустите через sudo bash ops/install.sh' >&2; exit 1; fi
source /etc/os-release
if [[ "$ID:$VERSION_ID" != ubuntu:24.04 ]]; then echo 'Установщик рассчитан на Ubuntu 24.04' >&2; exit 1; fi
packages=(ca-certificates curl python3)
if ! command -v docker >/dev/null; then packages+=(docker.io docker-compose-v2)
elif ! docker compose version >/dev/null 2>&1; then packages+=(docker-compose-v2); fi
apt-get update -qq >&2
DEBIAN_FRONTEND=noninteractive apt-get install -y "${packages[@]}" >&2
systemctl enable --now docker >&2
exec python3 ops/install.py "$@"
