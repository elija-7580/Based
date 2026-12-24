#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
#
# Update eines based-server mit Docker Compose, auf dem Server als root. Normalerweise startet es
# scripts/update.sh vom Mac aus (lädt Quelle und Web-App hoch und ruft dies hier auf); von Hand geht es auch:
#
#   update-server.sh update   --dir /opt/based-server --commit <sha> --source <quelle.tar.gz> [--web <web.tar.gz>]
#   update-server.sh rollback --dir /opt/based-server     # zurück auf den Stand vor dem letzten Update
#   update-server.sh status   --dir /opt/based-server
#
# Erwartet in --dir: docker-compose.yml (Dienste based und backup), .env und die Quelle in src/ (der Build-Kontext).
# Ablauf von update: Platz prüfen → Daten sichern (sqlite3 .backup, geprüft) → neue Quelle neben die alte legen →
# Image bauen (schlägt das fehl, läuft der alte Server einfach weiter) → neu starten → Health, MCP und Claude Code
# prüfen → bei Fehler automatisch altes Image und alte Quelle zurück. Daten werden nie automatisch zurückgespielt.
set -euo pipefail

DIR=/opt/based-server
MIN_FREE_GB=${BASED_UPDATE_MIN_FREE_GB:-5}   # das Image hat rund 6 GB, der Build braucht Platz
RUN_FREE_MB=${BASED_UPDATE_RUN_FREE_MB:-1024}   # so viel muss nach dem Build frei bleiben, damit der Server laufen kann
KEEP_BACKUPS=${BASED_UPDATE_KEEP_BACKUPS:-3}
BACKUP_ROOT=${BASED_UPDATE_BACKUP_ROOT:-/root}
HEALTH_TRIES=60          # × 3 s
CMD=${1:-status}; shift || true
COMMIT="" SOURCE="" WEB="" FORCE=0 BK=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR=$2; shift 2 ;;
    --commit) COMMIT=$2; shift 2 ;;
    --source) SOURCE=$2; shift 2 ;;
    --web) WEB=$2; shift 2 ;;
    --force) FORCE=1; shift ;;
    *) echo "unbekannte Option: $1" >&2; exit 2 ;;
  esac
done

LOG="$DIR/update.log"
log() { printf '%s  %s\n' "$(date '+%F %T')" "$*" | tee -a "$LOG" >&2; }
die() { log "FEHLER: $*"; exit 1; }
dc() { docker compose --project-directory "$DIR" -f "$DIR/docker-compose.yml" "$@"; }

[ "$(id -u)" = 0 ] || die "bitte als root ausführen"
[ -f "$DIR/docker-compose.yml" ] || die "$DIR/docker-compose.yml fehlt"

