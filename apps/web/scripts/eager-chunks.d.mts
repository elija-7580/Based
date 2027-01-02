// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
export function withEagerChunks(entries: readonly string[], read: (file: string) => string): string[];
