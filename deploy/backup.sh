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
  for copy in /backup/skinwatch-[1-7].db; do
    [ -f "$copy" ] || continue
    day=${copy#/backup/skinwatch-}
    echo "${day%.db}  $(date -u -r "$copy" '+%d.%m.%Y %H:%M') UTC"
  done
}

backup() {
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
  if skinwatch-server pair >/dev/null 2>&1; then
    fail "Der Server läuft noch. Stoppe ihn zuerst: docker compose stop server"
  fi
  cp "$copy" "$new" || fail "Die Sicherung ließ sich nicht kopieren. Ist die Festplatte voll?"
  is_healthy "$new" || fail "Die Sicherung $1 ist beschädigt. Nimm eine andere."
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
  [1-7]) restore "$2" ;;
  *)
    echo "Vorhandene Sicherungen:"
    list
    echo "Aufruf: docker compose run --rm backup restore NUMMER"
    ;;
  esac
  ;;
*) fail "Diesen Befehl gibt es nicht: $1" ;;
esac