deployed_commit() { cat "$DIR/src/.deployed-commit" 2>/dev/null || echo unbekannt; }
container_id() { dc ps -q based 2>/dev/null | head -n1; }
container_state() {
  local cid; cid=$(container_id)
  [ -n "$cid" ] || { echo "läuft nicht"; return; }
  docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid"
}
image_repo() {
  local image
  image=$(docker inspect -f '{{.Config.Image}}' "$(container_id)") || return 1
  case "${image##*/}" in
    *:latest) echo "${image%:latest}" ;;
    *:*) die "für den Rückweg wird ein lokales Compose-Image mit Tag latest benötigt" ;;
    *) echo "$image" ;;
  esac
}
health_url() { local p; p=$(dc port based 8787 2>/dev/null | head -n1); echo "http://${p:-127.0.0.1:8787}"; }
free_mb() {
  local root
  root=$(docker info -f '{{.DockerRootDir}}') || return 1
  df -Pk "$root" "$DIR" "$BACKUP_ROOT" | awk 'NR>1 && (NR==2 || $4<min) {min=$4} END {print int(min/1024)}' || return 1
}
free_gb() { local mb; mb=$(free_mb) || return 1; echo $((mb / 1024)); }
data_dir() { docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$(container_id)"; }
has_claude_token() { grep -q '^CLAUDE_CODE_OAUTH_TOKEN=.' "$DIR/.env" 2>/dev/null; }

# Wartet, bis der Container „healthy“ ist und /health ok meldet.
wait_healthy() {
  local i st="" url; url="$(health_url)/health"
  for ((i = 0; i < HEALTH_TRIES; i++)); do
    st=$(container_state)
    if [ "$st" = healthy ] && curl -fsS --max-time 5 "$url" | grep -q '"ok":true'; then return 0; fi
    sleep 3
  done
  log "Server nicht gesund (Zustand: $st, $url)"
  return 1
}

# Prüfungen nach dem Start: Health, MCP antwortet (ohne Token 401), Claude Code im Container, Daten noch da.
verify_running() {
  local url code d f
  wait_healthy || return 1
  url=$(health_url)
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -X POST "$url/mcp" || true)
  case "$code" in 401) ;; *) log "MCP antwortet nicht wie erwartet (HTTP $code)"; return 1 ;; esac
  if has_claude_token; then
    docker exec "$(container_id)" sh -c 'command -v claude >/dev/null && [ -n "$CLAUDE_CODE_OAUTH_TOKEN" ]' \
      || { log "Claude Code oder sein Token fehlt im Container"; return 1; }
  fi
  d=$(data_dir)
  while read -r f; do
    [ -z "$f" ] || [ -f "$d/$f" ] || { log "Datei fehlt nach dem Update: $f"; return 1; }
  done < "$BK/files.txt"
  log "Prüfung ok: Health, MCP (HTTP $code)$(has_claude_token && echo ', Claude Code'), Daten"
}

# Sichert Workspace, Echtzeit-Text, Mail, Kalender, deren Schlüssel sowie .env und Compose-Datei nach $BK.
backup_data() {
  local d f old
  d=$(data_dir)
  [ -f "$d/based.sqlite" ] || die "keine Datenbank in '$d' gefunden"
  BK="$BACKUP_ROOT/based-pre-update-$(date +%F-%H%M%S)"
  mkdir -m 700 "$BK"
  : > "$BK/files.txt"
  for f in based.sqlite based.collab.sqlite based.mail.sqlite; do
    [ -f "$d/$f" ] || continue
    sqlite3 -readonly "$d/$f" ".backup '$BK/$f'" || die "Sicherung von $f fehlgeschlagen"
    [ "$(sqlite3 "$BK/$f" 'PRAGMA quick_check;')" = ok ] || die "Sicherung von $f ist beschädigt"
    echo "$f" >> "$BK/files.txt"
  done
  for f in based.caldav.json based.caldav.key based.contacts.json based.contacts.key based.mail.key based.connections.json based.connections.key based.github.json based.github.key based.signin.key; do
    if [ -f "$d/$f" ]; then cp -p "$d/$f" "$BK/$f"; echo "$f" >> "$BK/files.txt"; fi
  done
  cp -p "$DIR/.env" "$DIR/docker-compose.yml" "$BK/" || die "Konfiguration nicht gesichert"
  deployed_commit > "$BK/commit"
  chmod -R go-rwx "$BK"
  log "Daten gesichert: $BK ($(tr '\n' ' ' < "$BK/files.txt"))"
  # Nur die eigenen Sicherungen dieses Skripts aufräumen, die neuesten $KEEP_BACKUPS bleiben.
  ls -1dt "$BACKUP_ROOT"/based-pre-update-* 2>/dev/null | tail -n +$((KEEP_BACKUPS + 1)) | while read -r old; do
    rm -rf -- "$old" && log "alte Sicherung entfernt: $old"
  done
}

