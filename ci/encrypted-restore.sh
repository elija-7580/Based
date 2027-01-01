#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
# Exercise the real backup and restore payloads without a Compose project or production volumes.
set -eu
cd "$(dirname "$0")/.."
docker run --rm -i --tmpfs /work --tmpfs /run/key --tmpfs /data --tmpfs /backup \
  -v "$PWD/deploy:/scripts:ro" \
  -v "$PWD/packages/sync/test/fixtures/beta/beta-1ff6eff1-records.sqlite:/fixture.sqlite:ro" \
  alpine:3.20 sh -eu <<'PILOT'
apk add --no-cache sqlite age tar >/dev/null
umask 077
age-keygen -o /work/identity 2>/dev/null
export BASED_BACKUP_AGE_RECIPIENT="$(age-keygen -y /work/identity)"
export BASED_REQUIRE_ENCRYPTED_BACKUP=1
cp /fixture.sqlite /data/based.sqlite
snapshot() { sqlite3 "$1" '.dump' | sha256sum; }
original=$(snapshot /data/based.sqlite)
hash=$(printf Lunora | sha256sum | cut -d' ' -f1)
asset=/data/based.assets/$(echo "$hash" | cut -c1-2)/$hash
mkdir -p "$(dirname "$asset")"
printf Lunora > "$asset"
# Load functions up to the daily timer, and only the three container programs from restore.sh.
sed '/^while true; do$/,$d' /scripts/backup.sh > /work/once
(
  . /work/once
  encrypted_day 2027-01-01
  encrypted_assets
)
test -s /backup/based-2027-01-01.tar.age
test -s "/backup/based.assets.age/${asset#/data/based.assets/}.age"
test ! -e /backup/based-2027-01-01.sqlite
sed -n "/^undo='/,/^'$/p; /^prepare='/,/^'$/p; /^swap='/,/^'$/p" /scripts/restore.sh >/work/programs
. /work/programs
rm "$asset"
sqlite3 /data/based.sqlite 'CREATE TABLE after_backup (n INTEGER);'
changed=$(snapshot /data/based.sqlite)
test "$changed" != "$original"
if sh -c "$prepare" restore 2027-01-01 missing </dev/null 2>/work/error; then exit 1; fi
grep -q 'this backup is encrypted' /work/error
test "$(snapshot /data/based.sqlite)" = "$changed"
sh -c "$prepare" restore 2027-01-01 pilot </work/identity
sh -c "$swap" restore pilot
test "$(snapshot /data/based.sqlite)" = "$original"
test "$(snapshot /data/before-restore-pilot/based.sqlite)" = "$changed"
test "$(cat "$asset")" = Lunora
test ! -e /data/.restoring
sqlite3 /data/based.sqlite 'PRAGMA integrity_check; SELECT count(*) FROM records;'
echo 'Encrypted recovery, asset and previous state verified'
PILOT
