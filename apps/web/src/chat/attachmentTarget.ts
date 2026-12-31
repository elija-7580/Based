// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { ModelChoice } from "./aiConfig.js";
import { syncConfig } from "../shell/storage.js";

// Two workspace logins can offer the same model under the same name.
// Compare the active login without putting its address or token in any draft.
const logins = new WeakMap<object, number>();
let nextLogin = 0;
export function attachmentLogin(server: object | undefined) {
  if (!server) return;
  if (!logins.has(server)) logins.set(server, ++nextLogin);
  return logins.get(server);
}

// Only held in memory with the picture batch. The chat itself is scoped by picturesFor.
export function chatPictureRecipient(model: ModelChoice | undefined) {
  return model && JSON.stringify([model.ref, model.account, model.source, model.program?.source, attachmentLogin(syncConfig.get())]);
}