# Variablen, die die neue Compose-Vorlage verlangt (${X:?…}), müssen in .env stehen; neue optionale nur melden.
check_env() {
  local tpl="$DIR/src.new/deploy/docker-compose.yml" v
  [ -f "$tpl" ] || return 0
  for v in $(grep -oE '\$\{[A-Z0-9_]+:\?' "$tpl" | tr -d '${:?' | sort -u); do
    [ "$v" = BASED_DOMAIN ] && continue   # gehört zum mitgelieferten Caddy, nicht zum Dienst
    grep -q "^$v=." "$DIR/.env" || die "die neue Version braucht $v in $DIR/.env"
  done
  for v in $(sed -n '/^  based:/,/^  [a-z]/p' "$tpl" | grep -oE '^ +[A-Z][A-Z0-9_]+:' | tr -d ' :' | sort -u); do
    grep -qE "^ +$v:" "$DIR/docker-compose.yml" \
      || log "Hinweis: neue Einstellung $v in deploy/docker-compose.yml – bei Bedarf in $DIR/docker-compose.yml übernehmen"
  done
}

# Zurück auf altes Image und alte Quelle (nach fehlgeschlagener Prüfung oder per „rollback“).
restore_previous() {
  local repo=$1 old=$2 tag=${3:-prev}
  [ -d "$DIR/src.old-$old" ] || die "alte Quelle $DIR/src.old-$old fehlt – von Hand prüfen"
  docker tag "$repo:latest" "$repo:undo"
  rm -rf "$DIR/src.failed" && mv "$DIR/src" "$DIR/src.failed" && mv "$DIR/src.old-$old" "$DIR/src"
  if docker image inspect "$repo:$tag" >/dev/null 2>&1; then
    docker tag "$repo:$tag" "$repo:latest"
  else
    # Auf knapper Platte wird das vorherige Image nicht aufgehoben: dann den alten Stand neu bauen.
    log "kein vorheriges Image – baue den alten Stand $old neu"
    dc build based > "$DIR/logs/build-rollback-$(date +%F-%H%M%S).log" 2>&1 || die "alter Stand lässt sich nicht bauen – von Hand prüfen"
    docker builder prune -af >/dev/null 2>&1 || true
  fi
  dc up -d --no-build based backup
  # Das verworfene Image belegt Platz, den der alte Server zum Starten braucht.
  if [ "$(free_mb)" -lt "$RUN_FREE_MB" ]; then
    dc rm -sf based >/dev/null 2>&1 || true
    docker rmi "$repo:undo" >/dev/null 2>&1 || true
    dc up -d --no-build based
  fi
  wait_healthy || die "auch der alte Stand startet nicht – Sicherung: ${BK:-siehe $LOG}"
  log "zurück auf $old, Server läuft"
}

prepare_web() {
  [ -n "$WEB" ] || return 0
  [ -d "$DIR/web" ] || { log "kein $DIR/web – Web-App übersprungen"; return 0; }
  rm -rf "$DIR/web.new" && mkdir "$DIR/web.new"
  tar --no-same-owner -xzf "$WEB" -C "$DIR/web.new"
  [ -f "$DIR/web.new/index.html" ] || die "Web-App-Paket ohne index.html"
  chown -R root:root "$DIR/web.new"
  chmod -R a+rX "$DIR/web.new"
}

# Gleicht den Inhalt des Web-Ordners $2 an $1 an, ohne den Ordner selbst zu ersetzen: Hängt er per Bind-Mount in einem
# Webserver (Caddy im Container), zeigte der nach einem `mv` weiter auf den alten Ordner und lieferte die alte App aus.
# Reihenfolge: erst die neuen Dateien, dann index.html in einem Schritt, zuletzt weg, was es nicht mehr gibt.
mirror_web() {
  local from=$1 to=$2 entry
  [ -f "$from/index.html" ] && [ -d "$to" ] || return 1
  while IFS= read -r -d '' entry; do
    cp -Rp "$entry" "$to/" || return 1
  done < <(find "$from" -mindepth 1 -maxdepth 1 ! -name index.html -print0)
  cp -p "$from/index.html" "$to/.index.html.new" && mv -f "$to/.index.html.new" "$to/index.html" || return 1
  while IFS= read -r -d '' entry; do
    [ -e "$from/${entry#"$to"/}" ] || rm -rf -- "$entry" || return 1
  done < <(find "$to" -mindepth 1 -depth -print0)
}

