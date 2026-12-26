#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
#
# Move this based-server to another version:
#   ./upgrade.sh            to the newest one
#   ./upgrade.sh 1.2.0      to this one
# It copies your data first, then fetches the new image and scripts and restarts. If the new version does not answer, the
# old one comes back. Your data is never rolled back on its own; the copy is in backups/ and ./restore.sh brings it back.
set -euo pipefail

# Everything inside a function: the new version replaces this file while it runs.
main() {
  cd "$(dirname "$0")"
  local base=${BASED_RELEASES:-https://github.com/elija-7580/Based/releases/download}
  local tries=${BASED_UPGRADE_TRIES:-60} # × 3 s until the server has to answer
  local to=${1:-} from work copy data services name i
  fail() { echo "upgrade: $*" >&2; exit 1; }

  [ -f .env ] || fail "no .env next to this script"
  from=$(sed -n 's/^BASED_VERSION=//p' .env | tail -n 1)
  [ -n "$from" ] || fail "BASED_VERSION is missing in .env"
  if command -v flock >/dev/null 2>&1; then
    exec 9< .
    flock -n 9 || fail "another upgrade or a restore is running"
  fi
  [ -n "$to" ] || to=$(curl -fsSL --retry 3 "$base/stable-latest/version.txt" | tr -d '[:space:]') || fail "cannot reach the releases"
  [[ $to =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "not a version: $to"
  [ "$to" != "$from" ] || { echo "Already on $to."; return 0; }
  [ "$(printf '%s\n%s\n' "$from" "$to" | sort -V | tail -n 1)" = "$to" ] || [ "${BASED_ALLOW_DOWNGRADE:-0}" = 1 ] \
    || fail "$to is older than $from. An older server may not be able to open your data. Set BASED_ALLOW_DOWNGRADE=1 if you are sure"

  echo "Based server: $from to $to"
  work=$(mktemp -d "$PWD/.upgrade.XXXXXX")
  # shellcheck disable=SC2064 # the folder is fixed now
  trap "rm -rf '$work'" EXIT
  name=based-server-$to.tar.gz
  curl -fsSL --retry 3 -o "$work/$name" "$base/stable-v$to/$name" && curl -fsSL --retry 3 -o "$work/$name.sha256" "$base/stable-v$to/$name.sha256" \
    || fail "cannot download version $to"
  (cd "$work" && sha256sum -c "$name.sha256" >/dev/null) || fail "the download is damaged, nothing was changed"
  mkdir "$work/new" "$work/old"
  tar -xzf "$work/$name" -C "$work/new" --strip-components=1
  BASED_VERSION=$to docker compose -f "$work/new/docker-compose.yml" --env-file .env pull -q based || fail "cannot fetch the image, nothing was changed"

  # A copy from right before the upgrade, in the form ./restore.sh takes.
  data=$(docker compose config --format json | sed -n 's/.*"name": *"\([^"]*based-data\)".*/\1/p' | head -n 1)
  [ -n "$data" ] || fail "cannot find the volume based-data"
  copy=$PWD/backups/$from-$(date +%Y%m%d-%H%M%S)
  mkdir -p backups && chmod 700 backups && mkdir "$copy"
  docker run --rm -v "$data:/data" -v "$copy:/copy" alpine:3.20 /bin/sh -c '
    set -eu
    umask 077
    [ ! -e /data/.restoring ] || { echo "a restore was interrupted, run ./restore.sh undo first" >&2; exit 1; }
    apk add --no-cache sqlite >/dev/null
    cd /data
    [ -f based.sqlite ] || { echo "no workspace yet" >&2; exit 1; }
    for f in based.sqlite based.collab.sqlite based.mail.sqlite based.sqlite.python/programs.sqlite; do
      [ -f "$f" ] || continue
      mkdir -p "/copy/$(dirname "$f")"
      sqlite3 -readonly "$f" ".backup /copy/$f"
      [ "$(sqlite3 "/copy/$f" "PRAGMA quick_check")" = ok ]
    done
    for f in based.*.json based.*.key; do [ ! -f "$f" ] || cp "$f" /copy/; done
    : > /copy/based.backup-complete' || { rm -rf "$copy"; fail "cannot copy your data, nothing was changed"; }
  echo "Copy of your data: $copy (it holds your account keys, keep it private)"

  # Your own changes to these files stay in the copy, too.
  for name in docker-compose.yml backup.sh restore.sh upgrade.sh Caddyfile README.md .env.example LICENSE; do
    [ ! -e "$name" ] || cp -p "$name" "$work/old/"
  done
  cp -p "$work"/old/* .env "$copy/"
  services=$(docker compose ps --services)
  put() { # <folder> <version>
    local f
    for f in "$1"/* "$1"/.env.example; do
      # A Caddyfile you changed belongs to you.
      case "$f" in */Caddyfile) continue ;; esac
      [ -f "$f" ] || continue
      # Rename, not overwrite: this script is being read right now.
      cp -p "$f" .upgrade.tmp && mv .upgrade.tmp "$(basename "$f")" || return 1
    done
    cp -p .env .upgrade.tmp && sed "s/^BASED_VERSION=.*/BASED_VERSION=$2/" .env > .upgrade.tmp && mv .upgrade.tmp .env || return 1
    # shellcheck disable=SC2086 # one argument per service
    docker compose up -d $services
  }
  healthy() {
    for ((i = 0; i < tries; i++)); do
      [ "$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$(docker compose ps -q based)" 2>/dev/null)" != healthy ] || return 0
      sleep 3
    done
    return 1
  }
  trap '' INT HUP TERM
  if put "$work/new" "$to" && healthy; then
    # The backup service reads its script when it starts.
    case " $(echo $services) " in *" backup "*) docker compose restart backup >/dev/null ;; esac
    echo "Running $to."
    return 0
  fi
  echo "upgrade: $to does not answer, going back to $from" >&2
  docker compose logs --tail 20 based >&2 || true
  put "$work/old" "$from" && healthy || fail "$from does not answer either: docker compose logs based. Your data from before: ./restore.sh $copy"
  fail "back on $from. If something is missing, ./restore.sh $copy brings back your data from before"
}
main "$@"
exit
