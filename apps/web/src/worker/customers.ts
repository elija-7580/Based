// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Bereich Customers: Anfragen der Oberfläche an den Store (Firmen, Personen, Pipelines).
import type { WorkspaceStore } from "@based/core";

export type CustomersQuery = { op: "overview" };

export function customersRequest(_store: WorkspaceStore, q: CustomersQuery): unknown {
  switch (q.op) {
    case "overview": return {};
  }
}