install_web() {
  [ -n "$WEB" ] && [ -d "$DIR/web" ] || return 0
  # Erst die laufende Web-App vollständig sichern, dann den bisherigen Rückweg ersetzen.
  rm -rf "$DIR/web.keep" && cp -Rp "$DIR/web" "$DIR/web.keep" || return 1
  rm -rf "$DIR/web.old" && mv "$DIR/web.keep" "$DIR/web.old" || return 1
  if ! mirror_web "$DIR/web.new" "$DIR/web"; then
    mirror_web "$DIR/web.old" "$DIR/web" || log "Web-App aus $DIR/web.old von Hand zurücklegen"
    return 1
  fi
  chmod a+rx "$DIR/web" || return 1
  rm -rf "$DIR/web.new"
  log "Web-App ersetzt (vorher: $DIR/web.old)"
}

# Tauscht die laufende Web-App mit der vorherigen (web.old), damit der nächste „rollback“ wieder vorwärts geht.
swap_web() {
  [ -d "$DIR/web.old" ] || return 0
  rm -rf "$DIR/web.keep" && cp -Rp "$DIR/web" "$DIR/web.keep" || return 1
  if ! mirror_web "$DIR/web.old" "$DIR/web"; then
    mirror_web "$DIR/web.keep" "$DIR/web" || log "Web-App aus $DIR/web.keep von Hand zurücklegen"
    return 1
  fi
  rm -rf "$DIR/web.old" && mv "$DIR/web.keep" "$DIR/web.old"
}

write_state() {
  printf '{"commit":"%s","previous":"%s","time":"%s","backup":"%s"}\n' \
    "$(deployed_commit)" "$1" "$(date -Iseconds)" "$BK" > "$DIR/deployed.json"
}

ensure_space() {
  [ "$(free_gb)" -ge "$MIN_FREE_GB" ] && return 0
  free_gb >/dev/null || die "freier Platz nicht bestimmbar"
  log "nur $(free_gb) GB frei – leere den Docker-Build-Cache"
  docker builder prune -af >/dev/null
  [ "$(free_gb)" -ge "$MIN_FREE_GB" ] || die "zu wenig Platz: $(free_gb) GB frei, mindestens $MIN_FREE_GB GB nötig"
}

build_and_start() {
  local repo=$1 old=$2 blog
  mkdir -p "$DIR/logs"
  blog="$DIR/logs/build-$(date +%F-%H%M%S).log"
  log "baue Image (Protokoll: $blog)"
  if ! dc build based > "$blog" 2>&1; then
    tail -n 20 "$blog" >&2
    rm -rf "$DIR/src.failed" && mv "$DIR/src" "$DIR/src.failed" && mv "$DIR/src.old-$old" "$DIR/src"
    docker tag "$repo:before-update" "$repo:latest"
    # Ein abgebrochener Build lässt Cache und halbe Schichten liegen; bei voller Platte leiden sonst andere Dienste.
    docker builder prune -af >/dev/null 2>&1 || true
    docker image prune -f --filter label=com.docker.compose.project="$(basename "$repo" -based)" >/dev/null 2>&1 || true
    die "Build fehlgeschlagen ($(free_gb) GB frei) – der alte Server läuft unverändert weiter"
  fi
  # Der Build-Cache bleibt nach dem Bauen liegen; auf einer knappen Platte startet sonst nichts mehr (12.12.: der neue
  # und danach auch der alte Server fanden 0 Byte frei und meldeten „disk I/O error“). Vor dem Start also Platz schaffen.
  if [ "$(free_gb)" -lt "$MIN_FREE_GB" ]; then docker builder prune -af >/dev/null && log "Build-Cache geleert"; fi
  local left
  if ! left=$(free_mb) || [ "$left" -lt "$RUN_FREE_MB" ]; then
    rm -rf "$DIR/src.failed" && mv "$DIR/src" "$DIR/src.failed" && mv "$DIR/src.old-$old" "$DIR/src"
    docker tag "$repo:latest" "$repo:undo" && docker tag "$repo:before-update" "$repo:latest" && docker rmi "$repo:undo" >/dev/null 2>&1 || true
    die "nach dem Build zu wenig oder unbekannter freier Platz (${left:-?} MB) – neues Image verworfen, der alte Server läuft unverändert weiter"
  fi
  if ! dc up -d --no-build based backup || ! verify_running || ! install_web; then
    log "Prüfung fehlgeschlagen – gehe zurück auf $old"
    restore_previous "$repo" "$old" before-update
    log "Keine Daten zurückgespielt. Falls nötig, liegt die Sicherung in $BK"
    exit 1
  fi
}

