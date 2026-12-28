#!/bin/sh
set -u
umask 077

database=/data/skinwatch.db
fresh=/backup/neu.db

fail() {
  echo "FEHLER: $1" >&2
  exit 1
}

is_healthy() {
  result=$(sqlite3 "$1" 'PRAGMA journal_mode=DELETE; PRAGMA quick_check(1);' 2>&1)
  [ "$result" = "$(printf 'delete\nok')" ]
}

list() {
  for copy in /backup/skinwatch-[1-7].db /backup/skinwatch-vor-schaden.db; do
    [ -f "$copy" ] || continue
    day=${copy#/backup/skinwatch-}
    echo "${day%.db}  $(date -u -r "$copy" '+%d.%m.%Y %H:%M') UTC"
  done
}

keep_copy_from_before_damage() {
  for damaged in /data/skinwatch-beschaedigt-*.db; do
    marker=/backup/$(basename "$damaged" .db).gesichert
    [ -f "$damaged" ] && [ ! -e "$marker" ] || continue
    newest=$(ls -t /backup/skinwatch-[1-7].db 2>/dev/null | head -n 1)
    if [ -n "$newest" ]; then
      cp -p "$newest" /backup/skinwatch-vor-schaden.db || return 1
      echo "FEHLER: Die Datenbank war beschädigt, der Server hat neu begonnen. Die letzte gute Sicherung holst du so zurück: docker compose run --rm backup restore vor-schaden" >&2
    fi
    : >"$marker" || return 1
  done
}

backup() {
  if ! keep_copy_from_before_damage; then
    echo "FEHLER: Die letzte gute Sicherung ließ sich nicht aufheben, heute kommt keine neue dazu." >&2
    return
  fi
  copy=/backup/skinwatch-$(date -u +%u).db
  rm -f "$fresh" "$fresh-journal" "$fresh-wal" "$fresh-shm"
  if ! sqlite3 -cmd '.timeout 10000' "file:$database?mode=rw" ".backup $fresh"; then
    echo "FEHLER: Heute gibt es keine Sicherung, die Datenbank war nicht lesbar. Die alten Sicherungen bleiben." >&2
  elif ! is_healthy "$fresh"; then
    echo "FEHLER: Die Datenbank ist beschädigt. Die alten Sicherungen bleiben, es kommt keine neue dazu. Hole eine zurück: docker compose run --rm backup restore" >&2
  elif mv "$fresh" "$copy"; then
    echo "Sicherung fertig: $copy"
  else
    echo "FEHLER: Die Sicherung konnte nicht gespeichert werden." >&2
  fi
}

restore() {
  copy=/backup/skinwatch-$1.db
  new=/data/restore.db
  old=/data/skinwatch-vor-restore-$(date -u +%Y%m%d-%H%M%S).db
  [ -f "$copy" ] || fail "Die Sicherung $1 gibt es nicht."
  flock -n /data/server.lock true || fail "Der Server läuft noch. Stoppe ihn zuerst: docker compose stop server"
  cp "$copy" "$new" || fail "Die Sicherung ließ sich nicht kopieren. Ist die Festplatte voll?"
  is_healthy "$new" || fail "Die Sicherung $1 ist beschädigt. Nimm eine andere."
  sqlite3 "$new" "INSERT INTO meta VALUES ('account_stored', '0') ON CONFLICT (key) DO UPDATE SET value = '0'" ||
    fail "Die Sicherung ließ sich nicht vorbereiten."
  for part in "" -journal -wal -shm; do
    [ ! -e "$database$part" ] || mv "$database$part" "$old$part" || fail "$database$part ließ sich nicht verschieben."
  done
  mv "$new" "$database" || fail "Die Sicherung ließ sich nicht einsetzen."
  sync
  echo "Zurückgeholt: Sicherung $1 vom $(date -u -r "$copy" '+%d.%m.%Y %H:%M') UTC. Der Stand davor heißt $old."
}

case "${1:-}" in
"")
  until [ -f "$database" ]; do sleep 5; done
  while :; do
    backup
    sleep 86400
  done
  ;;
restore)
  case "${2:-}" in
  [1-7] | vor-schaden) restore "$2" ;;
  *)
    echo "Vorhandene Sicherungen:"
    list
    echo "Aufruf: docker compose run --rm backup restore NUMMER"
    ;;
  esac
  ;;
*) fail "Diesen Befehl gibt es nicht: $1" ;;
esac
