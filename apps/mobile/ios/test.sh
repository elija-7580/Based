#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
set -eu
cd "$(dirname "$0")"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
xcrun swiftc -module-cache-path "$scratch/Cache" Shared/*.swift App/WatchCapture.swift \
  ../../watch/Shared/WatchCaptureTransfer.swift Tests/NativeTests.swift -o "$scratch/check"
"$scratch/check"
xcrun swiftc -module-cache-path "$scratch/Cache" App/Screens/InboxScreen.swift \
  Tests/InboxReviewTests.swift -o "$scratch/review"
"$scratch/review"
# A made-up receipt is scanned on the Mac, and the same reader as in the app says what arrives of its PDF.
xcrun swiftc -module-cache-path "$scratch/Cache" App/ScanPdf.swift Tests/ScanTests.swift -o "$scratch/scan"
"$scratch/scan" "$scratch/scan.pdf"
BASED_SCAN_PDF="$scratch/scan.pdf" node --test Tests/ScanText.test.mjs
mkdir "$scratch/dist"
printf '%s' Based >"$scratch/dist/index.html"
xcrun swiftc -module-cache-path "$scratch/Cache" Shared/AppRoutes.swift App/BundleHost.swift \
  Tests/HostTests.swift -o "$scratch/host"
"$scratch/host"
python3 -B Tests/ReleaseTests.py
node --test Tests/WorkspaceMove.test.mjs