cmd_update() {
  [[ "$COMMIT" =~ ^[a-f0-9]{40}$ ]] && [ -f "$SOURCE" ] || die "update braucht --commit (volle Git-ID) und --source"
  exec 9> "$DIR/.update.lock"; flock -n 9 || die "es läuft schon ein Update"
  local old repo prev_id
  old=$(deployed_commit)
  log "Update $old → $COMMIT"
  if [ "$old" = "$COMMIT" ] && [ $FORCE = 0 ]; then
    log "Server ist schon auf $COMMIT"
    wait_healthy || die "Server antwortet nicht"
    return 0
  fi
  repo=$(image_repo) || die "kein unterstütztes Image für based"
  [ -n "$repo" ] || die "Dienst based läuft nicht – erst von Hand starten (docker compose up -d)"
  ensure_space
  backup_data
  ensure_space

  rm -rf "$DIR/src.new" && mkdir "$DIR/src.new"
  tar --no-same-owner -xzf "$SOURCE" -C "$DIR/src.new"
  echo "$COMMIT" > "$DIR/src.new/.deployed-commit"
  check_env
  prepare_web
  ensure_space

  prev_id=$(docker image inspect -f '{{.Id}}' "$repo:prev" 2>/dev/null || true)
  # Erst nach der Prüfung den bisherigen Rückweg ersetzen.
  docker tag "$(docker inspect -f '{{.Image}}' "$(container_id)")" "$repo:before-update"
  rm -rf "$DIR/src.old-$old"
  mv "$DIR/src" "$DIR/src.old-$old"
  if ! mv "$DIR/src.new" "$DIR/src"; then
    mv "$DIR/src.old-$old" "$DIR/src"
    die "neue Quelle konnte nicht installiert werden"
  fi
  build_and_start "$repo" "$old"

  docker tag "$repo:before-update" "$repo:prev"
  docker rmi "$repo:before-update" >/dev/null
  docker rmi "$repo:undo" >/dev/null 2>&1 || true
  if [ -z "$WEB" ]; then rm -rf "$DIR/web.old"; fi
  # Aufräumen: ältere Quellen, fehlgeschlagene Stände, das vorletzte Image und bei Platzmangel den Build-Cache.
  find "$DIR" -maxdepth 1 -name 'src.old-*' ! -name "src.old-$old" -exec rm -rf {} +
  rm -rf "$DIR/src.failed"
  if [ -n "$prev_id" ] && [ "$prev_id" != "$(docker image inspect -f '{{.Id}}' "$repo:prev")" ]; then
    docker rmi "$prev_id" >/dev/null 2>&1 || true
  fi
  # Knappe Platte: nur das laufende Image behalten. Der Rückweg baut dann die alte Quelle (src.old-*) neu.
  if [ "$(free_gb)" -lt "$MIN_FREE_GB" ]; then
    docker rmi "$repo:prev" >/dev/null 2>&1 && log "vorheriges Image entfernt (Platz); Rückweg baut den alten Stand neu"
  fi
  # Der Build-Cache macht das nächste Update schnell (die Agenten-CLIs bleiben gebaut); nur bei Platzmangel leeren.
  if [ "$(free_gb)" -lt "$MIN_FREE_GB" ]; then docker builder prune -af >/dev/null && log "Build-Cache geleert"; fi
  write_state "$old"
  log "fertig: $COMMIT läuft ($(free_gb) GB frei)"
}

