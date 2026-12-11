// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { Route } from "../shell/router.js";
import type { ShellState, StoreClient } from "../worker/client.js";

export function CallScreen(_props: { client: StoreClient; state: ShellState; callID: string; onNavigate: (r: Route) => void; onOpenPage: (id: string) => void }) {
  return <div className="content" data-testid="call-screen" />;
}
