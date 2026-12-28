#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
#
# Das Image, das andere laden: build-image.sh <version> <name:tag>. Ohne die Agenten-CLIs der Anbieter (clis.sh);
# wer selbst aus dem Quellcode baut (docker compose up --build), bekommt sie weiter gleich mit.
set -euo pipefail
cd "$(dirname "$0")/.."
docker build -f deploy/Dockerfile -t "${2:?usage: build-image.sh <version> <name:tag>}" \
  --build-arg BASED_AGENT_CLIS=0 --build-arg BASED_EXTRA_CLIS= \
  --build-arg BASED_CHANNEL=stable --build-arg BASED_VERSION="$1" --build-arg BASED_REVISION="$(git rev-parse HEAD)" .
