#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
#
# Bestätigungsmail der Warteliste einrichten: fragt nach dem Postfach, trägt es in die .env neben der laufenden
# docker-compose.yml ein, startet den Dienst neu und schickt eine Probemail. Wiederholen ist sicher.
#   ssh -t root@<server> 'bash /opt/based/deploy/website/setup-mail.sh'
# Das Passwort wird hier getippt und steht danach nur in der .env (nur für root lesbar), nie in git oder im Verlauf.
set -euo pipefail
cd "$(dirname "$0")"
# Auf dem Server mit gemeinsamem Caddy läuft der Dienst aus edge/ (install-edge.sh).
if docker ps --format '{{.Names}}' | grep -qx basednotes-waitlist; then cd edge; fi

ask() { local a; read -rp "$1 [$2]: " a; printf '%s' "${a:-$2}"; }
echo "iCloud: Das Passwort ist ein app-spezifisches (account.apple.com, Anmeldung und Sicherheit)."
HOST=$(ask "SMTP-Server" smtp.mail.me.com)
PORT=$(ask "Port" 587)
read -rp "Benutzer (bei iCloud die volle Adresse, die auf @icloud.com endet): " MAILUSER
read -rsp "Passwort (unsichtbar): " PASS; echo
FROM=$(ask "Absender" hello@basednotes.app)
TEST=$(ask "Probemail an" "$FROM")
[ -n "$MAILUSER" ] && [ -n "$PASS" ] || { echo "Benutzer oder Passwort fehlt, nichts geändert."; exit 1; }
case "$HOST$PORT$MAILUSER$PASS$FROM" in *"'"*) echo "Ein Apostroph geht in der .env nicht, nichts geändert."; exit 1;; esac

umask 077
touch .env
TMP=$(mktemp .env.XXXXXX)
grep -vE '^WAITLIST_(SMTP_(HOST|PORT|USER|PASS)|MAIL_FROM)=' .env > "$TMP" || true
# Einfache Anführungszeichen: sonst ersetzt docker compose ein $ im Passwort.
printf "%s='%s'\n" WAITLIST_SMTP_HOST "$HOST" WAITLIST_SMTP_PORT "$PORT" WAITLIST_SMTP_USER "$MAILUSER" WAITLIST_SMTP_PASS "$PASS" WAITLIST_MAIL_FROM "$FROM" >> "$TMP"
mv "$TMP" .env

docker compose up -d waitlist
sleep 2
docker compose exec -T waitlist node --no-warnings waitlist.mjs mails test "$TEST" \
  || { echo "Die Probemail ging nicht raus (Grund oben). Script noch einmal starten und die Angaben prüfen."; exit 1; }
echo "Fertig. Ab jetzt bekommt jede neue Anmeldung eine Bestätigung."
