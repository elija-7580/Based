// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

export type DriveTab = "drive" | "recent" | "starred" | "trash";
export const DRIVE_TABS: readonly { id: DriveTab; label: string }[] = [
  { id: "drive", label: "My Drive" }, { id: "recent", label: "Recent" }, { id: "starred", label: "Starred" }, { id: "trash", label: "Trash" },
];
