#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
#
# Das fertige Image so benutzen, wie es jemand mit dem Server-Paket tut: starten, eine Seite anlegen, sichern,
# zurückspielen, auf eine neue Version gehen und nach einer kaputten zurückkommen. Braucht Docker, Compose, node, jq.
#   smoke-test.sh <name:tag> <version>
set -euo pipefail
IMAGE=${1:?usage: smoke-test.sh <name:tag> <version>} V=${2:?}
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mktemp -d)
TOKEN=smoke-$(openssl rand -hex 16)
URL=http://127.0.0.1:8787
NEXT=99.0.1 BROKEN=99.0.2 REPO=${IMAGE%:*}
cd "$WORK"
clean() {
  code=$?
  if [ -d "$WORK/based-server" ]; then
    cd "$WORK/based-server"
    [ "$code" = 0 ] || docker compose logs --tail 60 || true
    docker compose down -v --timeout 5 >/dev/null 2>&1 || true
  fi
  docker rm -f based-smoke-registry >/dev/null 2>&1 || true
  sudo rm -rf "$WORK" 2>/dev/null || rm -rf "$WORK" || true
  exit "$code"
}
trap clean EXIT
step() { echo; echo "== $*"; }
api() { curl -fsS --max-time 20 -H "Authorization: Bearer $TOKEN" "$@"; }
mcp() { api -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' "$URL/mcp" -d "$(jq -nc --arg name "$1" --argjson args "$2" '{jsonrpc:"2.0",id:1,method:"tools/call",params:{name:$name,arguments:$args}}')"; }
running() { [ "$(api "$URL/server/info" | jq -r .build)" = "$1" ] || { echo "expected version $1: $(api "$URL/server/info")" >&2; return 1; }; }
has_page() { mcp search '{"query":"Smoke test page"}' | grep -q "Smoke test page"; }
wait_for() { # <Sekunden> <Befehl …>
  local i; for ((i = 0; i < $1; i++)); do if "${@:2}" >/dev/null 2>&1; then return 0; fi; sleep 1; done
  echo "timed out: ${*:2}" >&2; return 1
}
healthy() { [ "$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q based)")" = healthy ]; }

step "Server-Paket $V auspacken und starten"
node "$HERE/release-bundle.mjs" "$V" "$WORK/releases/stable-v$V"
tar -xzf "releases/stable-v$V/based-server-$V.tar.gz"
cd based-server
sed -e "s/^BASED_TOKEN=.*/BASED_TOKEN=$TOKEN/" -e 's/^BASED_DOMAIN=.*/BASED_DOMAIN=localhost/' .env.example > .env
docker compose up -d based backup
wait_for 90 healthy
curl -fsS "$URL/health"; echo
running "$V"
docker image inspect "$IMAGE" --format '{{.Architecture}}, {{.Size}} bytes'

step "Nur, was hineingehört"
docker compose exec -T based sh -c '! command -v claude && ! command -v copilot && ! command -v codex && test -s /app/LICENSE && test "$(id -u)" != 0'
docker compose exec -T based sh -c 'test "$BASED_CHANNEL" = stable && test -z "${CLAUDE_CODE_OAUTH_TOKEN+set}"'
api "$URL/coding/claude" | jq -e '.signIn == "terminal" and (.fix | test("based-clis claude$"))'
docker compose exec -T based sh -c 'whisper-cli --help >/dev/null 2>&1; ffmpeg -version | head -n 1'

step "Eine Agenten-CLI nachholen, sie liegt im Datenvolume"
docker compose exec -T based based-clis opencode
docker compose exec -T based sh -c 'command -v opencode'

step "Seite anlegen, sichern"
mcp create_page '{"title":"Smoke test page"}' | head -c 400; echo
has_page
docker compose restart backup
backed_up() { docker compose exec -T backup sh -c 'test -s "/backup/based-$(date +%F).sqlite" && test -f /backup/.last-ok'; }
wait_for 90 backed_up
./restore.sh

step "Zurückspielen"
day=$(docker compose exec -T backup date +%F)
mcp create_page '{"title":"Written after the backup"}' >/dev/null
./restore.sh "$day"
has_page
if mcp search '{"query":"Written after the backup"}' | grep -q "Written after the backup"; then echo "the restore kept a later page" >&2; exit 1; fi

step "Auf eine neue Version, dann auf eine kaputte"
# Eigene kleine Registry: upgrade.sh holt das Image wie von ghcr.io.
docker run -d --name based-smoke-registry -p 127.0.0.1:5055:5000 registry:2 >/dev/null
LOCAL=127.0.0.1:5055/based-server
wait_for 30 curl -fsS http://127.0.0.1:5055/v2/
printf 'FROM %s\nENV BASED_BUILD=%s\n' "$IMAGE" "$NEXT" | docker build -q -t "$LOCAL:$NEXT" -
printf 'FROM %s\nENTRYPOINT ["/bin/sh","-c","echo broken; exit 1"]\n' "$IMAGE" | docker build -q -t "$LOCAL:$BROKEN" -
docker push -q "$LOCAL:$NEXT"; docker push -q "$LOCAL:$BROKEN"
for v in "$NEXT" "$BROKEN"; do
  node "$HERE/release-bundle.mjs" "$v" "$WORK/tmp"
  (cd "$WORK/tmp" && tar -xzf "based-server-$v.tar.gz" && sed -i "s#$REPO:#$LOCAL:#" based-server/docker-compose.yml \
    && mkdir -p "../releases/stable-v$v" && tar -czf "../releases/stable-v$v/based-server-$v.tar.gz" based-server \
    && cd "../releases/stable-v$v" && sha256sum "based-server-$v.tar.gz" > "based-server-$v.tar.gz.sha256")
done
export BASED_RELEASES="file://$WORK/releases"
./upgrade.sh "$NEXT"
running "$NEXT"
has_page
if BASED_UPGRADE_TRIES=10 ./upgrade.sh "$BROKEN"; then echo "the broken version counted as working" >&2; exit 1; fi
running "$NEXT"
has_page
docker compose exec -T based sh -c 'command -v opencode'
sudo test -s "$(echo backups/"$V"-*)/based.sqlite"

step "Verschlüsselt sichern, auf einem neuen Server zurückspielen"
docker run --rm alpine:3.20 sh -c 'apk add -q --no-cache age && age-keygen 2>/dev/null' > ../key.txt
docker run --rm alpine:3.20 sh -c 'apk add -q --no-cache age && age-keygen 2>/dev/null' > ../wrong.txt
sed -i "s/^BASED_BACKUP_AGE_RECIPIENT=.*/BASED_BACKUP_AGE_RECIPIENT=$(sed -n 's/^# public key: //p' ../key.txt)/" .env
grep -q '^BASED_BACKUP_AGE_RECIPIENT=age1' .env
FILE=$(printf 'smoke test file' | sha256sum | cut -d' ' -f1)
docker compose exec -T based sh -c "mkdir -p /data/based.assets/${FILE:0:2} && printf 'smoke test file' > /data/based.assets/${FILE:0:2}/$FILE"
docker compose up -d backup
encrypted() { docker compose exec -T backup sh -c "test -s /backup/based-\$(date +%F).tar.age && test -s /backup/based.assets.age/${FILE:0:2}/$FILE.age"; }
wait_for 90 encrypted
day=$(docker compose exec -T backup date +%F)
# Nur das Verschlüsselte mitnehmen, dann alles löschen: der neue Server hat weder die alten Daten noch die offene Sicherung.
docker compose exec -T backup tar -cf - -C /backup "based-$day.tar.age" based.assets.age > ../moved.tar
if grep -aq "Smoke test page" ../moved.tar; then echo "the encrypted backup can be read without the key" >&2; exit 1; fi
docker compose down -v --timeout 5
docker compose up -d based backup
wait_for 90 healthy
if has_page; then echo "the new server is not empty" >&2; exit 1; fi
docker compose stop -t 1 backup # sonst ersetzt die leere Sicherung des neuen Servers die mitgebrachte von heute
docker run --rm -i -v based-server_based-backup:/backup alpine:3.20 tar -xf - -C /backup < ../moved.tar
if ./restore.sh "$day"; then echo "restored without the key" >&2; exit 1; fi
if ./restore.sh "$day" ../wrong.txt; then echo "restored with the wrong key" >&2; exit 1; fi
healthy
./restore.sh "$day" ../key.txt
has_page
[ "$(docker compose exec -T based cat "/data/based.assets/${FILE:0:2}/$FILE")" = "smoke test file" ]

echo
echo "Image $IMAGE: ok"