cmd_rollback() {
  exec 9> "$DIR/.update.lock"; flock -n 9 || die "es läuft gerade ein Update"
  local old cur repo
  old=$(find "$DIR" -maxdepth 1 -name 'src.old-*' -printf '%f\n' | sed 's/^src.old-//' | head -n1)
  [ -n "$old" ] || die "kein vorheriger Stand vorhanden"
  repo=$(image_repo) || die "Dienst based läuft nicht"
  cur=$(deployed_commit)
  log "Rückweg: $cur → $old"
  restore_previous "$repo" "$old"
  # Vorwärts geht es danach wieder mit „rollback“: der verlassene Stand wird zum neuen „vorherigen“.
  mv "$DIR/src.failed" "$DIR/src.old-$cur"
  if ! docker tag "$repo:undo" "$repo:prev" 2>/dev/null; then
    docker rmi "$repo:prev" >/dev/null 2>&1 || true
    log "kein vorwärts-Image mehr (Platz), nächster Wechsel baut aus der Quelle"
  fi
  swap_web || log "Web-App nicht zurückgesetzt, der Server schon – $DIR/web prüfen"
  write_state "$cur"
  log "Daten bleiben, wie sie sind. Letzte Sicherung: $(ls -1dt "$BACKUP_ROOT"/based-pre-update-* 2>/dev/null | head -n1)"
}

cmd_status() {
  local available state rc=0
  echo "Stand:     $(deployed_commit)"
  state=$(container_state 2>/dev/null) || state=unbekannt
  echo "Zustand:   $state"
  if [[ "$state" != healthy && "$state" != running ]]; then
    echo "Betriebsprüfung nicht möglich, Dienst nicht bereit"
    echo "Health:    nicht geprüft"
    rc=1
  else
    if dc exec -T based test -f /app/apps/server/scripts/check-personal.mjs 2>/dev/null; then
      echo "Konten, Modell und Geräte (nur Zähler und Zustände)"
      dc exec -T based node /app/apps/server/scripts/check-personal.mjs 2>/dev/null || rc=$?
      case "$rc" in
        0) ;;
        2) echo "Nicht alle Betriebsdaten verfügbar" ;;
        *) echo "Betriebsprüfung fehlgeschlagen, Server und Zugang prüfen"; rc=1 ;;
      esac
    else
      echo "Betriebsprüfung im laufenden Image nicht verfügbar"
      rc=2
    fi
    # Keine Antworttexte ausgeben. Auf dem Port könnte ein anderer Dienst laufen.
    if curl -fsS --max-time 5 "$(health_url)/health" 2>/dev/null | grep -Eq '^[[:space:]]*\{[[:space:]]*"ok"[[:space:]]*:[[:space:]]*true[[:space:]]*[,}]'; then
      echo "Health:    ok"
    else
      echo "Health:    keine gültige Antwort"
      rc=1
    fi
  fi
  available=$(free_gb) || die "freier Platz nicht bestimmbar"
  echo "Platz:     $available GB frei (mindestens $MIN_FREE_GB GB)"
  echo "Sicherung: $(ls -1dt "$BACKUP_ROOT"/based-pre-update-* 2>/dev/null | head -n1)"
  echo "Rückweg:   $(find "$DIR" -maxdepth 1 -name 'src.old-*' -printf '%f ' 2>/dev/null)"
  return "$rc"
}

case "$CMD" in
  update) cmd_update ;;
  rollback) cmd_rollback ;;
  status) cmd_status ;;
  *) echo "Befehle: update | rollback | status" >&2; exit 2 ;;
esac
