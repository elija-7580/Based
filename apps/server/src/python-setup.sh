#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
# Run as the Based server user. Never invoked automatically or exposed as a tool.
set -eu
umask 077
here=$(CDPATH='' cd "$(dirname "$0")" && pwd)
case "${1-}" in
  /*) dest=$1 ;;
  *) echo 'Provide an absolute path to a new, private virtual environment.' >&2; exit 2 ;;
esac
mkdir -p "$(dirname "$dest")"
mkdir "$dest"
python3 -I -m venv "$dest"
"$dest/bin/python" -I -m pip install --disable-pip-version-check --only-binary=:all: --require-hashes -r "$here/python-requirements.txt"
# Match the service's empty environment and fuel metering when building the private compilation cache.
env -i RAYON_NUM_THREADS=2 "$dest/bin/python" -I -B - <<'PY'
import wasi_python
result = wasi_python.run(["-c", "print(6 * 7)"], fuel=2_000_000_000, deadline_s=5,
                         memory_bytes=192*1024*1024, output_bytes=16384, max_open_files=32)
if result.exit_code != 0 or result.stdout != b"42\n" or result.trapped:
    raise SystemExit("Could not initialise the Python sandbox")
PY
printf 'Set BASED_WASI_PYTHON to %s/bin/python and restart the server.\n' "$dest"
