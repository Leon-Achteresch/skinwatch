set -euo pipefail

fail() {
  echo "$1" >&2
  exit 1
}

prepare() {
  . /etc/os-release
  [[ $ID == ubuntu || $ID == debian ]] || fail "Das Skript kennt nur Ubuntu und Debian."
  local memory
  memory=$(awk '/^(MemTotal|SwapTotal)/ {sum += $2} END {print int(sum / 1024)}' /proc/meminfo)
  ((memory >= 1800)) || fail "Zum Bauen braucht der Server mindestens 2 GB Arbeitsspeicher, er hat $memory MB."

  mkdir -p /opt/skinwatch
  local name missing=
  for name in SKINWATCH_SUPABASE_URL SKINWATCH_SUPABASE_KEY SKINWATCH_OWNER; do
    grep -qs "^$name=." /opt/skinwatch/.env || missing+=" $name"
  done
  [[ -z $missing ]] || fail "Trag auf dem Server in /opt/skinwatch/.env noch ein:$missing. Was hineingehört, steht im README unter „Supabase vorbereiten“."
  grep -qs "^SKINWATCH_SUPABASE_ADMIN_KEY=." /opt/skinwatch/.env ||
    echo "Hinweis: Ohne SKINWATCH_SUPABASE_ADMIN_KEY kann niemand sein Passwort selbst zurücksetzen oder sein Konto selbst löschen." >&2
  local host=${1:-}
  if [[ -z $host && -f /opt/skinwatch/.env ]]; then
    host=$(sed -n 's/^SKINWATCH_HOST=//p' /opt/skinwatch/.env)
  fi
  if [[ -z $host ]]; then
    local address
    address=$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')
    if [[ -z $address || $address =~ ^(10|127|169\.254|192\.168|172\.(1[6-9]|2[0-9]|3[01])|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7]))\. ]]; then
      fail "Der Server kennt seine öffentliche IP-Adresse nicht. Gib sie als Domain an, zum Beispiel 203-0-113-7.sslip.io für 203.0.113.7."
    fi
    host=${address//./-}.sslip.io
  fi

  if ! docker compose version >/dev/null 2>&1; then
    echo "Installiere Docker …" >&2
    cloud-init status --wait >/dev/null 2>&1 || true
    APT_CONFIG=$(mktemp)
    export APT_CONFIG
    echo 'DPkg::Lock::Timeout "300";' >"$APT_CONFIG"
    if ! command -v curl >/dev/null; then
      apt-get update -qq >&2
      apt-get install -y -qq curl ca-certificates >&2
    fi
    curl -fsSL https://get.docker.com | sh >&2
  fi
  docker info >/dev/null 2>&1 || systemctl enable --now docker >&2

  echo "$host"
}

prepare "$@" </dev/null
