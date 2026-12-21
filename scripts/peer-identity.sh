#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
set -euo pipefail
umask 077
if [[ $# != 2 || "$1" != /* || ("$2" != "new" && "$2" != "join") ]]; then
  echo "Usage: scripts/peer-identity.sh /absolute/new/directory new|join" >&2
  exit 2
fi
# Never replace an existing identity. One certificate per device and one separate key per pair.
mkdir -m 700 "$1"
cd "$1"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 365 \
  -subj "/CN=based-peer-$(openssl rand -hex 12)" -keyout tls.key -out public.pem
if [[ "$2" == new ]]; then
  openssl rand -out workspace.key 32
  openssl rand -hex 16 > space
  mkdir -m 700 log
fi
openssl x509 -in public.pem -noout -fingerprint -sha256
