#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$(realpath "$0")")"
command -v docker >/dev/null || { echo 'Установите Docker Engine и Compose plugin: https://docs.docker.com/engine/install/'; exit 1; }
docker compose version >/dev/null
if [[ ! -f .env ]]; then
  umask 077
  cp .env.example .env
  read -r -s -p "OpenRouter API key (ввод скрыт): " KEY
  echo
  [[ "$KEY" =~ ^sk-or-[a-zA-Z0-9_-]+$ ]] || { rm -f .env; echo 'Некорректный ключ'; exit 1; }
  { printf "OPENROUTER_API_KEY=%s\n" "$KEY"; grep -v "^OPENROUTER_API_KEY=" .env.example; } > .env
  unset KEY
fi
chmod 600 .env
grep -Eq '^OPENROUTER_API_KEY=sk-or-[a-zA-Z0-9_-]+$' .env || { echo 'Задайте OPENROUTER_API_KEY в .env'; exit 1; }
docker compose up -d --build
docker compose ps
echo 'Сервис: http://127.0.0.1:8080 (по умолчанию). Для публичного доступа настройте HTTPS reverse proxy.'
