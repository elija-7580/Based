// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { QuickCapture } from "@based/brain";
import type { StoreClient } from "../worker/client.js";

export async function saveCapture(client: StoreClient, input: Omit<QuickCapture, "asset"> & { file?: File }) {
  const { file, ...item } = input;
  if (file) {
    if (!file.size) throw new Error("The file is empty.");
    if (file.size > 64 * 1024 * 1024) throw new Error("Choose a file up to 64 MB.");
    if (item.source !== "inbox" && file.type === "text/plain" && file.size < 128 * 1024) {
      const text = await file.text();
      if (text.trim()) item.text = text;
    }
    if (!item.text || input.source === "inbox" || file.type !== "text/plain") {
      const asset = await client.assetPut(file.name, await file.arrayBuffer(), file.type || "application/octet-stream");
      return client.agents<string>({ op: "saveCapture", item: { ...item, asset } });
    }
  }
  return client.agents<string>({ op: "saveCapture", item });
}
