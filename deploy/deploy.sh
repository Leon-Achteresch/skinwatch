#!/usr/bin/env bash
set -euo pipefail

fail() {
  echo "$1" >&2
  exit 1
}

[[ $# -ge 1 && $# -le 2 && $1 != -* ]] || fail "Aufruf: deploy/deploy.sh benutzer@server [domain]"
target=$1
domain=${2:-}
command -v bun >/dev/null || fail "Installiere zuerst Bun: https://bun.sh"
rustup target list --installed 2>/dev/null | grep -qx wasm32-wasip1 ||
  fail "Installiere zuerst Rust (https://rustup.rs), dann: rustup target add wasm32-wasip1"
[[ $domain =~ ^[A-Za-z0-9.-]*$ ]] || fail "Gib die Domain ohne https:// an, zum Beispiel skins.example.org."
cd "$(dirname "$0")/.."

connection=(-o ControlMaster=auto -o "ControlPath=$HOME/.ssh/skinwatch-%C" -o ControlPersist=10m
  -o ConnectTimeout=15 -o ServerAliveInterval=30)
trap 'ssh "${connection[@]}" -O exit "$target" 2>/dev/null || true' EXIT

echo "1/4 Prüfe den Server und installiere Docker, falls es fehlt …"
rights=$(ssh "${connection[@]}" "$target" 'if [ "$(id -u)" = 0 ]; then echo root; elif sudo -n true 2>/dev/null; then echo sudo; else echo none; fi') ||
  fail "Keine Verbindung zu $target. Klappt der Befehl: ssh $target"
case $rights in
root) sudo= ;;
sudo) sudo=sudo ;;
*) fail "Der Benutzer braucht Admin-Rechte ohne Passwortfrage. Nimm root@server." ;;
esac
on_server() {
  ssh "${connection[@]}" "$target" "$sudo $*"
}
compose="docker compose -f /opt/skinwatch/compose.yaml"

host=$(on_server bash -s -- "$domain" <deploy/prepare.sh)
[[ $host =~ ^[A-Za-z0-9.-]+$ ]] || fail "Die Adresse des Servers ist nicht lesbar."

echo "2/4 Baue Skinwatch. Das dauert beim ersten Mal 5 bis 20 Minuten …"
bun install --frozen-lockfile --silent
bun run demo
bun run vite build --logLevel error
COPYFILE_DISABLE=1 tar -cz --no-xattrs --exclude .DS_Store -f - Cargo.toml Cargo.lock crates demo \
  dist deploy/Dockerfile deploy/backup.sh |
  on_server docker build --quiet --pull -t skinwatch -f deploy/Dockerfile - >/dev/null

echo "3/4 Starte Skinwatch …"
on_server tee /opt/skinwatch/compose.yaml <deploy/compose.yaml >/dev/null
on_server bash -s -- "$host" <<'EOF'
set -euo pipefail
umask 077
cd /opt/skinwatch
{ echo "SKINWATCH_HOST=$1"; [[ ! -f .env ]] || sed '/^SKINWATCH_HOST=/d' .env; } >.env.neu
mv .env.neu .env
EOF
on_server $compose pull --quiet caddy
on_server $compose up -d --force-recreate --remove-orphans ||
  fail "Der Start hat nicht geklappt, die Meldung steht darüber. Oft belegt ein anderes Programm Port 80 oder 443."

echo "4/4 Warte auf https://$host …"
for _ in {1..40}; do
  if answer=$(curl -fsS -o /dev/null --max-time 10 "https://$host/" 2>&1); then
    on_server docker image prune --force --filter label=app=skinwatch >/dev/null || true
    echo
    echo "Fertig. Öffne https://$host und melde dich mit E-Mail und Passwort an."
    exit
  fi
  sleep 3
done
fail "https://$host antwortet nicht: ${answer%%$'\n'*}
Prüfe der Reihe nach:
1. Sind die Ports 80 und 443 in der Firewall deines Anbieters offen?
2. Zeigt die Domain $host auf die IP-Adresse des Servers?
3. Was meldet der Server? ssh $target ${sudo:+$sudo }$compose logs --tail 30 caddy server
Danach startest du dieses Skript einfach noch einmal."
