#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
#
# Agenten-CLIs in das Datenvolume holen: docker compose exec based based-clis claude chatgpt
# Das fertige Image enthält sie nicht: Claude Code und Copilot haben eigene Bedingungen, jeder lädt sie selbst beim
# Anbieter. Sie überstehen ein neues Image; der Aufruf noch einmal holt die neueste Fassung.
set -eu
if [ $# = 0 ]; then
  echo "usage: based-clis claude|chatgpt|gemini|opencode|copilot …"
  echo "Loads the provider's own command line tool from npm. Its own terms apply. Then sign in once, see README.md."
  exit 2
fi
packages=""
for name in "$@"; do
  case "$name" in
    claude) packages="$packages @anthropic-ai/claude-code @agentclientprotocol/claude-agent-acp" ;;
    chatgpt|codex) packages="$packages @openai/codex @agentclientprotocol/codex-acp" ;;
    gemini) packages="$packages @google/gemini-cli" ;;
    opencode) packages="$packages opencode-ai" ;;
    copilot) packages="$packages @github/copilot" ;;
    *) echo "based-clis: unknown: $name (claude, chatgpt, gemini, opencode, copilot)" >&2; exit 2 ;;
  esac
done
cache=/data/clis/.cache
mkdir -p "$cache"
trap 'rm -rf "$cache"' EXIT
# shellcheck disable=SC2086 # mehrere Pakete sind mehrere Argumente
npm install -g --prefix /data/clis --cache "$cache" --no-fund --no-audit $packages
echo "Installed. Restart the server so it offers them: docker compose restart based"
